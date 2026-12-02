import assert from 'node:assert/strict';
import { basename, dirname, join, relative } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

/** Run only after the signed UI fixture has stopped its disposable graph owner. */
export async function replayWithdrawnLesson({ data, ledger, packaged, project, workspace, lesson, generation, rebuild = false }) {
  const profile = realpathSync(data), database = realpathSync(ledger);
  const temporary = realpathSync(tmpdir());
  const fixture = dirname(profile);
  assert.equal(dirname(fixture), temporary);
  assert.match(basename(fixture), /^ply-ui-[a-zA-Z0-9]+$/u);
  assert.equal(basename(profile), 'app-data');
  assert.equal(realpathSync(workspace), join(fixture, 'project'));
  assert.match(relative(profile, database), /^governance\/application-projects\/[^/]+\/.*harness\.db$/u);
  const installation = readFileSync(join(profile, 'state/knowledge-installation'), 'utf8').trim();
  assert.match(installation, /^[a-f0-9-]{36}$/u);
  const registry = join(profile, 'governance/runtime-registry.db');
  const active = new DatabaseSync(registry, { readOnly: true, timeout: 3000 });
  try {
    assert.equal(active.prepare('SELECT directory FROM current WHERE id=1').get()?.directory, generation);
  } finally { active.close(); }

  const db = new DatabaseSync(database, { readOnly: true, timeout: 3000 });
  let batches, ack;
  try {
    batches = db.prepare("SELECT detail FROM ledger WHERE kind='knowledge-graph-outbox' ORDER BY seq").all()
      .map(row => JSON.parse(row.detail));
    ack = JSON.parse(db.prepare("SELECT detail FROM ledger WHERE kind='knowledge-graph-ack' ORDER BY seq DESC LIMIT 1").get().detail);
  } finally { db.close(); }
  const exact = event => event.value.kind === 'Lesson' && event.value.id === lesson.id && event.value.revision === lesson.revision;
  const activation = batches.find(batch => batch.events.some(event => event.operation === 'node-assert' && exact(event)));
  const withdrawal = batches.find(batch => batch.events.some(event => event.operation === 'node-retract' && exact(event)));
  const repair = batches.flatMap(batch => batch.events)
    .find(event => event.sourceId === lesson.repair && event.operation === 'edge-assert' && event.value.relation === 'produced');
  assert.ok(activation && withdrawal && repair);
  assert.equal(activation.project, project);
  assert.equal(withdrawal.project, project);
  assert.equal(repair.value.project, project);
  const provenance = activation.events.find(event => event.operation === 'edge-assert' &&
    event.value.relation === 'derivedFrom' && event.value.to.kind === 'Attempt');
  assert.deepEqual(provenance?.value.to, repair.value.from);
  const activationPosition = activation.events.at(-1).sequence, withdrawalPosition = withdrawal.events.at(-1).sequence;
  assert.ok(activationPosition < withdrawalPosition);
  assert.ok(rebuild ? activationPosition <= ack.position && ack.position < withdrawalPosition : withdrawalPosition <= ack.position);

  const load = name => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
  const { MnemosEvidenceClient } = await load('mnemos-evidence-client');
  const { MnemosLearningGraph } = await load('mnemos-learning-graph');
  const { digest } = await load('core');
  const executable = realpathSync(join(dirname(packaged), '../Resources/knowledge/component/mnemos-owner'));
  const artifact = { executable, installation, digest: 'sha256:' + createHash('sha256').update(readFileSync(executable)).digest('hex') };
  const scope = { origin: activation.origin, project };
  if (rebuild) return rebuildProjection({ load, artifact, scope, generation, registry, workspace, batches, activation, withdrawal,
    node: activation.events.find(event => event.operation === 'node-assert' && exact(event)).value,
    incident: provenance.value, repair: repair.value, ack });
  const stream = digest(['graph-stream', scope]), signal = AbortSignal.timeout(25000);
  const client = await MnemosEvidenceClient.open(artifact, signal);
  const graph = new MnemosLearningGraph(client);
  try {
    await graph.open({ scope, profile: 'local', issuer: 'project-governance', principal: 'desktop-operator',
      actions: ['read', 'project'], visibility: ['project'], sharing: ['shareable', 'local-only'] }, signal);
    const before = (await client.request(stream, { operation: 'checkpoint', slot: 'graph-head-v2' }, signal)).checkpoint;
    assert.deepEqual(JSON.parse(Buffer.from(before.value, 'base64').toString('utf8')),
      { generation: 'local-graph-v2', position: ack.position });
    assert.deepEqual(await graph.project({ ...activation, generation: 'local-graph-v2' }, signal),
      { ...scope, generation: 'local-graph-v2', position: activationPosition, replay: true });
    assert.deepEqual((await client.request(stream, { operation: 'checkpoint', slot: 'graph-head-v2' }, signal)).checkpoint, before);

    const node = activation.events.find(event => event.operation === 'node-assert' && exact(event)).value;
    const lookup = async () => graph.retrieve({ kind: 'lessons', scope, task: 'withdrawal-probe', attempt: 'replay-probe',
      stage: 'batch', consumer: node.lesson.consumer, capabilities: ['direct-proposal'], observedKeys: node.lesson.triggers[0],
      freshness: { minimumPosition: withdrawalPosition }, maximumItems: 6, maximumVisits: 16, maximumBytes: 4096,
      deadlineAt: Date.now() + 5000 }, signal);
    const view = await lookup();
    assert.equal(view.state, 'ready');
    assert.equal(view.coverage.position, ack.position);
    assert.deepEqual(view.matches, []);

    // Remove just this repair's projection index entries. The owner ledger, graph head and lesson tombstone stay intact.
    const edge = repair.value;
    const edgeRecord = (await client.request(stream, {
      operation: 'record', record: digest(['local-graph-v2', 'edge', edge.id, edge.revision]),
    }, signal)).records?.[0];
    assert.ok(edgeRecord);
    const stored = JSON.parse(Buffer.from(edgeRecord.draft.value, 'base64').toString('utf8'));
    assert.deepEqual(stored.value, edge);
    const removals = [];
    for (const index of stored.indexes) {
      const entry = (await client.request(stream, { operation: 'record', record: index }, signal)).records?.[0];
      if (entry?.draft.type !== 'adjacent') continue;
      assert.deepEqual(JSON.parse(Buffer.from(entry.draft.value, 'base64').toString('utf8')).edge, edge);
      removals.push({ id: index, revision: entry.revision });
    }
    assert.equal(removals.length, 2);
    const fault = await client.request(stream, { operation: 'commit', retry: digest(['fixture-missing-repair-edge', edge.id]),
      drafts: [], removals, checkpoints: [{ slot: 'graph-head-v2', token: before.token, value: before.value }] }, signal);
    assert.equal(fault.state, 'ok');
    assert.equal((await client.request(stream, { operation: 'checkpoint', slot: 'graph-head-v2' }, signal)).checkpoint.value,
      before.value);
    const damaged = await graph.retrieve({ kind: 'lineage', scope, start: edge.from, direction: 'outgoing',
      relations: [edge.relation], freshness: { minimumPosition: ack.position }, maximumDepth: 1,
      maximumItems: 8, maximumVisits: 8, maximumBytes: 8192, deadlineAt: Date.now() + 5000 }, signal);
    assert.equal(damaged.state, 'ready');
    assert.deepEqual(damaged.edges, []);
    assert.deepEqual((await lookup()).matches, []);
  } finally {
    try { await graph.close(); }
    finally { await client.close(); }
  }

  const { openDesktopKnowledge } = await import(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href);
  const owner = openDesktopKnowledge(generation, registry, artifact);
  try {
    const end = Date.now() + 1;
    const usage = await owner.lessonUsage(project, workspace, {
      lesson: lesson.id, revision: lesson.revision, start: end - 86400000, end, cutoff: end,
    });
    assert.equal(usage.partial, false);
    assert.equal(usage.delivered, 1);
    assert.equal(usage.observedUse, 1);
    assert.deepEqual(usage.outcomes, { pass: 1, fail: 0, inconclusive: 0, missing: 0 });
    // Drive the real bounded sweep without waiting for each idle timer tick in the signed UI.
    const auditSignal = AbortSignal.timeout(35000);
    for (let iteration = 0; iteration < 64 && !auditSignal.aborted; iteration++) {
      const { state, openFindings } = await owner.auditProject(project, workspace, auditSignal);
      if (state === 'needs-review') {
        assert.equal(openFindings, 1);
        return { repairPosition: repair.sequence, headPosition: ack.position, source: repair.eventId, edge: repair.value.id };
      }
    }
    throw new Error('Groundkeeper did not find the fixture contradiction');
  } finally { await owner.close(); }
}

