import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { desktopGitEnvironment } from "../src/desktop-git-configuration.ts";
import { planDesktopIntegration } from "../src/desktop-integration.ts";

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-integration-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, "target"), source = join(root, "source");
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
  return { target, source, git, tip, commit, base };
}

test("recognizes a committed fast-forward without changing either checkout", t => {
  const f = fixture(t);
  assert.equal(planDesktopIntegration(f.base, f.tip(f.source)).disposition, "already-integrated");
  const task = f.commit(f.source, "task.txt", "task\n");
  writeFileSync(join(f.target, "scratch"), "keep existing build output\n");
  assert.deepEqual(planDesktopIntegration(f.base, task), {
    disposition: "fast-forward", tree: f.git(f.source, "rev-parse", "HEAD^{tree}"), target: f.base, source: task,
  });
  assert.deepEqual(f.tip(f.target), f.base);
  assert.deepEqual(f.tip(f.source), task);
  assert.equal(readFileSync(join(f.target, "scratch"), "utf8"), "keep existing build output\n");
  assert.equal(f.git(f.target, "status", "--short"), "");
});

test("uses the current destination, and compares a clean divergence without staging the result", t => {
  const f = fixture(t), task = f.commit(f.source, "task.txt", "task\n"), destination = f.commit(f.target, "main.txt", "main\n");
  assert.throws(() => planDesktopIntegration(f.base, task), /desktop-integration-target-changed/u);
  const result = planDesktopIntegration(destination, task);
  assert.equal(result.disposition, "merge");
  if (result.disposition !== "merge") throw new Error("Missing merged tree");
  assert.equal(f.git(f.target, "show", `${result.tree}:main.txt`), "main");
  assert.equal(f.git(f.target, "show", `${result.tree}:task.txt`), "task");
  for (const tip of [destination, task]) {
    assert.deepEqual(f.tip(tip.root), tip);
    assert.equal(f.git(tip.root, "status", "--short"), "");
  }
});

test("reports a conflict without leaving merge state or dropping either edit", t => {
  const f = fixture(t), task = f.commit(f.source, "shared.txt", "source\n"), destination = f.commit(f.target, "shared.txt", "target\n");
  assert.deepEqual(planDesktopIntegration(destination, task), {
    disposition: "conflict", paths: ["shared.txt"], pathCount: 1, target: destination, source: task,
  });
  for (const [tip, content] of [[destination, "target\n"], [task, "source\n"]] as const) {
    assert.deepEqual(f.tip(tip.root), tip);
    assert.equal(f.git(tip.root, "status", "--short"), "");
    assert.equal(readFileSync(join(tip.root, "shared.txt"), "utf8"), content);
  }
});

test("refuses moved tips, hidden tracked edits and unfinished source work", t => {
  const f = fixture(t), old = f.tip(f.source), task = f.commit(f.source, "task.txt", "task\n");
  assert.throws(() => planDesktopIntegration(f.base, old), /desktop-integration-source-changed/u);
  writeFileSync(join(f.source, "task.txt"), "unfinished\n");
  assert.throws(() => planDesktopIntegration(f.base, task), /desktop-integration-source-dirty/u);
  f.git(f.source, "restore", "--", "task.txt");
  f.git(f.target, "update-index", "--assume-unchanged", "shared.txt");
  writeFileSync(join(f.target, "shared.txt"), "hidden edit\n");
  assert.equal(f.git(f.target, "status", "--short"), "");
  assert.throws(() => planDesktopIntegration(f.base, task), /desktop-integration-target-dirty/u);
  assert.equal(readFileSync(join(f.target, "shared.txt"), "utf8"), "hidden edit\n");
});

test("refuses a foreign repository and a locked or duplicate worktree", t => {
  const f = fixture(t), other = fixture(t), source = f.tip(f.source);
  assert.throws(() => planDesktopIntegration(f.base, other.tip(other.source)), /desktop-integration-repository-mismatch/u);
  f.git(f.target, "worktree", "lock", f.source);
  assert.throws(() => planDesktopIntegration(f.base, source), /desktop-integration-source-unavailable/u);
  f.git(f.target, "worktree", "unlock", f.source);
  f.git(f.target, "worktree", "add", "--force", join(f.target, "..", "duplicate"), "task");
  assert.throws(() => planDesktopIntegration(f.base, source), /desktop-integration-source-unavailable/u);
});
