import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { scriptedReleaseProvider } from './scripted-release-provider.mjs';

const selection = process.env.DESKTOP_NEW_SELECTION;
const liveClaudeRoute = process.env.GOVERNANCE_TEST_CLAUDE_DESIGN_ROUTE;
const liveCodexRoute = process.env.GOVERNANCE_TEST_CODEX_REPAIR_ROUTE;
const retainedCodexProof = process.env.GOVERNANCE_TEST_CODEX_DESIGN_QUALIFICATION;
const qualifiedCodexRoutes = process.env.GOVERNANCE_TEST_CODEX_DESIGN_ROUTES;
const sha = input => 'sha256:' + createHash('sha256').update(input).digest('hex');
const roles = ['research', 'architecture', 'writing'];

async function designFixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'installed-design-')));
  const primary = join(root, 'primary'), checkout = join(root, 'managed', 'checkout'), control = join(root, 'control');
  mkdirSync(control, { mode: 0o700 });
  mkdirSync(join(root, 'managed'), { mode: 0o700 });
  const registry = join(control, 'runtime.sqlite'), project = randomUUID();
  const variables = { PROJECT_GOVERNANCE_HOST_RESOURCES: join(control, 'fixture-resources.sqlite'),
    XDG_STATE_HOME: join(root, 'fixture-state') };
  const saved = Object.keys(variables).map(key => [key, process.env[key]]);
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  });
  const { generation } = JSON.parse(readFileSync(selection, 'utf8'));
  const api = await import(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href);
  const profile = '(version 1)(deny default)(allow process* file-read* sysctl-read mach-lookup)' +
    '(allow file-write-data (literal "/dev/null"))(allow file-write* (subpath (param "checkEvidence")))';
  const env = { PATH: '/usr/bin:/bin', HOME: root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', primary, '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', ...args], { env, encoding: 'utf8', timeout: 10000 }).trim();
  execFileSync('/usr/bin/git', ['init', '-qb', 'main', primary], { env });
  writeFileSync(join(primary, 'README.md'), 'Fixture workspace\n');
  mkdirSync(join(primary, 'docs/exec-plans'), { recursive: true });
  writeFileSync(join(primary, 'docs/exec-plans/README.md'), '# Plans\n');
  git('add', 'README.md', 'docs');
  git('commit', '-qm', 'Fixture baseline');
  api.initializeDesktopRuntime(generation, registry);
  api.prepareDesktopApplicationProject(generation, registry, project, primary);
  await api.createDesktopApplicationWorktree(generation, registry, project, primary, checkout, randomUUID(), git('rev-parse', 'HEAD'),
    sha(profile), profile);
  const installed = api.prepareDesktopApplicationProject(generation, registry, project, checkout);
  const originalDraft = 'private-draft-' + randomUUID();
  const requestTask = (operation, params, binding = {}) => {
    const request = { protocol: 1, requestId: randomUUID(), projectId: project, worktreeId: installed.worktreeId,
      operation, params, ...binding };
    const response = JSON.parse(execFileSync(installed.executable, [installed.entry, installed.generation, checkout, project,
      registry, '--application-project', sha(profile)], { env: { ...env, PROJECT_GOVERNANCE_CHECK_SANDBOX: profile },
      input: JSON.stringify(request) + '\n', encoding: 'utf8', timeout: 10000 }).trim().split('\n').at(-1));
    assert.equal(response.status, 'succeeded', JSON.stringify(response));
    return response.result;
  };
  const { task, session } = requestTask('task.start', { outcome: originalDraft, constraints: [], acceptance: [],
    scope: ['README.md', 'docs'] });
  const call = command => api.desktopDesignAssignment(generation, registry, project, checkout, command, profile);
  return { primary, checkout, control, registry, project, variables, generation, installed, profile,
    task, session, git, call, requestTask, originalDraft };
}

