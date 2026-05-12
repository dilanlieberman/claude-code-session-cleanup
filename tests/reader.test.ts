import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile, copyFile, mkdir, rm, utimes } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { discoverSessions, readTail } from "../reader.ts";

const FIXTURE = join(import.meta.dir, "fixtures", "small-session.jsonl");

describe("readTail", () => {
  test("returns user/assistant messages with flattened text in order", async () => {
    const tail = await readTail(FIXTURE, 10);
    expect(tail.length).toBe(5); // 3 user, 2 assistant — ai-title excluded
    expect(tail[0]?.role).toBe("user");
    expect(tail[0]?.text).toBe("first prompt");
    expect(tail[3]?.role).toBe("assistant");
    expect(tail[3]?.text).toBe("second reply"); // thinking stripped
    expect(tail[4]?.text).toBe("third prompt"); // last entry
  });

  test("respects the n parameter", async () => {
    const tail = await readTail(FIXTURE, 2);
    expect(tail.length).toBe(2);
    expect(tail[1]?.text).toBe("third prompt");
  });

  test("handles malformed lines by skipping them", async () => {
    const dir = await mkdtemp(join(tmpdir(), "warp-tabs-"));
    const path = join(dir, "bad.jsonl");
    await writeFile(
      path,
      [
        '{"type":"user","message":{"role":"user","content":"ok"},"timestamp":"2026-05-10T10:00:00Z"}',
        "this is not json",
        '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"reply"}]},"timestamp":"2026-05-10T10:00:01Z"}',
      ].join("\n") + "\n",
    );
    const tail = await readTail(path, 10);
    expect(tail.length).toBe(2);
    await rm(dir, { recursive: true });
  });

  test("returns empty array for an empty JSONL file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "warp-tabs-empty-"));
    const path = join(dir, "empty.jsonl");
    await writeFile(path, "");
    const tail = await readTail(path, 10);
    expect(tail).toEqual([]);
    await rm(dir, { recursive: true });
  });
});

describe("discoverSessions", () => {
  test("finds .jsonl files modified within maxAgeDays and skips older ones", async () => {
    const root = await mkdtemp(join(tmpdir(), "warp-tabs-projects-"));
    const projDir = join(root, "-Users-test-proj");
    await mkdir(projDir, { recursive: true });
    const recent = join(projDir, "11111111-1111-1111-1111-111111111111.jsonl");
    const old = join(projDir, "22222222-2222-2222-2222-222222222222.jsonl");
    await copyFile(FIXTURE, recent);
    await copyFile(FIXTURE, old);
    // mark old as stale via utimes (avoids platform-specific `touch -t` formatting)
    const past = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await utimes(old, past, past);

    const sessions = await discoverSessions(root, 7);
    const ids = sessions.map((s) => s.id).sort();
    expect(ids).toEqual(["11111111-1111-1111-1111-111111111111"]);
    expect(sessions[0]?.projectPath).toBe("/Users/test/proj"); // from latest message cwd
    await rm(root, { recursive: true });
  });

  test("returns sessions sorted by lastModified descending", async () => {
    const root = await mkdtemp(join(tmpdir(), "warp-tabs-sort-"));
    const projDir = join(root, "-x");
    await mkdir(projDir, { recursive: true });
    const older = join(projDir, "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jsonl");
    const newer = join(projDir, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.jsonl");
    await copyFile(FIXTURE, older);
    await copyFile(FIXTURE, newer);
    const past = new Date(Date.now() - 60 * 60 * 1000); // 1 hour ago
    await utimes(older, past, past);
    const sessions = await discoverSessions(root, 7);
    expect(sessions[0]?.id).toBe("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
    expect(sessions[1]?.id).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    await rm(root, { recursive: true });
  });
});
