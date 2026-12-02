import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ResourceRegistry } from "../src/resources.ts";
import { workspaceClaim } from "../src/workspace-claims.ts";
import { continueDispatch, UnsentDispatchRefusal, type BoundedWorker } from "../src/controller-execution.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { Store } from "../../harness/src/store/store.ts";
import type { Route } from "../../harness/src/controller/routing.ts";

const hash = "sha256:" + "1".repeat(64);

test("a settled task can use one separately bounded advisory review without spending a delivery dispatch", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "advisory-allowance-")));
  const resources = new ResourceRegistry(join(root, "resources.db")), store = new Store(join(root, "task.db"));
  t.after(() => { resources.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  let now = 100;
  const controller = new DispatchController(store, () => now);
  const task = store.createTask("Replay edits", [{ kind: "plan-reference", provenance: "operator",
    body: JSON.stringify({ version: 1, path: "docs/exec-plans/active/test.md", batch: "B1", definition_digest: hash }) }]);
  controller.initialize(task.taskId, 1, 1000);
  const route: Route = { id: "fixture", model: "fixture", access: "subscription", session: "reviewer", available: true,
    evidence: "receipt", contextLimit: 2000, maximumCharge: null, capabilities: ["read"] };
  const input = { id: "delivery", taskId: task.taskId, taskVersion: task.version, planDigest: hash,
    resource: workspaceClaim([root], "reader", "review-test"), packetDigest: hash, grant: "existing-grant", routes: [route],
    order: { implementation: ["fixture"], "lesson-review": ["fixture"] },
    assignment: { id: "replay", workClass: "implementation" as const, authorizedRoutes: ["fixture"], permittedAccess: ["subscription"] as const,
      contextUnits: 200, chargeRemaining: null, authorSessions: [], requiredCapabilities: ["read"], requiresExactModel: true } };
  const run = (operationId: string, send: BoundedWorker["send"]) => continueDispatch({ controller, resources, operationId, taskId: task.taskId,
    assertGrant() {}, worker: () => ({ send, async observe() { throw new Error("unexpected observe"); } }) });
  const completed: BoundedWorker["send"] = async () => ({ state: "terminal", outcomeReceipt: "sent", cleanupReceipt: "clean" });
  const refused: BoundedWorker["send"] = async () => ({ state: "not-started", outcomeReceipt: "refused", cleanupReceipt: "never-started" });
  controller.prepare(input);
  assert.equal((await run(input.id, completed)).used, 1);
  now = 1200;
  const review = { ...input, id: "review-expiring", assignment: { ...input.assignment, workClass: "lesson-review" as const },
    allowance: { kind: "lesson-review" as const, deadline: 1300 } };
  assert.throws(() => controller.prepare({ ...input, id: "wrong-class", allowance: review.allowance }), /controller-allowance-invalid/);
  assert.throws(() => controller.prepare({ ...input, id: review.id, assignment: review.assignment }), /controller-allowance-invalid/);
  controller.prepare(review);
  now = 1300;
  const expired = await run(review.id, async () => { assert.fail("An expired review must not send"); });
  assert.equal(expired.dispatch?.state, "withdrawn");
  assert.equal(expired.lessonReviewUsed, undefined);
  const next = { ...review, id: "review-refused", allowance: { ...review.allowance, deadline: 1600 } };
  controller.prepare(next);
  const notStarted = await run(next.id, refused);
  assert.equal(notStarted.dispatch?.notStarted, true);
  assert.equal(notStarted.lessonReviewUsed, undefined);
  assert.equal(controller.withdrawnOperation(task.taskId, review.id)?.state, "withdrawn");
  const accepted = { ...next, id: "review-authorized" };
  controller.prepare(accepted);
  const terminal = await run(accepted.id, completed);
  assert.equal(terminal.used, 1);
  assert.equal(terminal.lessonReviewUsed, 1);
  assert.throws(() => controller.prepare({ ...accepted, id: "second-review" }), /dispatch-allowance-exhausted/);
});

