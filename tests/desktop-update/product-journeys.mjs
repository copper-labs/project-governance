// Black-box assertions for an installed desktop pair. See README.md for the test-driver contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, lstatSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const driver = process.env.DESKTOP_UPDATE_DRIVER;
if (!driver) throw new Error('Installed journey proof requires DESKTOP_UPDATE_DRIVER. See tests/desktop-update/README.md.');
const binary = resolve(driver);

function snapshot(dir, prefix = '', entries = []) {
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name), key = prefix + name, stat = lstatSync(file);
    const value = stat.isDirectory() ? 'dir' : stat.isSymbolicLink() ? readlinkSync(file)
      : createHash('sha256').update(readFileSync(file)).digest('hex');
    entries.push([key, stat.mode, value]);
    if (stat.isDirectory()) snapshot(file, key + '/', entries);
  }
  return entries;
}

function setup(t, pair = 'compatible') {
  const root = mkdtempSync(join(tmpdir(), 'desktop-installed-update-'));
  const projects = {};
  for (const label of ['A', 'B']) {
    const dir = join(root, label);
    mkdirSync(dir);
    execFileSync('git', ['init', '-q', dir], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
    writeFileSync(join(dir, 'README.md'), label + ' operator draft\n');
    writeFileSync(join(dir, '.gitignore'), 'local-notes\n');
    writeFileSync(join(dir, 'local-notes'), 'private notes for ' + label);
    if (label === 'B') {
      mkdirSync(join(dir, 'config/governance'), { recursive: true });
      writeFileSync(join(dir, 'config/governance/runtime.lock.yaml'), '# pre-existing standalone marker\n');
    }
    projects[label] = dir;
  }
  const before = Object.values(projects).map(dir => snapshot(dir));
  const effectLog = join(root, 'destination.jsonl');
  writeFileSync(effectLog, '');
  const state = join(root, 'app-data');
  mkdirSync(state);
  const call = (op, args = {}) => JSON.parse(execFileSync(binary, [], {
    cwd: root, encoding: 'utf8', timeout: 60000, input: JSON.stringify({ op, args, state, projects, effectLog, pair }),
  }));
  // The driver owns the host lifetime; stop it before inspecting final filesystem state.
  t.after(() => {
    try {
      call('shutdown');
      assert.deepEqual(Object.values(projects).map(dir => snapshot(dir)), before);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  const installed = call('initialize');
  assert.equal(installed.active, 'old');
  assert.ok(installed.oldDigest && installed.newDigest);
  if (!['app-only', 'app-catalog-only'].includes(pair)) assert.notEqual(installed.oldDigest, installed.newDigest);
  const effects = () => readFileSync(effectLog, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { call, installed, effects };
}

function start(call, project, expectedGeneration) {
  const task = call('start', { project });
  assert.equal(task.runtime, expectedGeneration);
  assert.ok(task.taskId && task.policyDigest);
  return task;
}

test('U1 same runtime across app update preserves conversation, policy and open task', t => {
  const { call, installed } = setup(t, 'app-only');
  assert.equal(installed.oldDigest, installed.newDigest);
  const old = start(call, 'A', 'old');
  assert.equal(call('update').state, 'ready');
  call('restart');
  const resumed = call('resume', { taskId: old.taskId });
  assert.deepEqual([resumed.taskId, resumed.policyDigest, resumed.conversationId],
    [old.taskId, old.policyDigest, old.conversationId]);
  assert.ok(old.conversationId);
  assert.equal(call('status').migrationCount, 0);
});

test('U2 compatible update reaches both projects and resumes idle work on one active generation', t => {
  const { call, installed } = setup(t);
  const old = start(call, 'A', 'old');
  const priorAttempt = call('run-attempt', { taskId: old.taskId });
  assert.ok(priorAttempt.id);
  assert.equal(priorAttempt.digest, installed.oldDigest);
  assert.equal(priorAttempt.grantDigestBinding, installed.oldDigest);
  assert.ok(old.deadline && priorAttempt.grantId);
  assert.equal(call('update').state, 'ready');
  call('restart');
  const resumed = call('resume', { taskId: old.taskId });
  assert.equal(resumed.taskId, old.taskId);
  assert.equal(resumed.artifactDigest, installed.newDigest);
  const prior = call('lookup', { taskId: old.taskId });
  assert.ok(prior.attempts.some(a => a.id === priorAttempt.id && a.digest === installed.oldDigest));
  assert.equal(prior.consumedDispatches, 1);
  assert.equal(prior.deadline, old.deadline);
  const refused = call('run-attempt', { taskId: old.taskId, grantId: priorAttempt.grantId });
  assert.equal(refused.state, 'refused');
  assert.equal(call('lookup', { taskId: old.taskId }).consumedDispatches, 1);
  const grant = call('renew-grant', { taskId: old.taskId, previousGrantId: priorAttempt.grantId });
  assert.ok(grant.id && grant.id !== priorAttempt.grantId);
  assert.equal(grant.artifactDigest, installed.newDigest);
  const next = call('run-attempt', { taskId: old.taskId });
  assert.equal(next.grantId, grant.id);
  assert.equal(next.grantDigestBinding, installed.newDigest);
  const after = call('lookup', { taskId: old.taskId });
  assert.deepEqual([after.consumedDispatches, after.deadline], [2, old.deadline]);
  assert.ok(next.id && next.id !== priorAttempt.id);
  assert.equal(next.digest, installed.newDigest);
  for (const project of ['A', 'B']) assert.equal(start(call, project, 'new').artifactDigest, installed.newDigest);
  assert.equal(call('status').activationCount, 1);
});

test('U3 incompatible writer delays migration and a crash cannot migrate twice', t => {
  const { call } = setup(t, 'migration');
  const task = start(call, 'A', 'old');
  const writer = call('run-attempt', { taskId: task.taskId, holdAt: 'writer-active' });
  assert.equal(writer.state, 'writer-active');
  const blocked = call('update');
  assert.equal(blocked.state, 'waiting-for-work');
  assert.equal(blocked.reason, 'active-writer');
  assert.ok(blocked.blockingTaskIds.includes(task.taskId));
  assert.equal(call('status').migrationCount, 0);
  call('settle', { taskId: task.taskId });
  assert.equal(call('update', { cut: 'after-copy-before-swap' }).state, 'crashed-at-barrier');
  call('restart');
  assert.equal(call('update').state, 'ready');
  assert.equal(call('status').migrationCount, 1);
  assert.equal(call('status').activationCount, 1);
  assert.equal(call('lookup', { taskId: task.taskId }).taskId, task.taskId);
});

for (const fault of ['bad-digest', 'unsupported-protocol', 'insufficient-space', 'failed-health-check']) {
  test('U4 reject candidate: ' + fault, t => {
    const { call, installed } = setup(t);
    const outcome = call('update', { fault });
    assert.equal(outcome.state, 'previous-ready');
    assert.equal(outcome.reason, fault);
    call('restart');
    assert.equal(start(call, 'B', 'old').artifactDigest, installed.oldDigest);
    assert.equal(call('status').activationCount, 0);
  });
}

test('U5 activation survives crash between canonical commit and host acknowledgement', t => {
  const { call } = setup(t);
  assert.equal(call('update', { cut: 'after-activation-before-host-ack' }).state, 'crashed-at-barrier');
  call('restart');
  assert.equal(call('update').state, 'ready');
  assert.equal(call('status').activationCount, 1);
  start(call, 'B', 'new');
});

test('U6 rollback after new writes preserves successor history and a lost external acknowledgement', t => {
  const { call, effects } = setup(t, 'migration');
  assert.equal(call('update').state, 'ready');
  const task = start(call, 'A', 'new');
  assert.equal(call('record-effect', { taskId: task.taskId, key: 'release-1', dropAck: true }).state, 'unknown');
  const recorded = call('note', { taskId: task.taskId, text: 'support evidence after update' });
  assert.ok(recorded.receiptId);
  assert.equal(call('rollback').state, 'recovery-required');
  call('restart');
  const history = call('lookup', { taskId: task.taskId });
  assert.ok(history.receipts.includes(recorded.receiptId));
  assert.equal(call('reconcile', { key: 'release-1' }).state, 'confirmed');
  assert.deepEqual(effects().map(row => row.key), ['release-1']);
});

test('U7 updated defaults cannot expand a grant or erase a project exception', t => {
  const { call } = setup(t);
  call('set-policy', { project: 'B', requireDevice: true, allowHosted: false });
  assert.equal(call('update', { defaultsRequestHosted: true }).state, 'ready');
  assert.equal(call('policy', { project: 'B' }).requireDevice, true);
  assert.equal(call('authorize', { project: 'B', operation: 'hosted-call' }).allowed, false);
  assert.equal(call('policy', { project: 'A' }).requireDevice, false);
});

test('U8 two windows request one update and both observe the same selection', t => {
  const { call, installed } = setup(t);
  const race = call('race-update', { clients: 2 });
  assert.equal(race.clients.length, 2);
  for (const result of race.clients) assert.equal(result.artifactDigest, installed.newDigest);
  assert.equal(call('status').activationCount, 1);
});

test('U9 post-activation failure before writes restores a compatible previous selection', t => {
  const { call, installed, effects } = setup(t);
  assert.equal(call('update').state, 'ready');
  assert.equal(call('rollback').state, 'previous-ready');
  call('restart');
  assert.equal(start(call, 'A', 'old').artifactDigest, installed.oldDigest);
  assert.deepEqual(effects(), []);
});

test('U10 offline activation uses bundled bytes and missing bytes leave old projects usable', t => {
  const { call, installed } = setup(t);
  const refused = call('update', { offline: true, fault: 'missing-archive' });
  assert.equal(refused.reason, 'missing-archive');
  assert.equal(refused.state, 'previous-ready');
  assert.equal(call('update', { offline: true }).state, 'ready');
  assert.equal(start(call, 'B', 'new').artifactDigest, installed.newDigest);
});

test('U11 app catalog migration preserves the saved draft and does not migrate unchanged runtime state', t => {
  const { call, installed } = setup(t, 'app-catalog-only');
  assert.equal(installed.oldDigest, installed.newDigest);
  const id = start(call, 'A', 'old').taskId;
  const draft = call('draft', { taskId: id, text: 'keep the sample file local', attachment: 'README.md' });
  assert.ok(draft.attachmentDigest);
  assert.equal(call('update', { cut: 'after-copy-before-swap' }).state, 'crashed-at-barrier');
  call('restart');
  assert.equal(call('update').state, 'ready');
  const restored = call('draft-read', { taskId: id });
  assert.equal(restored.text, 'keep the sample file local');
  assert.equal(restored.attachmentDigest, draft.attachmentDigest);
  assert.equal(call('status').catalogMigrationCount, 1);
  assert.equal(call('status').migrationCount, 0);
});

for (const pair of ['compatible', 'migration']) {
  test('U12 remote outcome unknown with settled local writer: ' + pair, t => {
    const { call, effects } = setup(t, pair);
    const task = start(call, 'B', 'old');
    const key = 'outstanding';
    const effect = call('record-effect', { taskId: task.taskId, key, dropAck: true });
    assert.equal(effect.state, 'unknown');
    assert.equal(effect.localWriterSettled, true);
    const status = call('update');
    if (pair === 'compatible') {
      assert.equal(status.state, 'ready');
      call('restart');
    } else {
      assert.equal(status.state, 'waiting-for-work');
      assert.equal(status.reason, 'unknown-remote-outcome');
      assert.ok(status.blockingTaskIds.includes(task.taskId));
      assert.equal(call('status').migrationCount, 0);
    }
    assert.ok(call('lookup', { taskId: task.taskId }).unknownKeys.includes(key));
    if (pair === 'migration') {
      assert.equal(call('reconcile', { key }).state, 'confirmed');
      assert.equal(call('update').state, 'ready');
      assert.equal(call('status').migrationCount, 1);
      assert.equal(call('lookup', { taskId: task.taskId }).unknownKeys.includes(key), false);
    }
    assert.deepEqual(effects().map(e => e.key), [key]);
  });
}
