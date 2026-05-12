import { describe, expect, test } from "bun:test";
import { startServer } from "../server.ts";
import type { SessionSummary } from "../types.ts";

const fakeSummary: SessionSummary = {
  sessionId: "s1",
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
  updatedAt: new Date().toISOString(),
};

describe("server", () => {
  test("GET /api/sessions returns the current snapshot", async () => {
    const srv = await startServer({ port: 0 });
    srv.publishUpdate(fakeSummary);
    const url = `http://localhost:${srv.port}/api/sessions`;
    const resp = await fetch(url);
    const data = (await resp.json()) as SessionSummary[];
    expect(data.length).toBe(1);
    expect(data[0]?.sessionId).toBe("s1");
    await srv.stop();
  });

  test("GET /events streams SSE events on publishUpdate", async () => {
    const srv = await startServer({ port: 0 });
    const url = `http://localhost:${srv.port}/events`;
    const respPromise = fetch(url);
    const resp = await respPromise;
    expect(resp.headers.get("content-type")).toContain("text/event-stream");

    // Publish after the connection is established, then read one event.
    setTimeout(() => srv.publishUpdate(fakeSummary), 50);

    const reader = resp.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    const start = Date.now();
    while (Date.now() - start < 2000) {
      const { value, done } = await reader.read();
      if (done) break;
      received += decoder.decode(value);
      if (received.includes("session-update")) break;
    }
    expect(received).toContain("session-update");
    expect(received).toContain('"sessionId":"s1"');
    await reader.cancel();
    await srv.stop();
  });

  test("GET / returns the dashboard HTML", async () => {
    const srv = await startServer({ port: 0 });
    const resp = await fetch(`http://localhost:${srv.port}/`);
    expect(resp.status).toBe(200);
    const html = await resp.text();
    expect(html).toContain("<html");
    await srv.stop();
  });
});
