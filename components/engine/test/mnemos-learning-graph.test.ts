import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "../src/core.ts";
import { graphEventIdentity, type GraphChange, type GraphEdge, type GraphLookup, type GraphNode,
  type GraphNodeKey, type OwnerEventBatch, type TrustedGraphBinding } from "../src/learning-graph-port.ts";
import { MnemosEvidenceClient, MnemosOwnerRefused } from "../src/mnemos-evidence-client.ts";
import { MnemosLearningGraph } from "../src/mnemos-learning-graph.ts";
import { DesktopLocalKnowledge } from "../src/desktop-local-knowledge.ts";
import { desktopGraphScope, enqueueDesktopPlan } from "../src/desktop-graph-outbox.ts";

const executable = process.env.GOVERNANCE_TEST_MNEMOS_OWNER;
const checksum = process.env.GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST;
const installation = process.env.GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION;
const scope = { origin: "test-owner", project: "test-project" };
const writerBinding: TrustedGraphBinding = { scope, issuer: "fixture", principal: "fixture-writer",
  profile: "local", actions: ["read", "project"], visibility: ["project", "protected"], sharing: ["local-only", "shareable"] };
const readerBinding: TrustedGraphBinding = { ...writerBinding, principal: "fixture-reader",
  actions: ["read"], visibility: ["project"], sharing: ["shareable"] };

function node(kind: GraphNode["kind"], id: string, hidden = false): GraphNode {
  return { ...scope, kind, id, revision: "1", owner: scope.origin, contentDigest: digest(id), ownerLocator: id,
    visibility: hidden ? "protected" : "project", sharingClass: hidden ? "local-only" : "shareable" };
}
function key({ origin, project, id, kind, revision }: GraphNodeKey): GraphNodeKey { return { origin, project, id, kind, revision }; }
function edge(id: string, from: GraphNode, to: GraphNode): GraphEdge {
  return { ...scope, id, revision: "1", relation: "checks", from: key(from), to: key(to), source: key(from),
    assertedBy: scope.origin, visibility: "project", sharingClass: "shareable" };
}
function batch(expectedPosition: number, changes: GraphChange[], source: string, stream = scope): OwnerEventBatch {
  return { ...stream, expectedPosition, generation: "first", events: changes.map((change, index) => {
    const envelope = { ...change, owner: stream.origin, sourceId: source, sourceRevision: "1" };
    return { ...envelope, sequence: expectedPosition + index + 1, eventId: graphEventIdentity(stream, envelope),
      payloadDigest: digest(change) };
  }) };
}

