import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "../src/core.ts";
import { readDesktopProjectTelemetry } from "../src/desktop-project-telemetry.ts";

const epoch = Date.parse("2026-11-01T10:00:00.000Z");
const at = (offset: number) => new Date(epoch + offset).toISOString();
const fixturePlan = { version: 1, path: "docs/exec-plans/keep-private-title.md", batch: "Batch", definition_digest: digest("plan") };
const work = "Batch.keep-private-item", check = "Batch.keep-private-check";

function fixture(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "project-report-"));
  const path = join(directory, "harness.db"), store = new Store(path);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  t.mock.timers.enable({ apis: ["Date"], now: epoch });
  const tick = (offset: number) => t.mock.timers.setTime(epoch + offset);
  const task = store.createTask("A private conversation title", [{ kind: "acceptance", provenance: "operator", body: "Private criterion" }]);
  const emit = (kind: string, detail: unknown) => store.appendEvent(task.taskId, kind, detail);
  const approve = (plan = fixturePlan, version = task.version) => emit("plan-approved", { version, plan, runtimeVersion: "5.0.0",
    report: { version: 1, items: [
      { id: work, kind: "implementation", requires: [] },
      { id: check, kind: "verification", stage: "batch", requires: [work] },
    ] } });
  approve();
  const reapprove = (plan = fixturePlan) => {
    const waiting = store.reviseTask(task.taskId, [], { status: "needs-input" });
    const draft = store.reviseTask(task.taskId, [], { status: "open", expectedVersion: waiting.version });
    const next = store.reviseTask(task.taskId, [{ kind: "plan-reference", provenance: "operator", body: JSON.stringify(plan) }], {
      expectedVersion: draft.version, revoke: draft.items.filter(item => item.kind === "plan-reference" && !item.revoked).map(item => item.seq),
      authorityRef: "desktop-plan-approval:fixture",
    });
    approve(plan, next.version);
    return next.version;
  };
  const submit = (runId = randomUUID(), version = task.version, plan = fixturePlan) => {
    emit("check-submitted", { runId, stage: "batch", revision: version,
      verification: { item: check, planDigest: plan.definition_digest } });
    return runId;
  };
  const qualified = (runId: string, candidate: string, passed = true, version = task.version) =>
    emit(passed ? "check-qualified" : "check-defect", { verification: { item: check, planDigest: fixturePlan.definition_digest },
      proof: { stage: "batch", task_id: task.taskId, task_revision: String(version), subject_digest: candidate, run_id: runId } });
  const verify = (runId: string, eventId: string, candidate: string, version = task.version) =>
    emit("stage-checks-verified", { revision: version, planDigest: fixturePlan.definition_digest, stage: "batch", candidate,
      obligations: [{ item: check, event: eventId, runId }] });
  const report = (cutoff: number, start = 1, end = cutoff) =>
    readDesktopProjectTelemetry(path, "confidential project ID", { start: at(start), end: at(end), asOf: at(cutoff) });
  return { store, task, tick, emit, reapprove, submit, qualified, verify, report };
}

test("project telemetry counts a bound verdict once and exports only opaque work references", t => {
  const f = fixture(t), operation = randomUUID(), candidate = digest("candidate");
  f.tick(100);
  const dispatch = { id: operation, state: "submitting", assignmentId: work, taskVersion: f.task.version,
    planDigest: fixturePlan.definition_digest, reason: "auto" };
  f.emit("dispatch-control", { dispatch });
  f.emit("dispatch-control", { dispatch: { ...dispatch, state: "submitted" } });
  f.tick(200);
  const run = f.submit();
  f.tick(300);
  const check = f.qualified(run, candidate);
  f.emit("task-followup-captured", { text: "raw secret transcript" });
  assert.deepEqual(f.report(350).totals, { verified: 0, open: 2, cancelled: 0, "closed-unverified": 0, unknown: 0 });
  f.tick(400);
  f.verify(run, check.eventId, candidate);
  const before = f.store.ledgerPosition(), report = f.report(500);
  assert.equal(report.started, 2);
  assert.equal(report.verifiedShare, 1);
  assert.equal(report.medianVerifiedMs, 250);
  assert.equal(report.position, before);
  assert.equal(f.store.ledgerPosition(), before);
  assert.deepEqual(report.items.map(item => [item.startBasis, item.verifiedBy]), [
    ["dispatch", "first-verification"], ["check", "first-verification"],
  ]);
  assert.doesNotMatch(JSON.stringify(report), /keep-private|Private criterion|private conversation|secret transcript|confidential project/);
});

