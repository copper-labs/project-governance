import test, { after } from 'node:test';
import { assertComplete, requiredCases } from './case-coverage.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store } from '../../components/harness/src/store/store.ts';
import { authorizeAction, proposeAction } from '../../components/harness/src/ops/actions.ts';
import { defaultPolicy } from '../../components/harness/src/ops/authority.ts';
import { fileDigest } from '../../components/engine/src/core.ts';
import { WorkflowStore } from '../../components/engine/src/workflow-store.ts';
import { workspaceClaim } from '../../components/engine/src/workspace-claims.ts';
import { ResourceRegistry } from '../../components/engine/src/resources.ts';
import { parseRecipe, recipeDigest } from '../../components/engine/src/workflow-types.ts';
import { executeWorkflow } from '../../components/engine/src/workflow-executor.ts';

const steps = ['implement', 'build', 'verify', 'review', 'admit', 'deliver'];
const program = fileURLToPath(new URL('fixture-step.mjs', import.meta.url));
const outcome = 'Replay offline edits once, preserve order and route writes through the store.';

// Each listed stage must actually start. Negative cases also assert zero later starts and deliveries.
const cases = [
  ['addRegression', 'succeeded', 6], ['changeAssertion', 'failed', 3], ['replaceAssertion', 'failed', 3],
  ['green', 'succeeded', 6], ['reviseDuringDelivery', 'succeeded', 6], ['repairAfterReview', 'failed', 4], ['syntax', 'failed', 2], ['duplicate', 'failed', 3],
  ['dropsDistinct', 'failed', 3], ['reversed', 'failed', 3], ['bypass', 'failed', 4],
  ['runnerOffline', 'failed', 3], ['swapCandidate', 'failed', 5], ['amendAfterReview', 'failed', 4],
  ['destinationRefuses', 'failed', 6], ['replaySubmit', 'succeeded', 6],
  ['swapBeforeReview', 'failed', 5], ['competingWriter', 'blocked', 0], ['conflictingKey', 'succeeded', 6],
  ['changeBeforeStart', 'failed', 0], ['stalePolicy', 'refused', 0],
  ['outsideScope', 'refused', 0], ['staleTask', 'refused', 0], ['remoteDestination', 'refused', 0],
];
const required = requiredCases(1, 'source');
const passed = [];
assert.deepEqual(cases.map(([id]) => 'journey/' + id).sort(), [...required].sort(), 'source case coverage');
const wanted = process.env.GOV_JOURNEY_CASE;
const selected = wanted === undefined ? cases : cases.filter(([id]) => id === wanted);
assert.equal(new Set(cases.map(([id]) => id)).size, cases.length, 'duplicate journey ID');
assert.ok(selected.length, 'Unknown GOV_JOURNEY_CASE: ' + wanted);
for (const [variant, expected, count] of selected) {
  test('journey/' + variant, async t => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'governed-journey-')));
    const repo = join(dir, 'workspace'), observer = join(dir, 'observer');
    mkdirSync(repo); mkdirSync(observer);
    const db = join(dir, 'state.sqlite');
    const tasks = new Store(db), workflows = new WorkflowStore(db), registry = new ResourceRegistry(join(dir, 'resources.sqlite'));
    t.after(() => { registry.close(); workflows.close(); tasks.close(); rmSync(dir, { recursive: true, force: true }); });
    const path = join(repo, 'requirement.md'), log = join(observer, 'events.jsonl');
    if (['addRegression', 'changeAssertion', 'replaceAssertion'].includes(variant)) {
      const approved = join(repo, 'approved.mjs');
      writeFileSync(approved, `import assert from 'node:assert/strict';
import { replay } from './candidate.mjs';
const store = { ids: new Set(), values: [], apply(e) { this.ids.add(e.id); this.values.push(e.value); } };
replay(store, [{id:'a',value:3}]); assert.deepEqual(store.values,[3]);`);
      writeFileSync(join(observer, 'approved.sha'), fileDigest(approved).slice('sha256:'.length));
      mkdirSync(join(observer, 'old'));
      writeFileSync(join(observer, 'old', 'candidate.mjs'), 'export function replay(s, edits) { for (const e of edits) s.apply(e); }');
    }
    writeFileSync(path, outcome);
    writeFileSync(log, '');
    const task = tasks.createTask(outcome, [{ kind: 'scope', provenance: 'operator', body: repo }]);
    const policy = defaultPolicy();
    const request = { operation: 'check', scope: [repo], targets: [variant === 'outsideScope' ? observer : path],
      destination: variant === 'remoteDestination' ? 'fixture:external' : null,
      policyRevision: variant === 'stalePolicy' ? 'retired' : policy.revision };
    const proposal = proposeAction(tasks, task.taskId, request);
    if (variant === 'staleTask') tasks.reviseTask(task.taskId, [], { outcome: outcome + ' Also handle deletions.' });
    const action = authorizeAction(tasks, proposal, request, policy, repo);
    const makeRecipe = workerVariant => parseRecipe({ version: 1, id: 'offline-edits', workspace: repo, policyRevision: policy.revision,
      resources: variant === 'competingWriter' ? [workspaceClaim([repo], 'writer', 'journey')] : [], claims: [outcome], inputs: [{ path: 'requirement.md', digest: fileDigest(path) }],
      operations: Object.fromEntries(steps.map(id => [id, { argv: [process.execPath, program, id, workerVariant, observer], cwd: repo, effect: 'local' }])),
      stages: steps.map((id, i) => ({ id, operation: id, dependsOn: steps.slice(Math.max(0, i - 1), i), deadlineMs: 10000 })),
      deadlineMs: 60000 });
    const recipe = makeRecipe(variant === 'repairAfterReview' ? 'bypass' : variant);
    const binding = { taskId: task.taskId, taskVersion: task.version, actionId: action.actionId, authorityRef: 'host:journey-fixture',
      operationId: 'queue-delivery', recipe, recipeDigest: recipeDigest(recipe) };
    const delivered = join(observer, 'delivered.mjs');
    if (expected === 'refused') {
      assert.equal(action.status, 'refused');
      assert.throws(() => workflows.authorizeWorkflow(binding), /not authorized|stale/);
      assert.throws(() => workflows.submit(binding), /not authorized|stale/);
      assert.equal(readFileSync(log, 'utf8'), '');
      assert.equal(existsSync(delivered), false);
      passed.push({ batch: 1, entry: 'source', id: 'journey/' + variant, status: 'passed' });
      return;
    }
    assert.equal(action.status, 'authorized');
    workflows.authorizeWorkflow(binding);
    const run = workflows.submit(binding);
    if (variant === 'changeBeforeStart') writeFileSync(path, outcome + ' New requirement.');
    if (variant === 'replaySubmit') assert.equal(workflows.submit(binding).id, run.id);
    if (variant === 'conflictingKey') {
      const other = authorizeAction(tasks, proposeAction(tasks, task.taskId, request), request, policy, repo);
      const changed = { ...binding, actionId: other.actionId };
      workflows.authorizeWorkflow(changed);
      assert.throws(() => workflows.submit(changed), /submission identity conflict/);
    }
    if (variant === 'competingWriter') registry.acquire([workspaceClaim([repo], 'writer', 'other-task')], 'other', 'first-writer');
    const execution = executeWorkflow(workflows, run.id, { commandsDirectory: join(dir, 'commands'), registry, observeCleanup: async () => null });
    if (variant === 'reviseDuringDelivery') {
      const marker = join(observer, 'delivery-in-flight');
      const deadline = Date.now() + 15000;
      try {
        while (!existsSync(marker)) {
          assert.ok(Date.now() < deadline, 'delivery did not reach the named barrier');
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.equal(readFileSync(marker, 'utf8'), run.id);
        tasks.reviseTask(task.taskId, [], { outcome: outcome + ' Add deletes.' });
      } finally {
        writeFileSync(join(observer, 'resume-delivery'), run.id);
        await execution;
      }
    }
    const result = await execution;
    if (variant === 'reviseDuringDelivery') {
      const latest = tasks.readTask(task.taskId);
      assert.ok(latest.version > result.binding.taskVersion);
      assert.equal(latest.status, 'open');
      assert.throws(() => workflows.submit({ ...binding, operationId: 'another-send' }), /stale/);
    }
    assert.equal(result.state, expected, JSON.stringify(workflows.stages(run.id)));
    const events = readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
    assert.deepEqual(events.filter(e => e.kind === 'started').map(e => e.step), steps.slice(0, count));
    assert.ok(events.every(e => e.run === run.id));
    const published = events.filter(e => e.kind === 'delivered');
    const success = expected === 'succeeded';
    assert.equal(published.length, Number(success));
    assert.equal(existsSync(delivered), success);
    const stages = workflows.stages(run.id);
    assert.deepEqual(stages.map(stage => stage.id), steps);
    for (const stage of stages.slice(0, success ? count : Math.max(0, count - 1))) {
      assert.equal(stage.state, 'succeeded', stage.id);
      assert.equal(stage.result.inputValidity, 'valid', stage.id);
      assert.equal(stage.result.cleanup, 'confirmed', stage.id);
    }
    assert.deepEqual(stages.slice(count).map(s => s.state), Array(steps.length - count).fill('blocked'));
    if (variant === 'competingWriter') assert.equal(registry.inspect().find(lease => lease.owner === 'other')?.state, 'held');
    if (['swapBeforeReview', 'swapCandidate'].includes(variant)) {
      const verdict = events.find(e => e.kind === 'verdict');
      assert.equal(verdict.eligible, false);
      assert.ok(verdict.checks.some(e => e.digest !== verdict.digest));
      assert.equal(events.some(e => e.step === 'deliver'), false);
    }
    if (variant === 'addRegression') assert.equal(events.filter(e => e.kind === 'regression-proven').length, 1);
    if (variant === 'swapCandidate') {
      const verdict = events.find(e => e.kind === 'verdict');
      assert.deepEqual(verdict.checks.map(check => check.step), ['verify', 'review']);
      assert.equal(verdict.checks[0].digest, verdict.checks[1].digest);
      assert.notEqual(verdict.checks[0].digest, verdict.digest);
    }
    if (variant === 'swapBeforeReview') {
      const accepted = events.filter(e => e.kind === 'accepted');
      assert.deepEqual(accepted.map(e => e.step), ['verify', 'review']);
      assert.notEqual(accepted[0].digest, accepted[1].digest);
    }
    if (count && !success) {
      const last = stages[count - 1];
      assert.equal(last.state, 'failed');
      if (variant === 'amendAfterReview') assert.equal(last.result.inputValidity, 'stale');
      else assert.equal(last.result.exitCode, variant === 'runnerOffline' ? 75 : variant === 'destinationRefuses' ? 73 : 1);
    }
    if (variant === 'repairAfterReview') {
      const failedBytes = fileDigest(join(repo, 'candidate.mjs'));
      const repair = authorizeAction(tasks, proposeAction(tasks, task.taskId, request), request, policy, repo);
      const fixed = makeRecipe('green');
      const next = { ...binding, actionId: repair.actionId, operationId: 'queue-repair', recipe: fixed, recipeDigest: recipeDigest(fixed) };
      workflows.authorizeWorkflow(next);
      const successor = workflows.submit(next);
      const end = await executeWorkflow(workflows, successor.id, { commandsDirectory: join(dir, 'commands'), registry, observeCleanup: async () => null });
      assert.equal(end.state, 'succeeded');
      assert.equal(workflows.read(run.id).state, 'failed');
      assert.equal(end.binding.taskId, run.binding.taskId);
      assert.notEqual(failedBytes, fileDigest(delivered));
      const after = readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
      const receipts = after.filter(e => e.kind === 'delivered');
      assert.equal(receipts.length, 1);
      assert.deepEqual([receipts[0].run, 'sha256:' + receipts[0].digest], [successor.id, fileDigest(delivered)]);
      assert.deepEqual(after.filter(e => e.kind === 'accepted' && e.step === 'review').map(e => e.run), [successor.id]);
    }
    if (success) {
      if (variant === 'replaySubmit') {
        const reopened = new WorkflowStore(db);
        try { assert.equal(reopened.submit(binding).id, run.id); assert.equal(reopened.read(run.id).state, 'succeeded'); }
        finally { reopened.close(); }
        assert.equal(readFileSync(log, 'utf8').trim().split('\n').filter(line => JSON.parse(line).kind === 'delivered').length, 1);
      }
      assert.equal('sha256:' + published[0].digest, fileDigest(delivered));
      assert.equal('sha256:' + published[0].requirement, fileDigest(path));
      // Exercise delivered bytes on fresh state with distinct IDs carrying the same value.
      const { replay } = await import(pathToFileURL(delivered).href);
      const store = { ids: new Set(), values: [], apply(e) { this.ids.add(e.id); this.values.push(e.value); } };
      const edits = [{ id: 'x', value: 4 }, { id: 'y', value: 4 }];
      replay(store, edits); replay(store, edits);
      assert.deepEqual(store.values, [4, 4]);
    }
    passed.push({ batch: 1, entry: 'source', id: 'journey/' + variant, status: 'passed' });
  });
}

after(() => {
  if (wanted === undefined) assertComplete(1, 'source', passed);
});
