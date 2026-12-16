import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyCheckRecovery } from './verify-check-recovery.mjs';
import { verifyFirstPush } from './verify-first-push.mjs';
import { verifyPythonParser } from './verify-python-parser.mjs';
import { verifyEvaluationProducers } from '../test/fixtures/release-evaluation-producers.mjs';

export const ALL_SUITES = [
  { name: 'pythonParser', receiptKey: 'pythonParser', dependsOn: [], parallel: false },
  { name: 'firstPush', receiptKey: 'firstPush', dependsOn: [], parallel: false },
  { name: 'maintainedPublication', receiptKey: 'maintainedPublication', dependsOn: ['firstPush'], parallel: false },
  { name: 'staging', receiptKey: 'staging', dependsOn: [], parallel: false },
  { name: 'apiSignoff', receiptKey: 'apiSignoff', dependsOn: ['staging'], parallel: false },
  { name: 'workflowBinding', receiptKey: 'workflowBinding', dependsOn: ['staging'], parallel: false },
  { name: 'decisionPilot', receiptKey: 'decisionPilot', dependsOn: ['staging'], parallel: true },
  { name: 'experiments', receiptKey: 'experiments', dependsOn: [], parallel: true },
  { name: 'prompt', receiptKey: 'prompt', dependsOn: [], parallel: true },
  { name: 'greenfield', receiptKey: 'greenfield', dependsOn: [], parallel: true },
  { name: 'batchReview', receiptKey: 'batchReview', dependsOn: [], parallel: true },
  { name: 'majorDelivery', receiptKey: 'majorDelivery', dependsOn: [], parallel: true },
  { name: 'publicApiReview', receiptKey: 'publicApiReview', dependsOn: [], parallel: true },
  { name: 'installedLint', receiptKey: 'installedLint', dependsOn: [], parallel: true },
];

const SUITE_BY_NAME = new Map(ALL_SUITES.map(suite => [suite.name, suite]));
const SCOPE_NOTE = 'offline installation and inactive staging, original evaluation producers, installed greenfield first-task, deterministic delivery/lint setup, explicit real-backend qualification and batch-before-review preparation proof, compiled Python source/comment analysis, public host API, configured workflow binding and decision consumers with fixture inference; not full semantic qualification, accepted ordinary tasks or release provenance; no live device or benefit claim';

/** Parse CLI flags while keeping positional `<archive> <toolRoot>` compatibility. */
export function parseVerifyArgs(argv, env = process.env) {
  const positionals = [];
  let suitesCsv = null;
  let concurrency = Number.parseInt(env.GOVERNANCE_VERIFY_CONCURRENCY ?? '3', 10);
  if (!Number.isFinite(concurrency) || concurrency < 1) concurrency = 3;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--suites') {
      if (i + 1 >= argv.length) throw new Error('Expected suite list after --suites');
      suitesCsv = argv[++i];
    } else if (arg.startsWith('--suites=')) {
      suitesCsv = arg.slice('--suites='.length);
    } else if (arg === '--concurrency') {
      if (i + 1 >= argv.length) throw new Error('Expected positive integer after --concurrency');
      concurrency = Number.parseInt(argv[++i], 10);
    } else if (arg.startsWith('--concurrency=')) {
      concurrency = Number.parseInt(arg.slice('--concurrency='.length), 10);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown verify-package option: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('Concurrency must be a positive integer');
  return { archiveArg: positionals[0] ?? '', toolArg: positionals[1] ?? '', suitesCsv, concurrency };
}

/** Resolve explicit `--suites` selection with transitive dependencies; reject unknown names. */
export function resolveSuiteSelection(suitesCsv) {
  if (suitesCsv === null || suitesCsv === undefined) {
    return { proofScope: 'full', selected: ALL_SUITES.map(suite => suite.name), omitted: [] };
  }
  const requested = suitesCsv.split(',').map(part => part.trim()).filter(Boolean);
  if (requested.length === 0) throw new Error('Explicit --suites list cannot be empty');
  const chosen = new Set();
  const visit = name => {
    const suite = SUITE_BY_NAME.get(name);
    if (!suite) throw new Error(`Unknown verification suite: ${name}. Valid suites: ${ALL_SUITES.map(s => s.name).join(', ')}`);
    if (chosen.has(name)) return;
    chosen.add(name);
    for (const dep of suite.dependsOn) visit(dep);
  };
  for (const name of requested) visit(name);
  const selected = ALL_SUITES.filter(suite => chosen.has(suite.name)).map(suite => suite.name);
  const omitted = ALL_SUITES.filter(suite => !chosen.has(suite.name)).map(suite => suite.name);
  return { proofScope: 'partial', selected, omitted };
}