test('design/installed-guarded-assignments', { skip: !selection || process.platform !== 'darwin', timeout: 180000 }, async t => {
  const { primary, checkout, control, registry, project, variables, generation, installed, profile,
    task, session, git, call, requestTask } = await designFixture(t);
  const providers = {}, routes = {};
  for (const role of roles) {
    const provider = await scriptedReleaseProvider(generation, control, registry, project, undefined, {
      designRole: role, reportedReviewUsage: true, holdDesign: role === 'writing',
    });
    providers[role] = provider;
    routes[role] = [JSON.parse(readFileSync(provider.policyFile, 'utf8')).projects[project]];
  }
  const routeFile = join(control, 'design-routes.json');
  const policy = JSON.stringify({ version: 1, projects: { [project]: { roles: routes, allowance: { dispatches: 3, seconds: 480 } } } });
  writeFileSync(routeFile, policy, { mode: 0o600 });
  const results = [];
  const stale = { taskId: task.taskId, session, operationId: randomUUID(), revision: task.version,
    workClass: 'research', slot: 1, brief: 'Review the first-arrival requirement.', destination: 'cloud-allowed' };
  const stalePreview = await call({ action: 'preview', request: stale });
  const renewalKey = { taskId: task.taskId, session, revision: task.version };
  await assert.rejects(call({ action: 'preview-renewal', request: renewalKey }), /not-renewable/);
  const items = [
    { id: 'Queue.I', kind: 'implementation' },
    { id: 'Queue.V', kind: 'verification', requires: ['Queue.I'], check: { stage: 'batch', packs: ['queue-unit'] } },
  ];
  const declaration = { version: 1, specifications: [], batches: [{ id: 'Queue', depends_on: [], items }] };
  const planBrief = '```governance-plan\n' + JSON.stringify(declaration) + '\n```\n' +
    items.map(({ id }) => `\n<!-- governance:item ${id} -->\n- [ ] ${id}\n<!-- governance:evidence ${id} -->[]<!-- /governance:evidence -->`).join('\n');
  for (const workClass of roles) {
    const key = { taskId: task.taskId, session, operationId: randomUUID() };
    const brief = workClass === 'writing' ? planBrief : 'Preserve the arrival order of queued edits.';
    const request = { ...key, revision: task.version, workClass, slot: 0, brief, destination: 'cloud-allowed' };
    const preview = await call({ action: 'preview', request });
    assert.equal(preview.model, providers[workClass].model);
    assert.deepEqual(providers[workClass].calls(), ['qualification']);
    if (workClass === 'research') {
      await assert.rejects(call({ action: 'preview', request: { ...request, destination: 'local-only' } }), /no-local-route/);
      await assert.rejects(call({ action: 'approve', request: { ...request, brief: 'changed' }, expected: preview.expected }),
        /preview-changed/);
      writeFileSync(routeFile, policy + '\n');
      await assert.rejects(call({ action: 'approve', request, expected: preview.expected }), /preview-changed/);
      writeFileSync(routeFile, policy);
      assert.deepEqual(providers[workClass].calls(), ['qualification']);
    }
    let final = await call({ action: 'approve', request, expected: preview.expected });
    const deadline = Date.now() + 22000;
    if (workClass === 'writing') {
      const writer = providers.writing;
      try {
        while (!existsSync(writer.entered)) {
          assert.ok(Date.now() < deadline, 'The design worker never entered its waiting period');
          await delay(80);
        }
        const pending = await call({ action: 'list', request: renewalKey });
        assert.equal(pending.allowance.used, 3);
        assert.equal(pending.allowance.canRenew, false);
        await assert.rejects(call({ action: 'preview-renewal', request: renewalKey }), /not-renewable/);
      } finally { writeFileSync(writer.release, 'Return the original draft.'); }
    }
    while (final?.state !== 'settled') {
      assert.ok(Date.now() < deadline, 'Design assignment stayed unsettled');
      await delay(120);
      final = await call({ action: 'resume', request: key });
    }
    assert.equal(final.model, preview.model);
    assert.equal(final.answer, '# ' + workClass + '\n\n' + brief);
    assert.match(final.evidence, /^sha256:/);
    assert.deepEqual(await call({ action: 'read', request: key }), final);
    assert.deepEqual(await call({ action: 'approve', request, expected: preview.expected }), final);
    assert.deepEqual(providers[workClass].calls(), ['qualification', workClass]);
    results.push(final);
  }
  assert.equal(new Set(roles.map(role => providers[role].sessions().at(-1).sessionId)).size, 3);
  const history = await call({ action: 'list', request: { taskId: task.taskId, session } });
  assert.deepEqual(history.assignments, [...results].reverse());
  assert.deepEqual(history.routes.map(route => route.model), roles.map(role => providers[role].model));
  assert.deepEqual({ ...history.allowance, deadline: 0 }, { limit: 3, used: 3, canRenew: true, deadline: 0 });
  await assert.rejects(call({ action: 'preview', request: stale }), /allowance-unavailable/);
  const renewal = await call({ action: 'preview-renewal', request: renewalKey });
  const renew = { action: 'renew-allowance', request: { ...renewalKey, ...renewal, requestId: randomUUID() } };
  await assert.rejects(call({ ...renew, request: { ...renew.request, limit: 4 } }), /preview-changed/);
  writeFileSync(routeFile, policy + '\n');
  await assert.rejects(call(renew), /preview-changed/);
  writeFileSync(routeFile, policy);
  const renewed = await call(renew);
  assert.equal(renewed.used, 0);
  assert.equal(renewed.limit, 3);
  assert.deepEqual(await call(renew), renewed);
  await assert.rejects(call({ action: 'approve', request: stale, expected: stalePreview.expected }), /preview-changed/);
  assert.notEqual((await call({ action: 'preview', request: stale })).expected, stalePreview.expected);
  const db = new DatabaseSync(join(installed.repository.storeDirectory, 'harness.db'), { timeout: 3000 });
  try {
    const events = db.prepare("SELECT kind, detail FROM ledger WHERE kind LIKE 'design-%' OR kind='desktop-design-intent'").all();
    assert.equal(events.filter(row => row.kind === 'design-provider-observed').length, results.length);
    assert.equal(events.filter(row => row.kind === 'design-dispatch-settled').length, results.length);
    assert.ok(events.filter(row => row.kind === 'design-provider-observed').every(row => JSON.parse(row.detail).inputTokens === 412));
    assert.doesNotMatch(JSON.stringify(events), /private-draft-|Preserve the arrival order/);
    assert.equal(db.prepare("SELECT count(*) AS total FROM ledger WHERE kind IN ('plan-approved','dispatch-control')").get().total, 0);
    const path = 'docs/exec-plans/queue.md', target = join(checkout, path), writing = results[2];
    const draft = { taskId: task.taskId, session, operationId: writing.operationId, revision: task.version,
      path, evidence: writing.evidence };
    const moduleRoot = join(generation, 'node_modules/@organta/project-governance/dist/engine/src');
    const resourcesUrl = pathToFileURL(join(moduleRoot, 'resources.js')).href;
    const { ResourceRegistry } = await import(resourcesUrl);
    const { workspaceClaim } = await import(pathToFileURL(join(moduleRoot, 'workspace-claims.js')).href);
    const ownership = new ResourceRegistry(variables.PROJECT_GOVERNANCE_HOST_RESOURCES);
    t.after(() => ownership.close());
    const blocked = { ...draft, path: 'docs/exec-plans/busy.md' };
    const blockedPreview = await call({ action: 'preview-document', request: blocked });
    const external = ownership.acquire([workspaceClaim([checkout], 'writer', 'fixture-competitor')],
      'fixture-competitor', randomUUID());
    try {
      const firstSave = await call({ action: 'apply-document', request: { ...blocked, expected: blockedPreview.expected, requestId: randomUUID() } });
      assert.deepEqual(firstSave, { path: blocked.path, state: 'not-applied', candidate: 'absent' });
      assert.equal(existsSync(join(checkout, blocked.path)), false);
    } finally { ownership.release(external, 'fixture released the other writer'); }
    const retry = await call({ action: 'apply-document', request: { ...blocked, expected: blockedPreview.expected, requestId: randomUUID() } });
    assert.deepEqual(retry, { path: blocked.path, state: 'applied', candidate: sha(writing.answer) });
    for (const retire of [false, true]) {
      const interrupted = { ...draft, path: 'docs/exec-plans/interrupted-' + retire + '.md' };
      const interruptedPreview = await call({ action: 'preview-document', request: interrupted });
      const marker = join(control, 'writer-acquired-' + retire);
      const command = { action: 'apply-document', request: { ...interrupted, expected: interruptedPreview.expected, requestId: randomUUID() } };
      const script = `
import { writeFileSync } from 'node:fs';
import { ResourceRegistry } from ${JSON.stringify(resourcesUrl)};
const { desktopDesignAssignment } = await import(${JSON.stringify(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href)});
const acquire = ResourceRegistry.prototype.acquire;
ResourceRegistry.prototype.acquire = function (claims, owner, operation) {
  const lease = acquire.call(this, claims, owner, operation);
  if (owner.startsWith('task-design-document:')) {
    writeFileSync(${JSON.stringify(marker)}, JSON.stringify(lease), { flag: 'wx', mode: 0o600 });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15000);
    throw new Error('Fixture failed to interrupt the exact writer.');
  }
  return lease;
};
await desktopDesignAssignment(...${JSON.stringify([generation, registry, project, checkout, command, profile])});
`;
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore' });
      const exited = once(child, 'exit');
      try {
        const cutoff = Date.now() + 8000;
        while (!existsSync(marker)) {
          assert.ok(Date.now() < cutoff && child.exitCode === null, 'Original fixture writer did not acquire its lease');
          await delay(40);
        }
        assert.deepEqual(await call({ action: 'recover-document', request: interrupted }),
          { path: interrupted.path, state: 'pending', candidate: 'absent' });
        assert.equal(existsSync(join(checkout, interrupted.path)), false);
      } finally {
        child.kill('SIGKILL');
        await exited;
      }
      const lease = JSON.parse(readFileSync(marker, 'utf8'));
      if (retire) ownership.release(lease, 'fixture retired the original writer lease');
      assert.deepEqual(await call({ action: 'recover-document', request: interrupted }),
        { path: interrupted.path, state: 'not-applied', candidate: 'absent' });
      assert.equal(ownership.inspect().some(row => row.operation === lease[0].operation && row.state === 'held'), false);
    }
    await assert.rejects(call({ action: 'preview-document', request: { ...draft, operationId: results[1].operationId,
      evidence: results[1].evidence } }), /draft-unavailable/);
    await assert.rejects(call({ action: 'preview-document', request: { ...draft, path: 'README.md' } }), /document-invalid/);
    const preview = await call({ action: 'preview-document', request: draft });
    assert.equal(preview.before, 'absent');
    assert.equal(preview.content, sha(writing.answer));
    const save = { action: 'apply-document', request: { ...draft, expected: preview.expected, requestId: randomUUID() } };
    writeFileSync(target, '# Concurrent operator edit\n');
    await assert.rejects(call(save), /preview-changed/);
    assert.equal(readFileSync(target, 'utf8'), '# Concurrent operator edit\n');
    rmSync(target);
    const previousDocument = (await call({ action: 'read', request: draft })).document;
    db.exec("CREATE TRIGGER lose_document_intent BEFORE INSERT ON ledger WHEN NEW.kind='design-document-intent' " +
      "BEGIN SELECT RAISE(ABORT, 'fixture lost document intent'); END");
    try {
      await assert.rejects(call(save), /fixture lost document intent/);
      assert.equal(existsSync(target), false);
      assert.deepEqual((await call({ action: 'read', request: draft })).document, previousDocument);
      const resources = new DatabaseSync(variables.PROJECT_GOVERNANCE_HOST_RESOURCES, { readOnly: true });
      try {
        assert.equal(resources.prepare("SELECT count(*) AS total FROM requests WHERE operation=?").get(
          'sha256:' + createHash('sha256').update(JSON.stringify({ kind: 'desktop-design-document', request: save.request.requestId })).digest('hex')).total, 0);
      } finally { resources.close(); }
    } finally { db.exec('DROP TRIGGER lose_document_intent'); }
    db.exec("CREATE TRIGGER lose_document_receipt BEFORE INSERT ON ledger WHEN NEW.kind='design-document-applied' " +
      "BEGIN SELECT RAISE(ABORT, 'fixture lost document receipt'); END");
    try {
      await assert.rejects(call(save), /fixture lost document receipt/);
      assert.equal(readFileSync(target, 'utf8'), writing.answer);
      assert.equal((await call({ action: 'read', request: draft })).document.state, 'pending');
      const competing = { ...draft, path: 'docs/exec-plans/second.md' };
      const another = await call({ action: 'preview-document', request: competing });
      await assert.rejects(call({ action: 'apply-document', request: { ...competing, expected: another.expected, requestId: randomUUID() } }),
        /save-pending/);
      assert.equal(existsSync(join(checkout, competing.path)), false);
    } finally { db.exec('DROP TRIGGER lose_document_receipt'); }
    const beforeRecovery = statSync(target, { bigint: true });
    const recovered = await call({ action: 'recover-document', request: draft });
    assert.deepEqual(recovered, { path, state: 'applied', candidate: sha(writing.answer) });
    assert.deepEqual(await call(save), recovered);
    const afterRecovery = statSync(target, { bigint: true });
    assert.equal(afterRecovery.ino, beforeRecovery.ino);
    assert.equal(afterRecovery.mtimeNs, beforeRecovery.mtimeNs);
    assert.equal(db.prepare("SELECT count(*) AS total FROM ledger WHERE kind='design-document-applied' AND json_extract(detail,'$.path')=?").get(path).total, 1);
    assert.deepEqual(providers.writing.calls(), ['qualification', 'writing']);
    assert.equal(existsSync(join(primary, path)), false);
    const selected = requestTask('task.plan.inspect', { path, batch: 'Queue' }).plan;
    assert.equal(selected.definition_digest, sha(writing.answer));
    const approved = requestTask('task.plan.approve', { session, plan: selected },
      { taskId: task.taskId, expectedRevision: task.version });
    assert.equal(approved.task.version, task.version + 1);
    assert.deepEqual(await call(save), recovered);
    await assert.rejects(call({ action: 'preview-document', request: { ...draft, path: 'docs/exec-plans/stale.md' } }),
      /task-version-conflict/);
  } finally { db.close(); }
  assert.equal(git('status', '--porcelain'), '');
});