test("loop/controller/dispatch-recovery", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "controller-execution-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const database = join(root, "task.db");
  let store = new Store(database);
  const resources = new ResourceRegistry(join(root, "resources.db"));
  t.after(() => { resources.close(); store.close(); });
  let controller = new DispatchController(store, () => 100);
  const task = store.createTask("Replay edits", [{ kind: "plan-reference", provenance: "operator",
    body: JSON.stringify({ version: 1, path: "docs/exec-plans/active/test.md", batch: "B1", definition_digest: hash }) }]);
  controller.initialize(task.taskId, 2, 1000);
  const route: Route = { id: "fixture", model: "fixture", access: "local", session: "worker", available: true,
    evidence: "receipt", contextLimit: 2000, maximumCharge: 0, capabilities: ["read", "write"] };
  const claim = workspaceClaim([root], "writer", "controller-test");
  const input = { id: "send-1", taskId: task.taskId, taskVersion: task.version, planDigest: hash,
    resource: claim, packetDigest: hash, grant: "existing-grant", routes: [route], order: { implementation: ["fixture"] },
    assignment: { id: "replay", workClass: "implementation" as const, authorizedRoutes: ["fixture"], permittedAccess: ["local"] as const,
      contextUnits: 200, chargeRemaining: 0, authorSessions: [], requiredCapabilities: ["write"], requiresExactModel: true } };
  const first = controller.prepare(input);
  assert.deepEqual(controller.prepare(input), first);
  assert.throws(() => controller.prepare({ ...input, packetDigest: "changed" }), /controller-operation-conflict/);
  const owner = `task-controller:${task.taskId}`;
  const [lease] = resources.acquire([claim], owner, input.id);
  store.close(); store = new Store(database); controller = new DispatchController(store, () => 200);
  let sends = 0, observations = 0, settled = false, expired = true;
  const worker: BoundedWorker = {
    async send() { sends++; throw new Error("synthetic lost acknowledgement"); },
    async observe() {
      observations++;
      return settled ? { state: "terminal", outcomeReceipt: "repair-receipt", cleanupReceipt: "different-observation" } : { state: "unknown" };
    },
  };
  const args = () => ({ controller, resources, taskId: task.taskId, operationId: input.id,
    assertGrant() { if (expired) throw new Error("expired-grant"); }, worker: () => worker });
  await assert.rejects(continueDispatch(args()), /expired-grant/);
  assert.equal(sends, 0);
  assert.equal(controller.read(task.taskId)?.used, 0);
  expired = false;
  const unknown = await continueDispatch(args());
  assert.equal(unknown?.dispatch?.state, "unknown");
  assert.equal(unknown?.dispatch?.leaseGeneration, lease?.generation);
  assert.equal(unknown?.used, 1);
  store.close(); store = new Store(database); controller = new DispatchController(store, () => 300);
  await continueDispatch(args());
  assert.equal(sends, 1);
  assert.equal(observations, 1);
  assert.throws(() => resources.acquire([claim], "different-task", "another-send"), /WORKSPACE_BUSY/);
  controller.recordTerminal(task.taskId, input.id, "repair-receipt", null);
  assert.equal(controller.read(task.taskId)?.dispatch?.receipt, "repair-receipt");
  assert.equal(resources.inspect()[0]?.state, "held");
  controller.recordTerminal(task.taskId, input.id, "repair-receipt", "original-worker-terminated");
  resources.release([lease!], "original-worker-terminated");
  // Recovery must use the recorded observation after a crash between lease release and task settlement.
  store.close(); store = new Store(database); controller = new DispatchController(store, () => 400);
  settled = true;
  const recovered = await continueDispatch(args());
  assert.equal(recovered?.dispatch?.receipt, "repair-receipt");
  assert.equal(recovered?.dispatch?.state, "settled");
  assert.equal(recovered?.used, 1);
  assert.equal(recovered?.deadline, 1000);
  assert.equal(sends, 1);
  assert.equal(observations, 1);
  assert.equal(resources.inspect()[0]?.state, "released");

  const second = { ...input, id: "send-2", assignment: { ...input.assignment, escalateOnce: {
    assignmentId: input.assignment.id, routeId: "fixture", authorization: "operator-override",
  } } };
  const override = { ...route, id: "override" };
  second.routes = [route, override];
  second.assignment.authorizedRoutes = ["fixture", "override"];
  second.assignment.escalateOnce.routeId = "override";
  assert.equal(controller.prepare(second).dispatch?.reason, "escalate-once");
  const [unsentLease] = resources.acquire([claim], owner, second.id);
  controller.setControl(task.taskId, "pause");
  const stillPaused = await continueDispatch({ ...args(), operationId: second.id });
  assert.equal(stillPaused?.dispatch?.state, "intent");
  controller.beginWithdrawal(task.taskId, second.id);
  resources.release([unsentLease!], `controller-stopped-before-send:${second.id}`);
  store.close(); store = new Store(database); controller = new DispatchController(store, () => 420);
  controller.setControl(task.taskId, "resume");
  const withdrawn = await continueDispatch({ ...args(), operationId: second.id });
  assert.equal(withdrawn?.dispatch?.state, "withdrawn");
  assert.equal(withdrawn?.used, 1);
  assert.equal(sends, 1);
  assert.equal(resources.inspect()[0]?.state, "released");
  controller.setControl(task.taskId, "resume");
  assert.throws(() => controller.prepare({ ...second, id: "reused-override" }), /controller-escalation-authorization-used/);

  const third = { ...input, id: "send-3" };
  controller.prepare(third);
  const afterDeadline = new DispatchController(store, () => 1100);
  const expiredIntent = await continueDispatch({ ...args(), controller: afterDeadline, operationId: third.id });
  assert.equal(expiredIntent.dispatch?.state, "withdrawn");
  assert.throws(() => resources.originalLeases(third.id, owner), /Original resource acquisition/);
  assert.equal(expiredIntent.used, 1);

  const stale = { ...input, id: "stale-after-reservation" };
  controller.prepare(stale);
  controller.bindLease(task.taskId, stale.id, () => resources.acquire([claim], owner, stale.id)[0]!.generation);
  const rejected = await continueDispatch({ ...args(), operationId: stale.id,
    assertGrant() { throw new UnsentDispatchRefusal("stale-local-input"); } });
  assert.equal(rejected.dispatch?.state, "withdrawn");
  assert.equal(rejected.dispatch?.refusal, "stale-local-input");
  assert.equal(rejected.used, 1);
  assert.equal(sends, 1);
  const staleLease = resources.originalLeases(stale.id, owner);
  assert.equal(resources.inspect().find(row => row.operation === stale.id)?.state, "released");
  assert.equal(resources.hasRelease(staleLease, `controller-stopped-before-send:${stale.id}`), true);

  const notStarted = { ...input, id: "never-submitted" };
  controller.prepare(notStarted);
  const refused = await continueDispatch({ ...args(), operationId: notStarted.id,
    worker: () => ({
      async send() { return { state: "not-started", outcomeReceipt: "private-store-unavailable", cleanupReceipt: "never-launched" }; },
      async observe() { throw new Error("the adapter was never submitted"); },
    }),
  });
  assert.equal(refused.used, 1, "a proven pre-dispatch refusal restores the claimed allowance");
  assert.equal(refused.dispatch?.notStarted, true);
  assert.deepEqual(controller.settledOperation(task.taskId, notStarted.id), refused.dispatch);
  assert.equal(resources.inspect().find(row => row.operation === notStarted.id)?.state, "released");
  assert.equal(resources.hasRelease(resources.originalLeases(notStarted.id, owner), "never-launched"), true);
  assert.equal(controller.recordTerminal(task.taskId, notStarted.id, "private-store-unavailable", "never-launched", true).used, 1);

  const race = { ...input, id: "claim-race" };
  controller.prepare(race);
  let entered!: () => void, allowSend!: () => void;
  const sending = new Promise<void>(resolve => { entered = resolve; });
  const release = new Promise<void>(resolve => { allowSend = resolve; });
  let realSends = 0;
  const raceArgs = { ...args(), operationId: race.id, worker: (): BoundedWorker => ({
    async send() { realSends++; entered(); await release; return { state: "pending", handle: "native-handle" }; },
    // No native request exists at this cut. Absence leaves the original claim intact.
    async observe() { return { state: "unknown" }; },
  }) };
  const winner = continueDispatch(raceArgs);
  await sending;
  try {
    const racing = await continueDispatch(raceArgs);
    assert.equal(racing.dispatch?.state, "unknown");
    assert.equal(racing.used, 2);
    assert.equal(realSends, 1);
    assert.equal(resources.inspect().find(row => row.operation === race.id)?.state, "held");
    assert.throws(() => controller.beginWithdrawal(task.taskId, race.id, "pretend-stale"), /already-in-flight/);
  } finally { allowSend(); }
  assert.equal((await winner).dispatch?.handle, "native-handle");
  assert.equal(controller.read(task.taskId)?.used, 2);

  controller.setControl(task.taskId, "stop");
  assert.throws(() => controller.setControl(task.taskId, "resume"), /controller-stopped/);
});

