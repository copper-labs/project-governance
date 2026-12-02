import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, fileDigest } from '../../../components/engine/src/core.ts';
import { localRepairPacketFromTask, localRepairWorker } from '../../../components/engine/src/local-repair-worker.ts';
import { coworkFileIdentity } from '../../../components/engine/src/cowork-files.ts';
import { coworkTaskStart } from '../../../components/engine/src/cowork-tasks.ts';
import { desktopTaskPlan } from '../../../components/engine/src/desktop-task-plan.ts';
import { workContext, withEnrolledWorkContext } from '../../../components/harness/src/store/location.ts';
import { template, path as planPath } from '../../../components/engine/test/fixtures/plan-progress.ts';

const { values } = parseArgs({ options: {
  cases: { type: 'string' }, model: { type: 'string' }, digest: { type: 'string' },
  case: { type: 'string' }, baseline: { type: 'boolean' },
  port: { type: 'string' }, thinking: { type: 'boolean' },
  context: { type: 'string', default: '8192' }, output: { type: 'string', default: '700' },
  timeout: { type: 'string', default: '60000' },
} });
if (process.platform !== 'darwin' || !values.cases || (!values.baseline && (!values.model || !values.digest))) {
  throw new Error('Pass the frozen cases file and a pinned Ollama model, or select baseline only');
}
const { cases } = JSON.parse(readFileSync(values.cases, 'utf8'));
if (!Array.isArray(cases) || new Set(cases.map(item => item.id)).size !== cases.length)
  throw new Error('Duplicate or missing repair cases');
const selected = values.case ? cases.filter(item => item.id === values.case) : cases.filter(item => !item.reserve);
if (!selected.length) throw new Error('Unknown case');
const node = realpathSync(process.execPath);
const profile = fileURLToPath(new URL('./node-evaluator.sb', import.meta.url));
const route = { model: values.model, modelDigest: values.digest,
  ...(values.port === undefined ? {} : { localPort: Number(values.port) }),
  ...(values.thinking ? { thinking: true } : {}),
  timeoutMs: Number(values.timeout), outputLimit: Number(values.output), contextLimit: Number(values.context) };

function evaluate(workspace, source, assertions) {
  const candidate = join(workspace, 'candidate.mjs');
  writeFileSync(candidate, source, { mode: 0o600 });
  // Assertions arrive on stdin. The only fixture file available to generated code is its own source.
  const check = spawnSync('/usr/bin/sandbox-exec', ['-D', `node=${node}`, '-D', `fixture=${workspace}`, '-f', profile,
    node, '--permission', `--allow-fs-read=${candidate}`, '--input-type=module', '-'], {
      cwd: workspace, input: assertions, env: { PATH: '/usr/bin:/bin' }, timeout: 10000,
      maxBuffer: 128 * 1024, encoding: 'utf8',
    });
  if (check.status === 0 && !check.error) return 'passed';
  if (check.status === 1 && !check.error && /AssertionError|SyntaxError|TypeError|ReferenceError/u.test(check.stderr) &&
      !/sandbox-exec:|ERR_ACCESS_DENIED/u.test(check.stderr)) return 'candidate-failed';
  return 'evaluator-unavailable';
}

function approvedPacket(root, item) {
  const workspace = join(root, 'project'), db = join(root, 'task.db'), contract = 'contract.md', candidate = 'candidate.mjs';
  mkdirSync(join(workspace, 'docs/exec-plans/active'), { recursive: true });
  writeFileSync(join(workspace, planPath), template());
  writeFileSync(join(workspace, contract), item.contract);
  writeFileSync(join(workspace, candidate), item.initial);
  const context = workContext(workspace);
  return withEnrolledWorkContext(context, db, () => {
    const started = coworkTaskStart(workspace, {
      outcome: item.outcome, scope: ['.'], acceptance: item.criteria, constraints: [],
    }, 'desktop');
    const inspected = desktopTaskPlan(context, db, 'task.plan.inspect', { params: { path: planPath, batch: 'B1' } });
    const approved = desktopTaskPlan(context, db, 'task.plan.approve', {
      taskId: started.task.taskId, requestId: 'approve', expectedRevision: started.task.version,
      params: { session: started.session, plan: inspected.plan },
    });
    const identity = path => ({ path, digest: coworkFileIdentity(workspace, path) });
    const packet = localRepairPacketFromTask(workspace, {
      task_id: started.task.taskId, expected_version: approved.task.version, session: started.session,
      planDigest: approved.plan.definition_digest, candidate: identity(candidate), interfaces: [identity(contract)],
      diagnostic: item.diagnostic,
    }, route);
    return { packet, taskId: started.task.taskId, revision: approved.task.version, planDigest: approved.plan.definition_digest, workspace };
  });
}

