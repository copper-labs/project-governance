import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { coworkTaskStart, coworkTaskResume, assertRetiredDesktopTask, forkReopenedDesktopTask } from "../src/cowork-tasks.ts";
import { Store } from "../../harness/src/store/store.ts";
import { defaultDbPath, withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { withCoworkBinding } from "../src/cowork-binding.ts";
import { managedCommandEffect } from "../src/runtime-invocation.ts";

test("Cowork effects reject unknown operations and extra argv", () => {
  assert.equal(managedCommandEffect("cowork", ["file-read"]), "read");
  assert.equal(managedCommandEffect("cowork", ["file-apply"]), "write");
  assert.equal(managedCommandEffect("cowork", ["shell"]), null);
  assert.equal(managedCommandEffect("cowork", ["file-read", "--extra"]), null);
});
test("task continuation preserves its handle and rejects stale mutation or unrelated workspace", t => {
  const root = mkdtempSync(join(tmpdir(), "cowork-task-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  const started = coworkTaskStart(root, { outcome: "Update source", scope: ["src/a.ts"], acceptance: ["Checks pass"], constraints: [] });
  const binding = { session: started.session, task_id: started.task.taskId, expected_version: 1 };
  const resumed = coworkTaskResume(root, binding);
  assert.equal(resumed.session, started.session);
  assert.equal(resumed.workspace.withinTaskScope, true);
  assert.equal(resumed.workspace.next, null);
  withCoworkBinding(root, binding, true, ({ assertPaths }) => {
    assertPaths(["src/a.ts"]);
    assert.throws(() => assertPaths(["other.ts"]), /outside-task/u);
  });
  assert.throws(() => withCoworkBinding(root, { ...binding, expected_version: 2 }, true, () => {}), /version-conflict/u);
  assert.throws(() => withCoworkBinding(root, { ...binding, session: "cowork:00000000-0000-0000-0000-000000000000" }, false, () => {}), /binding-mismatch/u);
});

test("checkpoint rejects run IDs without recording and accepts a summary of retained runs", async t => {
  const { coworkCheckpoint } = await import("../src/cowork-command.ts");
  const root = mkdtempSync(join(tmpdir(), "cowork-checkpoint-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  const started = coworkTaskStart(root, { outcome: "Update guide", scope: ["docs/example.md"], acceptance: ["Checks pass"], constraints: [] });
  const binding = { session: started.session, task_id: started.task.taskId, expected_version: 1 };
  assert.throws(() => coworkCheckpoint(root, binding, { summary: "Checked", next: "Commit", evidence: ["not-an-evidence-id"] }), /evidence-id-required/u);
  withCoworkBinding(root, binding, false, ({ store }) => assert.equal(store.latestCheckpoint(binding.task_id), null));
  const result = coworkCheckpoint(root, binding, { summary: "Retained check run inspected", next: "Commit", evidence: [] });
  assert.equal(result.ok, true);
  assert.equal(result.checkpoint.taskId, binding.task_id);
});

test("reopening at the same path forks exactly one task from the retired terminal revision", t => {
  const root = mkdtempSync(join(tmpdir(), "desktop-reopen-task-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  const operation = randomUUID(), prior = { worktree: realpathSync(root), branch: `ply/${randomUUID()}`, locator: "fs:prior-checkout" };
  const next = { ...prior, branch: `ply/${operation}`, locator: "fs:reopened-checkout" };
  const database = defaultDbPath(root), previousRef = `refs/heads/${prior.branch}`;
  const started = withEnrolledWorkContext(prior, database, () => coworkTaskStart(prior.worktree,
    { outcome: "Update guide", scope: ["docs/guide.md"], acceptance: ["Checks pass"], constraints: ["Preserve drafts"] }, "desktop"));
  const previous = { taskId: started.task.taskId, session: started.session, version: 1 };
  const fork = () => forkReopenedDesktopTask(next, database, previousRef, operation, previous);
  const preflight = () => assertRetiredDesktopTask(database, next.worktree, previousRef, operation, previous);
  assert.throws(fork, /retired-task-binding-changed/u);
  assert.throws(preflight, /retired-task-binding-changed/u);
  const store = new Store(database);
  try {
    const closed = store.reviseTask(previous.taskId, [], { status: "accepted", authorityRef: "fixture/acceptance" });
    assert.throws(fork, /retired-task-binding-changed/u);
    previous.version = closed.version;
    const repaired = store.workspace("fs:observed-repaired-checkout", prior.worktree);
    store.bind(previous.taskId, previous.session, repaired, prior.worktree);
    preflight();
    assert.throws(() => forkReopenedDesktopTask(next, database, previousRef, operation, { ...previous, session: `desktop:${randomUUID()}` }),
      /retired-task-binding-changed/u);
    const success = fork();
    assert.deepEqual(fork(), success);
    assert.deepEqual(store.readTask(previous.taskId), closed);
    const child = store.readTask(success.taskId)!;
    assert.equal(child.status, "open");
    assert.equal(child.branch, next.branch);
    assert.equal(child.parentTask, previous.taskId);
    assert.equal(child.parentVersion, closed.version);
    assert.deepEqual(child.items.map(({ kind, body }) => ({ kind, body })), closed.items.map(({ kind, body }) => ({ kind, body })));
    withEnrolledWorkContext(next, database, () => withCoworkBinding(next.worktree,
      { session: success.session, task_id: success.taskId, expected_version: success.version }, true, ({ assertPaths }) => {
        assertPaths(["docs/guide.md"]);
        assert.throws(() => assertPaths(["elsewhere.md"]), /outside-task/u);
      }));
    assert.throws(() => forkReopenedDesktopTask({ ...next, locator: "fs:substituted-checkout" }, database, previousRef, operation, previous),
      /reopened-task-binding-changed/u);
  } finally { store.close(); }
});