test("loop/controller/recover-real-workflow", { timeout: 25000 }, async t => {
  const { WorkflowStore } = await import("../src/workflow-store.ts");
  const { defaultPolicy } = await import("../../harness/src/ops/authority.ts");
  const { proposeAction, authorizeAction } = await import("../../harness/src/ops/actions.ts");
  const { parseRecipe, recipeDigest } = await import("../src/workflow-types.ts");
  const { workflowDispatchWorker } = await import("../src/workflow-dispatch-adapter.ts");
  const { digest } = await import("../src/core.ts");
  const { setTimeout: delay } = await import("node:timers/promises");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "controller-workflow-")));
  const database = join(root, "task.db"), resourcePath = join(root, "resources.db");
  let store = new Store(database);
  const workflows = new WorkflowStore(database), resources = new ResourceRegistry(resourcePath);
  t.after(() => { workflows.close(); resources.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const task = store.createTask("Verify the command owner", [
    { kind: "scope", provenance: "operator", body: root },
    { kind: "plan-reference", provenance: "operator", body: JSON.stringify({
      version: 1, path: "docs/exec-plans/active/test.md", batch: "B1", definition_digest: hash,
    }) },
  ]);
  const policy = defaultPolicy();
  const authorityRequest = { operation: "check" as const, scope: [root], targets: [], destination: null, policyRevision: policy.revision };
  const action = authorizeAction(store, proposeAction(store, task.taskId, authorityRequest), authorityRequest, policy, root);
  const recipe = parseRecipe({ version: 1, id: "probe", workspace: root, inputs: [], resources: [],
    operations: { probe: { argv: [process.execPath, "--version"], cwd: root, effect: "read" } },
    stages: [{ id: "probe", operation: "probe", deadlineMs: 8000 }], deadlineMs: 12000, policyRevision: policy.revision, claims: ["probe"] });
  const binding = { taskId: task.taskId, taskVersion: task.version, actionId: action.actionId, authorityRef: "host:fixture",
    recipe, recipeDigest: recipeDigest(recipe), operationId: "observe-once" };
  workflows.authorizeWorkflow(binding);
  const adapter = workflowDispatchWorker({ database, workersDirectory: join(root, "workflows"), resourceRegistry: resourcePath, binding });
  const resource = workspaceClaim([root], "writer", "fixture");
  let controller = new DispatchController(store);
  controller.initialize(task.taskId, 1, Date.now() + 20000);
  controller.prepare({ id: binding.operationId, taskId: task.taskId, taskVersion: task.version, planDigest: hash,
    packetDigest: digest(binding), grant: binding.authorityRef, resource,
    routes: [{ id: "native", model: null, available: true, evidence: "trusted-fixture", access: "local",
      session: "native", contextLimit: 100, maximumCharge: 0, capabilities: ["execute"] }],
    order: { tooling: ["native"] }, assignment: { id: "observe", workClass: "tooling", authorizedRoutes: ["native"],
      permittedAccess: ["local"], requiredCapabilities: ["execute"], contextUnits: 0, chargeRemaining: 0,
      authorSessions: [], requiresExactModel: false } });
  let sends = 0;
  const operator = controller.controlSnapshot(task.taskId)!;
  const dispatch = () => continueDispatch({ controller, resources, taskId: task.taskId, operationId: binding.operationId,
    assertGrant(intent) { assert.equal(intent.grant, binding.authorityRef); },
    worker: () => ({
      async send(intent) {
        sends++;
        await adapter.send(intent);
        throw new Error("The fixture dropped the original acknowledgement");
      },
      observe: intent => adapter.observe(intent),
    }),
  });
  assert.equal((await dispatch()).dispatch?.state, "unknown");
  const paused = controller.applyControl({ taskId: task.taskId, taskVersion: task.version,
    expectedControlRevision: operator.revision, commandId: "pause-during-unknown", command: "pause" });
  assert.equal(paused.state.control, "paused");
  assert.equal(paused.state.dispatch?.state, "unknown");
  assert.throws(() => resources.acquire([resource], "second-task", "overlap"), /WORKSPACE_BUSY/);
  store.close(); store = new Store(database); controller = new DispatchController(store);
  const deadline = Date.now() + 18000;
  while (controller.read(task.taskId)?.dispatch?.state !== "settled") {
    assert.ok(Date.now() < deadline, "native workflow effects stayed unresolved");
    await dispatch();
    await delay(100);
  }
  assert.equal(workflows.readByOperation(binding.operationId)?.state, "succeeded");
  assert.equal(sends, 1);
  assert.equal(controller.read(task.taskId)?.used, 1);
  assert.equal(resources.inspect()[0]?.state, "released");
});