test('live/design-claude', { skip: !selection || !liveClaudeRoute || process.platform !== 'darwin', timeout: 310000 }, async t => {
  const { control, project, installed, task, session, git, call, originalDraft } = await designFixture(t);
  const route = JSON.parse(readFileSync(liveClaudeRoute, 'utf8'));
  assert.equal(route.access, 'subscription');
  assert.equal(route.dataDestination, 'cloud-allowed');
  const routes = Object.fromEntries(roles.map(role => [role, [{ ...route, id: 'live-claude-' + role, enabled: true }]]));
  writeFileSync(join(control, 'design-routes.json'), JSON.stringify({ version: 1, projects: {
    [project]: { roles: routes, allowance: { dispatches: 3, seconds: 300 } },
  } }), { mode: 0o600 });
  const results = [];
  for (const workClass of roles) {
    const key = { taskId: task.taskId, session, operationId: randomUUID() };
    const marker = 'PLY-FIXTURE-' + workClass.toUpperCase();
    const brief = 'This is a synthetic queue project. Offline edits must keep arrival order, including repeated IDs. ' +
      'Answer in at most 120 words. Include this exact marker in the answer: ' + marker + '.';
    const request = { ...key, revision: task.version, workClass, slot: 0, brief,
      destination: 'cloud-allowed', pin: routes[workClass][0].id };
    const preview = await call({ action: 'preview', request });
    assert.equal(preview.provider, 'claude');
    assert.equal(preview.model, route.model);
    assert.equal(preview.effort, route.effort);
    let state = await call({ action: 'approve', request, expected: preview.expected });
    const cutoff = Date.now() + 95000;
    while (state.state !== 'settled') {
      assert.ok(Date.now() < cutoff, workClass + ' did not settle');
      await delay(250);
      state = await call({ action: 'resume', request: key });
    }
    assert.equal(state.model, route.model);
    assert.ok(state.answer?.includes(marker), workClass + ' returned no qualified answer: ' + (state.reason ?? 'missing marker'));
    assert.match(state.evidence, /^sha256:/);
    assert.deepEqual(await call({ action: 'resume', request: key }), state);
    const directory = join(installed.repository.storeDirectory, 'design', key.operationId, 'job');
    const packet = JSON.parse(readFileSync(join(directory, 'request.json'), 'utf8'));
    assert.equal(packet.operation.argv[packet.operation.argv.indexOf('--tools') + 1], '');
    assert.ok(packet.operation.argv.includes('--no-session-persistence'));
    assert.equal(packet.stdin.includes(originalDraft), false);
    assert.equal(packet.stdin.includes(marker), true);
    results.push(state);
  }
  const history = await call({ action: 'list', request: { taskId: task.taskId, session } });
  assert.deepEqual(history.assignments, [...results].reverse());
  assert.equal(history.allowance.used, roles.length);
  const db = new DatabaseSync(join(installed.repository.storeDirectory, 'harness.db'), { readOnly: true });
  try {
    for (const kind of ['design-dispatch-settled', 'design-provider-observed']) {
      assert.equal(db.prepare('SELECT count(*) AS total FROM ledger WHERE kind=?').get(kind).total, roles.length);
    }
  } finally { db.close(); }
  assert.equal(git('status', '--porcelain'), '');
});

