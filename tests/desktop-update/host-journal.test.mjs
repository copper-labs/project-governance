// Exercise the actual host journal with isolated selections, not a replacement updater.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const source = process.env.DESKTOP_HOST_SOURCE;
if (!source) throw new Error('Set DESKTOP_HOST_SOURCE to the desktop host source checkout');
const moduleURL = pathToFileURL(resolve(source, 'apps/host/src/governance/bootstrap.ts')).href;
const { componentUpgradeRequest, commitComponentSelection, discardRefusedUpgrade, componentRollbackPhase, recordComponentRollback,
  restoredComponentSelection } = await import(moduleURL);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'desktop-update-journal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const state = join(root, 'state'), control = join(root, 'control');
  mkdirSync(state);
  const current = join(state, 'governance-selection.json'), next = join(state, 'governance-next-selection.json');
  const old = JSON.stringify({ schema: 1, generation: join(root, 'old') });
  const candidate = JSON.stringify({ schema: 1, generation: join(root, 'candidate') });
  writeFileSync(current, old);
  writeFileSync(next, candidate);
  return { state, control, current, next, old, candidate, journal: join(state, 'governance-upgrade.json') };
}

test('J1 repeated preparation binds one operation and leaves the default untouched', t => {
  const f = fixture(t);
  const request = () => componentUpgradeRequest(f.next, f.state, f.control);
  const first = request();
  assert.deepEqual(request(), first);
  assert.equal(readFileSync(f.current, 'utf8'), f.old);
  assert.equal(JSON.parse(readFileSync(f.journal)).operationId, first.operationId);
});

test('J2 a known refusal before activation preserves the working selection', t => {
  const f = fixture(t);
  componentUpgradeRequest(f.next, f.state, f.control);
  discardRefusedUpgrade(f.state);
  assert.equal(readFileSync(f.current, 'utf8'), f.old);
  assert.equal(existsSync(f.journal), false);
});

test('J3 a replaced candidate cannot take over an existing update', t => {
  const f = fixture(t);
  const request = componentUpgradeRequest(f.next, f.state, f.control);
  writeFileSync(f.next, JSON.stringify({ schema: 1, generation: join(f.state, 'other') }));
  assert.throws(() => componentUpgradeRequest(f.next, f.state, f.control), /journal changed/);
  assert.throws(() => commitComponentSelection(f.next, f.state), /selection changed/);
  assert.equal(readFileSync(f.current, 'utf8'), f.old);
  assert.equal(JSON.parse(readFileSync(f.journal)).operationId, request.operationId);
});

test('J4 restart after the durable selection write finishes cleanup exactly once', t => {
  const f = fixture(t);
  componentUpgradeRequest(f.next, f.state, f.control);
  // Inject the precise on-disk cut after selection replacement and before journal cleanup.
  writeFileSync(f.current, f.candidate);
  const script = 'const api = await import(process.argv[1]); api.commitComponentSelection(process.argv[2], process.argv[3]);';
  for (let pass = 0; pass < 2; pass++) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, moduleURL, f.current, f.state],
      { encoding: 'utf8', timeout: 15000 });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(readFileSync(f.current, 'utf8'), f.candidate);
    assert.equal(existsSync(f.next), false);
    assert.equal(existsSync(f.journal), false);
  }
});

test('J5 successful readback advances once; an ambiguous refusal cannot erase the journal', t => {
  const f = fixture(t);
  componentUpgradeRequest(f.next, f.state, f.control);
  writeFileSync(f.current, f.candidate);
  assert.throws(() => discardRefusedUpgrade(f.state), /selection changed/);
  assert.ok(existsSync(f.journal));
  writeFileSync(f.current, f.old);
  commitComponentSelection(f.next, f.state);
  assert.deepEqual(JSON.parse(readFileSync(f.current)), JSON.parse(f.candidate));
  assert.equal(existsSync(f.journal), false);
});

test('rollback keeps the previous pointer and one operation through host acknowledgement', t => {
  const f = fixture(t), phase = () => componentRollbackPhase(f.next, f.state, f.control);
  const record = phase => recordComponentRollback(f.next, f.state, f.control, phase, phase === 'restored' ? {
    generation: JSON.parse(f.old).generation, revision: 3, artifactDigest: 'sha256:' + 'a'.repeat(64), version: '4.7.0',
  } : undefined);
  assert.throws(() => record('requested'), /no matching intent/);
  const intent = componentUpgradeRequest(f.next, f.state, f.control);
  assert.throws(() => record('restored'), /no matching intent/);
  record('requested');
  assert.equal(phase(), 'requested');
  assert.throws(() => commitComponentSelection(f.next, f.state), /rollback needs reconciliation/);
  assert.throws(() => discardRefusedUpgrade(f.state), /rollback needs reconciliation/);
  record('restored'); record('requested');
  assert.equal(phase(), 'restored');
  assert.deepEqual(componentUpgradeRequest(f.next, f.state, f.control), intent);
  assert.equal(readFileSync(f.current, 'utf8'), f.old);
  assert.equal(readFileSync(f.next, 'utf8'), f.candidate);
  assert.equal(restoredComponentSelection(f.current, f.state, f.control).generation, JSON.parse(f.old).generation);
  writeFileSync(f.current, f.old + '\n');
  assert.throws(() => restoredComponentSelection(f.current, f.state, f.control), /Restored Governance selection changed/);
});
