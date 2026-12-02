import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { designRouteBinding, recordDesignApproval, type DesignLane } from "../../harness/src/controller/design-approval.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import type { Route } from "../../harness/src/controller/routing.ts";
import { contentAddress, Store } from "../../harness/src/store/store.ts";
import { continueDispatch, UnsentDispatchRefusal, type BoundedWorker } from "../src/controller-execution.ts";
import { ResourceRegistry } from "../src/resources.ts";
import { workspaceClaim } from "../src/workspace-claims.ts";

const route: Route = { id: "fixture-research", model: "research-model", access: "subscription",
  session: "research-session", evidence: "qualified-route", available: true, contextLimit: 2000,
  maximumCharge: null, capabilities: ["read"] };
const briefDigest = contentAddress("Reviewed design brief");

function fixture(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "design-controller-")));
  const database = join(folder, "task.db"), store = new Store(database);
  const resources = new ResourceRegistry(join(folder, "resources.db"));
  t.after(() => { store.close(); resources.close(); rmSync(folder, { recursive: true, force: true }); });
  const task = store.createTask("A rough local request", []);
  const taskId = task.taskId;
  const controller = (lane?: DesignLane, source = store) => new DispatchController(source, () => 100, lane);
  const operation = (id: string, lane: DesignLane, destination: "local-only" | "cloud-allowed" = "cloud-allowed") => {
    const packetDigest = contentAddress(id);
    const selected: Route = { ...route, id, session: id, access: destination === "local-only" ? "local" : "subscription" };
    const approval = { ...lane, operation: id, taskVersion: task.version, briefDigest, packetDigest,
      route: designRouteBinding(selected), destination };
    const input = { id, taskId, taskVersion: task.version, planDigest: null,
      design: { approval: recordDesignApproval(store, taskId, approval), briefDigest },
      grant: "exact-provider-authorization", packetDigest, resource: workspaceClaim([folder], "reader", id),
      routes: [selected], order: { [lane.workClass]: [id] },
      assignment: { id, workClass: lane.workClass, authorizedRoutes: [id], permittedAccess: [selected.access],
        contextUnits: 100, chargeRemaining: null, authorSessions: [], requiredCapabilities: ["read"], requiresExactModel: true },
    };
    return { approval, input };
  };
  return { task, taskId, store, resources, database, operation, controller };
}

test("design/controller-scope", t => {
  const f = fixture(t), lane = { workClass: "research", slot: 0 } as const;
  const design = f.controller(lane), implementation = f.controller();
  design.initialize(f.taskId, 2, 1000);
  implementation.initialize(f.taskId, 1, 1500);
  const { approval, input } = f.operation("research", lane, "local-only");
  assert.equal(recordDesignApproval(f.store, f.taskId, approval), input.design.approval);
  assert.throws(() => recordDesignApproval(f.store, f.taskId, { ...approval, destination: "cloud-allowed" }), /design-approval-conflict/);
  assert.throws(() => implementation.prepare(input), /dispatch-scope-changed/);
  assert.throws(() => design.prepare({ ...input, design: { ...input.design, approval: contentAddress("Unreviewed draft") } }),
    /design-approval-required/);
  assert.throws(() => design.prepare({ ...input, design: { ...input.design, briefDigest: contentAddress("Raw transcript") } }),
    /design-approval-required/);
  assert.throws(() => design.prepare({ ...input, packetDigest: contentAddress("Changed provider packet") }),
    /design-approval-required/);
  const disguised = { ...input.design, id: input.id };
  assert.throws(() => design.prepare({ ...input, id: "different-operation", design: disguised }), /dispatch-scope-changed/);
  assert.throws(() => design.prepare({ ...input, assignment: { ...input.assignment, permittedAccess: ["subscription"] } }),
    /design-destination-refused/);
  assert.throws(() => design.prepare({ ...input, assignment: { ...input.assignment, requiredCapabilities: ["write"] } }),
    /design-assignment-invalid/);
  const local = { ...input, routes: input.routes.map(row => ({ ...row, access: "local" as const })),
    assignment: { ...input.assignment, permittedAccess: ["local"] as const } };
  const mutatingRoute = { ...local, routes: local.routes.map(row => ({ ...row, capabilities: ["read", "write"] })) };
  assert.throws(() => design.prepare(mutatingRoute), /no-eligible-auto-route/);
  assert.throws(() => design.prepare({ ...local, routes: local.routes.map(row => ({ ...row, model: "unapproved-model" })) }),
    /no-eligible-auto-route/);
  const otherLane = f.controller({ ...lane, slot: 1 });
  otherLane.initialize(f.taskId, 2, 1000);
  assert.throws(() => otherLane.prepare(local), /design-approval-required/);
  const prepared = design.prepare(local);
  assert.deepEqual(design.prepare(local), prepared);
  design.bindLease(f.taskId, input.id, () => 1);
  f.store.reviseTask(f.taskId, [{ kind: "acceptance", provenance: "operator", body: "New criterion" }]);
  assert.throws(() => design.claim(f.taskId, input.id, () => assert.fail("A stale brief cannot send")), /design-revision-changed/);
  assert.equal(design.canWithdraw(f.taskId, design.read(f.taskId)!), true);
  assert.equal(design.read(f.taskId)?.used, 0);
  assert.equal(implementation.read(f.taskId)?.dispatch, null);
});

