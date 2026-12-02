import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { recordDesignApproval } from "../../harness/src/controller/design-approval.ts";
import { Store } from "../../harness/src/store/store.ts";
import { canonical, digest } from "../src/core.ts";
import { desktopTaskTrace } from "../src/desktop-task-trace.ts";
import { traceCheckTiming, traceModelUsage } from "../src/desktop-trace-metrics.ts";
import { readTraceReview, stageVerificationEvidence } from "../src/desktop-trace-governance.ts";
import { featureReviewId, featureReviewIntent, featureReviewObserved, featureReviewUnavailable } from "../src/desktop-feature-review-evidence.ts";

test("check wall time spans the observations and measures overlapping intervals once", () => {
  const clock = Date.parse("2026-11-22T09:00:00.000Z");
  const at = (ms: number) => new Date(clock + ms).toISOString();
  assert.deepEqual(traceCheckTiming([
    { startedAt: at(0), endedAt: at(80), state: "passed" },
    { startedAt: at(20), endedAt: at(70), state: "failed" },
    { startedAt: at(60), endedAt: null, state: "running" },
    { startedAt: null, endedAt: null, state: "queued" },
    { startedAt: at(160), endedAt: at(150), state: "passed" },
  ], clock + 100), { wallMs: 100, overlapMs: 60, timed: 3 });
  assert.deepEqual(traceCheckTiming([{ startedAt: null, endedAt: null, state: "unknown" }], clock),
    { wallMs: null, overlapMs: null, timed: 0 });
});

test("task usage accepts the original owner's receipt and refuses later copies", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const task = store.createTask("Measure two providers", [{ kind: "scope", provenance: "operator", body: "fixture" }]);
  const startedAt = task.createdAt;
  const endedAt = new Date(Date.parse(startedAt) + 50).toISOString();
  const planDigest = digest("plan"), model = "test-model", operationId = randomUUID();
  const local = { stage: "batch", planDigest, revision: task.version, operationId, item: "R.I", execution: "local-model",
    model, modelDigest: digest("local build"), state: "succeeded", startedAt, endedAt, elapsedMs: 50, inputTokens: 20, outputTokens: 3 };
  const remote = { ...local, stage: "feature-review", item: "R.R", operationId: randomUUID(), execution: "remote-model",
    provider: "claude", requestedEffort: "high", inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheCreationTokens: null };
  const settled = (span: typeof local | typeof remote, routeId: string) =>
    store.appendEvent(task.taskId, "dispatch-settled", { id: span.operationId, taskId: task.taskId,
      assignmentId: span.item, planDigest, taskVersion: task.version, state: "settled", routeId },
    digest(["dispatch-settled", span.operationId]));
  settled(local, "local-proposal");
  settled(remote, "fixture-review");
  const original = digest({ kind: "local-proposal-observed", operationId });
  store.appendEvent(task.taskId, "local-proposal-observed", local, original);
  store.appendEvent(task.taskId, "native-provider-observed", remote,
    digest({ kind: "native-provider-observed", operation: remote.operationId }));
  const read = () => desktopTaskTrace(store, task.taskId, Date.parse(startedAt) + 100);
  const trace = read();
  assert.equal(trace.wallMs, 100);
  assert.equal(trace.partial, false);
  assert.equal(trace.usageComplete, true);
  assert.equal(trace.stages.find(stage => stage.stage === "batch")?.models?.length, 1);
  assert.deepEqual(trace.usage, [
    { access: "local", basis: "model", model, attempts: 1, inputTokens: 20, outputTokens: 3, inputReported: 1, outputReported: 1 },
    { access: "remote", basis: "session", model, attempts: 1, inputTokens: null, outputTokens: null, inputReported: 0, outputReported: 0 },
  ]);
  settled({ ...local, operationId: randomUUID() }, "local-proposal");
  assert.equal(read().usageComplete, false);
  assert.deepEqual(read().usage, trace.usage);
  store.appendEvent(task.taskId, "local-proposal-observed", { ...local, outputTokens: 7 });
  assert.equal(read().partial, true);
  assert.equal(read().usageComplete, false);
  assert.deepEqual(read().usage, trace.usage);
  for (let i = 0; i < 100; i++) store.appendEvent(task.taskId, "native-provider-observed", remote);
  assert.equal(read().usageComplete, false);
  assert.deepEqual(read().usage, []);
});

