import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../harness/src/store/store.ts";
import { workContext, withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { coworkTaskStart } from "../src/cowork-tasks.ts";
import { approvedDesktopPlan, desktopTaskPlan } from "../src/desktop-task-plan.ts";
import { amendDesktopTask } from "../src/desktop-task-amendment.ts";
import { template, path as planPath } from "./fixtures/plan-progress.ts";

test("steering/operator-amendment", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "task-amendment-"))), workspace = join(root, "project");
  const database = join(root, "task.db");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(workspace, "docs/exec-plans/active"), { recursive: true });
  writeFileSync(join(workspace, planPath), template());
  const context = workContext(workspace);
  const start = withEnrolledWorkContext(context, database, () => coworkTaskStart(workspace, {
    outcome: "Replay queued edits after a reconnect", scope: ["."], constraints: [], acceptance: ["Apply every distinct edit exactly once"],
  }, "desktop"));
  const { session } = start, { taskId } = start.task;
  const approve = (version: number, requestId: string) => {
    const { plan } = desktopTaskPlan(context, database, "task.plan.inspect", { params: { path: planPath, batch: "B1" } });
    const approved = desktopTaskPlan(context, database, "task.plan.approve", { requestId, taskId, expectedRevision: version, params: { session, plan } });
    assert.ok("task" in approved);
    return approved;
  };
  const approved = approve(start.task.version, "inspect");
  assert.ok(approved.task);
  const store = new Store(database);
  try {
    const controller = new DispatchController(store), deadline = Date.now() + 60000;
    controller.initialize(taskId, 3, deadline);
    const version = approved.task.version;
    const apply = (requestId: string, expectedRevision: number, change: unknown) =>
      amendDesktopTask(context, database, { taskId, expectedRevision, params: { session, change } }, requestId);
    const add = { kind: "add", text: "Keep the order of distinct edits" };
    const added = apply("informal-also-keeps-order", version, add);
    assert.deepEqual(apply("informal-also-keeps-order", version, add), added);
    assert.throws(() => apply("informal-also-keeps-order", version, { ...add, text: "compress them" }), /desktop-request-id-conflict/);
    assert.throws(() => apply("concurrent-edit", version, { kind: "add", text: "Compress duplicate work" }), /desktop-task-revision-changed/);
    assert.throws(() => approvedDesktopPlan(store, taskId), /approval-required/);
    assert.equal(controller.read(taskId)?.control, "paused");
    assert.equal(controller.read(taskId)?.used, 0);
    assert.equal(controller.read(taskId)?.deadline, deadline);

    const replacement = apply("only-within-same-batch", added.revision, { kind: "replace", criterion: added.criterion,
      text: "Keep order within the same batch" });
    const restored = apply("undo-replacement-only", replacement.revision, { kind: "undo", amendment: replacement.id });
    const acceptance = (v?: number) => store.readTask(taskId, v)?.items.filter(i => i.kind === "acceptance" && !i.revoked).map(i => i.body);
    assert.deepEqual(acceptance(approved.task.version), ["Apply every distinct edit exactly once"]);
    assert.deepEqual(acceptance(replacement.revision), ["Apply every distinct edit exactly once", "Keep order within the same batch"]);
    assert.deepEqual(acceptance(restored.revision), ["Apply every distinct edit exactly once", "Keep the order of distinct edits"]);
    assert.throws(() => apply("undo-already-restored", restored.revision, { kind: "undo", amendment: replacement.id }), /target-changed/);

    const secondApproval = approve(restored.revision, "approve-revised-requirements");
    assert.equal(secondApproval.task?.version, restored.revision + 1);
    assert.ok(approvedDesktopPlan(store, taskId));
    assert.equal(controller.read(taskId)?.control, "paused", "Reapproval preserves the operator pause and allowance");
    assert.deepEqual(apply("informal-also-keeps-order", version, add), added);
  } finally { store.close(); }
});
