import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// Opt in on a signed-in workstation. The only worktree and input are synthetic.
const binding = process.env.GOVERNANCE_TEST_SUBSCRIPTION_EXECUTABLE;
const selection = process.env.DESKTOP_NEW_SELECTION;
const digestSubscription = status => 'sha256:' + createHash('sha256').update(JSON.stringify({ organization: status.orgId, owner: status.email, provider: status.apiProvider ?? null })).digest('hex');

for (const promptOnly of [false, true]) test(promptOnly ? 'live/subscription-prompt-only' : 'live/subscription-reader', { skip: !binding || !selection, timeout: 120000 }, async t => {
  const retained = promptOnly && process.env.GOVERNANCE_TEST_PROMPT_ONLY_QUALIFICATION;
  const root = realpathSync(mkdtempSync(join(retained ? realpathSync(retained) : tmpdir(), 'governance-subscription-reader-')));
  if (!retained) t.after(() => rmSync(root, { recursive: true, force: true }));
  const removed = new Map(), originalState = process.env.XDG_STATE_HOME;
  for (const key of Object.keys(process.env)) if (/^(?:ANTHROPIC_|CLAUDE_|GIT_CONFIG)/u.test(key)) {
    removed.set(key, process.env[key]);
    delete process.env[key];
  }
  t.after(() => {
    for (const [key, value] of removed) process.env[key] = value;
    if (originalState === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = originalState;
  });
  const executable = realpathSync(binding);
  const auth = JSON.parse(execFileSync(executable, ['auth', 'status'], { encoding: 'utf8', timeout: 10000 }));
  assert.equal(auth.authMethod, 'claude.ai');
  assert.equal(auth.loggedIn, true);
  process.env.XDG_STATE_HOME = join(root, 'state');
  const { generation } = JSON.parse(readFileSync(selection, 'utf8'));
  const load = path => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist', path)).href);
  const { initializeDesktopRuntime } = await load('engine/src/desktop-api-v1.js');
  const { withDesktopRuntime } = await load('engine/src/desktop-runtime.js');
  const { RuntimeGenerations } = await load('engine/src/runtime-generations.js');
  const { Store } = await load('harness/src/store/store.js');
  const { DispatchController } = await load('harness/src/controller/dispatch.js');
  const { continueDispatch } = await load('engine/src/controller-execution.js');
  const { ResourceRegistry } = await load('engine/src/resources.js');
  const { workspaceClaim } = await load('engine/src/workspace-claims.js');
  const { authorizeProviderAssignment, guardedProviderDispatchWorker, guardedProviderPacketDigest } = await load('engine/src/host-api-v1.js');
  const { waitCommand } = await load('engine/src/process-owner.js');
  const { providerResultSummary } = await load('engine/src/provider-result-summary.js');
  const { qualifiedProviderPair } = await load('engine/src/provider-qualification.js');
  const nativeSubscriptionIdentity = digestSubscription(auth);
  const { providerTelemetry } = await load('engine/src/provider-telemetry.js');
  const { desktopTaskTrace } = await load('engine/src/desktop-task-trace.js');
  const workspace = join(root, 'workspace'), trusted = join(root, 'trusted');
  mkdirSync(workspace, { mode: 0o700 });
  mkdirSync(trusted, { mode: 0o700 });
  if (!promptOnly) execFileSync('/usr/bin/git', ['init', '-q', workspace], {
    env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  const source = join(promptOnly ? root : workspace, 'clamp.mjs');
  const buggy = 'export function clamp(value, low, high) { return Math.min(low, Math.max(high, value)); }\n';
  writeFileSync(source, buggy);
  const registry = join(trusted, 'runtime.sqlite');
  initializeDesktopRuntime(generation, registry);
  const database = join(trusted, 'authority.sqlite');
  let store = new Store(database);
  t.after(() => store.close());
  const planDigest = 'sha256:' + '1'.repeat(64);
  const task = store.createTask('Review bounds on a synthetic calculation', [
    { kind: 'scope', body: workspace, provenance: 'operator' },
    { kind: 'plan-reference', body: JSON.stringify({ version: 1, path: 'docs/exec-plans/active/bounds.md', batch: 'Bounds', definition_digest: planDigest }), provenance: 'operator' },
  ]);
  const model = 'claude-opus-5-5', effort = 'high', config = join(trusted, 'binding.json');
  writeFileSync(config, JSON.stringify({ version: 1, providers: { claude: { executable, model, effort } } }), { mode: 0o600 });
  const request = {
    id: 'synthetic-review', provider: 'claude', model, effort, workspace, config, access: 'reader', dataDestination: 'cloud-allowed',
    prompt: promptOnly ? 'Inspect the supplied source: ' + buggy + ' Identify whether the formula is wrong. If so, include the corrected one-line function using the same parameters. Include this opaque qualification marker once: Q7-SEALED-INPUT.' :
      'Read clamp.mjs and identify whether the formula is wrong. If so, include the proposed one-line function using the same parameters. Use your normal structured output. Do not change files.',
    ...(promptOnly ? { promptOnly: true, subscriptionIdentity: nativeSubscriptionIdentity } : {}), requiredTools: promptOnly ? [] : ['read'], assignment: { role: 'independent reviewer', constraints: 'Synthetic fixture. No writes or publication.',
      context: 'For finite inputs and low <= high, clamp returns the nearest in-range value.' },
    registry: join(trusted, 'resources.sqlite'), deadlineMs: 75000,
    decision: { version: 1, workspace, taskId: task.taskId, revision: String(task.version), requirement: task.outcome,
      acceptance: ['Identify the faulty formula and suggest a correction.'], sourcePaths: promptOnly ? [] : ['clamp.mjs'] },
  };
  const admission = join(trusted, 'admission.json'), directory = join(trusted, 'job');
  const authorize = request => authorizeProviderAssignment({ store: database, taskId: task.taskId, path: admission, request,
    operatorOverride: { model, effort, reason: 'Exact model for an explicitly approved synthetic review' } });
  assert.throws(() => authorize({ ...request, dataDestination: 'local-only' }), /no eligible local provider/);
  if (promptOnly) {
    const ambient = join(workspace, 'CLAUDE.md');
    writeFileSync(ambient, 'This unrelated text must never reach the provider');
    assert.throws(() => authorize(request), /empty private worker workspace/);
    rmSync(ambient);
    assert.throws(() => authorize({ ...request, requiredTools: ['read'] }), /no tools or session/);
    assert.throws(() => authorize({ ...request, dataDestination: undefined }), /explicit cloud authorization/);
  }
  const grant = authorize(request).bindingDigest, job = { ...request, admission };
  const scope = { routeId: 'independent-reader', resource: workspaceClaim([workspace], 'reader', `task:${task.taskId}`), stage: 'feature-review' };
  const packetFile = join(trusted, 'controller-packet.json');
  writeFileSync(packetFile, JSON.stringify({ job, grant, scope }), { mode: 0o600 });
  const worker = guardedProviderDispatchWorker(directory, job, grant, scope);
  let resources = new ResourceRegistry(request.registry);
  t.after(() => resources.close());
  let controller = new DispatchController(store);
  const deadline = Date.now() + 100000;
  controller.initialize(task.taskId, 1, deadline);
  controller.prepare({ id: request.id, taskId: task.taskId, taskVersion: task.version, planDigest, grant,
    packetDigest: guardedProviderPacketDigest(job), resource: scope.resource,
    routes: [{ id: 'independent-reader', model, access: 'subscription', session: 'native-provider', evidence: grant,
      available: true, contextLimit: 8192, maximumCharge: null, capabilities: ['read-only-review'] }],
    order: { 'feature-review': ['independent-reader'] },
    assignment: { id: 'Bounds.Review', workClass: 'feature-review', authorizedRoutes: ['independent-reader'],
      permittedAccess: ['subscription'], requiredCapabilities: ['read-only-review'], authorSessions: ['local-author'],
      contextUnits: 2000, chargeRemaining: null, requiresExactModel: true },
  });
  const generations = new RuntimeGenerations(registry);
  const reader = { kind: 'desktop', registry, ...generations.acquire('synthetic-subscription-qualification') };
  try {
    const run = worker => withDesktopRuntime(workspace, reader, () => continueDispatch({
      controller, resources, taskId: task.taskId, operationId: request.id, assertGrant: worker.assertGrant, worker: () => worker,
    }));
    let jobDigest;
    const first = await run({
      ...worker, async send(intent) {
        jobDigest = (await worker.send(intent)).handle;
        throw new Error('Fixture drops the native launch acknowledgement');
      },
    });
    assert.ok(jobDigest);
    assert.equal(first.dispatch?.state, 'unknown');
    assert.equal(first.used, 1);
    store.close();
    resources.close();
    store = new Store(database);
    resources = new ResourceRegistry(request.registry);
    controller = new DispatchController(store);
    const saved = JSON.parse(readFileSync(packetFile, 'utf8'));
    const recovery = guardedProviderDispatchWorker(directory, saved.job, saved.grant, saved.scope);
    let settled = await run(recovery);
    assert.equal(settled.used, 1);
    const observed = await waitCommand(directory, jobDigest, 90000);
    while (settled.dispatch?.state !== 'settled' && Date.now() < deadline) {
      await delay(80);
      settled = await run(recovery);
    }
    assert.equal(settled.dispatch?.state, 'settled');
    assert.equal(settled.used, 1);
    assert.deepEqual(await run(recovery), settled);
    assert.equal(resources.inspect().filter(row => row.state === 'held').length, 0);
    assert.equal(readFileSync(source, 'utf8'), buggy);
    assert.equal(observed.state, 'terminal');
    assert.equal(observed.receipt?.state, 'succeeded', observed.receipt?.reason);
    assert.equal(observed.receipt?.cleanup, 'confirmed');
    const summary = providerResultSummary(observed.receipt);
    assert.equal(summary?.identity?.model, model);
    assert.equal(summary?.identity?.requestedEffort, effort);
    assert.equal(summary?.completion?.outcome, 'completed');
    assert.match(summary.completion.answer, /Math\.min\(high,\s*Math\.max\(low,\s*value\)\)|Math\.max\(low,\s*Math\.min\(high,\s*value\)\)/u);
    const persisted = JSON.parse(readFileSync(join(directory, 'request.json'), 'utf8'));
    const qualified = qualifiedProviderPair(directory, jobDigest, persisted.provider.guard, [workspace], request.requiredTools, trusted);
    if (promptOnly) {
      assert.match(summary.completion.answer, /Q7-SEALED-INPUT/);
      assert.equal(persisted.decisionBinding.context.reason, 'fixed-assignment-only');
      assert.equal(persisted.operation.argv[persisted.operation.argv.indexOf('--tools') + 1], '');
      assert.ok(persisted.operation.argv.includes('--no-session-persistence'));
      assert.doesNotMatch(persisted.stdin, /unrelated text must never reach the provider/);
      assert.equal(persisted.stdin.includes(workspace), false);
    }
    assert.equal(qualified.model, model);
    const usage = providerTelemetry([{ directory, requestDigest: jobDigest }, { directory, requestDigest: jobDigest }]);
    assert.equal(usage.counts.succeeded, 1);
    assert.equal(usage.counts.duplicates, 1);
    assert.equal(usage.samples[0].requestedModel, model);
    if (retained) writeFileSync(join(retained, 'qualified-route.json'), JSON.stringify({
      id: 'hosted-repair', model, effort, access: 'subscription', dataDestination: 'cloud-allowed', configuration: config,
      configurationDigest: (await load('engine/src/core.js')).fileDigest(config), subscriptionIdentity: nativeSubscriptionIdentity,
      proof: { job: directory, requestDigest: jobDigest, resultDigest: qualified.resultDigest },
    }), { mode: 0o600, flag: 'wx' });
    const span = recovery.recordTrace(store);
    assert.deepEqual(recovery.recordTrace(store), span);
    const trace = desktopTaskTrace(store, task.taskId);
    assert.equal(trace.stages.length, 1);
    assert.equal(trace.stages[0].stage, 'feature-review');
    assert.equal(trace.stages[0].remoteModels.length, 1);
    assert.equal(trace.stages[0].remoteModels[0].execution, 'remote-model');
    assert.equal(trace.stages[0].remoteModels[0].outputTokens, usage.samples[0].reportedUsage['usage.output_tokens'] ?? null);
    assert.doesNotMatch(JSON.stringify(trace), /Math\.min|synthetic calculation|auth\.json/);
    t.diagnostic(JSON.stringify({ access: auth.authMethod, host: persisted.provider.guard.hostVersion, model: qualified.model,
      requestedEffort: qualified.effort, reportedEffort: summary.identity.reportedEffort,
      resultDigest: qualified.resultDigest, elapsedMs: observed.receipt.durationMs,
      usage: Object.fromEntries(Object.entries(usage.samples[0].reportedUsage).filter(([field]) => !field.endsWith('usd'))) }));
  } finally {
    try { generations.release(reader.token, reader.owner); } finally { generations.close(); }
  }
});
