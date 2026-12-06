import { join } from "node:path";
import { homedir } from "node:os";
import { startServer } from "./server.ts";
import { Watcher } from "./watcher.ts";
import { Summarizer } from "./summarizer.ts";

interface CliArgs {
  port: number;
  noOpen: boolean;
  maxAgeDays: number;
}

function parseArgs(argv: string[]): CliArgs {
  let port = 5173;
  let noOpen = false;
  let maxAgeDays = 7;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") {
      port = parseInt(argv[++i] ?? "", 10) || 5173;
    } else if (a === "--no-open") {
      noOpen = true;
    } else if (a === "--max-age-days") {
      maxAgeDays = parseInt(argv[++i] ?? "", 10) || 7;
    }
  }
  return { port, noOpen, maxAgeDays };
}

async function openInBrowser(url: string): Promise<void> {
  // macOS only — `open` ships in Darwin.
  if (process.platform !== "darwin") return;
  await Bun.$`open ${url}`.quiet();
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const projectsRoot = join(homedir(), ".claude", "projects");
  const cacheDir = join(import.meta.dir, ".cache");
  const apiKey = process.env.ANTHROPIC_API_KEY;

  const server = await startServer({ port: args.port });

  if (!apiKey) {
    console.warn("[session-cleanup] ANTHROPIC_API_KEY not set — summaries disabled.");
  }

  const summarizer = apiKey
    ? new Summarizer(apiKey)
    : {
        async summarize(session: any, _tail: any, git: any) {
          return {
            sessionId: session.id,
            projectPath: session.projectPath,
            topic: "(no API key)",
            percentComplete: 0,
            rationale: "set ANTHROPIC_API_KEY",
            lastUserMove: "",
            lastAssistantMove: "",
            closeVerdict: "caution" as const,
            closeReason: "API key missing — summary disabled",
            resumePrompt: `Project: ${session.projectPath}`,
            staleness: "active" as const,
            gitState: git,
            updatedAt: new Date().toISOString(),
          };
        },
      };

  const watcher = await Watcher.start({
    projectsRoot,
    cacheDir,
    maxAgeDays: args.maxAgeDays,
    summarizer,
    onUpdate: (s) => server.publishUpdate(s),
  });

  const url = `http://localhost:${server.port}`;
  console.log(`[session-cleanup] running at ${url}`);
  if (!args.noOpen) await openInBrowser(url);

  const shutdown = async () => {
    console.log("[session-cleanup] shutting down…");
    await watcher.stop();
    await server.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
