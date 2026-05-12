import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gitStatus } from "../git.ts";

async function makeRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "warp-tabs-git-"));
  await Bun.$`git init -q -b main`.cwd(dir).quiet();
  await Bun.$`git config user.email t@t.com`.cwd(dir).quiet();
  await Bun.$`git config user.name t`.cwd(dir).quiet();
  await writeFile(join(dir, "a.txt"), "hi");
  await Bun.$`git add . && git commit -q -m init`.cwd(dir).quiet();
  return dir;
}

describe("gitStatus", () => {
  test("returns isRepo:false for a non-repo directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "warp-tabs-noregit-"));
    const out = await gitStatus(dir);
    expect(out.isRepo).toBe(false);
    await rm(dir, { recursive: true });
  });

  test("returns isRepo:false when path does not exist", async () => {
    const out = await gitStatus("/no/such/path/xyz");
    expect(out.isRepo).toBe(false);
  });

  test("reports clean repo with branch", async () => {
    const dir = await makeRepo();
    const out = await gitStatus(dir);
    expect(out.isRepo).toBe(true);
    expect(out.branch).toBe("main");
    expect(out.uncommittedFiles).toBe(0);
    expect(out.unpushedCommits).toBe(0); // no upstream → 0 by convention
    await rm(dir, { recursive: true });
  });

  test("counts uncommitted files", async () => {
    const dir = await makeRepo();
    await writeFile(join(dir, "b.txt"), "new");
    await writeFile(join(dir, "a.txt"), "modified");
    const out = await gitStatus(dir);
    expect(out.uncommittedFiles).toBe(2);
    await rm(dir, { recursive: true });
  });
});