/** Assemble an honest receipt marking every omitted key explicitly when partial. */
export function buildReceipt({ root, version, selection, results, timingsMs }) {
  const selectedSet = new Set(selection.selected);
  const entries = Object.fromEntries(ALL_SUITES.map(suite => [
    suite.receiptKey,
    selectedSet.has(suite.name) ? results[suite.name] : { status: 'omitted', reason: 'not-selected-by-explicit-suites' },
  ]));
  const lintSelected = selectedSet.has('installedLint');
  const status = selection.proofScope === 'partial'
    ? 'partial'
    : results.installedLint.status === 'passed' ? 'passed' : 'unqualified';
  const exitCode = lintSelected && results.installedLint.status !== 'passed' ? 2 : 0;
  return {
    exitCode,
    receipt: {
      status,
      proof_scope: selection.proofScope,
      selected_suites: selection.selected,
      omitted_suites: selection.omitted,
      evidence_directory: root,
      ...entries,
      hostApi: 'passed',
      version,
      installedCommand: 'passed',
      suite_timings_ms: timingsMs,
      scope: SCOPE_NOTE,
    },
  };
}

/** Prepend the real macOS git directory when `/usr/bin/git` is an xcrun shim. */
export function resolveRealGitPath(pathValue = process.env.PATH ?? '') {
  if (process.platform !== 'darwin') return pathValue;
  const parts = pathValue.split(delimiter).filter(Boolean);
  const firstGitDir = parts.find(dir => existsSync(join(dir, 'git')));
  if (firstGitDir && firstGitDir !== '/usr/bin') return pathValue;
  try {
    const resolved = execFileSync('xcrun', ['--find', 'git'], { encoding: 'utf8', timeout: 5000 }).trim();
    if (!resolved || dirname(resolved) === '/usr/bin' || !existsSync(resolved)) return pathValue;
    return `${dirname(resolved)}${delimiter}${pathValue}`;
  } catch {
    return pathValue;
  }
}

