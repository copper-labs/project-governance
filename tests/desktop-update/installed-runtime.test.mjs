// Uses two real installed archives and a disposable registry; no app-profile state is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { removeRuntimeFixture } from '../../components/engine/test/fixtures/remove-runtime-fixture.ts';

async function selected(name) {
  assert.ok(process.env[name], 'Supply the installed selection file in ' + name);
  const generation = realpathSync(JSON.parse(readFileSync(process.env[name], 'utf8')).generation);
  return { generation, api: await import(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href) };
}
function inspect(registry) {
  const db = new DatabaseSync(registry, { readOnly: true });
  try { return db.prepare('SELECT directory, revision FROM current WHERE id = 1').get(); }
  finally { db.close(); }
}

test('update/installed-workflow-renewal', { skip: !process.env.DESKTOP_APP_OLD_SELECTION || process.platform !== 'darwin', timeout: 100000 }, async t => {
  const predecessor = await selected('DESKTOP_APP_OLD_SELECTION'), successor = await selected('DESKTOP_NEW_SELECTION');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'installed-workflow-renewal-')));
  t.after(() => removeRuntimeFixture(root));
  const registry = join(root, 'control/runtime.db'), workspace = join(root, 'project'), effects = join(root, 'native-effects.jsonl');
  const env = { PATH: '/usr/bin:/bin', HOME: root, XDG_STATE_HOME: join(root, 'state'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    PROJECT_GOVERNANCE_HOST_RESOURCES: join(root, 'control/resources.db') };
  mkdirSync(join(root, 'control/backups'), { recursive: true, mode: 0o700 });
  execFileSync('/usr/bin/git', ['init', '-qb', 'main', workspace], { env });
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', workspace, '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args],
  { env, timeout: 10000, encoding: 'utf8' }).trim();
  const planPath = 'docs/exec-plans/active/update.md', writer = 'write-effect.mjs', item = 'Update.I', stage = 'batch';
  const items = [{ id: item, kind: 'implementation' }, { id: 'Update.V', kind: 'verification', requires: [item], check: { stage, packs: ['fixture'] } }];
  mkdirSync(join(workspace, 'docs/exec-plans/active'), { recursive: true });
  mkdirSync(join(workspace, 'config/governance'), { recursive: true });
  writeFileSync(join(workspace, planPath), '# Preserve workflow authority\n\n```governance-plan\n' +
    JSON.stringify({ version: 1, specifications: [], batches: [{ id: 'Update', items }] }) + '\n```\n' +
    items.map(row => `\n<!-- governance:item ${row.id} -->\n- [ ] Fixture result\n<!-- governance:evidence ${row.id} -->[]<!-- /governance:evidence -->\n`).join(''));
  writeFileSync(join(workspace, writer), 'import {appendFileSync} from "node:fs";\n' +
    'appendFileSync(' + JSON.stringify(effects) + ', JSON.stringify({pid:process.pid}) + "\\n");\n');
  writeFileSync(join(workspace, 'config/governance/operations.json'), JSON.stringify({ version: 1, operations: {
    record: { argv: [realpathSync(process.execPath), writer], cwd: '.', effect: 'local' },
  } }));
  writeFileSync(effects, '');
  git('add', '.'); git('commit', '-qm', 'Declare one local operation');
  const config = readFileSync(join(workspace, '.git/config'));
  const projectId = randomUUID(), prepare = runtime => runtime.api.prepareDesktopApplicationProject(runtime.generation, registry, projectId, workspace);
  const bind = (runtime, binding, operation, params, scope = {}) => {
    const frame = { protocol: 1, requestId: randomUUID(), projectId, worktreeId: binding.worktreeId, operation, params, ...scope };
    const [hello, result] = execFileSync(binding.executable,
      [binding.entry, runtime.generation, workspace, projectId, registry, '--application-project'], {
        env, input: JSON.stringify(frame) + '\n', encoding: 'utf8', timeout: 12000,
      }).trim().split('\n').map(JSON.parse);
    assert.equal(hello.artifactDigest, binding.artifactDigest);
    assert.equal(result.status, 'succeeded', JSON.stringify(result));
    return result.result;
  };
  const earlier = prepare(predecessor);
  const installedModule = (runtime, file) => import(pathToFileURL(join(runtime.generation,
    'node_modules/@organta/project-governance/dist/engine/src', file)).href);
  const host = await installedModule(predecessor, 'host-api-v1.js');
  const { task, session } = bind(predecessor, earlier, 'task.start', { outcome: 'Retain an idle approved workflow', scope: ['.'], acceptance: [], constraints: [] });
  const { plan } = bind(predecessor, earlier, 'task.plan.inspect', { path: planPath, batch: 'Update' });
  const { task: approved } = bind(predecessor, earlier, 'task.plan.approve', { session, plan }, { taskId: task.taskId, expectedRevision: task.version });
  const scope = { taskId: task.taskId, expectedRevision: approved.version };
  const recipe = host.resolveWorkflowRecipe({ version: 1, id: 'upgrade-record', workspace, policyRevision: 'fixture',
    inputs: [planPath, writer].map(path => ({ path, digest: host.fileDigest(join(workspace, path)) })), claims: ['Record one local effect'],
    resources: [], deadlineMs: 15000, stages: [{ id: 'record', operation: 'record', dependsOn: [], deadlineMs: 12000 }] });
  const deadline = Date.now() + 85000, dispatchLimit = 2, expiresAt = new Date(deadline + 30000).toISOString();
  const args = runtime => [runtime.generation, registry, projectId, workspace];
  const approve = runtime => runtime.api.approveDesktopWorkflow(...args(runtime), {
    ...scope, session, recipe, planDigest: plan.definition_digest, enrollmentId: randomUUID(), expiresAt, assignment: { item, stage },
  });
  const grant = await approve(predecessor);
  assert.equal(grant.grant.identity.desktop.artifactDigest, earlier.artifactDigest);
  const request = (currentGrant, hostApi = host, database = currentGrant.grant.database) => {
    const owner = new hostApi.Store(database);
    try {
      const action = { operation: 'check', scope: [workspace], targets: [], destination: null, policyRevision: recipe.policyRevision };
      const permitted = hostApi.authorizeAction(owner, hostApi.proposeAction(owner, task.taskId, action), action,
        hostApi.defaultPolicy(recipe.policyRevision), workspace);
      assert.equal(permitted.status, 'authorized');
      const run = { taskId: task.taskId, taskVersion: approved.version, actionId: permitted.actionId,
        authorityRef: 'workspace-workflow:' + currentGrant.id, recipe, recipeDigest: host.recipeDigest(recipe), operationId: randomUUID() };
      return { run, session, item, stage, planDigest: plan.definition_digest, dispatchLimit, deadline };
    } finally { owner.close(); }
  };
  const child = 'import {readFileSync} from "node:fs"; const {entry,args}=JSON.parse(readFileSync(0,"utf8"));' +
    'const api=await import(entry);try {console.log(JSON.stringify({result:await api.driveDesktopWorkflow(...args)}))}' +
    'catch(error){console.log(JSON.stringify({error:error.message,code:error.code,errcode:error.errcode,stack:error.stack}))}';
  const drive = (runtime, input) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', child], {
    env, input: JSON.stringify({ entry: pathToFileURL(join(runtime.generation, 'desktop-consumer.mjs')).href, args: [...args(runtime), input] }),
    encoding: 'utf8', timeout: 12000,
  }));
  const settle = async (runtime, input) => {
    const until = Date.now() + 18000;
    for (;;) {
      assert.ok(Date.now() < until, 'The original installed operation never settled');
      const observed = drive(runtime, input);
      // On legacy registry contention, observe again under the original operation identity.
      const busy = observed.code === 'ERR_SQLITE_ERROR' && observed.errcode === 5;
      if (!busy) assert.equal(observed.error, undefined, observed.stack);
      if (!busy && observed.result.dispatch.state === 'settled') {
        assert.equal(observed.result.run.state, 'succeeded');
        return observed.result;
      }
      await delay(70);
    }
  };
  const durable = (hostApi = host, database = grant.grant.database) => {
    const owner = new hostApi.Store(database, { readOnly: true });
    try { return owner.latestEvent(task.taskId, 'dispatch-control').detail; } finally { owner.close(); }
  };
  const actions = () => readFileSync(effects, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const first = request(grant), original = await settle(predecessor, first);
  const originalEffects = actions();
  assert.equal(originalEffects.length, 1);
  assert.deepEqual([durable().used, durable().limit, durable().deadline], [1, 2, deadline]);
  const oldRevision = inspect(registry).revision, operationId = randomUUID();
  await successor.api.upgradeDesktopRuntime(successor.generation, registry, {
    previousGeneration: predecessor.generation, operationId, backupDirectory: join(root, 'control/backups', operationId),
  });
  const current = prepare(successor);
  const successorHost = await installedModule(successor, 'host-api-v1.js');
  const activeDatabase = successor.api.openDesktopApplicationProject(projectId, workspace, registry).database;
  assert.notEqual(current.artifactDigest, earlier.artifactDigest);
  assert.equal(inspect(registry).revision, oldRevision + 1);
  const reopened = bind(successor, current, 'task.show', { session }, { taskId: task.taskId });
  assert.deepEqual([reopened.task.taskId, reopened.task.version, reopened.control.used], [task.taskId, approved.version, 1]);
  assert.deepEqual(drive(successor, first).result, original);
  assert.match(drive(successor, request(grant, successorHost, activeDatabase)).error ?? '', /^Workflow grant (?:runtime owner|desktop selection) changed$/u);
  assert.deepEqual(actions(), originalEffects);
  const successorControl = () => durable(successorHost, activeDatabase);
  assert.deepEqual([successorControl().used, successorControl().deadline], [1, deadline]);

  const renewed = await approve(successor);
  assert.notEqual(renewed.id, grant.id);
  assert.equal(renewed.grant.identity.desktop.artifactDigest, current.artifactDigest);
  assert.equal(renewed.grant.database, activeDatabase);
  const second = request(renewed, successorHost), outcome = await settle(successor, second);
  assert.notEqual(outcome.run.id, original.run.id);
  assert.deepEqual([successorControl().used, successorControl().limit, successorControl().deadline], [2, 2, deadline]);
  if (activeDatabase !== grant.grant.database) assert.equal(durable().used, 1);
  assert.deepEqual(actions().slice(0, 1), originalEffects);
  assert.equal(actions().length, 2);
  assert.equal(drive(successor, first).result.run.binding.authorityRef, 'workspace-workflow:' + grant.id);
  assert.equal(outcome.run.binding.authorityRef, 'workspace-workflow:' + renewed.id);
  assert.equal(git('status', '--porcelain'), '');
  assert.deepEqual(readFileSync(join(workspace, '.git/config')), config);
});