test("graph/contract-replay", {
  skip: process.platform !== "darwin" || !executable || !checksum || !installation, timeout: 120000,
}, async () => {
  assert.ok(executable && checksum && installation);
  const artifact = { executable: realpathSync(executable), digest: checksum, installation };
  const signal = AbortSignal.timeout(100000);
  let client = await MnemosEvidenceClient.open(artifact, signal);
  let writer = new MnemosLearningGraph(client), reader = new MnemosLearningGraph(client);
  try {
    await assert.rejects(MnemosEvidenceClient.open(artifact, signal),
      error => error instanceof MnemosOwnerRefused && error.message === "busy");
    await writer.open(writerBinding, signal);
    await reader.open(readerBinding, signal);
    const shared = node("CheckRun", "public-run"), hidden = node("CheckRun", "protected-run", true),
      candidate = node("Candidate", "candidate");
    const sharedEdge = edge("public-edge", shared, candidate), hiddenEdge = edge("protected-edge", hidden, candidate);
    const first = batch(0, [
      { operation: "node-assert", value: shared }, { operation: "node-assert", value: hidden },
      { operation: "node-assert", value: candidate }, { operation: "edge-assert", value: sharedEdge },
      { operation: "edge-assert", value: hiddenEdge },
    ], "first");
    const published = await writer.project(first, signal);
    assert.deepEqual(published, { ...scope, generation: "first", position: 5, replay: false });
    assert.deepEqual(await writer.project(first, signal), { ...published, replay: true });
    await assert.rejects(writer.project(batch(0, [{ operation: "node-assert", value: candidate }], "conflict"), signal), /graph-replay-conflict/);
    await assert.rejects(writer.project(batch(6, [{ operation: "node-assert", value: candidate }], "gap"), signal), /graph-position-gap/);
    await assert.rejects(writer.project({ ...first, generation: "future" }, signal), /graph-generation-changed/);
    const lookup = (start: GraphNodeKey, direction: "incoming" | "outgoing"): GraphLookup => ({
      kind: "lineage", scope, start, direction, relations: ["checks"], maximumDepth: 1, maximumVisits: 1,
      maximumBytes: 32000, maximumItems: 4, freshness: { generation: "first" }, deadlineAt: Date.now() + 10000,
    });
    const before = await reader.retrieve(lookup(candidate, "incoming"), signal);
    assert.equal(before.state, "ready");
    assert.deepEqual(before.edges.map(row => row.id), ["public-edge"]);
    assert.doesNotMatch(JSON.stringify(before), /protected-(?:edge|run)/);
    const forward = await reader.retrieve(lookup(shared, "outgoing"), signal);
    assert.equal(forward.state, "ready");
    assert.deepEqual(forward.edges.map(row => row.id), ["public-edge"]);
    const backward = await reader.retrieve(lookup(shared, "incoming"), signal);
    assert.equal(backward.state, "ready");
    assert.deepEqual(backward.edges, []);
    await assert.rejects(reader.retrieve({ ...lookup(candidate, "incoming"), scope: { ...scope, project: "other" } }, signal),
      /graph-read-unauthorized/);
    assert.deepEqual(await reader.retrieve({ ...lookup(candidate, "incoming"), deadlineAt: 1 }, signal),
      { version: 2, state: "unavailable", reason: "deadline" });
    const retreat = batch(5, [{ operation: "node-retract", value: key(shared) }], "withdraw");
    assert.equal((await writer.project(retreat, signal)).position, 6);
    assert.equal((await writer.project(first, signal)).replay, true);
    await assert.rejects(writer.project(batch(6, [{ operation: "node-assert", value: shared }], "bad-resurrect"), signal),
      /graph-revision-retired/);
    await client.close();
    client = await MnemosEvidenceClient.open(artifact, signal);
    writer = new MnemosLearningGraph(client); reader = new MnemosLearningGraph(client);
    await writer.open(writerBinding, signal);
    await reader.open(readerBinding, signal);
    const after = await reader.retrieve(lookup(candidate, "incoming"), signal);
    assert.equal(after.state, "ready");
    assert.equal(after.coverage.position, 6);
    assert.deepEqual(after.edges, []);
    const all = await writer.retrieve(lookup(candidate, "incoming"), signal);
    assert.equal(all.state, "ready");
    assert.deepEqual(all.edges.map(row => row.id), ["protected-edge"]);
    let position = 6;
    const extra = Array.from({ length: 34 }, (_, index) => node("CheckRun", `fan-in-${index}`));
    for (let offset = 0; offset < extra.length; offset += 8) {
      const additions = extra.slice(offset, offset + 8).flatMap<GraphChange>(run => [
        { operation: "node-assert", value: run },
        { operation: "edge-assert", value: edge(`link-${run.id}`, run, candidate) },
      ]);
      position = (await writer.project(batch(position, additions, `fan-in-${offset}`), signal)).position;
    }
    const projected = await writer.project(batch(position, [{ operation: "node-retract", value: key(candidate) }], "large-withdrawal"), signal);
    assert.equal(projected.position, position + 1);
    const retired = await reader.retrieve(lookup(extra[33]!, "outgoing"), signal);
    assert.equal(retired.state, "ready");
    assert.equal(retired.coverage.position, position + 1);
    assert.equal(retired.edges.length, 0);
    assert.equal((await writer.project(first, signal)).replay, true);
    const overlap = { ...first, events: first.events.slice(0, 2) };
    assert.deepEqual(await writer.project(overlap, signal), { ...published, position: 2, replay: true });
    const matching = { ...node("Lesson", "exact-replay-lesson"), lesson: {
      triggers: [["stage:repair", "check:replay", "contract:persisted-id"], ["stage:repair", "symptom:duplicate", "contract:persisted-id"]],
      consumer: "local-code-worker", capabilities: ["edit-javascript"],
    } } satisfies GraphNode;
    const privateLesson: GraphNode = { ...matching, ...node("Lesson", "protected-guidance", true) };
    const lessonPosition = (await writer.project(batch(projected.position, [
      { operation: "node-assert", value: matching }, { operation: "node-assert", value: privateLesson },
    ], "lesson-fixture"), signal)).position;
    const lessonQuery: Extract<GraphLookup, { kind: "lessons" }> = {
      kind: "lessons", scope, task: "disposable", attempt: "repair-1", stage: "repair",
      observedKeys: ["check:replay", "contract:persisted-id"], consumer: "local-code-worker", capabilities: ["edit-javascript"],
      freshness: { generation: "first", minimumPosition: lessonPosition }, maximumBytes: 20000, maximumItems: 4,
      maximumVisits: 1, deadlineAt: Date.now() + 10000,
    };
    const advice = await reader.retrieve(lessonQuery, signal);
    assert.equal(advice.state, "ready");
    assert.deepEqual(advice.matches, [{ lesson: key(matching), matchedKeys: matching.lesson.triggers[0] }]);
    for (const mismatched of [
      { ...lessonQuery, stage: "research" }, { ...lessonQuery, capabilities: [] },
      { ...lessonQuery, observedKeys: ["check:replay"] }, { ...lessonQuery, consumer: "frontier-review" },
    ]) {
      const omitted = await reader.retrieve(mismatched, signal);
      assert.equal(omitted.state, "ready");
      assert.deepEqual(omitted.nodes, []);
    }
    const wiped = await writer.project(batch(lessonPosition, [{ operation: "node-retract", value: key(matching) }], "lesson-withdraw"), signal);
    const absent = await reader.retrieve({ ...lessonQuery, freshness: { generation: "first", minimumPosition: wiped.position } }, signal);
    assert.equal(absent.state, "ready");
    assert.deepEqual(absent.matches, []);
    const busyCandidate = node("Candidate", "scan-limited");
    let next = (await writer.project(batch(wiped.position, [{ operation: "node-assert", value: busyCandidate }], "scan-hub"), signal)).position;
    const neighbors = Array.from({ length: 130 }, (_, index) => node("CheckRun", `retired-check-${index}`));
    for (let offset = 0; offset < neighbors.length; offset += 8) {
      const group = neighbors.slice(offset, offset + 8);
      const changes = group.flatMap<GraphChange>(run => [
        { operation: "node-assert", value: run },
        { operation: "edge-assert", value: edge(`scan-edge-${run.id}`, run, busyCandidate) },
      ]);
      next = (await writer.project(batch(next, changes, `project-scan-${offset}`), signal)).position;
      next = (await writer.project(batch(next, group.map(run => ({ operation: "node-retract", value: key(run) })), `retire-scan-${offset}`), signal)).position;
    }
    const live = node("CheckRun", "live-scan-proof");
    next = (await writer.project(batch(next, [
      { operation: "node-assert", value: live },
      { operation: "edge-assert", value: edge("live-scan-edge", live, busyCandidate) },
    ], "live-scan"), signal)).position;
    const limited = await reader.retrieve(lookup(busyCandidate, "incoming"), signal);
    assert.equal(limited.state, "degraded", JSON.stringify(limited));
    assert.equal(limited.omission, "scan-limit");
    assert.deepEqual(limited.edges, []);
    let cleaned = 0;
    while (await writer.prune(signal)) assert.ok(++cleaned <= 140, "bounded maintenance did not drain");
    assert.ok(cleaned >= 130);
    const unblocked = await reader.retrieve(lookup(busyCandidate, "incoming"), signal);
    assert.equal(unblocked.state, "ready");
    assert.deepEqual(unblocked.edges.map(edge => edge.id), ["live-scan-edge"]);
    assert.equal(unblocked.coverage.position, next);
    const storageScope = digest(["graph-stream", scope]);
    const damagedId = digest(["first", "edge", "live-scan-edge", "1"]);
    const removed = await client.request(storageScope, { operation: "record", record: damagedId }, signal);
    const head = await client.request(storageScope, { operation: "checkpoint", slot: "graph-head-v2" }, signal);
    assert.ok(head.checkpoint && removed.records?.length === 1);
    const injected = await client.request(storageScope, { operation: "commit", retry: "fixture-damaged-edge",
      drafts: [], removals: [{ id: damagedId, revision: removed.records[0]!.revision }], checkpoints: [head.checkpoint] }, signal);
    assert.equal(injected.state, "ok");
    const delayed = node("CheckRun", "ordinary-retirement");
    const last = await writer.project(batch(next, [
      { operation: "node-retract", value: key(live) },
      { operation: "node-assert", value: delayed },
      { operation: "node-retract", value: key(delayed) },
    ], "contains-damaged-evidence"), signal);
    assert.equal(last.position, next + 3);
    assert.equal(await writer.prune(signal), true);
    assert.equal(await writer.prune(signal), true);
    assert.equal(await writer.prune(signal), false);
    assert.equal(await writer.maintenanceNeedsReview(signal), true);
  } finally { await client.close(); }
});

