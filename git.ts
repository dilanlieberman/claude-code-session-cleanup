import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitState } from "./types.ts";

const execFileP = promisify(execFile);

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileP("git", ["-C", cwd, ...args], {
    timeout: 3000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

// Probe the git state of a project path.
// Never throws — failures collapse to { isRepo: false }.
export async function gitStatus(projectPath: string): Promise<GitState> {
  try {
    await runGit(projectPath, ["rev-parse", "--is-inside-work-tree"]);
  } catch {
    return { isRepo: false };
  }

  let branch = "";
  try {
    branch = (await runGit(projectPath, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  } catch {
    branch = "";
  }

  let uncommittedFiles = 0;
  try {
    const out = await runGit(projectPath, ["status", "--porcelain"]);
    uncommittedFiles = out.split("\n").filter((l) => l.trim().length > 0).length;
  } catch {
    uncommittedFiles = 0;
  }

  let unpushedCommits = 0;
  try {
    const out = await runGit(projectPath, ["rev-list", "--count", "@{u}..HEAD"]);
    unpushedCommits = parseInt(out.trim(), 10) || 0;
  } catch {
    // No upstream tracked — leave at 0.
    unpushedCommits = 0;
  }

  return {
    isRepo: true,
    branch: branch || undefined,
    uncommittedFiles,
    unpushedCommits,
  };
}
