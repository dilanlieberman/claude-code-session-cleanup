import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, appendFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Watcher } from "../watcher.ts";
import type { SessionSummary, GitState, Session, TailMessage } from "../types.ts";

class FakeSummarizer {
  calls = 0;
  async summarize(session: Session, _tail: TailMessage[], git: GitState): Promise<SessionSummary> {
    this.calls++;
    return {
      sessionId: session.id,
      projectPath: session.projectPath,
      topic: "fake",
      percentComplete: 50,
      rationale: "r",
      lastUserMove: "u",
      lastAssistantMove: "a",
      closeVerdict: "safe",
      closeReason: "ok",
      resumePrompt: "resume",
      staleness: "active",
      gitState: git,
      updatedAt: new Date().toISOString(),
    };
  }
}

const SEED = [
  '{"type":"user","message":{"role":"user","content":"hi"},"timestamp":"2026-05-10T10:00:00Z","cwd":"/x"}',
  '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"hello"}]},"timestamp":"2026-05-10T10:00:01Z","cwd":"/x"}',
].join("\n") + "\n";

describe("Watcher", () => {
  test("emits a summary for an existing session at startup, then again when JSONL changes", async () => {
    const root = await mkdtemp(join(tmpdir(), "warp-tabs-watch-"));
    const projDir = join(root, "-x");
    await mkdir(projDir, { recursive: true });
    const jsonl = join(projDir, "11111111-1111-1111-1111-111111111111.jsonl");
    await writeFile(jsonl, SEED);

    const cacheDir = await mkdtemp(join(tmpdir(), "warp-tabs-wcache-"));
    const fake = new FakeSummarizer();
    const updates: SessionSummary[] = [];

    const watcher = await Watcher.start({
      projectsRoot: root,
      cacheDir,
      maxAgeDays: 7,
      summarizer: fake,
      onUpdate: (s) => updates.push(s),
      debounceMs: 100,
    });

    // initial sweep
    await Bun.sleep(800);
    expect(updates.length).toBeGreaterThanOrEqual(1);
    const baseline = updates.length;

    // append a new line — chokidar fires `change`
    await appendFile(
      jsonl,
      '{"type":"user","message":{"role":"user","content":"again"},"timestamp":"2026-05-10T11:00:00Z","cwd":"/x"}\n',
    );
    await Bun.sleep(800);
    expect(updates.length).toBeGreaterThan(baseline);

    await watcher.stop();
    await rm(root, { recursive: true });
    await rm(cacheDir, { recursive: true });
  });

  test("skips re-summarizing when last message timestamp matches cache", async () => {
    const root = await mkdtemp(join(tmpdir(), "warp-tabs-watch2-"));
    const projDir = join(root, "-x");
    await mkdir(projDir, { recursive: true });
    const jsonl = join(projDir, "22222222-2222-2222-2222-222222222222.jsonl");
    await writeFile(jsonl, SEED);

    const cacheDir = await mkdtemp(join(tmpdir(), "warp-tabs-wcache2-"));
    const fake = new FakeSummarizer();
    const updates: SessionSummary[] = [];

    const w1 = await Watcher.start({
      projectsRoot: root,
      cacheDir,
      maxAgeDays: 7,
      summarizer: fake,
      onUpdate: (s) => updates.push(s),
      debounceMs: 100,
    });
    await Bun.sleep(800);
    const callsAfterFirstRun = fake.calls;
    await w1.stop();

    // Restart with same cache + same file → no new API call.
    const w2 = await Watcher.start({
      projectsRoot: root,
      cacheDir,
      maxAgeDays: 7,
      summarizer: fake,
      onUpdate: (s) => updates.push(s),
      debounceMs: 100,
    });
    await Bun.sleep(800);
    expect(fake.calls).toBe(callsAfterFirstRun); // cached
    await w2.stop();
    await rm(root, { recursive: true });
    await rm(cacheDir, { recursive: true });
  });
});