test("an explicit control command survives restart and cannot overtake another command", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "controller-operator-command-")));
  const database = join(root, "task.db");
  let store = new Store(database);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const task = store.createTask("Preserve the accepted work", []);
  let controller = new DispatchController(store);
  controller.initialize(task.taskId, 2, Date.now() + 10000);
  const snapshot = controller.controlSnapshot(task.taskId)!;
  const command = { taskId: task.taskId, taskVersion: task.version, expectedControlRevision: snapshot.revision,
    command: "pause" as const, commandId: "pause-once" };
  const paused = controller.applyControl(command);
  assert.equal(paused.state.control, "paused");
  store.close(); store = new Store(database); controller = new DispatchController(store);
  assert.deepEqual(controller.applyControl(command), paused);
  assert.throws(() => controller.applyControl({ ...command, command: "resume" }), /controller-command-id-conflict/);
  const resume = { ...command, command: "resume" as const, commandId: "resume-once" };
  assert.throws(() => controller.applyControl(resume), /controller-command-intent-changed/);
  assert.equal(controller.applyControl({ ...resume, expectedControlRevision: paused.revision }).state.control, "runnable");
  assert.deepEqual(controller.applyControl(command), paused);
  assert.equal(controller.read(task.taskId)?.control, "runnable");
});

