import { describe, expect, test, beforeEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Cache } from "../cache.ts";
import type { SessionSummary } from "../types.ts";

function makeSummary(sessionId: string, ts: string): SessionSummary {
  return {
    sessionId,
    projectPath: "/x",
    topic: "t",
    percentComplete: 50,
    rationale: "r",
    lastUserMove: "u",
    lastAssistantMove: "a",
    closeVerdict: "safe",
    closeReason: "ok",
    resumePrompt: "resume",
    staleness: "active",
    gitState: { isRepo: false },
    updatedAt: ts,
  };
}

describe("Cache", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "warp-tabs-cache-"));
  });

  test("returns null on miss", async () => {
    const c = await Cache.load(dir);
    expect(c.get("none", "t")).toBeNull();
  });

  test("set then get returns the same summary", async () => {
    const c = await Cache.load(dir);
    const s = makeSummary("s1", "2026-05-10T10:00:00Z");
    c.set("s1", "2026-05-10T10:00:00Z", s);
    expect(c.get("s1", "2026-05-10T10:00:00Z")).toEqual(s);
  });

  test("returns null when lastMessageTimestamp differs", async () => {
    const c = await Cache.load(dir);
    const s = makeSummary("s1", "2026-05-10T10:00:00Z");
    c.set("s1", "2026-05-10T10:00:00Z", s);
    expect(c.get("s1", "2026-05-10T10:01:00Z")).toBeNull();
  });

  test("persists across reload", async () => {
    const c1 = await Cache.load(dir);
    const s = makeSummary("s1", "2026-05-10T10:00:00Z");
    c1.set("s1", "2026-05-10T10:00:00Z", s);
    await c1.flush();
    const c2 = await Cache.load(dir);
    expect(c2.get("s1", "2026-05-10T10:00:00Z")).toEqual(s);
    await rm(dir, { recursive: true });
  });

  test("evicts entries older than 30 days on load", async () => {
    const c1 = await Cache.load(dir);
    const fresh = makeSummary("fresh", "2026-05-10T10:00:00Z");
    const old = makeSummary("old", "2026-01-01T00:00:00Z");
    c1.set("fresh", "x", fresh);
    c1.setRaw("old", { lastMessageTimestamp: "x", summary: old, storedAt: "2026-01-01T00:00:00Z" });
    await c1.flush();
    const c2 = await Cache.load(dir);
    expect(c2.get("fresh", "x")).not.toBeNull();
    expect(c2.get("old", "x")).toBeNull();
    await rm(dir, { recursive: true });
  });
});