test("a project cutoff excludes earlier starts and observes a later defect or cancellation exclusively", t => {
  const f = fixture(t), before = digest("initial"), after = digest("new candidate");
  f.tick(100);
  const original = f.submit();
  f.tick(200);
  const first = f.qualified(original, before);
  f.verify(original, first.eventId, before);
  f.tick(300);
  const next = f.submit();
  f.tick(400);
  f.qualified(next, after, false);
  f.tick(500);
  f.store.reviseTask(f.task.taskId, [], { status: "cancelled", expectedVersion: f.task.version, authorityRef: "fixture:cancel" });
  assert.deepEqual(f.report(250).items.map(item => item.outcome), ["verified", "verified"]);
  assert.deepEqual(f.report(450).items.map(item => item.waiting), ["defect", "defect"]);
  assert.deepEqual(f.report(600).items.map(item => item.outcome), ["cancelled", "cancelled"]);
  const empty = f.report(600, 250);
  assert.equal(empty.started, 0);
  assert.equal(empty.models.dispatchedFrontierCalls, null);
});

test("project reports preserve bound proof through status-only revisions and the next batch approval", t => {
  const f = fixture(t), candidate = digest("verified"), run = f.submit();
  f.tick(100);
  // The cohort begins after plan approval, so start a candidate in the reporting window.
  const eligible = f.submit();
  f.tick(200);
  const proof = f.qualified(eligible, candidate);
  f.verify(eligible, proof.eventId, candidate);
  f.tick(250);
  f.emit("check-not-started", { runId: run });
  f.tick(300);
  const waiting = f.store.reviseTask(f.task.taskId, [], { status: "needs-input" });
  assert.equal(f.report(350).totals.verified, 2);
  f.tick(400);
  const plan = { ...fixturePlan, batch: "Next", definition_digest: digest("next") };
  const next = f.store.reviseTask(f.task.taskId, [{ kind: "plan-reference", provenance: "operator", body: JSON.stringify(plan) }], {
    status: "open", expectedVersion: waiting.version, authorityRef: "desktop-plan-approval:next",
  });
  f.emit("plan-approved", { version: next.version, plan });
  assert.equal(f.report(500).totals.verified, 2);
});

test("same-batch reapproval retains earlier verification until a check or definition supersedes it", t => {
  const f = fixture(t), candidate = digest("verified");
  f.tick(100);
  const run = f.submit();
  f.tick(200);
  const old = f.qualified(run, candidate);
  f.verify(run, old.eventId, candidate);
  f.tick(300);
  const version = f.reapprove();
  const reapproved = f.report(350);
  assert.equal(reapproved.totals.verified, 2);
  assert.deepEqual(reapproved.items.map(item => item.verifiedAt), [at(200), at(200)]);
  f.tick(400);
  const newer = f.submit(randomUUID(), version);
  f.qualified(newer, digest("different checked candidate"), false, version);
  assert.deepEqual(f.report(450).items.map(item => item.waiting), ["defect", "defect"]);
  f.tick(500);
  f.reapprove({ ...fixturePlan, definition_digest: digest("amended plan") });
  f.tick(600);
  f.reapprove();
  assert.equal(f.report(650).totals.verified, 0);
});

