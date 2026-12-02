import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../harness/src/store/store.ts";
import { withEnrolledWorkContext, workContext } from "../../harness/src/store/location.ts";
import { coworkTaskStart } from "../src/cowork-tasks.ts";
import { amendDesktopTask } from "../src/desktop-task-amendment.ts";
import { desktopFollowupCommand } from "../src/desktop-task-followup.ts";
import type { DesktopEnrollment } from "../src/desktop-api-v1.ts";

test("steering/informal-followup-inbox", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "followup-inbox-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, "project"), database = join(root, "work.db");
  mkdirSync(workspace);
  const context = workContext(workspace);
  const binding = { database, context, applicationRegistry: join(root, "app.db") } as DesktopEnrollment;
  const create = (outcome: string) => withEnrolledWorkContext(context, database,
    () => coworkTaskStart(workspace, { outcome, scope: ["."], acceptance: [], constraints: [] }, "desktop"));
  const { task, session } = create("Replay queued edits once and preserve ordering.");
  const other = create("Write a separate feature.");
  const input = (params: Record<string, unknown>, revision?: number) => ({ params: { session, ...params },
    taskId: task.taskId, ...(revision === undefined ? {} : { expectedRevision: revision }) });
  const attachmentReceipt = `sha256:${"b".repeat(64)}`;
  const submit = (text: string, id: string, receipt?: string) => desktopFollowupCommand(binding, "task.followup.capture",
    input({ text, ...(receipt === undefined ? {} : { attachmentReceipt: receipt }) }, task.version), id);
  const read = () => desktopFollowupCommand(binding, "task.followup.read", input({}), "read");
  const first = submit("actually only after reconnect", "save-first", attachmentReceipt);
  const second = submit("and that order thing too", "save-second");
  assert.ok("revision" in first && "revision" in second);
  assert.equal(first.attachmentReceipt, attachmentReceipt);
  assert.deepEqual(submit(first.text, "save-first", attachmentReceipt), first);
  assert.throws(() => submit(first.text, "save-first"), /desktop-request-id-conflict/);
  assert.throws(() => submit(second.text, "save-first", attachmentReceipt), /desktop-request-id-conflict/);
  assert.throws(() => submit(first.text, "invalid-image", "../outside.png"), /desktop-followup-invalid/);
  assert.deepEqual(read(), { drafts: [first, second] });
  const initial = new Store(database, { readOnly: true });
  try { assert.equal(initial.readTask(task.taskId)?.version, task.version); } finally { initial.close(); }
  assert.throws(() => desktopFollowupCommand(binding, "task.followup.read",
    { taskId: task.taskId, params: { session: other.session } }, "cross-task"), /desktop-task-binding-changed/);

  const amend = input({ followup: first.id, change: { kind: "add", text: "Replay saved edits after reconnect." } }, task.version);
  const revised = amendDesktopTask(context, database, amend, "approve-first");
  assert.equal(revised.revision, task.version + 1);
  assert.deepEqual(read(), { drafts: [second] });
  assert.deepEqual(amendDesktopTask(context, database, amend, "approve-first"), revised);
  assert.deepEqual(submit(first.text, "save-first", attachmentReceipt), first, "Lost acknowledgement observes the original draft after resolution");
  assert.throws(() => submit("new and unbound", "new-after-change"), /desktop-task-revision-changed/);
  const undo = input({ change: { kind: "undo", amendment: revised.id } }, revised.revision);
  const undone = amendDesktopTask(context, database, undo, "undo-first");
  assert.deepEqual(read(), { drafts: [first, second] }, "Undo restores the exact draft in arrival order");
  assert.deepEqual(amendDesktopTask(context, database, undo, "undo-first"), undone);
  const corrected = amendDesktopTask(context, database, input(amend.params, undone.revision), "approve-first-again");
  assert.deepEqual(read(), { drafts: [second] });
  const dismiss = () => desktopFollowupCommand(binding, "task.followup.dismiss", input({ id: second.id }, corrected.revision), "dismiss");
  assert.deepEqual(dismiss(), { id: second.id });
  assert.deepEqual(dismiss(), { id: second.id });
  assert.deepEqual(read(), { drafts: [] });
  const savedRemoval = desktopFollowupCommand(binding, "task.followup.capture",
    input({ text: "actually drop that bit" }, corrected.revision), "save-removal");
  assert.ok("revision" in savedRemoval);
  const remove = input({ followup: savedRemoval.id, change: { kind: "remove", criterion: corrected.criterion } }, corrected.revision);
  const foreign = desktopFollowupCommand(binding, "task.followup.capture", {
    taskId: other.task.taskId, expectedRevision: other.task.version,
    params: { session: other.session, text: "drop the other task's requirement" },
  }, "save-foreign");
  assert.ok("revision" in foreign);
  for (const followup of [foreign.id, first.id]) {
    assert.throws(() => amendDesktopTask(context, database, input({ ...remove.params, followup }, corrected.revision),
      "refuse-removal-" + followup), /desktop-followup-already-resolved/);
  }
  assert.throws(() => amendDesktopTask(context, database, input({ followup: savedRemoval.id,
    change: { kind: "undo", amendment: corrected.id } }, corrected.revision), "refuse-undo-with-followup"), /desktop-amendment-invalid/);
  assert.deepEqual(read(), { drafts: [savedRemoval] });
  const removed = amendDesktopTask(context, database, remove, "remove-reviewed-requirement");
  assert.equal(removed.revision, corrected.revision + 1);
  assert.deepEqual(amendDesktopTask(context, database, remove, "remove-reviewed-requirement"), removed);
  assert.deepEqual(read(), { drafts: [] });
  const reopened = new Store(database, { readOnly: true });
  try {
    const current = reopened.readTask(task.taskId)!;
    assert.equal(current.version, removed.revision);
    assert.deepEqual(current.items.filter(item => item.kind === "acceptance" && !item.revoked), []);
  } finally { reopened.close(); }
  const undoneRemoval = amendDesktopTask(context, database, input({ change: { kind: "undo", amendment: removed.id } },
    removed.revision), "undo-reviewed-removal");
  assert.equal(undoneRemoval.revision, removed.revision + 1);
  assert.deepEqual(amendDesktopTask(context, database, remove, "remove-reviewed-requirement"), removed);
  assert.deepEqual(read(), { drafts: [savedRemoval] });
  const restored = new Store(database, { readOnly: true });
  try {
    assert.equal(restored.readTask(task.taskId)?.version, undoneRemoval.revision);
    assert.deepEqual(restored.readTask(task.taskId)?.items.filter(item => item.kind === "acceptance" && !item.revoked)
      .map(item => item.body), ["Replay saved edits after reconnect."]);
  } finally { restored.close(); }
});
