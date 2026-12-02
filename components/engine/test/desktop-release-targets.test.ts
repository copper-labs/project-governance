import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Store } from "../../harness/src/store/store.ts";
import { desktopReleaseInputIdentity, desktopReleaseTargetEvidence } from "../src/desktop-release-targets.ts";
import { desktopGitEnvironment } from "../src/desktop-git-configuration.ts";
import type { DesktopEnrollment } from "../src/desktop-api-v1.ts";
import type { WorkflowStore } from "../src/workflow-store.ts";
import { digest } from "../src/core.ts";

function repo(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "governance-release-reuse-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("/usr/bin/git", args, {
    cwd: root, env: desktopGitEnvironment({}), encoding: "utf8",
  }).trim();
  const write = (path: string, value: string) => writeFileSync(join(root, path), value);
  git("init", "--quiet");
  mkdirSync(join(root, "docs"));
  write("docs/notes.md", "Original note\n");
  write("docs/another.md", "Separate note\n");
  write("main.mjs", "export const mode = 1;\n");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@invalid.example", "-c", "core.hooksPath=/dev/null",
    "-c", "commit.gpgsign=false", "commit", "-qm", "Baseline");
  return { root, git, write, head: git("rev-parse", "HEAD") };
}

test("workflow reuse ignores only existing independent documentation content", t => {
  const { root, git, write, head } = repo(t);
  const current = (paths = ["docs/notes.md"]) => desktopReleaseInputIdentity(root, { head, tree: git("write-tree") }, paths);
  write("main.mjs", "export const mode = 2;\n");
  git("add", "main.mjs");
  const original = current();
  write("docs/notes.md", "Revised note\n");
  git("add", "docs/notes.md");
  assert.equal(current(), original);
  assert.notEqual(current([]), original);
  git("update-index", "--chmod=+x", "docs/notes.md");
  assert.notEqual(current(), original);
  git("update-index", "--chmod=-x", "docs/notes.md");
  rmSync(join(root, "docs/notes.md"));
  git("add", "-A");
  assert.notEqual(current(), original);
  write("docs/notes.md", "Revised note\n");
  write("docs/new.md", "An approved path cannot hide a new file\n");
  git("add", "-A");
  assert.notEqual(current(["docs/notes.md", "docs/new.md"]), original);
  rmSync(join(root, "docs/new.md"));
  renameSync(join(root, "docs/notes.md"), join(root, "docs/notes-moved.md"));
  git("add", "-A");
  assert.notEqual(current(), original);
  renameSync(join(root, "docs/notes-moved.md"), join(root, "docs/notes.md"));
  write("docs/another.md", "Changed unlisted note\n");
  git("add", "-A");
  assert.notEqual(current(), original);
  write("docs/another.md", "Separate note\n");
  write("main.mjs", "export const mode = 3;\n");
  git("add", "-A");
  assert.notEqual(current(), original);
});

test("a newer equivalent attempt without reuse eligibility blocks an older qualified candidate", t => {
  const { root, git, write, head } = repo(t);
  const documents = ["docs/notes.md"];
  const database = join(root, ".git", "harness.db");
  const store = new Store(database);
  try {
    const { taskId: task } = store.createTask("Package the fixture", []);
    const enrollment = { context: { worktree: root }, projectId: "fixture-project", worktreeId: "fixture-worktree", database } as DesktopEnrollment;
    const target = { id: "product", kind: "build-file", item: "Package.I", workflow: "package", stage: "build", name: "artifact.zip" } as const;
    const identity = { task, head, revision: 1, plan: digest("plan"), runtime: digest("runtime") };
    const add = (tree: string, operation: string, reuse?: { documents: string[]; inputs: string }, override = {}) =>
      store.appendEvent(task, "release-target-intent", { ...identity, revision: "1", tree, operation, requirement: target.id,
        project: enrollment.projectId, worktree: enrollment.worktreeId, ...override, ...(reuse ? { reuse } : {}) },
      digest({ kind: "release-target-intent", operation, requirement: target.id }));
    const update = (path: string, value: string) => { write(path, value); git("add", path); return git("write-tree"); };
    const first = update("main.mjs", "export const mode = 2;\n");
    const inputs = desktopReleaseInputIdentity(root, { head, tree: first }, documents);
    add(first, "original", { documents, inputs });
    const newer = update("docs/notes.md", "Edited note\n");
    const current = update("docs/notes.md", "Edited again\n");
    const lookedUp: string[] = [];
    const workflows = { readByOperation(operation: string) { lookedUp.push(operation); } } as unknown as WorkflowStore;
    const preview = (tree: string) =>
      assert.throws(() => desktopReleaseTargetEvidence(enrollment, store, workflows, [target], { ...identity, tree }, documents),
        /desktop-release-artifact-required/u);
    preview(current);
    assert.deepEqual(lookedUp.splice(0), ["original"]);
    add(newer, "newer-exact-only");
    preview(current);
    assert.deepEqual(lookedUp.splice(0), []);
    preview(newer);
    assert.deepEqual(lookedUp.splice(0), ["newer-exact-only"]);
    add(current, "current-exact");
    add(current, "other-revision", undefined, { revision: "2" });
    add(current, "other-runtime", undefined, { runtime: digest("other-runtime") });
    add(current, "other-plan", undefined, { plan: digest("other-plan") });
    preview(current);
    assert.deepEqual(lookedUp.splice(0), ["current-exact"]);
    const changed = update("main.mjs", "export const mode = 3;\n");
    preview(changed);
    assert.deepEqual(lookedUp, []);
    add(newer, "newer-reuse-failed", { documents, inputs });
    preview(current);
    assert.deepEqual(lookedUp.splice(0), ["newer-reuse-failed"]);
    add(changed, "inconsistent-input-digest", { documents, inputs });
    preview(current);
    assert.deepEqual(lookedUp, []);
  } finally { store.close(); }
});
