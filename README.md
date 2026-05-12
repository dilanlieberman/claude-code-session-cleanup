# warp-tabs

Local browser dashboard that summarizes recent Claude Code sessions and tells you which terminal tabs are safe to close.

## Setup

1. Install Bun: `curl -fsSL https://bun.sh/install | bash`
2. `cd tools/warp-tabs && bun install`
3. Export `ANTHROPIC_API_KEY` in your shell.

## Run

```bash
ANTHROPIC_API_KEY=sk-ant-... bun run start.ts
```

Opens `http://localhost:5173` automatically. Cards appear within ~30s of startup.

Flags:

- `--port 5174` — change port
- `--no-open` — don't auto-open browser
- `--max-age-days 14` — change session age cutoff (default 7)

## How it decides

- Reads `~/.claude/projects/**/*.jsonl` (one file per Claude Code session)
- Tail-reads the last 100 user/assistant messages of each
- Runs `git status` on each session's working directory
- Asks Haiku 4.5 (with prompt cache) to produce a structured summary
- Caches per-session at `.cache/summaries.json`, keyed by last message timestamp — won't re-summarize what hasn't changed
- Watches the projects dir for changes and pushes live updates via SSE

## Costs

~$0.01–0.05/day at typical activity. Cache + skip-unchanged keeps this near zero on quiet days.

## Tests

`bun test` runs the full suite.