test("an unusable native breakdown keeps the session numbers and exposes incomplete accounting", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const task = store.createTask("Measure session", []), operationId = randomUUID(), planDigest = digest("reviewed plan");
  const item = "R.R";
  store.appendEvent(task.taskId, "dispatch-settled", { id: operationId, taskId: task.taskId, assignmentId: item,
    planDigest, taskVersion: 1, state: "settled", routeId: "fixture-review" },
  digest(["dispatch-settled", operationId]));
  store.appendEvent(task.taskId, "native-provider-observed", {
    stage: "feature-review", planDigest, revision: 1, operationId, item, execution: "remote-model", provider: "claude",
    model: "reviewer", requestedEffort: "high", state: "succeeded", startedAt: task.createdAt, endedAt: task.createdAt,
    elapsedMs: 0, inputTokens: 75, outputTokens: 9, cacheReadTokens: null, cacheCreationTokens: null,
    usageIncomplete: true,
  }, digest({ kind: "native-provider-observed", operation: operationId }));
  const trace = desktopTaskTrace(store, task.taskId);
  assert.equal(trace.usageComplete, false);
  assert.deepEqual(trace.usage.map(row => [row.basis, row.inputTokens, row.outputTokens]), [["session", 75, 9]]);
});

test("the trace preserves approved stage order and cites the same check during a later visit", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const initial = store.createTask("Verify the approved requirement", []);
  const plan = { version: 1, path: "docs/exec-plans/private-plan.md", batch: "Replay", definition_digest: digest("fixture plan") };
  const approve = () => {
    const requestId = randomUUID();
    const prior = store.readTask(initial.taskId)!.items.filter(item => item.kind === "plan-reference" && !item.revoked);
    const task = store.reviseTask(initial.taskId, [{ kind: "plan-reference", provenance: "operator", body: canonical(plan) }],
      { authorityRef: `desktop-plan-approval:${requestId}`, revoke: prior.map(item => item.seq) });
    const report = { version: 1, items: [{ id: "Replay.I", kind: "implementation" },
      { id: "Replay.V", kind: "verification", stage: "batch" }, { id: "Replay.R", kind: "verification", stage: "feature-review" }] };
    const row = store.appendEvent(task.taskId, "plan-approved", { version: task.version, plan, report },
      digest({ type: "desktop-plan-approval", requestId }));
    return { task, row };
  };
  const first = approve(), runId = randomUUID(), candidate = digest("original candidate");
  const verification = { planDigest: plan.definition_digest, item: "Replay.V" };
  const proof = { task_id: initial.taskId, task_revision: String(first.task.version), run_id: runId, stage: "batch", subject_digest: candidate };
  const qualified = store.appendEvent(initial.taskId, "check-qualified", { proof, verification }, digest("original check verdict"));
  const obligation = { item: "Replay.V", event: qualified.eventId, runId };
  const recordVisit = (revision: number, item = obligation.item) => {
    const verified = { stage: "batch", candidate, planDigest: plan.definition_digest, obligations: [{ ...obligation, item }] };
    return store.appendEvent(initial.taskId, "stage-checks-verified", { revision, ...verified },
      digest({ kind: "stage-checks-verified", taskId: initial.taskId, revision, verified }));
  };
  const firstVisit = recordVisit(first.task.version);
  const again = approve(), secondVisit = recordVisit(again.task.version);
  const contradictory = recordVisit(again.task.version, "Replay.R");
  const orphan = store.appendEvent(initial.taskId, "workflow-observed", { operation: randomUUID(), path: "/private/path" });
  const trace = desktopTaskTrace(store, initial.taskId);
  assert.equal(trace.partial, true);
  assert.deepEqual(trace.stages.map(row => [row.revision, row.stage, row.approval?.event]), [
    [first.task.version, "batch", first.row.eventId], [first.task.version, "feature-review", first.row.eventId],
    [again.task.version, "batch", again.row.eventId], [again.task.version, "feature-review", again.row.eventId],
  ]);
  assert.deepEqual(trace.stages.flatMap(row => row.verifications ?? []).map(row => [row.event, row.checkRuns]), [
    [firstVisit.eventId, [obligation]], [secondVisit.eventId, [obligation]],
  ]);
  const data = JSON.stringify(trace);
  assert.doesNotMatch(data, /private/);
  assert.ok(!data.includes(contradictory.eventId));
  assert.deepEqual(trace.unlinked, [{ event: orphan.eventId, kind: "workflow" }]);
});

