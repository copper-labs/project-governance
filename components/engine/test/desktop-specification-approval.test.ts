import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../harness/src/store/store.ts";
import { workContext, withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { coworkTaskStart } from "../src/cowork-tasks.ts";
import { desktopPlanSource, desktopTaskPlan, desktopTaskPlanStatus } from "../src/desktop-task-plan.ts";
import { desktopGraphScope, nextDesktopGraphBatch } from "../src/desktop-graph-outbox.ts";
import { specificationDefinitionDigest } from "../src/specification-contract.ts";
import { template, path as planPath, replaceDeclaration } from "./fixtures/plan-progress.ts";

test("approval/linked-specification", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "task-specification-"))), workspace = join(root, "project");
  const database = join(root, "task.db"), specPath = "docs/specs/replay.md", project = "fixture";
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(workspace, "docs/exec-plans/active"), { recursive: true });
  mkdirSync(join(workspace, "docs/specs"), { recursive: true });
  const document = "# Replay\n\n```governance-spec\n" + JSON.stringify({ version: 1, criteria: [
    { id: "Replay.Once", claim: "Persist each queued edit once", verification: "mechanical" },
  ] }) + "\n```\n";
  const declare = (specification: string) => {
    writeFileSync(join(workspace, specPath), specification);
    writeFileSync(join(workspace, planPath), replaceDeclaration(template(), declaration => {
      declaration.specifications = [{ path: specPath, digest: specificationDefinitionDigest(specification), criteria: ["Replay.Once"] }];
      declaration.batches[0]!.items[0]!.criteria = [{ path: specPath, id: "Replay.Once" }];
    }));
  };
  declare(document);
  const context = workContext(workspace);
  const { task, session } = withEnrolledWorkContext(context, database, () => coworkTaskStart(workspace, {
    outcome: "Replay approved queue changes after reconnect", scope: ["."], constraints: [], acceptance: ["Persist edits once"],
  }, "desktop"));
  const inspect = () => desktopTaskPlan(context, database, "task.plan.inspect", { params: { path: planPath, batch: "B1" } }).plan;
  const plan = inspect();
  const input = { taskId: task.taskId, expectedRevision: task.version, requestId: "approved", params: { session, plan } };
  const changed = document.replace("Persist each queued edit once", "Preserve order while persisting");
  writeFileSync(join(workspace, specPath), changed);
  assert.throws(() => inspect(), /desktop-plan-specification-changed/);
  assert.throws(() => desktopTaskPlan(context, database, "task.plan.approve", input, project), /desktop-plan-specification-changed/);
  writeFileSync(join(workspace, specPath), document);
  const original = desktopTaskPlan(context, database, "task.plan.approve", input, project);
  assert.ok("task" in original && original.task);
  const store = new Store(database);
  try {
    const scope = desktopGraphScope(store, project);
    const initial = nextDesktopGraphBatch(store, scope, "fixture", 0)!;
    assert.ok(initial.batch.events.some(event => event.operation === "edge-assert" && event.value.relation === "implements" &&
      event.value.to.revision === specificationDefinitionDigest(document)));
    assert.doesNotMatch(JSON.stringify(initial), /Persist each queued edit|docs\/specs\/replay/);
    writeFileSync(join(workspace, specPath), changed);
    assert.equal(desktopTaskPlanStatus(store, task.taskId, workspace).state, "changed");
    assert.throws(() => desktopPlanSource(workspace, plan), /desktop-plan-specification-changed/);
    assert.deepEqual(desktopTaskPlan(context, database, "task.plan.approve", input, project), original);
    declare(changed);
    const successor = inspect();
    const revision = desktopTaskPlan(context, database, "task.plan.approve", { ...input, requestId: "new-approval",
      expectedRevision: original.task.version, params: { session, plan: successor } }, project);
    assert.equal(desktopTaskPlanStatus(store, task.taskId, workspace).state, "current");
    assert.ok("task" in revision && revision.task?.version === original.task.version + 1);
    const linked = nextDesktopGraphBatch(store, scope, "fixture", initial.ledgerSequence)!;
    assert.ok(linked.batch.events.some(event => event.operation === "edge-assert" && event.value.relation === "implements" &&
      event.value.to.revision === specificationDefinitionDigest(changed)));
  } finally { store.close(); }
});