test("operator task controls also gate design work started before an implementation allowance", t => {
  const f = fixture(t), lane = { workClass: "architecture", slot: 0 } as const;
  const task = f.controller(), design = f.controller(lane);
  design.initialize(f.taskId, 2, 1000);
  const input = f.operation("architecture", lane).input;
  const control = (command: "pause" | "resume" | "stop") => task.applyControl({ taskId: f.taskId, taskVersion: 1,
    expectedControlRevision: task.controlSnapshot(f.taskId)!.revision, commandId: command, command });
  assert.equal(control("pause").state.control, "paused");
  assert.throws(() => design.prepare(input), /controller-not-runnable/);
  assert.equal(control("resume").state.control, "runnable");
  design.prepare(input);
  design.bindLease(f.taskId, input.id, () => 1);
  control("stop");
  assert.equal(design.canWithdraw(f.taskId, design.read(f.taskId)!), true);
  assert.throws(() => design.claim(f.taskId, input.id, () => assert.fail("A stopped task cannot send")), /dispatch-not-claimable/);
  const nextLane = f.controller({ workClass: "writing", slot: 0 });
  assert.equal(nextLane.initialize(f.taskId, 2, 1000).control, "stopped");
  assert.equal(task.initialize(f.taskId, 4, 2000).control, "stopped");
  assert.equal(nextLane.read(f.taskId)?.used, 0);
});

test("design/controller-recovery", { timeout: 10_000 }, async t => {
  const f = fixture(t), research = { workClass: "research", slot: 0 } as const,
    contributor = { workClass: "architecture", slot: 0 } as const, writing = { workClass: "writing", slot: 0 } as const;
  const contributorStore = new Store(f.database);
  t.after(() => contributorStore.close());
  const lead = f.controller(research), reviewer = f.controller(contributor, contributorStore), writer = f.controller(writing);
  const leadJob = f.operation("lead", research).input, reviewJob = f.operation("contributor", contributor).input,
    writerJob = f.operation("write", writing).input;
  const implementation = f.controller();
  implementation.initialize(f.taskId, 4, 2000);
  lead.initialize(f.taskId, 2, 1000);
  assert.throws(() => reviewer.initialize(f.taskId, 2, 2000), /allowance-conflict/);
  reviewer.initialize(f.taskId, 2, 1000);
  writer.initialize(f.taskId, 2, 1000);
  lead.prepare(leadJob);
  reviewer.prepare(reviewJob);
  writer.prepare(writerJob);
  let releaseLead!: () => void;
  const overlap = new Promise<void>(resolve => { releaseLead = resolve; });
  let sends = 0;
  const completed = async () => ({ state: "terminal" as const, outcomeReceipt: "original", cleanupReceipt: "closed" });
  const run = (controller: DispatchController, operationId: string, worker: BoundedWorker) =>
    continueDispatch({ controller, resources: f.resources, taskId: f.taskId, operationId, assertGrant() {}, worker: () => worker });
  const leadResult = run(lead, leadJob.id, {
    async send() { sends++; await overlap; throw new Error("Lost acknowledgement"); },
    observe: completed,
  });
  const reviewResult = run(reviewer, reviewJob.id, {
    async send() {
      sends++;
      assert.equal(f.resources.inspect().filter(row => row.state === "held").length, 2);
      return completed();
    },
    observe: completed,
  }).finally(releaseLead);
  assert.equal((await reviewResult).dispatch?.state, "settled");
  assert.equal((await leadResult).dispatch?.state, "unknown");
  const skipped = await run(writer, writerJob.id, {
    async send() { assert.fail("A third reader cannot exceed the design allowance"); },
    observe: completed,
  });
  assert.equal(skipped.dispatch?.state, "withdrawn");
  assert.equal(writer.withdrawnOperation(f.taskId, writerJob.id)?.state, "withdrawn");
  assert.throws(() => writer.prepare(f.operation("write-again", writing).input), /dispatch-allowance-exhausted/);
  const reopened = new Store(f.database);
  try {
    const recovered = await run(f.controller(research, reopened), leadJob.id, {
      async send() { assert.fail("Recovery cannot resubmit an unknown operation"); },
      observe: completed,
    });
    assert.equal(recovered.used, 2);
    assert.equal(recovered.dispatch?.state, "settled");
    assert.equal(recovered.dispatch?.receipt, "original");
  } finally { reopened.close(); }
  assert.equal(sends, 2);
  assert.equal(implementation.read(f.taskId)?.used, 0);
  assert.equal(f.resources.inspect().filter(row => row.state === "held").length, 0);
});