test("loop/pipeline/control-race", { timeout: 10000 }, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "controller-control-race-")));
  const database = join(root, "task.db"), registry = join(root, "resources.db"), effects = join(root, "worker-effects");
  const original = new Store(database), reconnect = new Store(database);
  const resources = new ResourceRegistry(registry), observer = new ResourceRegistry(registry);
  t.after(() => { original.close(); reconnect.close(); resources.close(); observer.close(); rmSync(root, { recursive: true, force: true }); });
  writeFileSync(effects, "");
  const task = original.createTask("Keep the original writer isolated", [{ kind: "plan-reference", provenance: "operator",
    body: JSON.stringify({ version: 1, path: "docs/exec-plans/active/replay.md", batch: "Replay", definition_digest: hash }) }]);
  const controller = new DispatchController(original, () => 100), operator = new DispatchController(reconnect, () => 100);
  const { taskId, version: taskVersion } = task;
  controller.initialize(taskId, 1, 1000);
  const id = "original-writer", resource = workspaceClaim([root], "writer", "pause-stop-fixture"), owner = `task-controller:${taskId}`;
  controller.prepare({ id, taskId, taskVersion, planDigest: hash, resource, packetDigest: hash, grant: "authorized",
    routes: [{ id: "fixture", model: "fixture", access: "local", session: "writer", evidence: "qualified", available: true,
      contextLimit: 100, maximumCharge: 0, capabilities: ["write"] }], order: { implementation: ["fixture"] },
    assignment: { id: "Replay.I", workClass: "implementation", authorizedRoutes: ["fixture"], permittedAccess: ["local"],
      contextUnits: 100, chargeRemaining: 0, authorSessions: [], requiredCapabilities: ["write"], requiresExactModel: true } });
  const [lease] = resources.acquire([resource], owner, id);
  controller.bindLease(taskId, id, () => lease!.generation);
  const control = (command: "pause" | "resume" | "stop", commandId: string, expectedControlRevision: number) =>
    operator.applyControl({ taskId, taskVersion, command, commandId, expectedControlRevision });
  const first = control("pause", "before-claim", operator.controlSnapshot(taskId)!.revision);

  let done = false;
  let enter!: () => void, finishSend!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const sendAllowedToFinish = new Promise<void>(resolve => { finishSend = resolve; });
  const worker: BoundedWorker = {
    async send(intent) {
      appendFileSync(effects, `write ${intent.id}\n`);
      enter();
      await sendAllowedToFinish;
      appendFileSync(effects, `continued ${intent.id}\n`);
      return { state: "pending", handle: "original-child" };
    },
    async observe() {
      return { state: "terminal", outcomeReceipt: "original-effect", cleanupReceipt: done ? "original-child-exited" : null };
    },
  };
  const drive = (reader = controller, leases = resources) => continueDispatch({ controller: reader, resources: leases, taskId,
    operationId: id, assertGrant(intent) { assert.equal(intent.grant, "authorized"); }, worker: () => worker });
  const paused = await drive();
  assert.equal(paused.dispatch?.state, "prepared");
  assert.equal(paused.used, 0);
  assert.equal(readFileSync(effects, "utf8"), "");
  control("resume", "first-resume", first.revision);
  const inFlight = drive();
  try {
    await Promise.race([entered, inFlight.then(() => { throw new Error("The worker never entered its send barrier"); })]);
    const second = control("pause", "after-claim", operator.controlSnapshot(taskId)!.revision);
    assert.equal(second.state.dispatch?.state, "submitting");
    const stopped = control("stop", "stop-wins", second.revision);
    assert.throws(() => control("resume", "racing-resume", second.revision), /controller-command-intent-changed/);
    assert.throws(() => control("resume", "later-resume", stopped.revision), /controller-stopped/);
    assert.throws(() => observer.acquire([resource], "competing-task", "second-write"), /WORKSPACE_BUSY/);
    const awaitingCleanup = await drive(operator, observer);
    assert.equal(awaitingCleanup.dispatch?.state, "unknown");
    assert.equal(awaitingCleanup.dispatch?.receipt, "original-effect");
    assert.equal(awaitingCleanup.used, 1);
    assert.equal(readFileSync(effects, "utf8"), `write ${id}\n`);
  } finally {
    finishSend();
    await inFlight;
  }

  assert.throws(() => observer.acquire([resource], "competing-task", "second-write"), /WORKSPACE_BUSY/);
  done = true;
  const settled = await drive(operator, observer);
  assert.equal(settled.dispatch?.state, "settled");
  assert.equal(settled.control, "stopped");
  assert.equal(settled.used, 1);
  assert.equal(settled.deadline, 1000);
  assert.equal(observer.hasRelease([lease!], "original-child-exited"), true);
  assert.equal(readFileSync(effects, "utf8"), `write ${id}\ncontinued ${id}\n`);
  assert.deepEqual(await drive(), settled);
});

