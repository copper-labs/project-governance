import { test } from "node:test";
import assert from "node:assert/strict";
import { digest } from "../src/core.ts";
import { graphEventIdentity, validateGraphBatch, validateGraphLookup, type GraphChange, type GraphEvent,
  type GraphNodeKey, type TrustedGraphBinding, type GraphEdge, type GraphCapabilities, type GraphLookup } from "../src/learning-graph-port.ts";

const scope = { origin: "developer-local", project: "fixture" };
const binding: TrustedGraphBinding = {
  scope, issuer: "harness", principal: "operator", profile: "local", actions: ["project"], visibility: ["project"], sharing: ["shareable"],
};
const task: GraphNodeKey = { ...scope, kind: "Task", id: "T1", revision: "2" };
const plan: GraphNodeKey = { ...scope, kind: "Plan", id: "P1", revision: "3" };

function envelope(change: GraphChange, sequence: number): GraphEvent {
  const event = { ...change, sequence, owner: "task-ledger", sourceId: task.id, sourceRevision: task.revision };
  return { ...event, eventId: graphEventIdentity(scope, event), payloadDigest: digest(change) };
}

test("graph event identity binds revisions and endpoints independently of payload", () => {
  const assertion: { operation: "edge-assert"; value: GraphEdge & { relation: "executes" } } = { operation: "edge-assert", value: {
    ...scope, id: "E1", revision: "1", relation: "executes", from: task, to: plan, assertedBy: "task-ledger",
    source: task, visibility: "project", sharingClass: "shareable",
  } };
  const original = envelope(assertion, 1);
  const revisedAttributes = envelope({ ...assertion, value: { ...assertion.value, visibility: "private" } }, 2);
  assert.equal(revisedAttributes.eventId, original.eventId);
  assert.notEqual(revisedAttributes.payloadDigest, original.payloadDigest);
  const oldTarget = envelope({ ...assertion, value: { ...assertion.value, to: { ...plan, revision: "2" } } }, 1);
  assert.notEqual(oldTarget.eventId, original.eventId);
  const batch = { ...scope, generation: "initial", expectedPosition: 0, events: [original] };
  assert.doesNotThrow(() => validateGraphBatch(batch, binding));
  assert.throws(() => validateGraphBatch({ ...batch, events: [{ ...original, payloadDigest: revisedAttributes.payloadDigest }] }, binding),
    /graph-invalid-event/);
  assert.throws(() => validateGraphBatch({ ...batch, events: [envelope({
    ...assertion, value: { ...assertion.value, to: { ...plan, project: "another-project" } },
  }, 1)] }, binding), /graph-invalid-reference/);
  assert.throws(() => validateGraphBatch({ ...batch, events: [envelope({
    ...assertion, value: { ...assertion.value, relation: "usesRun" },
  }, 1)] }, binding), /graph-invalid-edge/);
  assert.throws(() => validateGraphBatch({ ...batch, expectedPosition: 1 }, binding), /graph-invalid-event/);
  assert.throws(() => validateGraphBatch(batch, { ...binding, actions: ["read"] }), /graph-projection-unauthorized/);
  const leaked = { ...assertion.value, transcript: "raw private conversation" };
  assert.throws(() => validateGraphBatch({ ...batch, events: [envelope({ ...assertion, value: leaked }, 1)] }, binding),
    /graph-invalid-edge/);
  assert.throws(() => validateGraphBatch({ ...batch, events: [envelope({
    ...assertion, value: { ...assertion.value, id: "x".repeat(4096) },
  }, 1)] }, binding), /graph-event-payload-bound/);
});


test("graph lookup enforces the scope and negotiated bounds before reading", () => {
  const caps: GraphCapabilities = { version: 2, profiles: ["local"], typedEdges: true, orderedWithdrawal: true,
    boundedResponses: true, cancellation: true, lessons: true, lineage: true, maximumBytes: 8192,
    maximumItems: 20, maximumDepth: 4, maximumVisits: 50 };
  const reader: TrustedGraphBinding = { ...binding, actions: ["read"] };
  const lookup: GraphLookup = { kind: "lineage", scope, start: task, freshness: { generation: "g1", minimumPosition: 4 },
    maximumItems: 5, maximumBytes: 1024, maximumVisits: 4, maximumDepth: 2, direction: "outgoing",
    relations: ["executes"], deadlineAt: 1000 };
  assert.equal(validateGraphLookup(lookup, reader, caps, 999), "ready");
  assert.equal(validateGraphLookup(lookup, reader, caps, 1000), "deadline");
  assert.equal(validateGraphLookup(lookup, { ...reader, profile: "hosted" }, caps, 999), "unsupported");
  assert.throws(() => validateGraphLookup({ ...lookup, maximumVisits: 55 }, reader, caps, 999), /graph-lookup-bounds/);
  assert.throws(() => validateGraphLookup({ ...lookup, start: { ...task, project: "other" } }, reader, caps, 999), /graph-read-unauthorized/);
});