test("design/controller-renewal", t => {
  const f = fixture(t), research = { workClass: "research", slot: 0 } as const, contributor = { workClass: "architecture", slot: 0 } as const;
  const lead = f.controller(research), other = f.controller(contributor), implementation = f.controller();
  const original = f.operation("before-renewal", research).input, successor = f.operation("after-renewal", contributor).input;
  implementation.initialize(f.taskId, 9, 100_000);
  lead.initialize(f.taskId, 1, 100_000);
  other.initialize(f.taskId, 1, 100_000);
  const renewal = () => ({ taskId: f.taskId, taskVersion: 1, expectedBudget: lead.designAllowance(f.taskId)!.version,
    requestId: "renewal", limit: 3, durationMs: 60_000, authority: contentAddress("reviewed allowance") });
  assert.throws(() => lead.renewDesignAllowance(renewal(), () => {}), /allowance-not-renewable/);
  lead.prepare(original);
  lead.bindLease(f.taskId, original.id, () => 1);
  lead.claim(f.taskId, original.id, () => {});
  lead.unknown(f.taskId, original.id);
  assert.equal(other.designAllowance(f.taskId)?.canRenew, false);
  assert.throws(() => other.renewDesignAllowance(renewal(), () => {}), /allowance-not-renewable/);
  lead.recordTerminal(f.taskId, original.id, "original-result", "original-cleanup");
  assert.throws(() => other.renewDesignAllowance(renewal(), () => {}), /allowance-not-renewable/);
  lead.settle(f.taskId, original.id);
  assert.equal(other.designAllowance(f.taskId)?.canRenew, true);
  const request = renewal(), next = other.renewDesignAllowance(request, () => {});
  assert.equal(next.limit, 3);
  assert.equal(next.used, 0);
  assert.equal(next.deadline, 60_100);
  assert.ok(next.window);
  assert.throws(() => other.renewDesignAllowance({ ...request, requestId: "stale" }, () => {}), /allowance-changed/);
  assert.throws(() => other.renewDesignAllowance({ ...request, limit: 4 }, () => {}), /request-conflict/);
  other.prepare(successor);
  other.bindLease(f.taskId, successor.id, () => 1);
  other.claim(f.taskId, successor.id, () => {});
  assert.equal(lead.designAllowance(f.taskId)?.used, 1);
  assert.equal(lead.designAllowance(f.taskId)?.window, next.window);
  assert.equal(lead.settledOperation(f.taskId, original.id)?.receipt, "original-result");
  assert.equal(lead.prepare(original).dispatch?.state, "settled");
  assert.deepEqual(lead.renewDesignAllowance(request, () => assert.fail("Replay cannot reauthorize")), next);
  assert.equal(implementation.read(f.taskId)?.limit, 9);
  assert.equal(f.store.latestEvent(f.taskId, "design-allowance-renewed")?.eventId, next.window);
});