test("loop/pipeline/lost-ack", { timeout: 10000 }, async t => {
  for (const cut of ["before-claim", "claimed-before-send", "effect-before-ack"] as const) await t.test(cut, async step => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "controller-lost-ack-")));
    const database = join(root, "task.db"), registry = join(root, "resources.db"), destination = join(root, "external-log");
    let store = new Store(database), resources = new ResourceRegistry(registry), controller = new DispatchController(store, () => 100);
    step.after(() => { store.close(); resources.close(); rmSync(root, { recursive: true, force: true }); });
    writeFileSync(destination, "");
    const writes = () => readFileSync(destination, "utf8").split("\n").filter(Boolean);
    const task = store.createTask("Verify the original replay effect", [{ kind: "plan-reference", provenance: "operator",
      body: JSON.stringify({ version: 1, path: "docs/exec-plans/active/replay.md", batch: "Replay", definition_digest: hash }) }]);
    const { taskId, version: taskVersion } = task;
    controller.initialize(taskId, 1, 1000);
    const id = "original", resource = workspaceClaim([root], "writer", "lost-ack-fixture"), owner = `task-controller:${taskId}`;
    controller.prepare({ id, taskId, taskVersion, planDigest: hash, resource, packetDigest: hash, grant: "authorized",
      routes: [{ id: "fixture", model: "fixture", access: "local", session: "writer", evidence: "qualified", available: true,
        contextLimit: 100, maximumCharge: 0, capabilities: ["write"] }], order: { implementation: ["fixture"] },
      assignment: { id: "Replay.I", workClass: "implementation", authorizedRoutes: ["fixture"], permittedAccess: ["local"],
        contextUnits: 100, chargeRemaining: 0, authorSessions: [], requiredCapabilities: ["write"], requiresExactModel: true } });
    const [lease] = resources.acquire([resource], owner, id);
    controller.bindLease(taskId, id, () => lease!.generation);
    let canObserve = false;
    const worker: BoundedWorker = {
      async send(intent) {
        appendFileSync(destination, `${intent.id}\n`);
        throw new Error("Fixture lost the external acknowledgement");
      },
      async observe(intent) {
        return canObserve && writes().includes(intent.id) ?
          { state: "terminal", outcomeReceipt: "original-effect", cleanupReceipt: "original-settled" } : { state: "unknown" };
      },
    };
    const drive = () => continueDispatch({ controller, resources, taskId, operationId: id,
      assertGrant(intent) { assert.equal(intent.grant, "authorized"); }, worker: () => worker });
    if (cut === "claimed-before-send") controller.claim(taskId, id, () => resources.assertHeld(lease!));
    if (cut === "effect-before-ack") assert.equal((await drive()).dispatch?.state, "unknown");
    assert.deepEqual(writes(), cut === "effect-before-ack" ? [id] : []);
    store.close(); resources.close();
    store = new Store(database); resources = new ResourceRegistry(registry); controller = new DispatchController(store, () => 200);
    for (let reconnect = 0; reconnect < 2; reconnect++) {
      const state = await drive();
      assert.equal(state.dispatch?.state, "unknown");
      assert.equal(state.dispatch?.leaseGeneration, lease!.generation);
      assert.equal(state.used, 1);
      assert.equal(state.deadline, 1000);
      assert.throws(() => resources.acquire([resource], "second-task", "retry"), /WORKSPACE_BUSY/);
    }
    canObserve = true;
    if (cut === "claimed-before-send") {
      assert.equal((await drive()).dispatch?.state, "unknown");
      assert.deepEqual(writes(), []);
      assert.equal(resources.inspect()[0]?.state, "held");
    } else {
      const complete = await drive();
      assert.equal(complete.dispatch?.receipt, "original-effect");
      assert.equal(complete.dispatch?.state, "settled");
      assert.equal(resources.hasRelease([lease!], "original-settled"), true);
      assert.deepEqual(await drive(), complete);
      assert.deepEqual(writes(), [id]);
    }
  });
});

