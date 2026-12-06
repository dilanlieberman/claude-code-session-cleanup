# Claude Code Session Cleanup

Got a pile of terminal tabs open, each running a Claude Code session, and no idea which ones you can close? This shows you.

A local dashboard that reads your recent Claude Code sessions and gives each one a card:

- **What it was about** and roughly **how finished** it is (0-100%)
- **Safe to close / caution / do not close**, with the reason (e.g. uncommitted changes, unpushed commits, work mid-way)
- **The last move** from you and from Claude
- **A resume prompt** to paste into a new session if you close it and want to pick up later
- **Active / idle / stale** (under 2h, 2-24h, over 24h)

Built in two days (11-12 May 2026) to clear up my own pile of open sessions.

## Run it

Needs [Bun](https://bun.sh) and an Anthropic API key.

```bash
git clone https://github.com/dilanlieberman/claude-code-session-cleanup
cd claude-code-session-cleanup && bun install
ANTHROPIC_API_KEY=sk-ant-... bun run start.ts
```

Opens `http://localhost:5173` (auto-opens on macOS). Cards appear within about 30 seconds.

Options: `--port 5174`, `--no-open`, `--max-age-days 14` (default 7).

## How it works

- Reads `~/.claude/projects/**/*.jsonl`, one file per Claude Code session, and keeps the last 100 messages of each.
- Runs `git status` in each session's folder to count uncommitted files and unpushed commits.
- Asks Claude Haiku 4.5 for a structured summary (forced tool call, prompt caching).
- Caches each summary until the session changes, so quiet sessions cost nothing.
- Watches for new activity and updates the page live.

**Privacy:** everything runs on your machine, except the last messages of each session, which go to the Anthropic API to be summarised.

**Cost:** roughly $0.01-0.05 a day at normal use.

## Tests

`bun test` (24 tests).

Built with [Claude Code](https://claude.com/claude-code). MIT licensed.