console.log(JSON.stringify({ dataset: fileDigest(values.cases), evaluator: fileDigest(profile), model: values.model,
  modelDigest: values.digest, selected: selected.map(item => item.id), nodeVersion: process.version,
  workerDigest: fileDigest(fileURLToPath(new URL('../../../components/engine/src/local-repair-worker.ts', import.meta.url))),
  parameters: { temperature: 0, takesThinking: route.thinking === true, contextLimit: route.contextLimit,
    outputLimit: route.outputLimit, timeoutMs: route.timeoutMs, ...(route.localPort === undefined ? {} : { localPort: route.localPort }), seed: null } }));

for (const item of selected) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'native-repair-screen-')));
  const sandbox = join(root, 'evaluator');
  mkdirSync(sandbox);
  let settled = true;
  try {
    const baseline = evaluate(sandbox, item.initial, item.assertions);
    assert.equal(baseline, 'candidate-failed', `Defective baseline did not hit the independent assertion for ${item.id}`);
    if (values.baseline) {
      console.log(JSON.stringify({ case: item.id, baseline }));
      continue;
    }
    const { packet, taskId, revision, planDigest, workspace } = approvedPacket(root, item);
    const worker = localRepairWorker(root, packet);
    const id = 'held-out-repair';
    const original = { id, taskId, taskVersion: revision, planDigest, grant: 'synthetic-fixture',
      assignmentId: item.id, routeId: 'local', reason: 'screening', authorization: null,
      packetDigest: digest(packet), resource: 'disposable-fixture', state: 'submitting', leaseGeneration: 1, handle: null, receipt: null };
    const started = Date.now();
    settled = false;
    const sent = await worker.send(original);
    assert.equal(sent.state, 'pending');
    const bound = { ...original, handle: sent.handle };
    let result;
    do {
      if (Date.now() - started > route.timeoutMs + 15000) break;
      await delay(200);
      result = await worker.observe(bound);
    } while (result.state !== 'terminal');
    settled = result?.state === 'terminal' && Boolean(result.cleanupReceipt);
    const originalFile = join(workspace, 'candidate.mjs');
    assert.equal(readFileSync(originalFile, 'utf8'), item.initial, 'Inference must never change the task checkout');
    const output = join(root, digest({ kind: 'local-repair', id }).slice(7), 'stdout.log');
    let response;
    if (result?.state === 'terminal' && result.cleanupReceipt && existsSync(output)) {
      try { response = JSON.parse(readFileSync(output, 'utf8')); } catch { /* Record malformed provider output. */ }
    }
    const valid = response && response.model === packet.model && response.modelDigest === packet.modelDigest &&
      response.path === packet.path && typeof response.source === 'string';
    const state = valid ? evaluate(sandbox, response.source, item.assertions) : 'provider-unavailable';
    const { model: _route, modelDigest: _identity, ...commonPacket } = packet;
    console.log(JSON.stringify({ case: item.id, class: item.class, baseline, state,
      packetDigest: digest(commonPacket), candidateDigest: valid ? digest(response.source) : null,
      inputTokens: valid ? response.inputTokens : null, outputTokens: valid ? response.outputTokens : null,
      elapsedMs: Date.now() - started }));
  } finally {
    if (settled) rmSync(root, { force: true, recursive: true });
    else process.stderr.write(`Retained unresolved synthetic worker: ${root}\n`);
  }
}
