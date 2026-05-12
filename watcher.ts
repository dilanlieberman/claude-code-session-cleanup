import chokidar from "chokidar";
import { join } from "node:path";
import { Cache } from "./cache.ts";
import { discoverSessions, readTail } from "./reader.ts";
import { gitStatus } from "./git.ts";
import type { GitState, Session, SessionSummary, TailMessage } from "./types.ts";

export interface SummarizerLike {
  summarize(session: Session, tail: TailMessage[], git: GitState): Promise<SessionSummary>;
}

export interface WatcherOptions {
  projectsRoot: string;
  cacheDir: string;
  maxAgeDays: number;
  summarizer: SummarizerLike;
  onUpdate: (summary: SessionSummary) => void;
  debounceMs?: number;
  maxConcurrent?: number;
}

const TAIL_N = 100;

export class Watcher {
  private constructor(
    private readonly opts: Required<WatcherOptions>,
    private readonly cache: Cache,
    private readonly chokWatcher: chokidar.FSWatcher,
    private readonly debounceTimers: Map<string, ReturnType<typeof setTimeout>>,
    private readonly inflight: Set<string>,
  ) {}

  static async start(opts: WatcherOptions): Promise<Watcher> {
    const filled: Required<WatcherOptions> = {
      debounceMs: 1000,
      maxConcurrent: 3,
      ...opts,
    };
    const cache = await Cache.load(filled.cacheDir);

    const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const inflight = new Set<string>();

    // chokidar v4 dropped glob support — watch the root directory directly.
    // Use `ignored` as a function: allow directories (for traversal) + only .jsonl files.
    const fsWatcher = chokidar.watch(filled.projectsRoot, {
      ignoreInitial: true, // we do the initial sweep manually below
      awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
      ignored: (filePath: string) => {
        // Always allow the root itself and direct subdirs (needed for traversal).
        // Allow any .jsonl file. Block everything else.
        if (filePath === filled.projectsRoot) return false;
        if (filePath.endsWith(".jsonl")) return false;
        // Allow directories to be traversed (chokidar needs to enter them).
        // We can't stat here cheaply, so we allow anything that doesn't have an extension
        // (rough heuristic — project dirs have no extension).
        const base = filePath.split("/").pop() ?? "";
        return base.includes(".");
      },
    });

    const watcher = new Watcher(filled, cache, fsWatcher, debounceTimers, inflight);

    // Initial sweep — discover and process every session within the age window.
    const sessions = await discoverSessions(filled.projectsRoot, filled.maxAgeDays);
    await watcher.processSessions(sessions);

    fsWatcher.on("add", (p: string) => {
      if (p.endsWith(".jsonl")) watcher.scheduleByPath(p);
    });
    fsWatcher.on("change", (p: string) => {
      if (p.endsWith(".jsonl")) watcher.scheduleByPath(p);
    });

    return watcher;
  }

  private scheduleByPath(jsonlPath: string): void {
    const existing = this.debounceTimers.get(jsonlPath);
    if (existing) clearTimeout(existing);
    const t = setTimeout(async () => {
      this.debounceTimers.delete(jsonlPath);
      const sessions = await discoverSessions(this.opts.projectsRoot, this.opts.maxAgeDays);
      const target = sessions.find((s) => s.jsonlPath === jsonlPath);
      if (!target) return;
      await this.processOne(target);
    }, this.opts.debounceMs);
    this.debounceTimers.set(jsonlPath, t);
  }

  private async processSessions(sessions: Session[]): Promise<void> {
    const queue = [...sessions];
    const workers: Promise<void>[] = [];
    const runWorker = async () => {
      while (queue.length > 0) {
        const s = queue.shift();
        if (!s) return;
        await this.processOne(s);
      }
    };
    for (let i = 0; i < this.opts.maxConcurrent; i++) workers.push(runWorker());
    await Promise.all(workers);
  }

  private async processOne(session: Session): Promise<void> {
    if (this.inflight.has(session.id)) return;
    this.inflight.add(session.id);
    try {
      const tail = await readTail(session.jsonlPath, TAIL_N);
      if (tail.length === 0) return;
      const lastMessageTimestamp = tail[tail.length - 1]?.timestamp ?? "";
      const cached = this.cache.get(session.id, lastMessageTimestamp);
      if (cached) {
        this.opts.onUpdate(cached);
        return;
      }
      const git = await gitStatus(session.projectPath);
      let summary: SessionSummary;
      try {
        summary = await this.opts.summarizer.summarize(session, tail, git);
      } catch (e) {
        // If summarizer fails, emit a minimal stub so the card still appears.
        summary = {
          sessionId: session.id,
          projectPath: session.projectPath,
          topic: "(summary unavailable)",
          percentComplete: 0,
          rationale: String(e instanceof Error ? e.message : e).slice(0, 120),
          lastUserMove: tail[tail.length - 1]?.text.slice(0, 80) ?? "",
          lastAssistantMove: "",
          closeVerdict: "caution",
          closeReason: "summarizer error",
          resumePrompt: `Project: ${session.projectPath}\nResume Claude Code session ${session.id}.`,
          staleness: ageStaleness(session.lastModified),
          gitState: git,
          updatedAt: new Date().toISOString(),
        };
      }
      this.cache.set(session.id, lastMessageTimestamp, summary);
      await this.cache.flush();
      this.opts.onUpdate(summary);
    } finally {
      this.inflight.delete(session.id);
    }
  }

  async stop(): Promise<void> {
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    await this.chokWatcher.close();
  }
}

function ageStaleness(lastModified: Date): SessionSummary["staleness"] {
  const ageH = (Date.now() - lastModified.getTime()) / (1000 * 60 * 60);
  if (ageH < 2) return "active";
  if (ageH < 24) return "idle";
  return "stale";
}
