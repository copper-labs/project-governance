import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, renameSync, existsSync, writeFileSync, symlinkSync, linkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { enrollDesktopProject, desktopOperation, DESKTOP_CAPABILITIES } from "../src/desktop-api-v1.ts";
import { digest } from "../src/core.ts";
import { Store } from "../../harness/src/store/store.ts";
import { defaultDbPath, workContext, withEnrolledWorkContext } from "../../harness/src/store/location.ts";

function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), "desktop-api-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, "project"); mkdirSync(project);
  execFileSync("/usr/bin/git", ["init", "-q", project]);
  const enrollment = enrollDesktopProject("project-one", project);
  const request = (operation: string, params: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    protocol: 1, requestId: "request-one", projectId: enrollment.projectId, worktreeId: enrollment.worktreeId,
    operation, params, ...extra,
  });
  return { root, project, enrollment, request };
}

test("desktop task start/show/checkpoint/resume share canonical store with distinct session identity", async t => {
  const f = fixture(t);
  const response = await desktopOperation(f.enrollment, f.request("task.start", {
    outcome: "Make a scoped change", scope: ["."], acceptance: ["Tests pass"], constraints: [],
  }));
  const start = response.result as { session: string; task: { taskId: string; version: number } };
  assert.match(start.session, /^desktop:/);
  assert.equal(existsSync(join(f.project, ".harness")), false);
  const taskId = start.task.taskId;
  const store = new Store(f.enrollment.database);
  try { assert.equal(store.readTask(taskId)?.outcome, "Make a scoped change"); } finally { store.close(); }
  await desktopOperation(f.enrollment, f.request("task.checkpoint", {
    session: start.session, summary: "Implementation started", next: "Run the focused checks", evidence: [],
  }, { taskId, expectedRevision: start.task.version }));
  const shown = await desktopOperation(f.enrollment, f.request("task.show", { session: start.session }, { taskId }));
  assert.equal((shown.result as { checkpoint: { summary: string } }).checkpoint.summary, "Implementation started");
  const resumed = await desktopOperation(f.enrollment, f.request("task.resume", {}, { taskId }));
  assert.match((resumed.result as { session: string }).session, /^desktop:/);
  assert.ok(DESKTOP_CAPABILITIES.includes("check.start"));
});

test("rejects foreign projects, Cowork sessions, stale revisions and reserved arguments before mutation", async t => {
  const f = fixture(t);
  const started = await desktopOperation(f.enrollment, f.request("task.start", {
    outcome: "Task", scope: ["."], acceptance: [], constraints: [],
  }));
  const result = started.result as { session: string; task: { taskId: string } };
  await assert.rejects(desktopOperation(f.enrollment, f.request("task.show", { session: result.session }, { projectId: "another", taskId: result.task.taskId })), /binding-mismatch/);
  await assert.rejects(desktopOperation(f.enrollment, f.request("task.show", { session: result.session.replace("desktop:", "cowork:") }, { taskId: result.task.taskId })), /request-invalid/);
  await assert.rejects(desktopOperation(f.enrollment, f.request("task.checkpoint", { session: result.session, summary: "Stale", next: "", evidence: [] }, { taskId: result.task.taskId, expectedRevision: 999 })), /version-conflict/);
  await assert.rejects(desktopOperation(f.enrollment, f.request("task.show", { task_id: result.task.taskId })), /reserved/);
});

test("replacing Git administration rejects prior enrollment", async t => {
  const f = fixture(t);
  renameSync(join(f.project, ".git"), join(f.root, "old-git"));
  execFileSync("/usr/bin/git", ["init", "-q", f.project]);
  await assert.rejects(desktopOperation(f.enrollment, f.request("project.bind", {})), /enrollment-changed/);
});

test("desktop enrollment refuses aliases for the store, SQLite sidecars and request directory", async t => {
  const { enrollment, project, root, request } = fixture(t);
  const storeDirectory = dirname(enrollment.database);
  const alternate = join(root, "alternate"); mkdirSync(alternate);
  symlinkSync(alternate, storeDirectory);
  await assert.rejects(desktopOperation(enrollment, request("project.bind", {})), /desktop-store-alias/u);
  unlinkSync(storeDirectory); mkdirSync(storeDirectory);
  for (const path of [enrollment.database, `${enrollment.database}-wal`, `${enrollment.database}-shm`,
    `${enrollment.database}-journal`, join(storeDirectory, "desktop-requests")]) {
    symlinkSync(join(alternate, "still-missing"), path);
    assert.throws(() => enrollDesktopProject(enrollment.projectId, project), /desktop-store-alias/u);
    unlinkSync(path);
  }
  const file = join(project, "writeable-db-alias"); writeFileSync(file, "synthetic");
  linkSync(file, enrollment.database);
  assert.throws(() => enrollDesktopProject(enrollment.projectId, project), /desktop-store-alias/u);
});

test("explicit async context never falls back to a sibling store and is isolated from normal callers", async t => {
  const f = fixture(t), original = workContext(f.project);
  await withEnrolledWorkContext(original, f.enrollment.database, async () => {
    await Promise.resolve();
    assert.equal(defaultDbPath(f.project), f.enrollment.database);
    assert.throws(() => defaultDbPath(f.root), /worktree mismatch/);
  });
  assert.deepEqual(workContext(f.project), original);
});