for (const trigger of ["expired-grant", "changed-session"] as const) test(`loop/controller/${trigger}`, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "controller-revocation-")));
  const database = join(root, "task.db"), resources = new ResourceRegistry(join(root, "resources.db"));
  let store = new Store(database);
  t.after(() => { store.close(); resources.close(); rmSync(root, { recursive: true, force: true }); });
  const plan = { version: 1, path: "docs/exec-plans/active/replay.md", batch: "Replay", definition_digest: hash };
  const task = store.createTask("Keep saved edits in order", [{
    kind: "plan-reference", provenance: "operator", body: JSON.stringify(plan),
  }]);
  let time = 100, selectedSession = "author-1", sends = 0;
  let controller = new DispatchController(store, () => time);
  controller.initialize(task.taskId, 2, 1000);
  const claim = workspaceClaim([root], "writer", "revocation-fixture"), id = "original-operation";
  const binding = { id, taskId: task.taskId, taskVersion: task.version, planDigest: hash, packetDigest: hash, grant: "captured-grant",
    resource: claim, routes: [{ id: "fixture", model: null, access: "local" as const, session: selectedSession, evidence: "receipt",
      available: true, contextLimit: 100, maximumCharge: 0, capabilities: ["execute-approved-workflow"] }], order: { tooling: ["fixture"] },
    assignment: { id: "Replay.I", workClass: "tooling" as const, authorizedRoutes: ["fixture"], permittedAccess: ["local"] as const,
      contextUnits: 0, chargeRemaining: 0, authorSessions: [], requiredCapabilities: ["execute-approved-workflow"], requiresExactModel: false } };
  controller.prepare(binding);
  const owner = `task-controller:${task.taskId}`;
  const leases = resources.acquire([claim], owner, id);
  controller.bindLease(task.taskId, id, () => leases[0]!.generation);
  store.close();
  store = new Store(database);
  controller = new DispatchController(store, () => time);
  if (trigger === "expired-grant") time = 601;
  else selectedSession = "author-2";
  const run = () => continueDispatch({
    controller, resources, taskId: task.taskId, operationId: id,
    assertGrant(intent) {
      assert.equal(intent.grant, "captured-grant");
      if (time > 600) throw new UnsentDispatchRefusal("fixture-grant-expired");
      if (selectedSession !== binding.routes[0]!.session) throw new UnsentDispatchRefusal("fixture-session-changed");
    },
    worker: () => ({
      async send() { sends++; throw new Error("A revoked grant reached native dispatch"); },
      async observe() { throw new Error("There can be no original native submission"); },
    }),
  });
  const result = await run();
  assert.equal(result.dispatch?.state, "withdrawn");
  assert.equal(result.dispatch?.refusal, trigger === "expired-grant" ? "fixture-grant-expired" : "fixture-session-changed");
  assert.equal(result.used, 0);
  assert.equal(sends, 0);
  assert.equal(resources.hasRelease(leases, `controller-stopped-before-send:${id}`), true);
  assert.deepEqual(await run(), result);
});