test("review trace keeps admission and reports the original terminal disposition", async t => {
  const cases = [
    ["passed", "review-passed", false],
    ["findings", "review-findings", false],
    ["inconclusive", "review-inconclusive", false],
    ["unavailable", "review-unavailable", false],
    ["withdrawn", "review-withdrawn", false],
    ["unrecorded", "review-unavailable", true],
    ["foreign-settlement", null, true],
    ["wrong-receipt", null, true],
    ["pending", null, false],
  ] as const;
  for (const [state, disposition, partial] of cases) await t.test(state, t => {
    const store = new Store(":memory:");
    t.after(() => store.close());
    const { taskId } = store.createTask("Review a candidate", []), operation = randomUUID();
    const subject = { project: "example", runtime: digest("runtime"), plan: digest("plan"), revision: "1",
      files: digest("files"), head: "a".repeat(40), tree: "b".repeat(40) };
    const packet = digest("approved packet"), receipt = digest("receipt"), cleanupReceipt = digest("cleanup");
    const row = store.appendEvent(taskId, featureReviewIntent, { operation, ...subject, packet, requirements: ["Replay.V"] },
      featureReviewId(featureReviewIntent, operation));
    if (state !== "pending") {
      const kind = state === "withdrawn" ? "dispatch-withdrawn" : "dispatch-settled";
      const owner = state === "foreign-settlement" ? store.createTask("Different task", []).taskId : taskId;
      store.appendEvent(owner, kind, { id: operation, taskId: owner, planDigest: subject.plan, taskVersion: 1,
        packetDigest: packet, receipt, cleanupReceipt, state: state === "withdrawn" ? "withdrawn" : "settled" }, digest([kind, operation]));
    }
    if (["passed", "findings", "inconclusive", "unavailable", "wrong-receipt"].includes(state)) {
      const kind = state === "unavailable" ? featureReviewUnavailable : featureReviewObserved;
      store.appendEvent(taskId, kind, { ...subject, intent: row.eventId, packet, verdict: state === "wrong-receipt" ? "passed" : state,
        receipt: state === "wrong-receipt" ? digest("wrong receipt") : receipt, cleanup: cleanupReceipt,
        findings: [{ path: "/private/path", message: "private finding" }] }, featureReviewId(kind, operation));
    }
    const observed = readTraceReview(store, row);
    assert.deepEqual(observed?.decisions.map(decision => decision.kind),
      disposition ? ["review-approved", disposition] : ["review-approved"]);
    assert.equal(observed?.partial, partial);
    assert.doesNotMatch(JSON.stringify(observed), /private/);
  });
});

test("verification binds the approved check list and review of the same selected files", async t => {
  for (const [name, wrongFiles, incomplete] of [
    ["the original review and all obligations", false, false], ["review of another tree", true, false],
    ["only part of the stage", false, true],
  ] as const) await t.test(name, t => {
    const store = new Store(":memory:");
    t.after(() => store.close());
    const { taskId } = store.createTask("Review checked files", []), revision = 1, plan = digest("plan");
    const stage = "feature-review", candidate = digest("verified check subject"), runId = randomUUID(), item = "Replay.R";
    const inputs = [{ path: "source.txt", expected: digest("actual bytes") }];
    const qualified = store.appendEvent(taskId, "check-qualified", { candidate: inputs, candidateDigest: digest(inputs),
      proof: { task_id: taskId, task_revision: String(revision), run_id: runId, stage, subject_digest: candidate },
      verification: { planDigest: plan, item } }, digest("check record"));
    const operation = randomUUID(), details = { project: "project", runtime: digest("runtime"), plan, revision: String(revision),
      files: wrongFiles ? digest("different bytes") : digest(inputs), head: "a".repeat(40), tree: "b".repeat(40), packet: digest("packet") };
    const intent = store.appendEvent(taskId, featureReviewIntent, { ...details, operation }, featureReviewId(featureReviewIntent, operation));
    const receipt = digest("native receipt"), cleanupReceipt = digest("native cleanup");
    store.appendEvent(taskId, "dispatch-settled", { id: operation, taskId, planDigest: plan, taskVersion: revision,
      packetDigest: details.packet, receipt, cleanupReceipt, state: "settled" }, digest(["dispatch-settled", operation]));
    const readback = store.appendEvent(taskId, featureReviewObserved, { ...details, intent: intent.eventId,
      verdict: "passed", receipt, cleanup: cleanupReceipt }, featureReviewId(featureReviewObserved, operation));
    const verified = { stage, planDigest: plan, candidate, obligations: [{ item, event: qualified.eventId, runId }],
      featureReview: readback.eventId };
    const row = store.appendEvent(taskId, "stage-checks-verified", { revision, ...verified },
      digest({ kind: "stage-checks-verified", taskId, revision, verified }));
    const result = stageVerificationEvidence(store, row, { stage, planDigest: plan, revision, candidate,
      requiredItems: incomplete ? [item, "Replay.L"] : [item] });
    if (wrongFiles || incomplete) assert.equal(result, null);
    else assert.deepEqual(result, { checkRuns: verified.obligations, missing: [], featureReview: readback.eventId, complete: true });
  });
});