test("durable desktop dispatch refuses replay after a new handler opens the same project", async t => {
  const { dispatchDesktopRequest, desktopFrames } = await import("../src/desktop-stdio.ts");
  const f = fixture(t), request = f.request("task.start", {
    outcome: "Only one task", scope: ["."], acceptance: [], constraints: [],
  });
  const first = await dispatchDesktopRequest(f.enrollment, request);
  assert.equal(first.status, "succeeded");
  const reenrolled = enrollDesktopProject(f.enrollment.projectId, f.project);
  assert.deepEqual(await dispatchDesktopRequest(reenrolled, request), first);
  await assert.rejects(dispatchDesktopRequest(reenrolled, { ...request, params: { ...request.params, outcome: "Changed" } }), /id-conflict/);
  const bad = { ...request, requestId: "uncertain", operation: "not-implemented" };
  await assert.rejects(dispatchDesktopRequest(reenrolled, bad), /dispatch-unknown/);
  await assert.rejects(dispatchDesktopRequest(reenrolled, bad), /dispatch-unknown/);
  const partial = { ...request, requestId: "partial-intent" };
  const receiptPath = join(dirname(f.enrollment.database), "desktop-requests", digest({ project: f.enrollment.projectId, requestId: partial.requestId }).slice(7) + ".json");
  writeFileSync(receiptPath, '{"version":');
  await assert.rejects(dispatchDesktopRequest(reenrolled, partial), /dispatch-unknown/);
  const frames = [];
  for await (const frame of desktopFrames((async function* () { yield '{"a":'; yield '1}\n{"b":2}\n'; })())) frames.push(frame);
  assert.deepEqual(frames, [{ a: 1 }, { b: 2 }]);
  await assert.rejects(async () => { for await (const unused of desktopFrames((async function* () { yield 'x'.repeat(1024 * 1024 + 1); })())) {} }, /too-large/);
});

test("private desktop instruction operations share a Git common store, reread fresh state and leave no request file", async t => {
  const { dispatchDesktopRequest } = await import("../src/desktop-stdio.ts");
  const f = fixture(t);
  const git = (...args: string[]) => execFileSync("/usr/bin/git", ["-C", f.project, "-c", "core.hooksPath=/dev/null",
    "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgSign=false", ...args]);
  git("commit", "--allow-empty", "-qm", "Initialize");
  const linkedPath = join(f.root, "linked");
  git("worktree", "add", "--detach", "-q", linkedPath);
  const linked = enrollDesktopProject("linked-project", linkedPath), other = fixture(t);
  const read = f.request("instructions.read", {});
  const initial = await dispatchDesktopRequest(f.enrollment, read);
  const instruction = { id: randomUUID(), text: "Only this project should use this text." };
  const save = f.request("instructions.save", { instruction }, { expectedRevision: 0 });
  const saved = await dispatchDesktopRequest(f.enrollment, save);
  assert.equal(saved.status, "succeeded");
  assert.ok(!JSON.stringify(saved).includes(instruction.text));
  const current = await dispatchDesktopRequest(f.enrollment, read);
  assert.notDeepEqual(current.result, initial.result);
  assert.ok(JSON.stringify(current.result).includes(instruction.text));
  assert.deepEqual((await dispatchDesktopRequest(linked, { ...read, projectId: linked.projectId, worktreeId: linked.worktreeId })).result, current.result);
  const distinct = await dispatchDesktopRequest(other.enrollment, other.request("instructions.read", {}));
  assert.equal(distinct.status, "succeeded");
  const unrelated = distinct.result as { repositoryId: string; instructions: unknown[] };
  assert.deepEqual(unrelated.instructions, []);
  assert.notEqual(unrelated.repositoryId, (saved.result as { repositoryId: string }).repositoryId);
  const replay = await dispatchDesktopRequest(f.enrollment, save);
  assert.equal(replay.status, "failed");
  assert.deepEqual(replay.error, { code: "desktop-instruction-conflict", revision: 1, remainingItems: 31,
    remainingBytes: 16 * 1024 - Buffer.byteLength(instruction.text) });
  const badScope = await dispatchDesktopRequest(f.enrollment, { ...save, taskId: "not-a-project-operation" });
  assert.deepEqual(badScope.error, { code: "desktop-instruction-scope" });
  const tooLarge = await dispatchDesktopRequest(f.enrollment, { ...save, params: { instruction: { ...instruction, text: "🧵".repeat(257) } }, expectedRevision: 1 });
  assert.deepEqual(tooLarge.error, { code: "desktop-instruction-size" });
  const malformed = await dispatchDesktopRequest(f.enrollment, { ...save, expectedRevision: 1.5 });
  assert.deepEqual(malformed.error, { code: "desktop-instruction-invalid" });

  // A failed ledger write should remain distinguishable from a verified refusal.
  const db = new DatabaseSync(f.enrollment.database);
  try { db.exec("CREATE TRIGGER fail_removal BEFORE DELETE ON project_instruction BEGIN SELECT RAISE(ABORT, 'synthetic I/O failure'); END"); }
  finally { db.close(); }
  const remove = f.request("instructions.remove", { id: instruction.id }, { expectedRevision: 1 });
  await assert.rejects(dispatchDesktopRequest(f.enrollment, remove), { message: "desktop-dispatch-unknown" });
  assert.deepEqual((await dispatchDesktopRequest(f.enrollment, read)).result, current.result);
  assert.equal(existsSync(join(dirname(f.enrollment.database), "desktop-requests")), false);
  assert.ok(DESKTOP_CAPABILITIES.includes("instructions.replace"));
});
