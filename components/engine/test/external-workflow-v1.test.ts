import assert from "node:assert/strict";
import test from "node:test";
import {
  applyExternalWorkflow, externalWorkflowRequest, observeExternalWorkflow,
  type ExternalWorkflowBinding, type ExternalWorkflowGateway, type ExternalWorkflowHost,
  type ExternalWorkflowIntent, type ExternalWorkflowRequest,
} from "../src/external-workflow-v1.ts";

const hash = (character: string) => "sha256:" + character.repeat(64);
const intent = (): ExternalWorkflowIntent => ({
  operationId: "fixture-operation", projectId: "fixture-project", worktreeId: "fixture-worktree",
  taskId: "fixture-task", taskVersion: 3, policyRevision: "policy-1", authorityRef: "confirmation-1",
  expiresAt: "2099-01-01T00:00:00.000Z", capabilityId: "fixture.environment", implementationDigest: hash("a"),
  target: "fixture:region:environment", artifactDigest: hash("b"), preparedRef: "provider:prepared-1", preparedDigest: hash("c"),
});

function bindingOf(request: Readonly<ExternalWorkflowRequest>): ExternalWorkflowBinding {
  return { operationId: request.operationId, bindingDigest: request.bindingDigest };
}

const complete = (binding: ExternalWorkflowBinding) => ({
  ...binding, state: "succeeded", outstandingEffects: false, receipt: { ref: "provider:receipt-1", digest: hash("d") },
});
const pending = (binding: ExternalWorkflowBinding) => ({
  ...binding, state: "pending", outstandingEffects: true, receipt: null,
});

function fixture(approved = intent()) {
  const calls: string[] = [];
  const expected = externalWorkflowRequest(approved);
  const approval = {
    bindingDigest: expected.bindingDigest, authorityRef: approved.authorityRef,
    implementationDigest: approved.implementationDigest, grantedOperations: ["apply"],
  };
  let reserved: ExternalWorkflowBinding | undefined;
  const gateway: ExternalWorkflowGateway = {
    descriptor: { id: approved.capabilityId, implementationDigest: approved.implementationDigest,
      contractVersion: 1, engineMajor: 3, operations: ["apply"] },
    async reserve(request) {
      calls.push("reserve");
      if (reserved) return { ...reserved, state: "existing" };
      reserved = bindingOf(request);
      return { ...reserved, state: "reserved", claimRef: "fixture-one-use-claim" };
    },
    async dispatch(request, claim) {
      calls.push("dispatch");
      assert.equal(claim, "fixture-one-use-claim");
      assert.deepEqual(bindingOf(request), reserved);
      return complete(bindingOf(request));
    },
    async observe(binding) {
      calls.push("observe");
      assert.deepEqual(binding, reserved);
      return pending(binding);
    },
  };
  const host: ExternalWorkflowHost = { gateway, async resolveApproval() { calls.push("approve"); return approval; } };
  return { host, gateway, calls, approval, binding: bindingOf(expected) };
}

test("one task-bound approval cannot be reused for another effect or supplied in the input", async () => {
  const approved = intent(), { host, calls } = fixture(approved);
  for (const change of [
    { target: "fixture:another-environment" }, { artifactDigest: hash("e") }, { preparedDigest: hash("e") },
    { preparedRef: "provider:changed" }, { taskVersion: 4 }, { policyRevision: "policy-2" },
    { operationId: "replay-as-another-operation" }, { worktreeId: "another-worktree" }, { projectId: "another-project" },
  ]) await assert.rejects(applyExternalWorkflow({ ...approved, ...change }, host), /approval refused/);
  await assert.rejects(applyExternalWorkflow({ ...approved, implementationDigest: hash("e") }, host), /capability differs/);
  await assert.rejects(applyExternalWorkflow({ ...approved, claimRef: "caller-generated" }, host), /invalid external workflow fields/);
  assert.ok(calls.every(call => call === "approve"));
});

test("missing, expired and revoked approvals cannot dispatch", async () => {
  const approved = intent(), { host, calls, approval } = fixture(approved);
  const originalResolve = host.resolveApproval;
  await assert.rejects(applyExternalWorkflow(approved, { ...host, resolveApproval: async () => null }), /approval refused/);
  const expired = { ...approved, expiresAt: "2000-01-01T00:00:00.000Z" };
  const expiredHost = fixture(expired).host;
  await assert.rejects(applyExternalWorkflow(expired, expiredHost), /approval refused/);
  host.resolveApproval = async request => calls.includes("reserve") ? null : originalResolve(request);
  const result = await applyExternalWorkflow(approved, host);
  assert.equal(result.state, "unknown");
  assert.equal(result.outstandingEffects, true);
  assert.deepEqual(calls, ["approve", "reserve"]);
  assert.equal(approval.bindingDigest, result.bindingDigest);
});

