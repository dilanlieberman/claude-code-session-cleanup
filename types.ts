// Discovered Claude session metadata.
export interface Session {
  id: string;                  // UUID derived from jsonl filename
  jsonlPath: string;           // absolute path
  projectPath: string;         // cwd from latest message, fallback to decoded dirname
  lastModified: Date;
  sizeBytes: number;
}

// Single relevant message extracted from a JSONL tail.
export interface TailMessage {
  type: "user" | "assistant";
  role: "user" | "assistant";
  text: string;                // flattened text content (no tool_use, no thinking)
  timestamp: string;           // ISO from JSONL
}

// Output of `git.ts`.
export interface GitState {
  isRepo: boolean;
  branch?: string;
  uncommittedFiles?: number;
  unpushedCommits?: number;
}

// Final user-facing summary, one per session card.
export interface SessionSummary {
  sessionId: string;
  projectPath: string;
  topic: string;
  percentComplete: number;     // 0-100
  rationale: string;
  lastUserMove: string;
  lastAssistantMove: string;
  closeVerdict: "safe" | "caution" | "do-not-close";
  closeReason: string;
  resumePrompt: string;
  staleness: "active" | "idle" | "stale"; // <2h / 2-24h / >24h
  gitState: GitState;
  updatedAt: string;           // ISO
}

// Cache entry — keyed by sessionId, invalidated when lastMessageTimestamp changes.
export interface CacheEntry {
  lastMessageTimestamp: string;
  summary: SessionSummary;
  storedAt: string;            // ISO
}

// SSE event shape.
export interface SessionUpdateEvent {
  type: "session-update";
  payload: SessionSummary;
}

export interface SessionRemovedEvent {
  type: "session-removed";
  payload: { sessionId: string };
}

export type ServerEvent = SessionUpdateEvent | SessionRemovedEvent;