test("design work traces the original role and usage before approval and across task revisions", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const task = store.createTask("Design a bounded queue", []);
  const taskId = task.taskId, route = { id: "fixture-subscription", access: "subscription" as const, digest: digest("route") };
  const add = (workClass: "research" | "architecture" | "writing", slot: number, provider = "codex") => {
    const id = randomUUID(), briefDigest = digest(id), packet = digest(["packet", id]), grant = digest(["grant", id]);
    const approval = recordDesignApproval(store, taskId, { operation: id, workClass, slot, taskVersion: task.version,
      briefDigest, packetDigest: packet, route, destination: "cloud-allowed" });
    const speed = provider === "codex" ? "fast" : undefined;
    store.appendEvent(taskId, "desktop-design-intent", { request: { taskId, operationId: id }, workClass, slot,
      revision: task.version, packet, grant, route: route.id, model: "solver", effort: "high", ...(speed ? { native: { speed } } : {}) },
    digest({ kind: "desktop-design-intent", operation: id }));
    const intent = { id, taskId, taskVersion: task.version, assignmentId: id, design: { approval, briefDigest },
      planDigest: null, routeId: route.id, packetDigest: packet, grant };
    const settled = (notStarted = false) => store.appendEvent(taskId, "design-dispatch-settled", {
      ...intent, state: "settled", receipt: digest("result"), cleanupReceipt: digest("cleanup"),
      ...(notStarted ? { notStarted: true } : {}),
    }, digest(["design-dispatch-settled", id]));
    const observation = { stage: workClass, planDigest: null, briefDigest, revision: task.version, operationId: id, item: id,
      execution: "remote-model", provider, model: "solver", requestedEffort: "high", speed, state: "succeeded",
      startedAt: task.createdAt, endedAt: task.createdAt, elapsedMs: 0, inputTokens: 75, outputTokens: 9,
      cacheReadTokens: 0, cacheCreationTokens: null, answer: "private model answer" };
    const append = (value: object, canonical = true) => store.appendEvent(taskId, "design-provider-observed", value,
      canonical ? digest({ kind: "design-provider-observed", operation: id }) : undefined);
    return { id, settled, observation, append };
  };
  const research = add("research", 0), architecture = add("architecture", 0), writing = add("writing", 0);
  const second = add("research", 1, "claude");
  research.settled();
  research.append(research.observation);
  research.append({ ...research.observation, inputTokens: 500 }, false);
  architecture.settled(true);
  second.settled();
  second.append({ ...second.observation, modelUsage: [{ model: "solver", inputTokens: 65, outputTokens: 7,
    answer: "private model answer" }] });
  store.reviseTask(taskId, [], { authorityRef: "operator:amended" });
  const read = () => desktopTaskTrace(store, taskId);
  const first = read();
  assert.equal(first.revision, 2);
  assert.equal(first.usageComplete, false);
  assert.deepEqual(first.stages.map(stage => [stage.stage, stage.planDigest, stage.revision]), [
    ["research", null, 1], ["architecture", null, 1], ["writing", null, 1],
  ]);
  assert.deepEqual(first.stages[2]?.designAssignments, [{ id: writing.id, state: "unknown" }]);
  assert.deepEqual(first.stages[1]?.designAssignments, [{ id: architecture.id, state: "not-started" }]);
  assert.deepEqual(first.usage, [
    { access: "remote", basis: "model", model: "solver", attempts: 1, inputTokens: 75, outputTokens: 9, inputReported: 1, outputReported: 1 },
    { access: "remote", basis: "session", model: "solver", attempts: 1, inputTokens: 75, outputTokens: 9, inputReported: 1, outputReported: 1 },
    { access: "remote", basis: "breakdown", model: "solver", attempts: 1, inputTokens: 65, outputTokens: 7, inputReported: 1, outputReported: 1 },
  ]);
  assert.deepEqual(first.stages[0]?.remoteModels?.map(span => [span.provider, span.speed]), [["codex", "fast"], ["claude", undefined]]);
  assert.doesNotMatch(JSON.stringify(first), /private model answer|briefDigest/);
  writing.settled();
  writing.append({ ...writing.observation, stage: "research" });
  assert.deepEqual(read().stages[2]?.designAssignments, [{ id: writing.id, state: "settled" }]);
  assert.deepEqual(read().usage, first.usage);
});