test("only the original reservation can dispatch when requests race", async () => {
  const approved = intent(), { host, calls, binding } = fixture(approved);
  const results = await Promise.all([applyExternalWorkflow(approved, host), applyExternalWorkflow(approved, host)]);
  assert.deepEqual(results.map(result => result.state).sort(), ["pending", "succeeded"]);
  assert.deepEqual(results.find(result => result.state === "succeeded"), complete(binding));
  assert.equal(calls.filter(call => call === "dispatch").length, 1);
  assert.equal(calls.filter(call => call === "observe").length, 1);
});

test("a lost dispatch reply preserves the original identity and a separate observer can settle it", async () => {
  const approved = intent(), { host, gateway, calls, binding } = fixture(approved);
  let retained: unknown;
  const dispatch = gateway.dispatch;
  gateway.dispatch = async (request, claim) => {
    retained = await dispatch(request, claim);
    throw new Error("response lost after provider acceptance");
  };
  const result = await applyExternalWorkflow(approved, host);
  assert.deepEqual(result, { ...binding, state: "unknown", outstandingEffects: true, receipt: null });
  assert.equal((await applyExternalWorkflow(approved, host)).state, "pending");
  assert.equal(calls.filter(call => call === "dispatch").length, 1);
  const observer: ExternalWorkflowGateway = { ...gateway, async observe() { return structuredClone(retained); } };
  assert.deepEqual(await observeExternalWorkflow(binding, observer), complete(binding));
});

test("uncertain or mismatched reservations never start provider dispatch", async () => {
  const approved = intent(), { host, gateway, calls, binding } = fixture(approved);
  gateway.reserve = async () => { throw new Error("lost before reserve acknowledgment"); };
  assert.equal((await applyExternalWorkflow(approved, host)).state, "unknown");
  gateway.reserve = async () => ({ ...binding, bindingDigest: hash("f"), state: "reserved", claimRef: "fixture-claim" });
  assert.equal((await applyExternalWorkflow(approved, host)).state, "unknown");
  assert.ok(!calls.includes("dispatch"));
});

test("invalid receipts never settle a pending operation", async () => {
  const { gateway, binding } = fixture();
  const terminal = complete(binding);
  for (const report of [
    { ...terminal, operationId: "another-operation" }, { ...terminal, bindingDigest: hash("f") },
    { ...terminal, receipt: null }, { ...terminal, receipt: { ref: "receipt", digest: "not-a-digest" } },
    { ...terminal, state: "cancelled", outstandingEffects: true }, { ...pending(binding), outstandingEffects: false },
  ]) {
    gateway.observe = async () => report;
    assert.equal((await observeExternalWorkflow(binding, gateway)).state, "unknown");
  }
  gateway.observe = async () => ({ ...terminal, state: "failed" });
  assert.equal((await observeExternalWorkflow(binding, gateway)).state, "failed");
  gateway.observe = async () => { throw new Error("readback unavailable"); };
  assert.equal((await observeExternalWorkflow(binding, gateway)).outstandingEffects, true);
});

test("an adapter replacement while awaiting approval cannot use the original reservation", async () => {
  const approved = intent(), { host, gateway, calls, approval } = fixture(approved);
  host.resolveApproval = async () => {
    if (calls.includes("reserve")) host.gateway = { ...gateway };
    return approval;
  };
  const result = await applyExternalWorkflow(approved, host);
  assert.equal(result.state, "unknown");
  assert.deepEqual(calls, ["reserve"]);
});

test("a lost durable reservation is observed until the gateway retires the unused claim", async () => {
  const approved = intent(), { host, gateway, calls, binding } = fixture(approved);
  const reserve = gateway.reserve;
  let acknowledgementLost = true;
  gateway.reserve = async request => {
    const reservation = await reserve(request);
    if (acknowledgementLost) {
      acknowledgementLost = false;
      throw new Error("lost acknowledgment after durable reserve");
    }
    return reservation;
  };
  assert.equal((await applyExternalWorkflow(approved, host)).state, "unknown");
  assert.equal((await applyExternalWorkflow(approved, host)).state, "pending");
  const retired = { ...binding, state: "cancelled", outstandingEffects: false,
    receipt: { ref: "journal:retired-reservation", digest: hash("a") } };
  const observer = { ...gateway, async observe() { return retired; } };
  assert.deepEqual(await observeExternalWorkflow(binding, observer), retired);
  assert.ok(!calls.includes("dispatch"));
});