async function rebuildProjection({ load, artifact, scope, generation, registry, workspace, batches, activation, withdrawal,
    node, incident, repair, ack }) {
  const { openDesktopKnowledge } = await import(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href);
  const { MnemosEvidenceClient } = await load('mnemos-evidence-client');
  const { MnemosLearningGraph } = await load('mnemos-learning-graph');
  const { graphEventIdentity } = await load('learning-graph-port');
  const { digest } = await load('core');
  const neighbor = { ...scope, project: randomUUID() }, signal = AbortSignal.timeout(45000);
  const oldGeneration = 'local-graph-v2', headPosition = batches.at(-1).events.at(-1).sequence;
  const desktop = () => openDesktopKnowledge(generation, registry, artifact);
  const withGraph = async drive => {
    const client = await MnemosEvidenceClient.open(artifact, signal);
    try {
      const open = async scope => {
        const graph = new MnemosLearningGraph(client);
        await graph.open({ scope, profile: 'local', issuer: 'project-governance', principal: 'desktop-operator',
          actions: ['read', 'project'], visibility: ['project'], sharing: ['shareable', 'local-only'] }, signal);
        return graph;
      };
      return await drive(await open(scope), await open(neighbor));
    } finally { await client.close(); }
  };
  const lookup = (scope, freshness = {}) => ({ kind: 'lessons', scope, task: 'scoped-rebuild',
    attempt: 'subsequent-task', stage: 'batch', consumer: node.lesson.consumer, capabilities: ['direct-proposal'],
    observedKeys: node.lesson.triggers[0], freshness, maximumItems: 6, maximumVisits: 1, maximumBytes: 8192,
    deadlineAt: Date.now() + 5000 });
  const lineage = (scope, start) => ({ kind: 'lineage', scope, start, direction: 'outgoing', relations: ['derivedFrom'],
    freshness: {}, maximumDepth: 1, maximumItems: 4, maximumVisits: 1, maximumBytes: 8192, deadlineAt: Date.now() + 5000 });
  const { id, revision, kind } = node, lessonKey = { ...scope, id, revision, kind };
  const otherLesson = { ...node, ...neighbor }, otherKey = { ...lessonKey, ...neighbor };
  const otherAttempt = { ...incident.to, ...neighbor, owner: node.owner, contentDigest: digest({ other: 'attempt' }),
    ownerLocator: 'fixture-neighbor-attempt', visibility: 'project', sharingClass: 'shareable' };
  const events = [
    { operation: 'node-assert', value: otherLesson },
    { operation: 'node-assert', value: otherAttempt },
    { operation: 'edge-assert', value: { ...incident, ...neighbor, from: otherKey, to: { ...incident.to, ...neighbor }, source: otherKey } },
  ].map((change, index) => {
    const event = { ...change, owner: node.owner, sourceId: 'fixture-neighbor', sourceRevision: '1' };
    return { ...event, sequence: index + 1, eventId: graphEventIdentity(neighbor, event), payloadDigest: digest(change) };
  });
  const neighborBefore = await withGraph(async (primary, other) => {
    const original = await primary.retrieve(lookup(scope), signal);
    assert.equal(original.coverage.position, ack.position);
    assert.deepEqual(original.matches.map(match => match.lesson), [lessonKey]);
    await other.project({ ...neighbor, generation: oldGeneration, expectedPosition: 0, events }, signal);
    const advice = await other.retrieve(lookup(neighbor), signal), edges = await other.retrieve(lineage(neighbor, otherKey), signal);
    assert.equal(advice.state, 'ready');
    assert.deepEqual(advice.matches.map(match => match.lesson), [otherKey]);
    assert.equal(edges.state, 'ready');
    assert.equal(edges.nodes.length, 2);
    assert.equal(edges.edges.length, 1);
    return { advice, edges };
  });

  let owner = desktop();
  try {
    assert.deepEqual(await owner.syncProject(scope.project, workspace, signal),
      { state: 'ready', generation: oldGeneration, position: headPosition });
  } finally { await owner.close(); }
  const repeated = { ...withdrawal, generation: oldGeneration };
  await withGraph(async primary => {
    const before = await primary.activeProjection(signal);
    assert.deepEqual(before, { generation: oldGeneration, position: headPosition });
    assert.equal((await primary.project(repeated, signal)).replay, true);
    const conflict = { ...activation, generation: oldGeneration, events: activation.events.map(event => {
      if (event.operation !== 'node-assert' || event.value.id !== id) return event;
      const value = { ...event.value, contentDigest: digest({ changed: 'same position' }) };
      return { ...event, value, payloadDigest: digest({ operation: event.operation, value }) };
    }) };
    await assert.rejects(primary.project(conflict, signal), /graph-replay-conflict/);
    const expectedPosition = headPosition + 1;
    await assert.rejects(primary.project({ ...repeated, expectedPosition,
      events: repeated.events.map((event, index) => ({ ...event, sequence: expectedPosition + index + 1 })) }, signal), /graph-position-gap/);
    await assert.rejects(primary.retrieve(lookup(neighbor), signal), /graph-read-unauthorized/);
    assert.deepEqual(await primary.activeProjection(signal), before);
    assert.deepEqual((await primary.retrieve(lookup(scope), signal)).matches, []);
  });

  const operation = randomUUID(), step = () => owner.rebuildProject(scope.project, workspace, operation, signal);
  let rebuilt;
  for (let run = 0; run <= Math.ceil(batches.length / 8); run++) {
    owner = desktop();
    try { rebuilt = await step(); } finally { await owner.close(); }
    if (rebuilt.state === 'ready') break;
    assert.equal(rebuilt.state, 'pending');
    await withGraph(async primary => assert.equal((await primary.activeProjection(signal)).generation, oldGeneration));
  }
  assert.equal(rebuilt?.state, 'ready');
  assert.notEqual(rebuilt.generation, oldGeneration);
  assert.equal(rebuilt.position, headPosition);
  owner = desktop();
  try {
    assert.deepEqual(await step(), rebuilt);
    assert.deepEqual(await owner.syncProject(scope.project, workspace, signal), rebuilt);
  } finally { await owner.close(); }
  await withGraph(async (primary, other) => {
    await assert.rejects(primary.project(repeated, signal), /graph-generation-changed/);
    const old = await primary.retrieve(lookup(scope, { generation: oldGeneration }), signal);
    assert.equal(old.state, 'degraded');
    assert.deepEqual(old.nodes, []);
    const projected = await primary.retrieve(lookup(scope, { generation: rebuilt.generation, minimumPosition: headPosition }), signal);
    assert.equal(projected.state, 'ready');
    assert.deepEqual(projected.nodes, []);
    assert.deepEqual(projected.matches, []);
    assert.deepEqual((await primary.retrieve(lineage(scope, lessonKey), signal)).edges, []);
    const surviving = await primary.retrieve({ ...lineage(scope, repair.from), relations: ['produced'], maximumVisits: 16, maximumItems: 16,
      freshness: { generation: rebuilt.generation, minimumPosition: headPosition } }, signal);
    assert.equal(surviving.state, 'ready');
    assert.equal(surviving.coverage.generation, rebuilt.generation);
    assert.ok(surviving.edges.some(edge => digest(edge) === digest(repair)));
    assert.deepEqual(await other.retrieve(lookup(neighbor), signal), neighborBefore.advice);
    assert.deepEqual(await other.retrieve(lineage(neighbor, otherKey), signal), neighborBefore.edges);
  });
  return { headPosition, ackStream: `graph-ack:${digest({ scope, generation: rebuilt.generation })}` };
}
