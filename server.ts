import { join } from "node:path";
import { readFile } from "node:fs/promises";
import type { SessionSummary, ServerEvent } from "./types.ts";

export interface StartServerOptions {
  port?: number;
}

export interface ServerHandle {
  port: number;
  publishUpdate(summary: SessionSummary): void;
  publishRemoval(sessionId: string): void;
  stop(): Promise<void>;
}

const PUBLIC_DIR = join(import.meta.dir, "public");

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
};

export async function startServer(opts: StartServerOptions = {}): Promise<ServerHandle> {
  const summaries = new Map<string, SessionSummary>();
  const subscribers = new Set<(ev: ServerEvent) => void>();

  const broadcast = (ev: ServerEvent) => {
    for (const sub of subscribers) {
      try {
        sub(ev);
      } catch {
        // subscriber's stream is dead; ignore
      }
    }
  };

  const handler = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);

    if (url.pathname === "/api/sessions" && req.method === "GET") {
      return Response.json(Array.from(summaries.values()));
    }

    if (url.pathname === "/events" && req.method === "GET") {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          // Send initial comment so Bun flushes headers and the client's fetch() resolves.
          controller.enqueue(encoder.encode(": connected\n\n"));
          const send = (ev: ServerEvent) => {
            controller.enqueue(encoder.encode(`event: ${ev.type}\ndata: ${JSON.stringify(ev.payload)}\n\n`));
          };
          // Replay snapshot so a new client gets caught up immediately.
          for (const s of summaries.values()) {
            send({ type: "session-update", payload: s });
          }
          subscribers.add(send);
          // Heartbeat every 15s so proxies don't kill the stream.
          // On client disconnect, enqueue throws; we clear the interval and drop the subscriber.
          const heartbeat = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(": ping\n\n"));
            } catch {
              clearInterval(heartbeat);
              subscribers.delete(send);
            }
          }, 15_000);
        },
      });
      return new Response(stream, {
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      });
    }

    // Static files: /, /app.js, /style.css
    let filePath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
    if (filePath.includes("..")) return new Response("forbidden", { status: 403 });
    const ext = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
    const contentType = STATIC_TYPES[ext];
    if (!contentType) return new Response("not found", { status: 404 });
    try {
      const body = await readFile(join(PUBLIC_DIR, filePath));
      return new Response(body, { headers: { "content-type": contentType } });
    } catch {
      return new Response("not found", { status: 404 });
    }
  };

  const server = Bun.serve({
    port: opts.port ?? 5173,
    idleTimeout: 0, // SSE connections must not be killed by idle timeout
    fetch: handler,
  });

  return {
    port: server.port,
    publishUpdate(summary) {
      summaries.set(summary.sessionId, summary);
      broadcast({ type: "session-update", payload: summary });
    },
    publishRemoval(sessionId) {
      summaries.delete(sessionId);
      broadcast({ type: "session-removed", payload: { sessionId } });
    },
    async stop() {
      server.stop(true);
    },
  };
}