function verifyCoreSurface(pkg, root, manifest, env) {
  const cli = join(pkg, 'dist/engine/src/cli.js');
  const output = execFileSync(process.execPath, [cli, '--help'], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
  if (!output.includes('workflow-wait') || !output.includes('context-packet')) throw new Error('Installed command surface missing');
  for (const [command, marker] of [['provider-help', 'provider-submit'], ['startup-help', 'startup']]) {
    const guide = execFileSync(process.execPath, [cli, command], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
    if (!guide.includes(marker)) throw new Error('Installed guide missing: ' + command);
  }
  const host = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import * as host from '@organta/project-governance/host/v1';
    import { createHash } from 'node:crypto';
    import { specificationPublicApiImpact } from '@organta/project-governance/specification-api/v1';
    assert.equal(host.HOST_API_VERSION, 1);
    for (const name of ['Store','proposeAction','authorizeAction','defaultPolicy','WorkflowStore','resolveWorkflowRecipe','recipeDigest','digest','fileDigest','ResourceRegistry','resourceRegistryPath','ApiSignoffStore','apiSignoffSubject','apiSignoffPredecessor','apiSignoffSubjectDigest','verifySharedApiSignoff','specificationApprovalSnapshot']) assert.equal(typeof host[name], 'function', name);
    const store = new host.Store(':memory:');
    assert.ok(store.createTask('installed host API', []).taskId);
    store.close();
    const contractDigest = host.digest('contract');
    const tick = String.fromCharCode(96);
    const specification = ['# Fixture', '', '## Public API Impact', '',
      'Contract digest: ' + tick + contractDigest + tick, '', 'Callers can set a timeout.',
      '', tick.repeat(3) + 'ts', 'request({ timeout: 200 });', tick.repeat(3)].join('\\n');
    assert.equal(specificationPublicApiImpact(specification).contractDigest, contractDigest);
    const subject = { version: 1, contractId: 'fixture-api', contractDigest,
      cells: [{ product: 'fixture', language: 'typescript', platform: 'ios' }],
      sections: { methods: host.digest('methods') },
      reviewDigest: 'sha256:' + createHash('sha256').update(specification).digest('hex') };
    const reader = { async readCurrent(query) {
      return { ...query, state: 'approved', decisionId: 'fixture-decision', revision: 1,
        subjectDigest: host.apiSignoffSubjectDigest(subject) };
    } };
    const result = await host.verifySharedApiSignoff('fixture-project', subject, reader);
    assert.equal(result.status, 'approved');
    assert.equal(result.decision.revision, 1);
    console.log('passed');
  `], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
  if (host.trim() !== 'passed') throw new Error('Installed host API missing');
  const hostTypes = readFileSync(join(pkg, manifest.exports['./host/v1'].types), 'utf8');
  if (!['HOST_API_VERSION', 'verifySharedApiSignoff', 'specificationApprovalSnapshot'].every(name => hostTypes.includes(name))) {
    throw new Error('Host API declarations missing');
  }
  const specTypes = readFileSync(join(pkg, manifest.exports['./specification-api/v1'].types), 'utf8');
  if (!specTypes.includes('specificationPublicApiImpact')) throw new Error('Specification parser declarations missing');
  const effect = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import * as workflow from '@organta/project-governance/external-workflow/v1';
    assert.equal(workflow.EXTERNAL_WORKFLOW_API_VERSION, 1);
    for (const name of ['externalWorkflowRequest', 'applyExternalWorkflow', 'observeExternalWorkflow'])
      assert.equal(typeof workflow[name], 'function', name);
    console.log('passed');
  `], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
  if (effect.trim() !== 'passed') throw new Error('Installed external workflow API missing');
  const effectTypes = join(pkg, manifest.exports['./external-workflow/v1'].types);
  if (!readFileSync(effectTypes, 'utf8').includes('ExternalWorkflowGateway')) throw new Error('External workflow API declarations missing');
}

/** Synthetic source identity tests staging mechanics; never emit this lock as release provenance. */
async function verifyExplicitStaging(pkg, archive, manifest, root) {
  const { stageRuntimeArchive } = await import(pathToFileURL(join(pkg, 'dist/engine/src/runtime-staging.js')).href);
  const lock = {
    schema_version: 2, package: manifest.name, version: manifest.version,
    artifact: { url: pathToFileURL(archive).href, integrity: 'sha512-' + createHash('sha512').update(readFileSync(archive)).digest('base64') },
    source_commit: 'a'.repeat(40), node: manifest.engines.node, configuration_schema: 1,
  };
  const result = stageRuntimeArchive(archive, lock, join(root, 'inactive-stages'));
  assert.equal(result.state, 'staged'); assert.equal(result.activation, 'not-performed');
  assert.equal(result.lock.version, manifest.version);
  assert.throws(() => stageRuntimeArchive(archive, { ...lock, version: '3.0.0-rc.999999' }, join(root, 'mismatch')), error => /identity differs from lock/.test(error.cause?.message ?? ''));
  assert.throws(() => stageRuntimeArchive(archive, { ...lock, artifact: { ...lock.artifact, integrity: 'sha512-' + Buffer.alloc(64).toString('base64') } }, join(root, 'bad-hash')), /integrity mismatch/);
  const evaluationProducers = await verifyEvaluationProducers(result.directory, root);
  const checkRecovery = await verifyCheckRecovery(pkg, result.directory, lock, root);
  return { status: 'passed', generationDirectory: result.directory, activation: 'isolated recovery and evaluator fixtures only', checkRecovery, evaluationProducers, sourceIdentity: 'synthetic fixture only; not release provenance' };
}

function runSuiteChild({ suite, pkg, archive, root, generation, lintToolRoot, realGitPath, timeoutMs }) {
  const workerScript = fileURLToPath(new URL('./verify-suite.mjs', import.meta.url));
  const homeDir = join(root, 'homes', suite);
  const stateDir = join(homeDir, '.local/state');
  const codexDir = join(homeDir, '.codex');
  const outputPath = join(root, 'suites', `${suite}.json`);
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(codexDir, { recursive: true });
  mkdirSync(dirname(outputPath), { recursive: true });
  const args = [workerScript, '--suite', suite, '--pkg', pkg, '--archive', archive, '--output', outputPath];
  if (suite === 'decisionPilot' && generation) args.push('--generation', generation);
  if (suite === 'installedLint' && lintToolRoot) args.push('--lint-tool-root', lintToolRoot);
  const env = { ...process.env, HOME: homeDir, XDG_STATE_HOME: stateDir, CODEX_HOME: codexDir, PATH: realGitPath };
  return new Promise(resolvePromise => {
    const started = performance.now();
    let stdout = '', stderr = '', timedOut = false, killTimer = null;
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-8000); });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8000); });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 2000);
    }, timeoutMs);
    child.on('error', error => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolvePromise({ ok: false, suite, durationMs: Math.round(performance.now() - started), message: error.message, exitCode: null, signal: null, timedOut, proofDirectory: null, stderr });
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      const durationMs = Math.round(performance.now() - started);
      let parsed = null;
      if (existsSync(outputPath)) {
        try { parsed = JSON.parse(readFileSync(outputPath, 'utf8')); } catch { /* Missing or malformed output is handled below. */ }
      }
      if (!timedOut && exitCode === 0 && parsed?.status === 'passed') {
        resolvePromise({ ok: true, suite, durationMs: parsed.durationMs ?? durationMs, result: parsed.result });
        return;
      }
      const message = timedOut ? `Suite timed out after ${timeoutMs}ms`
        : parsed?.error?.message ?? (stderr.trim() || stdout.trim() || `Worker exited with status ${exitCode} signal ${signal}`);
      resolvePromise({ ok: false, suite, durationMs, message, exitCode, signal, timedOut, proofDirectory: parsed?.error?.proofDirectory ?? null, stderr: stderr.trim() });
    });
  });
}