test('update/installed-reader-and-rollback', { skip: !process.env.DESKTOP_APP_OLD_SELECTION, timeout: 60000 }, async t => {
  const old = await selected('DESKTOP_APP_OLD_SELECTION'), next = await selected('DESKTOP_NEW_SELECTION');
  assert.notEqual(next.generation, old.generation);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-application-upgrade-')));
  t.after(() => removeRuntimeFixture(root));
  const repo = join(root, 'project'), control = join(root, 'app'), registry = join(control, 'runtime.db');
  const env = { PATH: '/usr/bin:/bin', HOME: root, XDG_STATE_HOME: join(root, 'state'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  mkdirSync(control, { mode: 0o700 });
  mkdirSync(join(control, 'backups'), { mode: 0o700 });
  execFileSync('/usr/bin/git', ['init', '-q', repo], { env });
  const config = readFileSync(join(repo, '.git/config'));
  const projectId = randomUUID();
  const prepare = selected => selected.api.prepareDesktopApplicationProject(selected.generation, registry, projectId, repo);
  const earlier = prepare(old);
  const args = binding => [binding.entry, binding.generation, repo, projectId, registry, '--application-project'];
  const request = (binding, operation, params, taskId) => {
    const input = { protocol: 1, requestId: randomUUID(), projectId, worktreeId: binding.worktreeId, operation, params, ...(taskId ? { taskId } : {}) };
    const rows = execFileSync(binding.executable, args(binding), { env, input: JSON.stringify(input) + '\n', encoding: 'utf8', timeout: 10000 });
    const response = JSON.parse(rows.trim().split('\n').at(-1));
    assert.equal(response.status, 'succeeded');
    return response.result;
  };
  const start = (binding, outcome) => request(binding, 'task.start', { outcome, scope: ['.'], acceptance: [], constraints: [] });
  const original = start(earlier, 'Retain work across exact archive changes');
  const upgrade = (selected, previousGeneration) => {
    const operationId = randomUUID();
    return selected.api.upgradeDesktopRuntime(selected.generation, registry, {
      previousGeneration, operationId, backupDirectory: join(control, 'backups', operationId),
    });
  };
  const active = spawn(earlier.executable, args(earlier), { env, stdio: ['pipe', 'pipe', 'ignore'] });
  const ended = once(active, 'exit');
  const output = createInterface({ input: active.stdout });
  try {
    const greeting = await Promise.race([once(output, 'line', { signal: AbortSignal.timeout(12000) }),
      ended.then(() => { throw new Error('Old installed host exited before binding'); })]);
    assert.equal(JSON.parse(greeting[0]).artifactDigest, earlier.artifactDigest);
    await assert.rejects(upgrade(next, old.generation), { code: 'desktop-upgrade-waiting', reason: 'active-writer' });
    assert.equal(inspect(registry).directory, old.generation);
    assert.equal(request(earlier, 'task.show', { session: original.session }, original.task.taskId).task.version, original.task.version);
  } finally { active.stdin.end(); output.close(); await ended; }

  const successor = await upgrade(next, old.generation);
  const installed = join(next.generation, 'node_modules/@organta/project-governance/dist/engine/src');
  const { RuntimeGenerations } = await import(pathToFileURL(join(installed, 'runtime-generations.js')).href);
  const { stageRuntimeArchive } = await import(pathToFileURL(join(installed, 'runtime-staging.js')).href);
  const { upgradeDesktopGeneration } = await import(pathToFileURL(join(installed, 'desktop-upgrade.js')).href);
  const owner = new RuntimeGenerations(registry);
  try {
    const selected = prepare(next);
    assert.equal(request(selected, 'task.show', { session: original.session }, original.task.taskId).task.taskId, original.task.taskId);
    assert.equal(owner.state().written, false);
    assert.equal(owner.rollback(successor.revision).directory, old.generation);
    assert.equal(request(prepare(old), 'task.show', { session: original.session }, original.task.taskId).task.taskId, original.task.taskId);

    const installedAgain = await upgrade(next, old.generation);
    const fresh = start(prepare(next), 'Keep writes from the successor');
    assert.equal(owner.state().written, true);
    assert.throws(() => owner.rollback(installedAgain.revision), /forward-repair after writes/);
    const { lock } = JSON.parse(readFileSync(join(old.generation, 'installation.json'), 'utf8'));
    const extracted = stageRuntimeArchive(join(old.generation, 'runtime.tgz'), lock, join(root, 'extracted-predecessor'));
    assert.notEqual(extracted.directory, old.generation);
    const rollbackId = randomUUID();
    await assert.rejects(upgradeDesktopGeneration(extracted.directory, registry, {
      previousGeneration: next.generation, operationId: rollbackId, backupDirectory: join(control, 'backups', rollbackId),
    }), /desktop-upgrade-superseded-archive/);
    assert.equal(owner.state().directory, next.generation);
    assert.equal(owner.state().revision, installedAgain.revision);
    assert.equal(owner.state().maintenance, null);
    assert.equal(request(prepare(next), 'task.show', { session: fresh.session }, fresh.task.taskId).task.taskId, fresh.task.taskId);
    assert.deepEqual(readFileSync(join(repo, '.git/config')), config);
  } finally { owner.close(); }
});

test('update/installed-storage-rollback', { skip: !process.env.DESKTOP_APP_OLD_SELECTION || !process.env.DESKTOP_NEW_SELECTION,
  timeout: 60000 }, async t => {
  const old = await selected('DESKTOP_APP_OLD_SELECTION'), next = await selected('DESKTOP_NEW_SELECTION');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-storage-rollback-')));
  t.after(() => removeRuntimeFixture(root));
  const control = join(root, 'control'), registry = join(control, 'runtime.db'), repo = join(root, 'project');
  mkdirSync(join(control, 'backups'), { mode: 0o700, recursive: true });
  execFileSync('/usr/bin/git', ['init', '-q', repo], { env: { PATH: '/usr/bin:/bin', HOME: root } });
  const project = randomUUID();
  const oldBinding = old.api.prepareDesktopApplicationProject(old.generation, registry, project, repo);
  const source = join(oldBinding.repository.storeDirectory, 'harness.db');
  const { Store } = await import(pathToFileURL(join(old.generation,
    'node_modules/@organta/project-governance/dist/harness/src/store/store.js')).href);
  const writer = new Store(source);
  const original = writer.createTask('Retain this task after an incompatible update', [{ kind: 'scope', body: '.', provenance: 'operator' }]);
  writer.close();
  const hashBefore = readFileSync(source);
  const schema = path => {
    const db = new DatabaseSync(path, { readOnly: true });
    try { return Number(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value); }
    finally { db.close(); }
  };
  assert.equal(schema(source), 6);
  const oldSelection = inspect(registry);
  const request = () => {
    const operationId = randomUUID();
    return { previousGeneration: old.generation, operationId, backupDirectory: join(control, 'backups', operationId) };
  };
  const fault = request();
  await assert.rejects(next.api.upgradeDesktopRuntime(next.generation, registry, fault, () => {
    throw new Error('Fixture readback failure before admissions');
  }), { code: 'desktop-upgrade-readback-failed' });
  assert.equal(inspect(registry).directory, next.generation);
  assert.throws(() => old.api.openExistingDesktopRuntime(old.generation, registry), /Unsupported installation protocol/);
  const migrated = join(oldBinding.repository.storeDirectory, 'harness-upgrade-' + fault.operationId + '.db');
  assert.equal(schema(migrated), 7);
  const { RuntimeGenerations: InstalledGenerations } = await import(pathToFileURL(join(next.generation,
    'node_modules/@organta/project-governance/dist/engine/src/runtime-generations.js')).href);
  let verifyCount = 0;
  const restore = () => next.api.rollbackDesktopRuntimeUpgrade(next.generation, registry, fault, async identity => {
    verifyCount++;
    assert.equal(identity.generation, old.generation);
    assert.equal(identity.artifactDigest, oldBinding.artifactDigest);
    assert.deepEqual(readFileSync(source), hashBefore);
  });
  const interrupted = t.mock.method(InstalledGenerations.prototype, 'endMaintenance', () => {
    throw new Error('Fixture interrupted completed rollback acknowledgement');
  });
  try { await assert.rejects(restore(), /Fixture interrupted completed rollback acknowledgement/); }
  finally { interrupted.mock.restore(); }
  const receipt = join(fault.backupDirectory, 'desktop-storage-copies.json'), originalReceipt = readFileSync(receipt);
  assert.equal(inspect(registry).directory, old.generation);
  await assert.rejects(next.api.upgradeDesktopRuntime(next.generation, registry, fault));
  assert.deepEqual(readFileSync(receipt), originalReceipt);
  assert.equal(schema(migrated), 7);
  const restored = await restore();
  assert.equal(verifyCount, 2);
  assert.equal(restored.revision, Number(oldSelection.revision) + 2);
  const generations = new InstalledGenerations(registry);
  try {
    assert.throws(() => generations.activate(next.generation, restored.revision), /desktop-runtime-storage-selection-required/);
  } finally { generations.close(); }
  assert.equal(old.api.openExistingDesktopRuntime(old.generation, registry).generation, old.generation);
  assert.equal(old.api.openDesktopApplicationProject(project, repo, registry).database, source);
  const reopened = new Store(source, { readOnly: true });
  try { assert.deepEqual(reopened.readTask(original.taskId), original); }
  finally { reopened.close(); }
  const retry = request();
  await next.api.upgradeDesktopRuntime(next.generation, registry, retry);
  const active = next.api.openDesktopApplicationProject(project, repo, registry).database;
  assert.notEqual(active, migrated);
  assert.equal(schema(active), 7);
  assert.equal(schema(source), 6);
});

test('update/installed-storage-copy-recovery', { skip: !process.env.DESKTOP_APP_OLD_SELECTION || !process.env.DESKTOP_NEW_SELECTION,
  timeout: 60000 }, async t => {
  const old = await selected('DESKTOP_APP_OLD_SELECTION'), next = await selected('DESKTOP_NEW_SELECTION');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-storage-copy-')));
  t.after(() => removeRuntimeFixture(root));
  const control = join(root, 'control'), registry = join(control, 'runtime.db');
  mkdirSync(join(control, 'backups'), { mode: 0o700, recursive: true });
  const databases = [];
  for (const name of ['first', 'second']) {
    const repo = join(root, name);
    execFileSync('/usr/bin/git', ['init', '-q', repo], { env: { PATH: '/usr/bin:/bin', HOME: root } });
    const binding = old.api.prepareDesktopApplicationProject(old.generation, registry, randomUUID(), repo);
    databases.push(join(binding.repository.storeDirectory, 'harness.db'));
  }
  const original = databases.map(path => readFileSync(path));
  const before = inspect(registry);
  const makeRequest = () => {
    const operationId = randomUUID();
    return { previousGeneration: old.generation, operationId, backupDirectory: join(control, 'backups', operationId) };
  };
  const request = makeRequest(), entry = pathToFileURL(join(next.generation, 'desktop-consumer.mjs')).href;
  const faultPath = join(root, 'fault.mjs');
  writeFileSync(faultPath, `
import { createRequire, syncBuiltinESMExports } from 'node:module';
const fs = createRequire(import.meta.url)('node:fs'), rename = fs.renameSync;
fs.renameSync = (from, to) => {
  rename(from, to);
  if (process.env.MIGRATION_CUT === 'crash' && to.endsWith(${JSON.stringify('/harness-upgrade-' + request.operationId + '.db')}))
    process.kill(process.pid, 'SIGKILL');
  if (process.env.MIGRATION_CUT === 'fail' && to === ${JSON.stringify(join(request.backupDirectory, 'desktop-storage-copies.json'))})
    throw new Error('fixture failed after the copied stores were verified');
};
syncBuiltinESMExports();
`);
  const runFault = cut => spawnSync(process.execPath, ['--import', pathToFileURL(faultPath).href, '--input-type=module', '-e', `
const { upgradeDesktopRuntime } = await import(${JSON.stringify(entry)});
await upgradeDesktopRuntime(${JSON.stringify(next.generation)}, ${JSON.stringify(registry)}, ${JSON.stringify(request)});
`], { encoding: 'utf8', timeout: 20000, env: { PATH: '/usr/bin:/bin', HOME: root, MIGRATION_CUT: cut } });
  const targets = databases.map(path => join(path, '..', 'harness-upgrade-' + request.operationId + '.db'));
  assert.equal(runFault('crash').signal, 'SIGKILL');
  assert.equal(targets.filter(existsSync).length, 1);
  assert.equal(existsSync(join(request.backupDirectory, 'desktop-storage-copies.json')), false);
  assert.deepEqual(inspect(registry), before);
  assert.deepEqual(databases.map(path => readFileSync(path)), original);
  const missing = databases[0], withheld = missing + '.withheld';
  renameSync(missing, withheld);
  try {
    await assert.rejects(next.api.upgradeDesktopRuntime(next.generation, registry, request), error =>
      error.code === 'ENOENT');
    assert.deepEqual(inspect(registry), before);
    assert.ok(existsSync(request.backupDirectory));
    assert.equal(targets.filter(existsSync).length, 1);
  } finally { renameSync(withheld, missing); }
  const refused = runFault('fail');
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /fixture failed after the copied stores were verified/u);
  assert.equal(targets.some(existsSync), false);
  assert.deepEqual(readdirSync(join(control, 'backups')), []);
  assert.deepEqual(inspect(registry), before);
  assert.deepEqual(databases.map(path => readFileSync(path)), original);
  assert.ok(old.api.openExistingDesktopRuntime(old.generation, registry));
  const retry = await next.api.upgradeDesktopRuntime(next.generation, registry, makeRequest());
  assert.equal(retry.revision, Number(before.revision) + 1);
  assert.deepEqual(databases.map(path => readFileSync(path)), original);
});

test('I1', async t => {
  const old = await selected('DESKTOP_OLD_SELECTION'), next = await selected('DESKTOP_NEW_SELECTION');
  assert.notEqual(next.generation, old.generation);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-archive-upgrade-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.XDG_STATE_HOME = join(root, 'xdg');
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  const repo = join(root, 'project'), registry = join(root, 'runtime.db'), projectId = randomUUID();
  execFileSync('git', ['init', '-q', repo]);
  execFileSync('git', ['-C', repo, '-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'fixture']);
  const previous = old.api.initializeDesktopRuntime(old.generation, registry);
  await old.api.prepareDesktopProject(old.generation, registry, projectId, repo, join(root, 'old-hooks'));
  const previousState = inspect(registry);
  const binding = old.api.enrollDesktopProject(projectId, repo);
  const response = await old.api.desktopOperation(binding, { protocol: 1, requestId: randomUUID(), projectId,
    worktreeId: binding.worktreeId, operation: 'task.start', params: { outcome: 'Preserve the original task', scope: ['.'], acceptance: [], constraints: [] } });
  const { task, session } = response.result;
  assert.ok(task.taskId && session);
  mkdirSync(join(root, 'backups'));
  const operationId = randomUUID();
  const successor = await next.api.upgradeDesktopRuntime(next.generation, registry, {
    previousGeneration: old.generation, operationId, backupDirectory: join(root, 'backups', operationId) });
  assert.notEqual(successor.artifactDigest, previous.artifactDigest);
  assert.equal(inspect(registry).revision, previousState.revision + 1);
  assert.equal(inspect(registry).directory, next.generation);
  next.api.initializeDesktopRuntime(next.generation, registry);
  const current = next.api.enrollDesktopProject(projectId, repo, registry);
  const shown = await next.api.desktopOperation(current, { protocol: 1, requestId: randomUUID(), projectId,
    worktreeId: current.worktreeId, operation: 'task.show', taskId: task.taskId, params: { session } });
  assert.equal(current.worktreeId, binding.worktreeId);
  assert.equal(shown.result.task.taskId, task.taskId);
  assert.equal(shown.result.task.outcome, task.outcome);
  assert.equal(inspect(registry).revision, previousState.revision + 1);
});

test('registration/installed-coexistence', { skip: !process.env.DESKTOP_STANDALONE_SELECTION }, async t => {
  const { generation } = JSON.parse(readFileSync(process.env.DESKTOP_STANDALONE_SELECTION, 'utf8'));
  const old = JSON.parse(readFileSync(join(generation, 'installation.json'), 'utf8'));
  const next = await selected('DESKTOP_NEW_SELECTION');
  const successor = JSON.parse(readFileSync(join(next.generation, 'installation.json'), 'utf8'));
  assert.equal(old.lock.version, '4.7.0');
  assert.match(successor.lock.version, /^5\./u);
  const installed = join(generation, 'node_modules/@organta/project-governance/dist/engine/src');
  const { RuntimeGenerations } = await import(pathToFileURL(join(installed, 'runtime-generations.js')).href);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-archive-coexistence-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: '/usr/bin:/bin', HOME: root, XDG_STATE_HOME: join(root, 'state'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const repo = join(root, 'project'), registry = join(root, 'standalone.db'), control = join(root, 'desktop');
  mkdirSync(control, { mode: 0o700 });
  execFileSync('/usr/bin/git', ['init', '-q', repo], { env });
  const lock = JSON.stringify(old.lock) + '\n', file = join(repo, 'config/governance/runtime.lock.yaml');
  mkdirSync(join(repo, 'config/governance'), { recursive: true });
  writeFileSync(file, lock);
  execFileSync('/usr/bin/git', ['-C', repo, 'add', '.'], { env });
  execFileSync('/usr/bin/git', ['-C', repo, '-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Pinned'], { env });
  const generations = new RuntimeGenerations(registry);
  try { generations.activate(generation, 0); } finally { generations.close(); }
  const invoke = (...args) => execFileSync(process.execPath, [old.executable, 'runtime-run',
    '--registry', registry, '--workspace', repo, '--', ...args], { cwd: repo, env, encoding: 'utf8', timeout: 10000 }).trim();
  assert.equal(invoke('--version'), 'project-governance 4.7.0');
  const before = JSON.parse(invoke('harness', 'task', 'create', '--outcome', 'Original host task', '--scope', '.')).task;
  const gitConfig = readFileSync(join(repo, '.git/config'));
  const storePath = join(repo, '.git/harness/harness.db'), earlierStore = readFileSync(storePath);
  const projectId = randomUUID(), appRegistry = join(control, 'runtime.db');
  const prepared = next.api.prepareDesktopApplicationProject(next.generation, appRegistry, projectId, repo);
  const request = (operation, params, taskId) => {
    const input = { protocol: 1, requestId: randomUUID(), projectId, worktreeId: prepared.worktreeId, operation, params, ...(taskId ? { taskId } : {}) };
    const output = execFileSync(prepared.executable,
      [prepared.entry, prepared.generation, repo, projectId, appRegistry, '--application-project'],
      { env, input: JSON.stringify(input) + '\n', encoding: 'utf8', timeout: 10000 });
    return JSON.parse(output.trim().split('\n').at(-1));
  };
  const started = request('task.start', { outcome: 'Desktop task', scope: ['.'], acceptance: [], constraints: [] });
  assert.equal(started.status, 'succeeded');
  const { task, session } = started.result;
  assert.notEqual(task.taskId, before.taskId);
  assert.deepEqual(readFileSync(storePath), earlierStore);
  assert.deepEqual(readFileSync(join(repo, '.git/config')), gitConfig);
  assert.equal(readFileSync(file, 'utf8'), lock);
  const later = JSON.parse(invoke('harness', 'task', 'revise', '--task', before.taskId, '--expected-version', String(before.version),
    '--note', 'Standalone work can continue')).task;
  assert.equal(later.version, before.version + 1);
  assert.equal(request('task.show', { session }, task.taskId).result.task.version, task.version);
  const listed = JSON.parse(invoke('harness', 'task', 'list')).tasks;
  assert.deepEqual(listed.map(task => task.taskId), [before.taskId]);
  assert.equal(inspect(registry).directory, generation);
  assert.equal(inspect(appRegistry).directory, next.generation);
});

test('registration/installed-existing-enrollment', {
  skip: !process.env.DESKTOP_LEGACY_SELECTION || !process.env.DESKTOP_NEW_SELECTION, timeout: 30000,
}, async t => {
  const legacy = await selected('DESKTOP_LEGACY_SELECTION'), next = await selected('DESKTOP_NEW_SELECTION');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'desktop-existing-enrollment-')));
  t.after(() => removeRuntimeFixture(root));
  const project = join(root, 'project'), state = join(root, 'desktop'), hooks = join(root, 'legacy-hooks');
  mkdirSync(state, { mode: 0o700 });
  const env = { PATH: '/usr/bin:/bin', HOME: root, XDG_STATE_HOME: join(root, 'state'),
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  execFileSync('/usr/bin/git', ['init', '-qb', 'main', project], { env });
  const oldRegistry = join(state, 'legacy.sqlite'), newRegistry = join(state, 'application.sqlite');
  const projectId = randomUUID(), old = await legacy.api.prepareDesktopProject(legacy.generation, oldRegistry, projectId, project, hooks);
  const request = (operation, params, taskId) => {
    const message = { protocol: 1, requestId: randomUUID(), projectId, worktreeId: old.worktreeId, operation, params,
      ...(taskId ? { taskId } : {}) };
    const raw = execFileSync(old.executable, [old.entry, old.generation, project, projectId, oldRegistry], {
      env, input: JSON.stringify(message) + '\n', encoding: 'utf8', timeout: 10000,
    });
    const reply = JSON.parse(raw.trim().split('\n').at(-1));
    assert.equal(reply.status, 'succeeded', JSON.stringify(reply));
    return reply.result;
  };
  const series = request('task.start', { outcome: 'Preserve the existing task', scope: ['.'], acceptance: [], constraints: [] });
  const config = readFileSync(join(project, '.git/config')), preCommit = readFileSync(join(hooks, 'pre-commit'));
  const oldStore = join(old.repository.storeDirectory, 'harness.db');
  const taskCount = () => {
    const store = new DatabaseSync(oldStore, { readOnly: true });
    try { return store.prepare('SELECT COUNT(DISTINCT task_id) AS count FROM task').get().count; }
    finally { store.close(); }
  };
  const oldTasks = taskCount();
  assert.throws(() => next.api.prepareDesktopApplicationProject(next.generation, newRegistry, projectId, project), /existing-desktop-enrollment/);
  assert.deepEqual(readFileSync(join(project, '.git/config')), config);
  assert.deepEqual(readFileSync(join(hooks, 'pre-commit')), preCommit);
  assert.equal(request('task.resume', {}, series.task.taskId).task.taskId, series.task.taskId);
  assert.equal(taskCount(), oldTasks);
  assert.equal(inspect(oldRegistry).directory, legacy.generation);
});