test("design/controller-renewal-expiry", t => {
  const f = fixture(t), lane = { workClass: "writing", slot: 0 } as const;
  let clock = 100;
  const writer = new DispatchController(f.store, () => clock, lane);
  const input = f.operation("old-window", lane).input;
  writer.initialize(f.taskId, 4, 100_000);
  writer.prepare(input);
  clock = 86_000;
  const renew = (requestId: string, taskVersion = 1) => writer.renewDesignAllowance({ taskId: f.taskId, taskVersion,
    expectedBudget: writer.designAllowance(f.taskId)!.version, requestId, limit: 4, durationMs: 60_000,
    authority: contentAddress("confirmed renewal") }, () => {});
  assert.throws(() => renew("queued"), /allowance-not-renewable/);
  writer.bindLease(f.taskId, input.id, () => 1);
  assert.throws(() => renew("prepared"), /allowance-not-renewable/);
  clock = 101_000;
  writer.beginWithdrawal(f.taskId, input.id);
  assert.throws(() => renew("withdrawing"), /allowance-not-renewable/);
  writer.withdraw(f.taskId, input.id, () => {});
  writer.setControl(f.taskId, "pause");
  assert.throws(() => renew("paused"), /allowance-not-renewable/);
  writer.setControl(f.taskId, "resume");
  f.store.reviseTask(f.taskId, [{ kind: "acceptance", provenance: "operator", body: "Keep distinct items." }], { expectedVersion: 1 });
  assert.throws(() => renew("stale-revision"), /design-revision-changed/);
  assert.equal(renew("current", 2).used, 0);
  writer.setControl(f.taskId, "stop");
  clock += 90_000;
  assert.throws(() => renew("stopped", 2), /allowance-not-renewable/);
});

test("a definitive refusal gives the shared design allowance back exactly once", async t => {
  const f = fixture(t), research = { workClass: "research", slot: 0 } as const,
    writing = { workClass: "writing", slot: 0 } as const;
  const lead = f.controller(research), writer = f.controller(writing);
  lead.initialize(f.taskId, 1, 1000);
  writer.initialize(f.taskId, 1, 1000);
  const rejected = f.operation("preflight-refusal", research).input;
  const refunded = f.operation("proven-unsent", research).input;
  const run = (operationId: string, refuseInPreflight: boolean) => continueDispatch({
    taskId: f.taskId, operationId, controller: lead, resources: f.resources,
    assertGrant(_intent, phase) { if (refuseInPreflight && phase === "send") throw new UnsentDispatchRefusal("Grant removed"); },
    worker: () => ({
      async send() {
        assert.equal(refuseInPreflight, false);
        assert.equal(writer.read(f.taskId)?.used, 1);
        return { state: "not-started", outcomeReceipt: "refused", cleanupReceipt: "closed" };
      },
      async observe() { assert.fail("A confirmed unsent job has no provider effect to observe"); },
    }),
  });
  lead.prepare(rejected);
  assert.equal((await run(rejected.id, true)).dispatch?.state, "withdrawn");
  assert.equal(writer.read(f.taskId)?.used, 0);
  lead.prepare(refunded);
  assert.equal((await run(refunded.id, false)).dispatch?.notStarted, true);
  lead.recordTerminal(f.taskId, refunded.id, "refused", "closed", true);
  assert.equal(writer.read(f.taskId)?.used, 0);
  assert.ok(writer.prepare(f.operation("write", writing).input).dispatch);
});

test("design history keeps older unresolved work after the recent drafts fill the view", t => {
  const f = fixture(t);
  const started = (id: string) => f.store.appendEvent(f.taskId, "desktop-design-intent", { request: { operationId: id } });
  const pending = started("still-running");
  for (let index = 0; index < 12; index++) {
    const id = `finished-${index}`;
    started(id);
    f.store.appendEvent(f.taskId, "design-dispatch-settled", { id });
  }
  const history = f.store.desktopDesignIntents(f.taskId);
  assert.equal(history.length, 9);
  assert.equal(history.at(-1)?.eventId, pending.eventId);
  f.store.appendEvent(f.taskId, "dispatch-withdrawn", { id: "still-running" });
  assert.equal(f.store.desktopDesignIntents(f.taskId).length, 8);
});