async function runParallelSuites(names, options) {
  const results = {}, timingsMs = {}, failures = [];
  if (names.length === 0) return { results, timingsMs, failures };
  const queue = [...names];
  const workerCount = Math.min(options.concurrency, queue.length);
  const runNext = async () => {
    while (queue.length > 0) {
      const name = queue.shift();
      const outcome = await runSuiteChild({ ...options, suite: name });
      timingsMs[name] = outcome.durationMs;
      if (outcome.ok) results[name] = outcome.result;
      else failures.push(outcome);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, () => runNext()));
  return { results, timingsMs, failures };
}

async function runSerialSuites(selectedSet, { pkg, archive, root, manifest, env, results, timingsMs }) {
  const timed = async (name, fn) => {
    if (!selectedSet.has(name)) return;
    const t0 = performance.now();
    results[name] = await fn();
    timingsMs[name] = Math.round(performance.now() - t0);
  };
  await timed('pythonParser', () => verifyPythonParser(pkg, root));
  await timed('firstPush', async () => {
    const dir = join(root, 'first-push'); mkdirSync(dir);
    const out = await verifyFirstPush(pkg, archive, dir);
    assert.equal(out.evidenceDirectory, realpathSync(dir));
    return out;
  });
  await timed('maintainedPublication', () => {
    const protectionTests = ['check-foreground.test.ts', 'secret-blob-batch.test.ts', 'secret-scan.test.ts']
      .map(name => fileURLToPath(new URL('../test/' + name, import.meta.url)));
    const protectionOutput = execFileSync(process.execPath, ['--test', ...protectionTests], {
      cwd: root, env: { ...env, GOVERNANCE_TEST_PACKAGE: realpathSync(pkg) },
      encoding: 'utf8', timeout: 60000, maxBuffer: 4 * 1024 * 1024,
    });
    const protectionLog = join(root, 'maintained-publication-tests.log');
    writeFileSync(protectionLog, protectionOutput);
    return { status: 'passed', normalHookDeadlineMs: results.firstPush.deadlineMs,
      foreground: 'same-run observation gaps and bounded failures',
      secrets: 'strict batch frames, process failure/cleanup and exhaustive union', log: protectionLog,
      scope: 'installed archive owners with synthetic fixtures; not adopter acceptance' };
  });
  let beforeStaging = null;
  if (selectedSet.has('staging')) beforeStaging = readFileSync(join(pkg, 'package.json'));
  await timed('staging', () => verifyExplicitStaging(pkg, archive, manifest, root));
  const generation = results.staging?.generationDirectory;
  const signoffPackage = generation ? join(generation, 'node_modules/@organta/project-governance') : null;
  await timed('apiSignoff', () => {
    execFileSync(process.execPath, ['--test', fileURLToPath(new URL('./api-signoff.test.mjs', import.meta.url))], {
      cwd: root, env: { ...env, GOVERNANCE_HOST_TEST_PACKAGE: signoffPackage, GOVERNANCE_HOST_TEST_GENERATION: generation }, stdio: 'pipe', timeout: 60000 });
    execFileSync(process.execPath, ['--test', fileURLToPath(new URL('../test/shared-api-signoff.test.ts', import.meta.url))], {
      cwd: root, env: { ...env, GOVERNANCE_HOST_TEST_PACKAGE: signoffPackage }, stdio: 'pipe', timeout: 15000 });
    assert.deepEqual(readFileSync(join(pkg, 'package.json')), beforeStaging, 'Staging must preserve the installed parent package');
    return { verification: 'passed', sharedReadback: 'synthetic-tested', managedGeneration: 'passed', priorRecords: 'frozen-preview3',
      nativeTransport: process.platform === 'darwin' ? 'synthetic-tested' : 'unqualified-skipped', realHumanConfirmation: 'not-exercised' };
  });
  await timed('workflowBinding', () => {
    execFileSync(process.execPath, ['--test', fileURLToPath(new URL('./workflow-host-binding.test.mjs', import.meta.url))], {
      encoding: 'utf8', timeout: 120000, env: { ...env, GOVERNANCE_HOST_TEST_PACKAGE: signoffPackage, GOVERNANCE_HOST_TEST_GENERATION: generation },
    });
    return 'passed';
  });
  return generation;
}