test("graph/rebuild-generation", {
  skip: process.platform !== "darwin" || !executable || !checksum || !installation, timeout: 60000,
}, async () => {
  assert.ok(executable && checksum && installation);
  const artifact = { executable: realpathSync(executable), digest: checksum, installation };
  const signal = AbortSignal.timeout(50000);
  const first = { ...scope, project: "rebuild-project-a" }, second = { ...scope, project: "rebuild-project-b" };
  const original = { ...node("Lesson", "shared-rule"), ...first, lesson: {
    triggers: [["stage:repair", "check:order"]], capabilities: [], consumer: "local-worker",
  } } satisfies GraphNode;
  const neighbor = { ...original, ...second };
  const initial = batch(0, [{ operation: "node-assert", value: original }], "approved-lesson", first);
  const other = batch(0, [{ operation: "node-assert", value: neighbor }], "approved-lesson", second);
  const withdrawal = batch(1, [{ operation: "node-retract", value: key(original) }], "withdraw", first);
  const generation = `rebuild-${"a".repeat(64)}`, competing = `rebuild-${"b".repeat(64)}`;
  const storage = digest(["graph-stream", first]), activeSlot = "graph-head-v2";
  const stagedSlot = digest(["graph-rebuild-head", generation]);
  let client = await MnemosEvidenceClient.open(artifact, signal);
  const open = async (scope: typeof first, writer: boolean) => {
    const graph = new MnemosLearningGraph(client);
    await graph.open({ ...(writer ? writerBinding : readerBinding), scope }, signal);
    return graph;
  };
  const query = (scope: typeof first, freshness: GraphLookup["freshness"] = {}): GraphLookup => ({
    kind: "lessons", scope, task: "rebuild", attempt: "followup", stage: "repair", consumer: "local-worker",
    observedKeys: ["check:order"], capabilities: [], freshness, maximumBytes: 20000, maximumItems: 4, maximumVisits: 1,
    deadlineAt: Date.now() + 10000,
  });
  try {
    let a = await open(first, true), b = await open(second, true);
    await a.project(initial, signal);
    await b.project(other, signal);
    const firstResult = await a.retrieve(query(first), signal), secondResult = await b.retrieve(query(second), signal);
    assert.ok("nodes" in firstResult && "nodes" in secondResult);
    assert.deepEqual(firstResult.nodes, [original]);
    assert.deepEqual(secondResult.nodes, [neighbor]);
    const originalHead = (await client.request(storage, { operation: "checkpoint", slot: activeSlot }, signal)).checkpoint;
    assert.ok(originalHead?.token);
    await client.close();
    await assert.rejects(a.project(withdrawal, signal), /mnemos-owner-connection-lost/);

    client = await MnemosEvidenceClient.open(artifact, signal);
    a = await open(first, true);
    assert.deepEqual(await a.project(withdrawal, signal), { ...first, generation: "first", position: 2, replay: false });
    assert.equal((await a.project(withdrawal, signal)).replay, true);
    await assert.rejects(a.project(batch(1, [{ operation: "node-assert", value: original }], "conflict", first), signal),
      /graph-replay-conflict/);
    await assert.rejects(a.project(batch(3, [{ operation: "node-assert", value: original }], "gap", first), signal),
      /graph-position-gap/);
    await assert.rejects(a.project(other, signal), /graph-projection-unauthorized/);
    const before = await a.retrieve(query(first), signal);
    assert.equal(before.state, "ready");
    assert.equal(before.coverage.position, 2);
    assert.deepEqual(before.nodes, []);
    assert.deepEqual(await a.beginRebuild(generation, signal), { state: "building", position: 0 });
    assert.deepEqual(await a.beginRebuild(competing, signal), { state: "building", position: 0 });
    assert.equal((await a.projectReplacement({ ...initial, generation }, signal)).position, 1);
    const stagedHead = (await client.request(storage, { operation: "checkpoint", slot: stagedSlot }, signal)).checkpoint;
    const activeHead = (await client.request(storage, { operation: "checkpoint", slot: activeSlot }, signal)).checkpoint;
    assert.ok(stagedHead?.token && activeHead?.token && activeHead.token !== originalHead.token);
    for (const token of [originalHead.token, undefined]) {
      const refused = await client.request(storage, { operation: "commit", retry: digest(["stale-cutover", token ?? null]),
        drafts: [], removals: [], checkpoints: [
          { slot: stagedSlot, token: stagedHead.token, value: Buffer.from(JSON.stringify({ published: true })).toString("base64") },
          { slot: activeSlot, ...(token ? { token } : {}), value: activeHead.value },
        ] }, signal);
      assert.deepEqual([refused.state, refused.code], ["refused", "conflict"]);
      assert.deepEqual((await client.request(storage, { operation: "checkpoint", slot: stagedSlot }, signal)).checkpoint, stagedHead);
      assert.deepEqual((await client.request(storage, { operation: "checkpoint", slot: activeSlot }, signal)).checkpoint, activeHead);
    }
    await assert.rejects(a.publishRebuild(generation, 1, signal), /graph-rebuild-position-changed/);
    let reader = await open(first, false);
    await assert.rejects(reader.beginRebuild(generation, signal), /graph-projection-unauthorized/);
    assert.deepEqual(await reader.retrieve(query(first), signal), before);
    const staged = await reader.retrieve(query(first, { generation }), signal);
    assert.equal(staged.state, "degraded");
    assert.equal(staged.omission, "stale");
    assert.deepEqual(staged.nodes, []);
    await client.close();

    client = await MnemosEvidenceClient.open(artifact, signal);
    a = await open(first, true);
    b = await open(second, false);
    reader = await open(first, false);
    assert.deepEqual(await a.beginRebuild(generation, signal), { state: "building", position: 1 });
    assert.equal((await a.projectReplacement({ ...initial, generation }, signal)).replay, true);
    await a.projectReplacement({ ...withdrawal, generation }, signal);
    assert.deepEqual(await reader.retrieve(query(first), signal), before);
    await a.publishRebuild(generation, 2, signal);
    await a.publishRebuild(generation, 2, signal);
    assert.deepEqual(await a.beginRebuild(generation, signal), { state: "published", position: 2 });
    await assert.rejects(a.beginRebuild(competing, signal), /graph-generation-changed/);
    await assert.rejects(a.projectReplacement({ ...initial, generation: competing }, signal), /graph-generation-changed/);
    await assert.rejects(a.publishRebuild(competing, 0, signal), /graph-generation-changed/);
    await assert.rejects(a.project(withdrawal, signal), /graph-generation-changed/);
    await assert.rejects(a.projectReplacement({ ...initial, generation }, signal), /graph-generation-changed/);
    assert.equal((await a.project({ ...withdrawal, generation }, signal)).replay, true);
    const published = await reader.retrieve(query(first, { generation, minimumPosition: 2 }), signal);
    assert.equal(published.state, "ready");
    assert.deepEqual(published.coverage, { ...first, generation, position: 2, replay: false });
    assert.deepEqual(published.nodes, []);
    assert.deepEqual(published.matches, []);
    const old = await reader.retrieve(query(first, { generation: "first" }), signal);
    assert.equal(old.state, "degraded");
    assert.deepEqual(old.nodes, []);
    const untouched = await b.retrieve(query(second), signal);
    assert.equal(untouched.state, "ready");
    assert.deepEqual(untouched.coverage, { ...second, generation: "first", position: 1, replay: false });
    assert.deepEqual(untouched.nodes, [neighbor]);
    assert.equal(untouched.matches?.length, 1);
    await assert.rejects(reader.retrieve(query(second), signal), /graph-read-unauthorized/);

    const subsequent = { ...original, id: "new-rule" };
    const next = batch(2, [{ operation: "node-assert", value: subsequent }], "later approval", first);
    assert.equal((await a.project({ ...next, generation }, signal)).position, 3);
    const emptyScope = { ...first, project: "rebuild-lost-project" };
    const empty = await open(emptyScope, true), restored = { ...subsequent, ...emptyScope };
    assert.equal(await empty.activeProjection(signal), null);
    assert.deepEqual(await empty.beginRebuild(generation, signal), { state: "building", position: 0 });
    await empty.projectReplacement({
      ...batch(0, [{ operation: "node-assert", value: restored }], "restored from owner", emptyScope), generation,
    }, signal);
    await empty.publishRebuild(generation, 1, signal);
    const fromEmpty = await empty.retrieve(query(emptyScope, { generation, minimumPosition: 1 }), signal);
    assert.ok("nodes" in fromEmpty);
    assert.deepEqual(fromEmpty.nodes, [restored]);
    await client.close();

    client = await MnemosEvidenceClient.open(artifact, signal);
    reader = await open(first, false);
    const continued = await reader.retrieve(query(first, { generation, minimumPosition: 3 }), signal);
    assert.equal(continued.state, "ready");
    assert.equal(continued.coverage.position, 3);
    assert.deepEqual(continued.nodes, [subsequent]);
  } finally { await client.close(); }
});

