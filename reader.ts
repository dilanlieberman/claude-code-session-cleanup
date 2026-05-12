import { readdir, stat, open } from "node:fs/promises";
import { join, basename } from "node:path";
import type { Session, TailMessage } from "./types.ts";

const TAIL_CHUNK_BYTES = 256 * 1024; // 256 KB tail window — enough for ~100 lines in practice

// Decode a Claude Code project directory name like "-Users-foo-bar" → "/Users/foo/bar".
// Falls back to the encoded form if it doesn't start with "-".
function decodeProjectDirname(name: string): string {
  if (!name.startsWith("-")) return name;
  return name.replace(/-/g, "/");
}

// Read the last `bytes` of a file as a string (UTF-8).
async function readFileTail(path: string, bytes: number): Promise<string> {
  const fh = await open(path, "r");
  try {
    const st = await fh.stat();
    const start = Math.max(0, Number(st.size) - bytes);
    const length = Number(st.size) - start;
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, start);
    return buf.toString("utf8");
  } finally {
    await fh.close();
  }
}

// Flatten an assistant content array to plain text (drop thinking, tool_use, tool_result).
function flattenAssistantContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b: any) => b?.type === "text" && typeof b.text === "string")
    .map((b: any) => b.text)
    .join("\n")
    .trim();
}

// Parse one JSONL row and return a TailMessage if it's a user/assistant turn.
function parseLine(line: string): TailMessage | null {
  if (!line.trim()) return null;
  let obj: any;
  try {
    obj = JSON.parse(line);
  } catch {
    return null;
  }
  const type = obj?.type;
  if (type !== "user" && type !== "assistant") return null;
  const role = obj?.message?.role;
  if (role !== "user" && role !== "assistant") return null;
  const rawContent = obj?.message?.content;
  const text =
    role === "user"
      ? typeof rawContent === "string"
        ? rawContent
        : flattenAssistantContent(rawContent)
      : flattenAssistantContent(rawContent);
  if (!text) return null;
  return {
    type,
    role,
    text,
    timestamp: obj?.timestamp ?? "",
  };
}

// Read the last n user/assistant messages from a JSONL session file.
export async function readTail(jsonlPath: string, n: number): Promise<TailMessage[]> {
  const st = await stat(jsonlPath);
  let bytesToRead = TAIL_CHUNK_BYTES;
  let messages: TailMessage[] = [];
  // Expand the read window if we don't have enough complete messages.
  while (true) {
    const text = await readFileTail(jsonlPath, bytesToRead);
    // The first line might be partial — drop it unless we read the whole file.
    const lines = text.split("\n");
    const startIdx = bytesToRead >= Number(st.size) ? 0 : 1;
    messages = lines
      .slice(startIdx)
      .map(parseLine)
      .filter((m): m is TailMessage => m !== null);
    if (messages.length >= n || bytesToRead >= Number(st.size)) break;
    bytesToRead = Math.min(bytesToRead * 2, Number(st.size));
  }
  return messages.slice(-n);
}

// Read the very last `cwd` value present in the JSONL — authoritative project path.
async function readLastCwd(jsonlPath: string): Promise<string | null> {
  const text = await readFileTail(jsonlPath, TAIL_CHUNK_BYTES);
  const lines = text.split("\n").reverse();
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (typeof obj?.cwd === "string" && obj.cwd.length > 0) return obj.cwd;
    } catch {
      // ignore
    }
  }
  return null;
}

// Discover all Claude Code sessions modified within `maxAgeDays`.
export async function discoverSessions(
  projectsRoot: string,
  maxAgeDays: number,
): Promise<Session[]> {
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const sessions: Session[] = [];
  let projectDirs: string[];
  try {
    projectDirs = await readdir(projectsRoot);
  } catch {
    return [];
  }
  for (const dirName of projectDirs) {
    const dirPath = join(projectsRoot, dirName);
    let entries: string[];
    try {
      entries = await readdir(dirPath);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith(".jsonl")) continue;
      const jsonlPath = join(dirPath, entry);
      let st;
      try {
        st = await stat(jsonlPath);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      if (st.mtimeMs < cutoff) continue;
      const id = basename(entry, ".jsonl");
      const cwd = await readLastCwd(jsonlPath);
      const projectPath = cwd ?? decodeProjectDirname(dirName);
      sessions.push({
        id,
        jsonlPath,
        projectPath,
        lastModified: st.mtime,
        sizeBytes: Number(st.size),
      });
    }
  }
  sessions.sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime());
  return sessions;
}