async function main() {
  const { archiveArg, toolArg, suitesCsv, concurrency } = parseVerifyArgs(process.argv.slice(2));
  if (!archiveArg.endsWith('.tgz')) throw new Error('Expected compiled package archive');
  const archive = realpathSync(resolve(archiveArg));
  if (!toolArg) throw new Error('Expected explicit lint toolRoot at argv[3], or --lint-tools-unavailable for an unqualified result');
  const lintToolRoot = toolArg === '--lint-tools-unavailable' ? null : realpathSync(resolve(toolArg));
  const selection = resolveSuiteSelection(suitesCsv);
  const selectedSet = new Set(selection.selected);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'governance-release-proof-')));
  const realGitPath = resolveRealGitPath(process.env.PATH ?? '');
  const env = { ...process.env, PATH: realGitPath };
  const timeoutMs = Math.max(1000, Number.parseInt(process.env.GOVERNANCE_VERIFY_SUITE_TIMEOUT_MS ?? '300000', 10) || 300000);
  try {
    execFileSync('npm', ['install', '--prefix', root, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', archive], { stdio: 'pipe', timeout: 60000, env });
    const pkg = realpathSync(join(root, 'node_modules/@organta/project-governance'));
    const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
    if (manifest.name !== '@organta/project-governance') throw new Error('Unexpected product identity');
    verifyCoreSurface(pkg, root, manifest, env);
    const results = {}, timingsMs = {};
    const generation = await runSerialSuites(selectedSet, { pkg, archive, root, manifest, env, results, timingsMs });
    const parallelNames = ALL_SUITES.filter(s => s.parallel && selectedSet.has(s.name)).map(s => s.name);
    const parallelOutcome = await runParallelSuites(parallelNames, { pkg, archive, root, generation, lintToolRoot, realGitPath, concurrency, timeoutMs });
    Object.assign(results, parallelOutcome.results);
    Object.assign(timingsMs, parallelOutcome.timingsMs);
    if (parallelOutcome.failures.length > 0) {
      const error = new Error(`Installed suite verification failed: ${parallelOutcome.failures.map(f => `${f.suite} (${f.message})`).join('; ')}`);
      error.suiteFailures = parallelOutcome.failures;
      error.proofDirectory = parallelOutcome.failures.find(f => f.proofDirectory)?.proofDirectory ?? root;
      throw error;
    }
    const { exitCode, receipt } = buildReceipt({ root, version: manifest.version, selection, results, timingsMs });
    writeFileSync(join(root, 'archive-proof-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify(receipt));
    if (exitCode !== 0) process.exitCode = exitCode;
  } catch (error) {
    writeFileSync(join(root, 'archive-proof-failure.json'), JSON.stringify({
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      proofDirectory: error && typeof error === 'object' && 'proofDirectory' in error ? error.proofDirectory : root,
      suiteFailures: error && typeof error === 'object' && 'suiteFailures' in error ? error.suiteFailures : undefined,
      stack: error instanceof Error ? error.stack : undefined,
    }, null, 2) + '\n');
    throw error;
  } finally {
    console.error(`Archive proof evidence retained: ${root}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  await main();
}