test('live/design-codex', { skip: !selection || (!liveCodexRoute && !qualifiedCodexRoutes) || process.platform !== 'darwin',
  timeout: 480000 }, async t => {
  const { control, primary, checkout, generation, project, installed, task, session, git, call, originalDraft } = await designFixture(t);
  const load = name => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
  const { digest, fileDigest } = await load('core');
  const { qualifiedDesktopHostedRoute } = await load('desktop-remote-repair');
  const { proposeCodexDesign } = await load('codex-repair-native');
  const routes = qualifiedCodexRoutes ? JSON.parse(readFileSync(qualifiedCodexRoutes, 'utf8')) : await qualifyRoles();
  async function qualifyRoles() {
    const transport = JSON.parse(readFileSync(liveCodexRoute, 'utf8'));
    assert.ok(transport.native);
    assert.match(qualifiedDesktopHostedRoute(transport), /^sha256:/);
    const proofRoot = retainedCodexProof ? realpathSync(mkdtempSync(join(realpathSync(retainedCodexProof), 'codex-design-'))) : control;
    const qualification = join(proofRoot, 'qualification.json');
    writeFileSync(qualification, JSON.stringify({ purpose: 'Synthetic qualification of three design roles' }), { mode: 0o600 });
    const { native, model, effort, speed, subscriptionIdentity } = transport;
    const qualified = {};
    for (const workClass of roles) {
      const directory = join(proofRoot, workClass), workspace = join(directory, 'capsule');
      mkdirSync(workspace, { recursive: true, mode: 0o700 });
      const marker = 'PLY-DESIGN-QUALIFY-' + workClass.toUpperCase();
      const packet = { native, model, effort, speed, subscriptionIdentity, workspace, workClass,
        approval: { path: qualification, digest: fileDigest(qualification) },
        prompt: 'For this synthetic qualification, include exactly this marker in your answer: ' + marker };
      const result = await proposeCodexDesign(packet);
      assert.ok(result.answer.includes(marker));
      assert.deepEqual([result.workClass, result.model, result.effort, result.speed], [workClass, model, effort, speed]);
      const proof = join(directory, 'codex-design-qualification.json'), requestDigest = digest(packet);
      writeFileSync(proof, JSON.stringify({ requestDigest, state: 'completed', identity: {
        version: native.version, executableDigest: native.executableDigest, model, effort, speed, account: subscriptionIdentity,
        mode: 'isolated-prompt-only', workClass, credentialMode: 'external-chatgpt-access',
      }, resultDigest: digest(result) }), { mode: 0o600 });
      const route = { ...transport, id: 'live-codex-' + workClass, enabled: true,
        proof: { job: directory, requestDigest, resultDigest: fileDigest(proof) } };
      delete route.approvalFile;
      qualified[workClass] = [route];
    }
    if (retainedCodexProof) writeFileSync(join(proofRoot, 'qualified-design-routes.json'), JSON.stringify(qualified), { mode: 0o600 });
    return qualified;
  }
  const { model, effort, speed } = routes.research[0];
  const authFiles = new Map(roles.map(role => routes[role][0].native.authFile).map(path => [path, fileDigest(path)]));
  for (const workClass of roles) {
    const route = routes[workClass][0];
    assert.match(qualifiedDesktopHostedRoute(route, workClass), /^sha256:/);
    assert.throws(() => qualifiedDesktopHostedRoute(route, workClass === 'writing' ? 'research' : 'writing'), /unqualified/);
  }
  const foreign = { ...routes.architecture[0], id: 'wrong-role' }, designPolicy = join(control, 'design-routes.json');
  routes.research.unshift(foreign);
  if (liveClaudeRoute)
    routes.architecture.push({ ...JSON.parse(readFileSync(liveClaudeRoute, 'utf8')), id: 'alternate-claude', enabled: true });
  writeFileSync(designPolicy, JSON.stringify({ version: 1, projects: {
    [project]: { roles: routes, allowance: { dispatches: 3, seconds: 300 } },
  } }), { mode: 0o600 });
  const results = [];
  for (const workClass of roles) {
    const key = { taskId: task.taskId, session, operationId: randomUUID() };
    const marker = 'PLY-LIVE-DESIGN-' + workClass.toUpperCase();
    const brief = 'Reference ' + marker + '. A synthetic queue preserves arrival order and ignores duplicate identifiers. ' +
      'Address the queue behavior in your ' + workClass + ' response. Write at most 120 words.';
    const request = { ...key, revision: task.version, workClass, slot: 0, brief, destination: 'cloud-allowed',
      ...(workClass === 'architecture' ? { pin: routes.architecture[0].id } : {}) };
    if (workClass === 'research') {
      await assert.rejects(call({ action: 'preview', request: { ...request, pin: foreign.id } }), /route-unqualified/);
      await assert.rejects(call({ action: 'preview', request: { ...request, destination: 'local-only' } }), /no-local-route/);
    }
    const preview = await call({ action: 'preview', request });
    assert.deepEqual([preview.provider, preview.model, preview.effort, preview.speed], ['codex', model, effort, speed]);
    let result = await call({ action: 'approve', request, expected: preview.expected });
    const cutoff = Date.now() + 90000;
    while (result.state !== 'settled') {
      assert.ok(Date.now() < cutoff, workClass + ' did not settle');
      await delay(250);
      result = await call({ action: 'resume', request: key });
    }
    assert.ok(result.answer && result.answer.length >= 32 && /\b(?:queues?|enqueues?|arrival|duplicates?|identifiers?)\b/iu.test(result.answer),
      workClass + ' returned no answer about the queue: ' + (result.reason ?? result.answer?.slice(0, 260) ?? 'missing answer'));
    assert.match(result.evidence, /^sha256:/);
    assert.deepEqual(await call({ action: 'resume', request: key }), result);
    assert.ok(result.usage?.inputTokens > 0 && result.usage.outputTokens > 0);
    const directory = join(installed.repository.storeDirectory, 'design', key.operationId, 'job');
    const requestFile = JSON.parse(readFileSync(join(directory, 'request.json'), 'utf8'));
    const packet = JSON.parse(requestFile.stdin);
    assert.equal(packet.prompt.includes(originalDraft), false);
    assert.equal(packet.prompt.includes(marker), true);
    assert.equal(packet.workClass, workClass);
    assert.ok(requestFile.operation.argv.includes('--design'));
    results.push(result);
  }
  const history = await call({ action: 'list', request: { taskId: task.taskId, session } });
  assert.deepEqual(history.assignments, [...results].reverse());
  assert.equal(history.allowance.used, roles.length);
  const writing = results[2], path = 'docs/exec-plans/codex-draft.md';
  const draft = { taskId: task.taskId, session, operationId: writing.operationId, revision: task.version, path, evidence: writing.evidence };
  const preview = await call({ action: 'preview-document', request: draft });
  const saved = await call({ action: 'apply-document', request: { ...draft, expected: preview.expected, requestId: randomUUID() } });
  assert.deepEqual(saved, { path, state: 'applied', candidate: sha(writing.answer) });
  assert.equal(readFileSync(join(checkout, path), 'utf8'), writing.answer);
  assert.equal(existsSync(join(primary, path)), false);
  const db = new DatabaseSync(join(installed.repository.storeDirectory, 'harness.db'), { readOnly: true });
  try {
    const observed = db.prepare("SELECT detail FROM ledger WHERE kind='design-provider-observed' ORDER BY seq")
      .all().map(row => JSON.parse(row.detail));
    assert.deepEqual(observed.map(row => [row.provider, row.stage, row.speed]), roles.map(role => ['codex', role, speed]));
  } finally { db.close(); }
  for (const [path, before] of authFiles) assert.equal(fileDigest(path), before);
  assert.equal(git('status', '--porcelain'), '');
});