test("missing remote usage receipts only affect settled model work that could have run", async t => {
  for (const scenario of [
    { name: "completed remote session", routeId: "fixture-review", notStarted: false, complete: false },
    { name: "unsent remote session", routeId: "fixture-review", notStarted: true, complete: true },
    { name: "ordinary workflow", routeId: "approved-native-workflow", notStarted: false, complete: true },
  ]) await t.test(scenario.name, t => {
    const store = new Store(":memory:");
    t.after(() => store.close());
    const task = store.createTask("Inspect settled operation", []), id = randomUUID();
    store.appendEvent(task.taskId, "dispatch-settled", { id, taskId: task.taskId, state: "settled",
      routeId: scenario.routeId, ...(scenario.notStarted ? { notStarted: true } : {}) }, digest(["dispatch-settled", id]));
    assert.equal(desktopTaskTrace(store, task.taskId).usageComplete, scenario.complete);
  });
});

test("the task clock stops on closure and keeps that boundary across later revisions", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const clock = Date.parse("2026-11-22T09:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now: clock });
  const task = store.createTask("Close after the handoff", []);
  t.mock.timers.tick(4500);
  store.reviseTask(task.taskId, [], { status: "accepted", authorityRef: "operator:accepted" });
  t.mock.timers.tick(3500);
  store.reviseTask(task.taskId, [], { authorityRef: "desktop:verified-worktree-relocation" });
  assert.equal(desktopTaskTrace(store, task.taskId).wallMs, 4500);
  store.reviseTask(task.taskId, [], { status: "open" });
  t.mock.timers.tick(3000);
  assert.equal(desktopTaskTrace(store, task.taskId).wallMs, 11000);
  store.reviseTask(task.taskId, [], { status: "cancelled" });
  t.mock.timers.tick(1800);
  assert.equal(desktopTaskTrace(store, task.taskId).wallMs, 11000);
});

test("a provider's reported model breakdown remains distinct from native session totals", () => {
  const native = { provider: "claude" as const, model: "reviewer", state: "succeeded", startedAt: "2026-11-22T09:00:00.000Z" };
  const view = traceModelUsage([], [
    { ...native, inputTokens: 50, outputTokens: 20, modelUsage: [
      { model: "reviewer", inputTokens: 35, outputTokens: 14 },
      { model: "utility", inputTokens: 15, outputTokens: 6 },
    ] },
    { ...native, inputTokens: 60, outputTokens: 25 },
    { ...native, inputTokens: null, outputTokens: null },
  ]);
  assert.deepEqual(view, [
    { access: "remote", basis: "session", model: "reviewer", attempts: 3, inputTokens: 110, outputTokens: 45, inputReported: 2, outputReported: 2 },
    { access: "remote", basis: "breakdown", model: "reviewer", attempts: 1, inputTokens: 35, outputTokens: 14, inputReported: 1, outputReported: 1 },
    { access: "remote", basis: "breakdown", model: "utility", attempts: 1, inputTokens: 15, outputTokens: 6, inputReported: 1, outputReported: 1 },
  ]);
});