test("graph/recover-lost-projection", {
  skip: process.platform !== "darwin" || !executable || !checksum || !installation, timeout: 60000,
}, async t => {
  assert.ok(executable && checksum && installation);
  const artifact = { executable: realpathSync(executable), digest: checksum, installation };
  const signal = AbortSignal.timeout(50000);
  const directory = mkdtempSync(join(tmpdir(), "rebuild-local-projection-")), database = join(directory, "ledger.sqlite");
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const project = "recover-lost-projection", initial = "local-graph-v2";
  const store = new Store(database);
  const scope = desktopGraphScope(store, project);
  const tasks = Array.from({ length: 10 }, (_, index) => {
    const task = store.createTask(`Verify replay item ${index}`, []);
    enqueueDesktopPlan(store, project, task.taskId, task.taskId, task.version, {
      version: 1, path: `docs/exec-plans/active/${index}.md`, batch: "Replay", definition_digest: digest(index),
    });
    return task;
  });
  store.close();
  let owner = new DesktopLocalKnowledge(artifact);
  try {
    await owner.sync(project, database, signal);
    assert.deepEqual(await owner.sync(project, database, signal), { state: "ready", generation: initial, position: 30 });
  } finally { await owner.close(); }

  const rewind = async (label: string, slots: Record<string, object>) => {
    const client = await MnemosEvidenceClient.open(artifact, signal);
    try {
      const stream = digest(["graph-stream", scope]);
      const checkpoints = [];
      for (const [slot, contents] of Object.entries(slots)) {
        const head = (await client.request(stream, { operation: "checkpoint", slot }, signal)).checkpoint;
        assert.ok(head?.token);
        checkpoints.push({ slot, token: head.token, value: Buffer.from(JSON.stringify(contents)).toString("base64") });
      }
      const reverted = await client.request(stream, { operation: "commit", retry: label, drafts: [], removals: [], checkpoints }, signal);
      assert.equal(reverted.state, "ok");
    } finally { await client.close(); }
  };
  const oldHead = { generation: initial, position: 3 };
  await rewind("fixture-lost-projection", { "graph-head-v2": oldHead });

  owner = new DesktopLocalKnowledge(artifact);
  let pending;
  try {
    pending = await owner.sync(project, database, signal);
    assert.equal(pending.state, "pending");
    assert.ok("generation" in pending);
    assert.match(pending.generation!, /^rebuild-/u);
    assert.equal(pending.position, 24);
    const partial = await owner.retrieve(project, database, {
      kind: "lineage", start: { kind: "Task", id: tasks[8]!.taskId, revision: "1" },
      direction: "outgoing", relations: ["executes"], freshness: { generation: pending.generation, minimumPosition: 24 },
      maximumDepth: 1, maximumItems: 4, maximumVisits: 2, maximumBytes: 8192, deadlineAt: Date.now() + 5000,
    }, signal);
    assert.equal(partial.state, "degraded");
    assert.deepEqual(partial.nodes, []);
  } finally { await owner.close(); }

  // Lose a staged checkpoint as well. Its durable acknowledgements must not strand recovery.
  const stageSlot = (generation: string) => digest(["graph-rebuild-head", generation]);
  const oldStage = (generation: string) => ({ generation, position: 0, replaces: initial });
  await rewind("fixture-lost-staging", { [stageSlot(pending.generation!)]: oldStage(pending.generation!) });

  owner = new DesktopLocalKnowledge(artifact);
  let restarted;
  try {
    restarted = await owner.sync(project, database, signal);
    assert.equal(restarted.state, "pending");
    assert.ok("generation" in restarted);
    assert.notEqual(restarted.generation, pending.generation);
    assert.equal(restarted.position, 0);
    assert.deepEqual(await owner.sync(project, database, signal), { ...restarted, position: 24 });
  } finally { await owner.close(); }

  owner = new DesktopLocalKnowledge(artifact);
  try {
    assert.deepEqual(await owner.sync(project, database, signal), { state: "ready", generation: restarted.generation, position: 30 });
    const proof = await owner.retrieve(project, database, {
      kind: "lineage", start: { kind: "Task", id: tasks[9]!.taskId, revision: "1" },
      direction: "outgoing", relations: ["executes"], freshness: { generation: restarted.generation, minimumPosition: 30 },
      maximumDepth: 1, maximumItems: 4, maximumVisits: 2, maximumBytes: 8192, deadlineAt: Date.now() + 5000,
    }, signal);
    assert.equal(proof.state, "ready");
    assert.deepEqual(proof.edges.map(edge => edge.to.revision), [digest(9)]);
  } finally { await owner.close(); }

  // Restore only the same old active position while the replacement still says it was published.
  await rewind("fixture-repeated-loss", { "graph-head-v2": oldHead });
  owner = new DesktopLocalKnowledge(artifact);
  try {
    const retry = await owner.sync(project, database, signal);
    assert.equal(retry.state, "pending");
    assert.ok("generation" in retry);
    assert.ok(retry.generation && ![pending.generation, restarted.generation].includes(retry.generation));
    assert.deepEqual(await owner.sync(project, database, signal), { ...retry, position: 24 });
    assert.deepEqual(await owner.sync(project, database, signal), { ...retry, state: "ready", position: 30 });
  } finally { await owner.close(); }
});
