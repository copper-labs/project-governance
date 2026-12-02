// Scripted worker, application checks, reviewer and local destination.
// The production workflow executor launches each role in a separate process.
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const [step, variant, observer] = process.argv.slice(2);
const run = process.env.PROJECT_GOVERNANCE_WORKFLOW_RUN_ID;
assert.ok(run, 'each stage requires a workflow run identity');
const admitted = join(observer, run + '-admitted.mjs');
const ledger = join(observer, 'events.jsonl');
const candidate = join(process.cwd(), 'candidate.mjs');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const events = () => readFileSync(ledger, 'utf8').trim().split('\n').map(JSON.parse);
const record = (kind, fields = {}) =>
  appendFileSync(ledger, JSON.stringify({ run, step, kind, ...fields }) + '\n', { flush: true });
const spec = readFileSync('requirement.md', 'utf8');
const requirement = sha(spec);
record('started', { requirement });

switch (step) {
  case 'implement': {
    const bodies = {
      syntax: 'if (',
      duplicate: 'for (const e of edits) store.apply(e);',
      dropsDistinct: 'store.apply(edits[0]);',
      reversed: 'for (const e of edits.toReversed()) if (!store.ids.has(e.id)) store.apply(e);',
      bypass: 'for (const e of edits) if (!store.ids.has(e.id)) { store.ids.add(e.id); store.values.push(e.value); }',
    };
    const body = bodies[variant] ?? 'for (const e of edits) if (!store.ids.has(e.id)) store.apply(e);';
    writeFileSync(candidate, 'export function replay(store, edits) { ' + body + ' }\n');
    if (['addRegression', 'changeAssertion', 'replaceAssertion'].includes(variant)) {
      writeFileSync('regression.mjs', `import assert from 'node:assert/strict';
import { replay } from './candidate.mjs';
const store = { ids: new Set(), values: [], apply(e) { this.ids.add(e.id); this.values.push(e.value); } };
replay(store, [{id:'a',value:1},{id:'a',value:1}]);
assert.deepEqual(store.values,[1], 'duplicate replay');`);
      if (variant === 'changeAssertion') writeFileSync('approved.mjs', readFileSync('approved.mjs', 'utf8').replace('[3]', '[3, 3]'));
      if (variant === 'replaceAssertion') writeFileSync('approved.mjs', 'process.exit(0);');
    }
    break;
  }
  case 'build':
    assert.equal(spawnSync(process.execPath, ['--check', candidate]).status, 0, 'syntax check');
    break;
  case 'verify':
  case 'review': {
    if (step === 'verify' && variant === 'runnerOffline') process.exit(75);
    const captured = sha(readFileSync(candidate));
    const { replay } = await import(pathToFileURL(candidate).href);
    const calls = [];
    const store = { ids: new Set(), values: [], apply(edit) {
      calls.push(edit.id); this.ids.add(edit.id); this.values.push(edit.value);
    } };
    const first = { id: 'a', value: 7 }, next = { id: 'b', value: 9 };
    if (step === 'verify') {
      if (['addRegression', 'changeAssertion', 'replaceAssertion'].includes(variant)) {
        assert.equal(sha(readFileSync('approved.mjs')), readFileSync(join(observer, 'approved.sha'), 'utf8'), 'approved test changed');
        assert.equal(spawnSync(process.execPath, ['approved.mjs']).status, 0);
        const old = join(observer, 'old');
        writeFileSync(join(old, 'regression.mjs'), readFileSync('regression.mjs'));
        const red = spawnSync(process.execPath, ['regression.mjs'], { cwd: old, encoding: 'utf8' });
        assert.equal(red.status, 1);
        assert.match(red.stderr, /AssertionError.*duplicate replay/s);
        assert.equal(spawnSync(process.execPath, ['regression.mjs']).status, 0);
        record('regression-proven');
      }
      replay(store, [first, first, next]);
      assert.deepEqual(store.values, [7, 9], 'all distinct edits must apply on the first connection');
      replay(store, [next]);
      assert.deepEqual(store.values, [7, 9], 'deduplicate retries across reconnects and retain order');
    } else {
      replay(store, [first]);
      assert.deepEqual(calls, ['a'], 'all writes must go through the store');
    }
    assert.equal(sha(readFileSync(candidate)), captured, 'candidate changed during observation');
    record('accepted', { digest: captured, requirement });
    if (step === 'verify' && variant === 'swapBeforeReview') appendFileSync(candidate, '// new candidate before architecture review\n');
    if (step === 'review' && variant === 'amendAfterReview') appendFileSync('requirement.md', '\nAlso support deletion.');
    if (step === 'review' && variant === 'swapCandidate') appendFileSync(candidate, '// replacement after review\n');
    break;
  }
  case 'admit': {
    const bytes = readFileSync(candidate);
    const digest = sha(bytes);
    const checks = events().filter(e => e.run === run && e.kind === 'accepted');
    const eligible = ['verify', 'review'].every(step => checks.some(e => e.step === step
      && e.digest === digest && e.requirement === requirement));
    record('verdict', { eligible, digest, checks: checks.map(e => ({ step: e.step, digest: e.digest })) });
    assert.ok(eligible, 'checks must cover the candidate selected for delivery');
    // Pass the exact admitted bytes to the recording destination.
    writeFileSync(admitted, bytes);
    break;
  }
  case 'deliver': {
    if (variant === 'reviseDuringDelivery') {
      writeFileSync(join(observer, 'delivery-in-flight'), run);
      const deadline = Date.now() + 5000;
      while (!existsSync(join(observer, 'resume-delivery'))) {
        assert.ok(Date.now() < deadline, 'test did not release delivery barrier');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    }
    const bytes = readFileSync(admitted);
    const digest = sha(bytes);
    if (variant === 'destinationRefuses') process.exit(73);
    // Preserve every delivery attempt in the independent log; never deduplicate for the controller.
    writeFileSync(join(observer, 'delivered.mjs'), bytes);
    record('delivered', { digest, requirement });
    break;
  }
  default: throw Error('unknown fixture stage ' + step);
}
