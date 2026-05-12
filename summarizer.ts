import Anthropic from "@anthropic-ai/sdk";
import type { GitState, Session, SessionSummary, TailMessage } from "./types.ts";

const MODEL = "claude-haiku-4-5-20251001";

const SYSTEM_PROMPT = `You analyze the recent tail of a Claude Code coding session and produce a closeability summary.

Your job is to help the user decide whether to close the terminal tab running this session.

Rules:
- Respond ONLY by calling the emit_summary tool. Do not respond in plain text.
- topic: 1 short noun phrase, max 8 words.
- percentComplete: integer 0-100, your best guess at how done this work is. If the last user message is mid-task, lean lower. If the last assistant message reads like a confirmation/handoff, lean higher.
- rationale: one sentence, max 12 words.
- lastUserMove: paraphrase the user's last intent in <= 12 words.
- lastAssistantMove: paraphrase what the assistant did last in <= 12 words.
- closeVerdict:
  - "do-not-close" if there are unpushed commits or the conversation is mid-edit (e.g., a function half-written).
  - "caution" if uncommittedFiles > 0 or last assistant move ends with an unanswered question to the user.
  - "safe" otherwise.
- closeReason: one sentence explaining the verdict in human terms.
- resumePrompt: a copy-paste prompt the user can give a fresh Claude session later to pick this back up. Include: project path, what was being worked on, where it left off, suggested next step. Multi-line, plain text, no markdown.`;

const SUMMARY_TOOL = {
  name: "emit_summary",
  description: "Emit the structured summary for the session.",
  input_schema: {
    type: "object",
    required: [
      "topic",
      "percentComplete",
      "rationale",
      "lastUserMove",
      "lastAssistantMove",
      "closeVerdict",
      "closeReason",
      "resumePrompt",
    ],
    properties: {
      topic: { type: "string" },
      percentComplete: { type: "integer", minimum: 0, maximum: 100 },
      rationale: { type: "string" },
      lastUserMove: { type: "string" },
      lastAssistantMove: { type: "string" },
      closeVerdict: { type: "string", enum: ["safe", "caution", "do-not-close"] },
      closeReason: { type: "string" },
      resumePrompt: { type: "string" },
    },
  },
} as const;

function staleness(lastModified: Date): SessionSummary["staleness"] {
  const ageH = (Date.now() - lastModified.getTime()) / (1000 * 60 * 60);
  if (ageH < 2) return "active";
  if (ageH < 24) return "idle";
  return "stale";
}

function gitSummaryLine(g: GitState): string {
  if (!g.isRepo) return "not a git repo";
  return `branch: ${g.branch ?? "?"}, uncommitted files: ${g.uncommittedFiles ?? 0}, unpushed commits: ${g.unpushedCommits ?? 0}`;
}

export function buildPromptInput(session: Session, tail: TailMessage[], git: GitState): string {
  const transcript = tail
    .map((m) => `${m.role === "user" ? "USER" : "ASSISTANT"}: ${m.text}`)
    .join("\n\n");
  return [
    `PROJECT PATH: ${session.projectPath}`,
    `GIT: ${gitSummaryLine(git)}`,
    `LAST MODIFIED: ${session.lastModified.toISOString()}`,
    "",
    "TAIL TRANSCRIPT (oldest first):",
    transcript || "(empty)",
  ].join("\n");
}

export function parseSummaryToolUse(
  resp: { content: any[] },
  session: Session,
  git: GitState,
): SessionSummary {
  const tu = (resp.content ?? []).find(
    (b: any) => b?.type === "tool_use" && b?.name === "emit_summary",
  );
  if (!tu || !tu.input) {
    throw new Error("summarizer: no emit_summary tool_use found in response");
  }
  const i = tu.input as Record<string, any>;
  return {
    sessionId: session.id,
    projectPath: session.projectPath,
    topic: String(i.topic ?? ""),
    percentComplete: Math.max(0, Math.min(100, Number(i.percentComplete) || 0)),
    rationale: String(i.rationale ?? ""),
    lastUserMove: String(i.lastUserMove ?? ""),
    lastAssistantMove: String(i.lastAssistantMove ?? ""),
    closeVerdict: (i.closeVerdict as SessionSummary["closeVerdict"]) ?? "caution",
    closeReason: String(i.closeReason ?? ""),
    resumePrompt: String(i.resumePrompt ?? ""),
    staleness: staleness(session.lastModified),
    gitState: git,
    updatedAt: new Date().toISOString(),
  };
}

export class Summarizer {
  private client: Anthropic;
  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }
  async summarize(session: Session, tail: TailMessage[], git: GitState): Promise<SessionSummary> {
    const userPrompt = buildPromptInput(session, tail, git);
    const resp = await this.client.messages.create({
      model: MODEL,
      max_tokens: 1024,
      system: [
        {
          type: "text",
          text: SYSTEM_PROMPT,
          cache_control: { type: "ephemeral" },
        },
      ],
      tools: [SUMMARY_TOOL as any],
      tool_choice: { type: "tool", name: "emit_summary" },
      messages: [{ role: "user", content: userPrompt }],
    });
    return parseSummaryToolUse(resp as any, session, git);
  }
}
