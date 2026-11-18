/** Create an isolated Git branch pair for desktop integration and worktree retirement tests. */
import type { TestContext } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopGitEnvironment } from "../../src/desktop-git-configuration.ts";

export function desktopWorktreeFixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-integration-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, "target"), source = join(root, "source");
  const evidenceState = join(root, "state");
  mkdirSync(evidenceState, { mode: 0o700 });
  const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", args,
    { cwd, env: desktopGitEnvironment({}), encoding: "utf8", stdio: "pipe" }).trim();
  const tip = (cwd: string) => ({ root: cwd, ref: git(cwd, "symbolic-ref", "HEAD"), commit: git(cwd, "rev-parse", "HEAD") });
  const commit = (cwd: string, file: string, content: string) => {
    writeFileSync(join(cwd, file), content);
    git(cwd, "add", "--", file);
    git(cwd, "commit", "-qm", `Edit ${file}`);
    return tip(cwd);
  };
  git(root, "init", "-qb", "main", target);
  git(target, "config", "user.name", "Fixture");
  git(target, "config", "user.email", "fixture@example.invalid");
  commit(target, ".gitignore", "scratch\n");
  const base = commit(target, "shared.txt", "base\n");
  git(target, "worktree", "add", "-qb", "task", source);
  return { target, source, git, tip, commit, base, evidenceState };
}
