import { describe, expect, test } from "bun:test";
import { buildPromptInput, parseSummaryToolUse } from "../summarizer.ts";
import type { Session, TailMessage, GitState } from "../types.ts";

const session: Session = {
  id: "s1",
  jsonlPath: "/tmp/x.jsonl",
  projectPath: "/Users/test/proj",
  lastModified: new Date("2026-05-10T10:02:00Z"),
  sizeBytes: 100,
};

const tail: TailMessage[] = [
  { type: "user", role: "user", text: "build a thing", timestamp: "2026-05-10T10:00:00Z" },
  { type: "assistant", role: "assistant", text: "I built it", timestamp: "2026-05-10T10:01:00Z" },
  { type: "user", role: "user", text: "ship it", timestamp: "2026-05-10T10:02:00Z" },
];

const git: GitState = { isRepo: true, branch: "main", uncommittedFiles: 2, unpushedCommits: 0 };

describe("buildPromptInput", () => {
  test("includes project path, git state, and tail transcript", () => {
    const out = buildPromptInput(session, tail, git);
    expect(out).toContain("/Users/test/proj");
    expect(out).toContain("uncommitted files: 2");
    expect(out).toContain("ship it");
    expect(out).toContain("USER:"); // role label
    expect(out).toContain("ASSISTANT:");
  });

  test("handles non-repo gitState gracefully", () => {
    const out = buildPromptInput(session, tail, { isRepo: false });
    expect(out).toContain("not a git repo");
  });
});

describe("parseSummaryToolUse", () => {
  test("parses a valid tool_use block into a SessionSummary", () => {
    const apiResp = {
      content: [
        {
          type: "tool_use",
          name: "emit_summary",
          input: {
            topic: "Building Pinnacle content",
            percentComplete: 75,
            rationale: "templates done",
            lastUserMove: "ship it",
            lastAssistantMove: "rendered final card",
            closeVerdict: "caution",
            closeReason: "2 uncommitted files in src/",
            resumePrompt: "Pick up Pinnacle content build...",
          },
        },
      ],
    };
    const out = parseSummaryToolUse(apiResp, session, git);
    expect(out.sessionId).toBe("s1");
    expect(out.percentComplete).toBe(75);
    expect(out.closeVerdict).toBe("caution");
    expect(out.gitState).toEqual(git);
    expect(out.staleness).toBeDefined();
  });

  test("throws if no tool_use block present", () => {
    const apiResp = { content: [{ type: "text", text: "no tool" }] };
    expect(() => parseSummaryToolUse(apiResp, session, git)).toThrow();
  });
});