test("task-level activity belongs to one cohort while a release can reconcile at the common cutoff", t => {
  const f = fixture(t), destination = "private-destination", requestDigest = digest("original publishing request");
  f.tick(100);
  f.submit();
  f.tick(150);
  f.emit("operator-control", {});
  f.store.appendEvent(f.task.taskId, "release-rehearsal-intent", { requestDigest, destination },
    digest({ kind: "release-rehearsal-intent", requestDigest, destination }));
  f.tick(300);
  const next = { ...fixturePlan, batch: "Next", definition_digest: digest("next plan") };
  const version = f.reapprove(next);
  f.submit(randomUUID(), version, next);
  f.tick(350);
  f.emit("operator-control", {});
  f.store.appendEvent(f.task.taskId, "release-rehearsal-result", { requestDigest, state: "published" },
    digest({ kind: "release-rehearsal-result", requestDigest, destination }));
  const older = f.report(450, 1, 200), newer = f.report(450, 200);
  assert.deepEqual(older.taskActivity, { scope: "until-next-cohort-item", partial: true });
  assert.equal(older.operator.controls, 1);
  assert.equal(older.release.published, 1);
  assert.equal(newer.operator.controls, 1);
  assert.equal(newer.release.published, 0);
});

test("project reports use original token receipts, keep opaque sessions separate from calls, and count operator work", t => {
  const f = fixture(t);
  const observations = [
    { routeId: "local-proposal", kind: "local-proposal-observed", model: "local-model", input: 12, output: 3 },
    { routeId: "native-repair", kind: "native-provider-observed", model: "hosted-model", input: 42, output: 8 },
  ];
  let atOffset = 100;
  for (const row of observations) {
    f.tick(atOffset++);
    const id = randomUUID();
    const intent = { id, taskId: f.task.taskId, assignmentId: work, planDigest: fixturePlan.definition_digest,
      taskVersion: f.task.version, routeId: row.routeId, state: "submitting", reason: "auto" };
    f.emit("dispatch-control", { dispatch: intent });
    f.emit("dispatch-control", { dispatch: { ...intent, state: "submitted" } });
    f.store.appendEvent(f.task.taskId, "dispatch-settled", { ...intent, state: "settled" }, digest(["dispatch-settled", id]));
    const modelFields = row.kind === "local-proposal-observed" ? { execution: "local-model", modelDigest: digest("local") }
      : { execution: "remote-model", provider: "claude", requestedEffort: "high", cacheReadTokens: null, cacheCreationTokens: null,
        modelUsage: [{ model: "breakdown", inputTokens: row.input, outputTokens: row.output }] };
    f.store.appendEvent(f.task.taskId, row.kind, {
      operationId: id, stage: "batch", planDigest: fixturePlan.definition_digest, revision: f.task.version,
      item: work, state: "failed", model: row.model, startedAt: at(atOffset - 1), endedAt: at(atOffset),
      elapsedMs: 1, inputTokens: row.input, outputTokens: row.output, ...modelFields,
    }, digest(row.kind === "local-proposal-observed" ? { kind: row.kind, operationId: id } : { kind: row.kind, operation: id }));
  }
  f.tick(200);
  f.emit("operator-control", { result: { state: "paused" } });
  f.emit("escalation-consumed", { authorization: "original-override" });
  f.emit("escalation-consumed", { authorization: "original-override" });
  f.store.reviseTask(f.task.taskId, [], { status: "needs-input" });
  f.tick(350);
  f.store.reviseTask(f.task.taskId, [], { status: "open" });
  const report = f.report(600);
  assert.equal(report.models.frontierAssignments, 1);
  assert.equal(report.models.dispatchedFrontierCallsPerVerified, null);
  assert.deepEqual(report.models.local, { attempts: 1, input: { total: 12, reported: 1 }, output: { total: 3, reported: 1 } });
  assert.deepEqual(report.models.remote, { attempts: 1, input: { total: 42, reported: 1 }, output: { total: 8, reported: 1 } });
  assert.deepEqual(report.operator, { controls: 1, amendments: 0, escalationOverrides: 1, waits: 1, observedWaitMs: 150 });
  assert.doesNotMatch(JSON.stringify(report), /hosted-model|original-override|breakdown/);
});

