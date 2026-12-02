import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

/** Inspect the acknowledged projection through the installed read API while Ply is closed. */
export async function checkProjectedPrivacy({ data, ledger, packaged, project, workspace, generation, task, run, lesson, marker }) {
  const profile = realpathSync(data), fixture = dirname(profile), database = realpathSync(ledger);
  assert.equal(dirname(fixture), realpathSync(tmpdir()));
  assert.match(basename(fixture), /^ply-ui-[a-zA-Z0-9]+$/u);
  assert.equal(basename(profile), 'app-data');
  assert.equal(realpathSync(workspace), join(fixture, 'project'));
  assert.match(relative(profile, database), /^governance\/application-projects\/[^/]+\/.*harness\.db$/u);
  const db = new DatabaseSync(database, { readOnly: true, timeout: 3000 });
  let batches, head, usageStreams;
  try {
    batches = db.prepare("SELECT detail FROM ledger WHERE kind='knowledge-graph-outbox' ORDER BY seq").all()
      .map(row => JSON.parse(row.detail));
    head = JSON.parse(db.prepare("SELECT detail FROM ledger WHERE kind='knowledge-graph-ack' ORDER BY seq DESC LIMIT 1").get().detail);
    usageStreams = db.prepare("SELECT DISTINCT task_id FROM ledger WHERE kind='lesson-usage-receipt'").all().map(row => row.task_id);
  } finally { db.close(); }
  assert.ok(batches.length);
  assert.ok(batches.every(batch => batch.project === project));
  assert.equal(head.position, batches.at(-1).events.at(-1).sequence);
  assert.ok(!JSON.stringify(batches).includes(marker), 'Raw chat in the acknowledged graph batches');
  const nodes = batches.flatMap(batch => batch.events).filter(event => event.operation === 'node-assert').map(event => event.value);
  const taskNode = nodes.findLast(node => node.kind === 'Task' && node.id === task);
  const checkNode = nodes.findLast(node => node.kind === 'CheckRun' && node.id === run);
  const lessonNode = nodes.findLast(node => node.kind === 'Lesson' && node.id === lesson.id && node.revision === lesson.revision);
  assert.ok(taskNode && checkNode && lessonNode);
  const { digest } = await import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src/core.js')).href);
  assert.deepEqual(usageStreams, [`lesson-usage:${digest({ project, lesson })}`]);
  const installation = readFileSync(join(profile, 'state/knowledge-installation'), 'utf8').trim();
  const executable = realpathSync(join(dirname(packaged), '../Resources/knowledge/component/mnemos-owner'));
  const { openDesktopKnowledge } = await import(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href);
  const owner = openDesktopKnowledge(generation, join(profile, 'governance/runtime-registry.db'), {
    executable, installation, digest: 'sha256:' + createHash('sha256').update(readFileSync(executable)).digest('hex'),
  });
  try {
    const signal = AbortSignal.timeout(18000);
    const bounds = { freshness: { minimumPosition: head.position }, maximumBytes: 8192, maximumItems: 8, maximumVisits: 16 };
    const read = query => owner.retrieve(project, workspace, { ...bounds, deadlineAt: Date.now() + 6000, ...query }, signal);
    const key = ({ id, revision, kind, origin, project }) => ({ id, revision, kind, origin, project });
    for (const [node, relation] of [[taskNode, 'executes'], [checkNode, 'checks'], [lessonNode, 'derivedFrom']]) {
      const result = await read({ kind: 'lineage', start: key(node), direction: 'outgoing', relations: [relation], maximumDepth: 1 });
      assert.equal(result.state, 'ready');
      assert.equal(result.coverage.position, head.position);
      assert.ok(result.edges.some(edge => edge.relation === relation && edge.from.id === node.id && edge.from.revision === node.revision));
      assert.ok(!JSON.stringify(result).includes(marker), 'Raw chat in queried Mnemos lineage');
    }
  } finally { await owner.close(); }
}