test("the project report reads pending and reconciled releases without touching the original destination", t => {
  const f = fixture(t), requestDigest = digest("publication-request"), destination = "private-staging-name";
  f.tick(100);
  f.submit();
  f.tick(200);
  f.store.appendEvent(f.task.taskId, "release-rehearsal-intent", { requestDigest, destination },
    digest({ kind: "release-rehearsal-intent", requestDigest, destination }));
  assert.deepEqual(f.report(250).release, { pending: 1, published: 0, rejected: 0, unknown: 0 });
  f.tick(300);
  f.store.appendEvent(f.task.taskId, "release-rehearsal-result", {
    requestDigest, state: "published", readbackIdentity: digest("receipt"),
  }, digest({ kind: "release-rehearsal-result", requestDigest, destination }));
  const report = f.report(350);
  assert.deepEqual(report.release, { pending: 0, published: 1, rejected: 0, unknown: 0 });
  assert.doesNotMatch(JSON.stringify(report), /private-staging-name/);
  assert.deepEqual(f.report(250).release, { pending: 1, published: 0, rejected: 0, unknown: 0 });
});

test("verified coding credit requires the same applied bytes in the accepted check", t => {
  const f = fixture(t), id = randomUUID(), candidate = digest("checked-tree"), applied = digest("worker-file");
  f.tick(100);
  f.emit("dispatch-control", { dispatch: { state: "submitted", id, taskId: f.task.taskId, assignmentId: work,
    routeId: "local-proposal", taskVersion: f.task.version, planDigest: fixturePlan.definition_digest, reason: "auto" } });
  const apply = digest({ kind: "desktop-proposal-apply", taskId: f.task.taskId, proposalOperation: id });
  f.store.appendEvent(f.task.taskId, "local-proposal-apply-intent", {
    proposalOperation: id, revision: f.task.version, proposalDigest: applied, candidate: "private-candidate.mjs",
  }, apply);
  f.store.appendEvent(f.task.taskId, "local-proposal-applied", { state: "applied", candidate: applied, proposal: id },
    digest({ kind: "local-proposal-applied", operation: apply }));
  assert.equal(f.report(200).coding["local-unresolved"], 1);
  for (const [offset, checked] of [[300, digest("mismatched")], [500, applied]] as const) {
    f.tick(offset);
    const run = f.submit();
    const verified = f.emit("check-qualified", { verification: { item: check, planDigest: fixturePlan.definition_digest },
      candidate: [{ path: "private-candidate.mjs", expected: checked }],
      proof: { stage: "batch", task_id: f.task.taskId, task_revision: String(f.task.version), subject_digest: candidate, run_id: run } });
    f.verify(run, verified.eventId, candidate);
  }
  assert.equal(f.report(450).coding.unknown, 1);
  const report = f.report(600);
  assert.equal(report.coding["local-first-pass"], 1);
  assert.doesNotMatch(JSON.stringify(report), /private-candidate/);
});

test("end-to-end coding attribution counts previous attempts across an unchanged approval", t => {
  const f = fixture(t), applied = digest("worker-file"), id = randomUUID();
  const dispatch = (id: string, version: number) => ({
    state: "submitted", id, taskId: f.task.taskId, assignmentId: work, routeId: "local-proposal",
    taskVersion: version, planDigest: fixturePlan.definition_digest, reason: "auto",
  });
  f.tick(100);
  f.emit("dispatch-control", { dispatch: dispatch(randomUUID(), f.task.version) });
  f.tick(200);
  const version = f.reapprove();
  f.tick(300);
  f.emit("dispatch-control", { dispatch: dispatch(id, version) });
  const apply = digest({ kind: "desktop-proposal-apply", taskId: f.task.taskId, proposalOperation: id });
  f.store.appendEvent(f.task.taskId, "local-proposal-apply-intent", {
    proposalOperation: id, revision: version, proposalDigest: applied, candidate: "worker-file.mjs",
  }, apply);
  f.store.appendEvent(f.task.taskId, "local-proposal-applied", { state: "applied", candidate: applied, proposal: id },
    digest({ kind: "local-proposal-applied", operation: apply }));
  f.tick(400);
  const run = f.submit(randomUUID(), version), candidate = digest("tree");
  const proof = f.emit("check-qualified", { verification: { item: check, planDigest: fixturePlan.definition_digest },
    candidate: [{ path: "worker-file.mjs", expected: applied }],
    proof: { stage: "batch", task_id: f.task.taskId, task_revision: String(version), subject_digest: candidate, run_id: run } });
  f.verify(run, proof.eventId, candidate, version);
  assert.equal(f.report(450).coding["local-retry"], 1);
  assert.equal(f.report(450).coding["local-first-pass"], 0);
});
