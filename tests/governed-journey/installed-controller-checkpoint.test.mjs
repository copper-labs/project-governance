import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createInterface } from 'node:readline';
import { removeRuntimeFixture } from '../../components/engine/test/fixtures/remove-runtime-fixture.ts';

const selection = process.env.DESKTOP_NEW_SELECTION;
const native = process.env.GOVERNANCE_TEST_MNEMOS_OWNER;
const nativeDigest = process.env.GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST;
const installation = process.env.GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION;
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const planPath = 'docs/exec-plans/active/replay.md', specPath = 'docs/specs/replay.md';
const basicScope = { scope: ['.'], acceptance: [], constraints: [] };
const checkProfile = '(version 1)(deny default)(allow process* file-read* sysctl-read mach-lookup)' +
  '(allow file-write-data (literal "/dev/null"))(allow file-write* (subpath (param "checkEvidence")))';

function inventory(root) {
  return readdirSync(root, { recursive: true, encoding: 'utf8' }).sort().map(name => {
    const path = join(root, name), info = lstatSync(path);
    return [name, info.mode, info.isFile() ? sha(readFileSync(path)) : null];
  });
}

async function fixture(t) {
  const { generation } = JSON.parse(readFileSync(selection, 'utf8'));
  const entry = pathToFileURL(join(generation, 'desktop-consumer.mjs')).href;
  const api = await import(entry);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'controller-checkpoint-')));
  t.after(() => removeRuntimeFixture(root));
  const controls = join(root, 'application'), registry = join(controls, 'runtime.sqlite'), project = join(root, 'project');
  mkdirSync(controls, { mode: 0o700 });
  const env = { PATH: '/usr/bin:/bin', HOME: root, XDG_STATE_HOME: join(root, 'state'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    PROJECT_GOVERNANCE_HOST_RESOURCES: join(controls, 'resources.sqlite'), PROJECT_GOVERNANCE_CHECK_SANDBOX: checkProfile };
  const git = (workspace, ...args) => execFileSync('/usr/bin/git', ['-C', workspace, '-c', 'user.name=Fixture',
    '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], { env, encoding: 'utf8', timeout: 10000 }).trim();
  const repo = workspace => {
    mkdirSync(workspace);
    git(workspace, 'init', '-qb', 'main');
    git(workspace, 'commit', '-qm', 'Baseline', '--allow-empty');
  };
  repo(project);
  const projectId = randomUUID();
  const prepare = (workspace = project, id = projectId) => api.prepareDesktopApplicationProject(generation, registry, id, workspace);
  const call = (binding, workspace, operation, params, bind = {}, checked = false) => {
    const request = { protocol: 1, requestId: randomUUID(), projectId: binding.projectId, worktreeId: binding.worktreeId,
      operation, params, ...bind };
    const argumentsToEntry = [binding.entry, binding.generation, workspace, binding.projectId, registry, '--application-project'];
    if (checked) argumentsToEntry.push(sha(checkProfile));
    const [hello, response] = execFileSync(binding.executable, argumentsToEntry, { env,
      input: JSON.stringify(request) + '\n', encoding: 'utf8', timeout: 15000 }).trim().split('\n').map(JSON.parse);
    assert.equal(hello.worktreeId, binding.worktreeId);
    assert.equal(hello.artifactDigest, binding.artifactDigest);
    return response;
  };
  const accepted = (...args) => {
    const response = call(...args);
    assert.equal(response.status, 'succeeded', JSON.stringify(response));
    return response.result;
  };
  return { api, entry, generation, root, controls, registry, project, projectId, env, git, repo, prepare, call, accepted };
}

test('registration/fresh', { skip: !selection, timeout: 30000 }, async t => {
  const f = await fixture(t);
  const { project, controls, git, prepare, accepted } = f;
  mkdirSync(join(project, 'authored-hooks'));
  writeFileSync(join(project, 'authored-hooks/pre-commit'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(project, '.gitignore'), 'scratch.txt\n');
  writeFileSync(join(project, 'scratch.txt'), 'ignored, retain exactly\n');
  git(project, 'config', 'core.hooksPath', 'authored-hooks');
  git(project, 'add', '.gitignore', 'authored-hooks/pre-commit');
  git(project, 'commit', '-qm', 'Retain authored hook and ignores');
  assert.equal(git(project, 'status', '--porcelain'), '');
  const linked = join(f.root, 'linked'), other = join(f.root, 'other');
  git(project, 'worktree', 'add', '-qb', 'fixture-link', linked);
  f.repo(other);
  const original = [project, linked, other].map(inventory);
  const primary = prepare(), member = prepare(linked);
  assert.equal(primary.repository.commonDirectory, member.repository.commonDirectory);
  assert.notEqual(primary.worktreeId, member.worktreeId);
  assert.ok(!isAbsolute(relative(controls, primary.repository.storeDirectory)) &&
    !relative(controls, primary.repository.storeDirectory).startsWith('..'));
  assert.equal(primary.repository.storeDirectory, member.repository.storeDirectory);
  assert.throws(() => prepare(other), /desktop-project-identity-changed/);
  const unrelated = prepare(other, randomUUID());
  assert.notEqual(unrelated.repository.storeDirectory, primary.repository.storeDirectory);
  const { task, session } = accepted(member, linked, 'task.start', { outcome: 'Bind one local task', ...basicScope });
  assert.deepEqual(prepare(linked), member);
  const restored = accepted(prepare(linked), linked, 'task.show', { session }, { taskId: task.taskId });
  assert.equal(restored.task.taskId, task.taskId);
  assert.equal(restored.task.version, task.version);
  assert.deepEqual([project, linked, other].map(inventory), original);
  assert.ok(existsSync(join(primary.repository.storeDirectory, 'harness.db')));
});

test('surface/installed-intake-replay', { skip: !selection, timeout: 30000 }, async t => {
  const { project, prepare, accepted, call } = await fixture(t);
  const before = inventory(project), binding = prepare();
  const attachmentReceipt = sha('first image manifest');
  const intake = { outcome: 'Keep the operator attachment on its original task', ...basicScope, attachmentReceipt };
  const request = { requestId: `chat-${randomUUID()}-task` };
  const first = accepted(binding, project, 'task.start', intake, request);
  assert.deepEqual(accepted(prepare(), project, 'task.start', intake, request), first);
  const altered = call(prepare(), project, 'task.start', { ...intake, attachmentReceipt: sha('different manifest') }, request);
  assert.equal(altered.error?.code, 'desktop-request-id-conflict');
  const bound = { taskId: first.task.taskId };
  const { task, intakeAttachmentReceipt } = accepted(binding, project, 'task.show', { session: first.session }, bound);
  assert.equal(task.taskId, first.task.taskId);
  assert.equal(task.version, first.task.version);
  assert.equal(intakeAttachmentReceipt, attachmentReceipt);
  const capture = { session: first.session, text: 'actually keep the original order', attachmentReceipt: sha('follow-up manifest') };
  const followup = { ...bound, expectedRevision: task.version, requestId: randomUUID() };
  const saved = accepted(binding, project, 'task.followup.capture', capture, followup);
  assert.deepEqual(accepted(prepare(), project, 'task.followup.capture', capture, followup), saved);
  const changed = call(prepare(), project, 'task.followup.capture', { ...capture, attachmentReceipt }, followup);
  assert.equal(changed.error?.code, 'desktop-request-id-conflict');
  assert.deepEqual(accepted(binding, project, 'task.followup.read', { session: first.session }, bound), { drafts: [saved] });
  assert.deepEqual(inventory(project), before);
});

test('registration/existing-enrollment', { skip: !selection || !process.env.DESKTOP_LEGACY_SELECTION, timeout: 30000 }, async t => {
  const f = await fixture(t), { project, projectId, controls, env, root } = f;
  const { generation } = JSON.parse(readFileSync(process.env.DESKTOP_LEGACY_SELECTION, 'utf8'));
  const legacy = await import(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href);
  const registry = join(root, 'legacy-runtime.sqlite'), hooks = join(root, 'retained-hooks');
  const old = await legacy.prepareDesktopProject(generation, registry, projectId, project, hooks);
  const request = (operation, params, taskId) => {
    const payload = { protocol: 1, requestId: randomUUID(), projectId, worktreeId: old.worktreeId, operation, params,
      ...(taskId ? { taskId } : {}) };
    const result = execFileSync(old.executable, [old.entry, old.generation, project, projectId, registry],
      { env, input: JSON.stringify(payload) + '\n', encoding: 'utf8', timeout: 15000 });
    const response = JSON.parse(result.trim().split('\n').at(-1));
    assert.equal(response.status, 'succeeded', JSON.stringify(response));
    return response.result;
  };
  const originalTask = request('task.start', { outcome: 'Keep this exact legacy task', ...basicScope }).task;
  const originalRepo = inventory(project), originalHooks = inventory(hooks);
  const files = () => existsSync(join(controls, 'application-projects')) ? inventory(join(controls, 'application-projects')) : [];
  const originalApplicationData = files();
  assert.throws(() => f.prepare(), /existing-desktop-enrollment/);
  assert.deepEqual(files(), originalApplicationData);
  assert.deepEqual(inventory(project), originalRepo);
  assert.deepEqual(inventory(hooks), originalHooks);
  assert.equal(f.git(project, 'config', '--get', 'core.hooksPath'), hooks);
  const restored = request('task.resume', {}, originalTask.taskId).task;
  assert.equal(restored.taskId, originalTask.taskId);
  assert.equal(restored.version, originalTask.version);
  assert.equal(restored.outcome, originalTask.outcome);
});

async function controllerCheckpoint(t, lane) {
  const offline = lane === 'graph-offline', interrupted = lane === 'commit-failure';
  const settleCut = lane === 'seal-settle', lostOwner = lane === 'lost-owner';
  const f = await fixture(t);
  const { api, project, generation, registry, projectId, root, env, git } = f;
  const candidate = join(project, 'replay.mjs'), gate = join(root, 'finish-writer'), effects = join(root, 'writer-effects.jsonl');
  const afterWrite = join(root, 'return-after-write');
  const isolationProbe = join(root, 'isolated-targets.json'), secondCheckout = join(root, 'successor');
  const releaseCheck = join(root, 'release-sealed-check');
  const modeFile = join(root, 'checker-mode');
  writeFileSync(modeFile, 'normal');
  const broken = 'export function replay(store, ids) { for (const id of ids) store.write(id); }\n';
  const fixed = 'export function replay(store, ids) { for (const id of ids) if (!store.seen.has(id)) store.write(id); }\n';
  const criteria = [
    { id: 'Replay.Once', claim: 'A repeated edit applies once.', verification: 'mechanical' },
    { id: 'Replay.Distinct', claim: 'A different edit still applies.', verification: 'mechanical' },
  ];
  const write = (path, value) => {
    mkdirSync(join(project, path, '..'), { recursive: true });
    writeFileSync(join(project, path), value);
  };
  const specification = '# Replay acceptance\n\n```governance-spec\n' + JSON.stringify({ version: 1, criteria }) + '\n```\n';
  write(specPath, specification);
  const contract = 'The store owns a set of persistent IDs. Replay applies each ID at most once.\n';
  write('replay-contract.md', contract);
  const items = [
    { id: 'Replay.I', kind: 'implementation', criteria: criteria.map(({ id }) => ({ path: specPath, id })),
      worker: { candidate: 'replay.mjs', interfaces: [{ path: 'replay-contract.md', digest: sha(contract) }] } },
    { id: 'Replay.V', kind: 'verification', requires: ['Replay.I'], check: { stage: 'batch', packs: ['replay-behavior'] } },
    { id: 'Replay.R', kind: 'verification', requires: ['Replay.I'], check: { stage: 'feature-review', packs: ['replay-architecture'] } },
  ];
  const plan = { version: 1, specifications: [{ path: specPath, digest: sha(specification), criteria: criteria.map(({ id }) => id) }],
    batches: [{ id: 'Replay', depends_on: [], items, independent_review: true }] };
  write(planPath, '# Implement replay\n\n```governance-plan\n' + JSON.stringify(plan) + '\n```\n' + items.map(({ id }) =>
    `\n<!-- governance:item ${id} -->\n- [ ] ${id}\n<!-- governance:evidence ${id} -->[]<!-- /governance:evidence -->\n`).join(''));
  write('replay.mjs', broken);
  const node = realpathSync(process.execPath);
  const evidence = 'import { readFileSync } from "node:fs";\n' +
    'const packet = JSON.parse(readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET));\n' +
    'const row = packet.records.find(entry => entry.path === "replay.mjs");\n' +
    'const bytes = readFileSync(row.after_path);\n';
  const reported = `status,findings:status === 'failed' ? [{rule_id:'replay.once',severity:'blocking',message:'Fixture reproduced a repeated edit'}] : []`;
  const result = 'console.log(JSON.stringify({status:"passed",findings:[],evidence:{subject_digest:packet.subject_digest,' +
    'evaluated_paths:[row.path]},input_manifest:{version:1,status:"complete",files:[{path:row.path,sha256:row.after_sha256}]}}));';
  const behavior = evidence + `
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const mode = readFileSync(${JSON.stringify(modeFile)}, 'utf8');
if (mode === 'offline') process.exit(75);
if (mode === 'hold') {
  const deadline = Date.now() + 12000;
  while (!existsSync(${JSON.stringify(releaseCheck)})) {
    assert.ok(Date.now() < deadline, 'Fixture never released the sealed checker');
    await delay(25);
  }
}
const { replay } = await import('data:text/javascript;base64,' + bytes.toString('base64'));
const seen = new Set(), applied = [];
const store = { seen, write(id) { seen.add(id); applied.push(id); } };
if (mode === 'normal' || mode === 'hold') {
  replay(store, ['first', 'first']);
  assert.deepEqual(applied, ['first']);
  replay(store, ['first', 'other']);
  assert.deepEqual(applied, ['first', 'other']);
}
const status = mode === 'skip' ? 'not-applicable' : mode === 'contradictory' ? 'failed' : 'passed';
` + result.replace('status:"passed",findings:[]', reported);
  for (const [id, stage, command] of [
    ['replay-behavior', 'batch', behavior],
    ['replay-architecture', 'feature-review', evidence + 'if (!bytes.includes("store.write(id)")) throw Error("store API");\n' + result],
  ]) write(`config/validation/packs/${id}.yaml`, JSON.stringify({ id, enforcement: 'blocking', stages: [stage],
    path_globs: ['replay.mjs'], change_packet_contract: 1, commands: [{ run: [node, '--input-type=module', '-e', command] }] }));
  const workerScript = 'fixture-writer.mjs';
  write(workerScript, `import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
if (readFileSync('replay.mjs', 'utf8') !== ${JSON.stringify(broken)}) throw Error('wrong original or repeated writer');
appendFileSync(${JSON.stringify(effects)}, JSON.stringify({ phase: 'entered', pid: process.pid }) + '\\n');
while (!existsSync(${JSON.stringify(gate)})) await delay(30);
if (${lostOwner}) {
  const targets = JSON.parse(readFileSync(${JSON.stringify(isolationProbe)}, 'utf8'));
  for (const [role, target] of Object.entries(targets)) {
    let outcome = 'written', permissionChange = null;
    try { writeFileSync(target, '// unexpected successor/evidence write'); }
    catch (error) { outcome = error.code; }
    if (role === 'sealed') {
      permissionChange = 'allowed';
      try { chmodSync(target, 0o600); }
      catch (error) { permissionChange = error.code; }
    }
    appendFileSync(${JSON.stringify(effects)}, JSON.stringify({ phase: 'isolation', role, outcome, permissionChange, pid: process.pid }) + '\\n');
  }
}
writeFileSync('replay.mjs', ${JSON.stringify(fixed)});
appendFileSync(${JSON.stringify(effects)}, JSON.stringify({ phase: 'written', pid: process.pid }) + '\\n');
if (${interrupted}) while (!existsSync(${JSON.stringify(afterWrite)})) await delay(30);`);
  const sandbox = join(root, 'fixture-worker.sb');
  writeFileSync(sandbox, '(version 1)(deny default)(allow file-read* sysctl-read)(allow process-exec (literal (param "node")))' +
    '(allow process-fork)(allow file-write-data (literal (param "source")) (literal (param "effects")) (literal "/dev/null"))');
  // The external effect log is the only fixture-owned write outside the candidate.
  writeFileSync(effects, '');
  write('config/governance/operations.json', JSON.stringify({ version: 1, operations: {
    implement: { argv: ['/usr/bin/sandbox-exec', '-D', `node=${node}`, '-D', `source=${candidate}`, '-D', `effects=${effects}`,
      '-f', sandbox, node, ...(lostOwner ? [] : ['--permission', `--allow-fs-read=${project}`, `--allow-fs-read=${gate}`,
        ...(interrupted ? [`--allow-fs-read=${afterWrite}`] : []),
        `--allow-fs-write=${candidate}`, `--allow-fs-write=${effects}`]), workerScript], cwd: '.', effect: 'local' },
  } }));
  git(project, 'add', '.');
  git(project, 'commit', '-qm', 'Declare behavior, independent review and bounded writer');
  const binding = f.prepare(), request = (operation, params, bind, checked) => f.accepted(binding, project, operation, params, bind, checked);
  const intake = { outcome: 'Replay queued edits once, while still applying a distinct edit.', ...basicScope,
    acceptance: criteria.map(({ claim }) => claim) };
  const intakeId = { requestId: randomUUID() };
  const originalIntake = request('task.start', intake, intakeId);
  const { task, session } = originalIntake;
  if (lane === 'stale-input') {
    assert.deepEqual(request('task.start', intake, intakeId), originalIntake);
    const conflicting = f.call(binding, project, 'task.start', { ...intake, outcome: 'Conflicts with the original operator command' }, intakeId);
    assert.equal(conflicting.error?.code, 'desktop-request-id-conflict');
  }
  const selected = request('task.plan.inspect', { path: planPath, batch: 'Replay' }).plan;
  const { task: approved } = request('task.plan.approve', { session, plan: selected }, { taskId: task.taskId, expectedRevision: task.version });
  const scope = { taskId: task.taskId, expectedRevision: approved.version };
  const storePath = join(binding.repository.storeDirectory, 'harness.db');
  const checkRoot = join(binding.repository.storeDirectory, 'evidence/project-governance/check-runs');
  const sealedPacket = async runId => {
    const directory = join(checkRoot, runId), cutoff = Date.now() + 14000;
    let packet;
    do {
      assert.ok(Date.now() < cutoff, 'The check runner never sealed a packet');
      packet = existsSync(directory) && readdirSync(directory, { recursive: true })
        .find(path => path.endsWith('/packet/change-packet.json') || path === 'packet/change-packet.json');
      if (!packet) await delay(40);
    } while (!packet);
    return JSON.parse(readFileSync(join(directory, packet), 'utf8'));
  };
  let protectedCandidate, watchedSeal;
  if (lostOwner) {
    git(project, 'worktree', 'add', '-qb', 'successor', secondCheckout);
    f.prepare(secondCheckout);
    writeFileSync(candidate, fixed);
    git(project, 'add', 'replay.mjs');
    const check = { session, verificationItem: 'Replay.V' };
    const snapshot = request('check.capture', check, scope, true);
    const { run_id } = request('check.start', { ...check, ...snapshot }, scope, true);
    const packet = await sealedPacket(run_id);
    protectedCandidate = packet.records.find(row => row.path === 'replay.mjs').after_path;
    assert.equal(readFileSync(protectedCandidate, 'utf8'), fixed);
    assert.equal(packet.records.find(row => row.path === 'replay.mjs').after_sha256, sha(fixed).slice(7));
    const cutoff = Date.now() + 14000;
    while (request('check.status', { session, run_id }, { taskId: task.taskId }, true).state !== 'terminal') {
      assert.ok(Date.now() < cutoff, 'Initial seal check did not settle');
      await delay(40);
    }
    writeFileSync(candidate, broken);
    git(project, 'add', 'replay.mjs');
    writeFileSync(isolationProbe, JSON.stringify({ sealed: protectedCandidate, successor: join(secondCheckout, 'replay.mjs') }));
  }
  const graphEvents = () => {
    const db = new DatabaseSync(storePath, { readOnly: true });
    try { return db.prepare("SELECT kind, count(*) AS count FROM ledger WHERE kind LIKE 'knowledge-graph-%' GROUP BY kind ORDER BY kind").all(); }
    finally { db.close(); }
  };
  const openGraph = () => api.openDesktopKnowledge(generation, registry, { executable: realpathSync(native), digest: nativeDigest, installation });
  const graphPids = () => execFileSync('/bin/ps', ['-axo', 'pid=,args='], { encoding: 'utf8' }).split('\n')
    .filter(line => line.trim().endsWith('mnemos-owner ' + installation))
    .map(line => Number(line.trim().split(/\s+/u, 1)[0]));
  let beforeOutage, ownerEvents, originalGraphPid;
  if (offline) {
    const graph = openGraph();
    try {
      beforeOutage = await graph.syncProject(projectId, project, AbortSignal.timeout(15000));
      assert.equal(beforeOutage.state, 'ready');
      assert.ok(beforeOutage.position > 0);
      const originals = graphPids();
      assert.equal(originals.length, 1);
      [originalGraphPid] = originals;
    } finally { await graph.close(); }
    assert.deepEqual(graphPids(), []);
    ownerEvents = graphEvents();
  }
  const host = await import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src/host-api-v1.js')).href);
  const recipe = host.resolveWorkflowRecipe({ version: 1, id: 'bounded-replay', workspace: project, policyRevision: 'replay-fixture',
    deadlineMs: 25000, claims: criteria.map(({ claim }) => claim), inputs: [planPath, specPath, workerScript]
      .map(path => ({ path, digest: sha(readFileSync(join(project, path))) })),
    resources: [], stages: [{ id: 'implement', operation: 'implement', dependsOn: [], deadlineMs: 23000 }] });
  const ownerArgs = [generation, registry, projectId, project];
  const item = 'Replay.I', stage = 'batch', planDigest = selected.definition_digest;
  const grant = await api.approveDesktopWorkflow(...ownerArgs, { ...scope, session, recipe, planDigest,
    enrollmentId: randomUUID(), expiresAt: new Date(Date.now() + 180000).toISOString(), assignment: { item, stage } });
  const operationId = randomUUID(), database = grant.grant.database, authorityRef = 'workspace-workflow:' + grant.id;
  const requests = new host.Store(database), workflows = new host.WorkflowStore(database);
  let run;
  try {
    const action = { operation: 'check', scope: [project], targets: [], destination: null, policyRevision: recipe.policyRevision };
    const permitted = host.authorizeAction(requests, host.proposeAction(requests, task.taskId, action), action,
      host.defaultPolicy(recipe.policyRevision), project);
    assert.equal(permitted.status, 'authorized');
    run = { taskId: task.taskId, taskVersion: approved.version, actionId: permitted.actionId, authorityRef,
      recipe, recipeDigest: host.recipeDigest(recipe), operationId };
    workflows.authorizeWorkflow(run);
  } finally { workflows.close(); requests.close(); }
  const input = { run, session, item, stage, planDigest, dispatchLimit: lane === 'inconclusive' ? 2 : 1,
    deadline: Date.now() + (lostOwner ? 14000 : 45000) };
  // A new OS process makes each call through the same installed public API and original operation ID.
  const child = 'import {readFileSync} from "node:fs"; const {entry,args}=JSON.parse(readFileSync(0,"utf8"));' +
    'const api=await import(entry);try {console.log(JSON.stringify({pid:process.pid,result:await api.driveDesktopWorkflow(...args)}))}' +
    'catch(error){console.log(JSON.stringify({pid:process.pid,error:error.message}))}';
  const client = (owner = ownerArgs, assignment = input) => JSON.parse(execFileSync(node, ['--input-type=module', '-e', child], { env, encoding: 'utf8', timeout: 14000,
    input: JSON.stringify({ entry: f.entry, args: [...owner, assignment] }) }).trim());
  const drive = () => {
    const reply = client();
    assert.equal(reply.error, undefined);
    return reply;
  };
  const effectRows = () => readFileSync(effects, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  if (interrupted) {
    const successor = join(root, 'successor');
    git(project, 'worktree', 'add', '-qb', 'successor', successor);
    f.prepare(successor);
    const db = new DatabaseSync(database);
    db.exec('PRAGMA busy_timeout=5000');
    t.after(() => db.close());
    const failCommit = (predicate, message) => db.exec(`CREATE TRIGGER fail_checkpoint BEFORE INSERT ON ledger
      WHEN ${predicate} BEGIN SELECT RAISE(ABORT, '${message}'); END`);
    const restoreCommit = () => db.exec('DROP TRIGGER fail_checkpoint');
    const count = kind => db.prepare('SELECT COUNT(*) AS n FROM ledger WHERE task_id=? AND kind=?').get(task.taskId, kind).n;
    const readInstalled = name => import(pathToFileURL(join(generation,
      'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
    const { ResourceRegistry } = await readInstalled('resources');
    const { processLiveFingerprint } = await readInstalled('process-owner');
    const resources = new ResourceRegistry(env.PROJECT_GOVERNANCE_HOST_RESOURCES);
    t.after(() => resources.close());
    failCommit("NEW.kind='dispatch-intent'", 'fixture intent write failed');
    assert.equal(client().error, 'fixture intent write failed');
    assert.deepEqual(effectRows(), []);
    assert.equal(count('dispatch-control'), 0);
    assert.equal(count('dispatch-intent'), 0);
    assert.equal(count('workflow-intent'), 0);
    assert.deepEqual(resources.inspect(), []);
    const workflowRoot = join(dirname(database), 'workflow-runs');
    assert.equal(existsSync(workflowRoot), false);
    restoreCommit();

    failCommit("NEW.kind='dispatch-control' AND json_extract(NEW.detail,'$.dispatch.state')='submitted'", 'fixture acknowledgement write failed');
    assert.equal(client().error, 'fixture acknowledgement write failed');
    const until = Date.now() + 18000;
    while (!effectRows().length) {
      assert.ok(Date.now() < until, 'The original worker never entered');
      await delay(40);
    }
    const workflow = new host.WorkflowStore(database);
    let nativeRun;
    try { nativeRun = workflow.readByOperation(operationId); } finally { workflow.close(); }
    const nativeCommand = join(workflowRoot, nativeRun.id, 'commands', nativeRun.id + '-0');
    const { child: identity } = JSON.parse(readFileSync(join(nativeCommand, 'launch.json'), 'utf8'));
    assert.equal(effectRows()[0].pid, identity.pid);
    t.after(() => {
      if (processLiveFingerprint(identity.pid) === identity.fingerprint) process.kill(identity.pid, 'SIGKILL');
    });
    writeFileSync(gate, 'Write the original edit');
    while (effectRows().length !== 2) {
      assert.ok(Date.now() < until, 'The original worker never wrote');
      await delay(40);
    }
    const observed = effectRows();
    assert.deepEqual(observed.map(row => row.phase), ['entered', 'written']);
    assert.equal(observed[0].pid, observed[1].pid);
    assert.equal(readFileSync(candidate, 'utf8'), fixed);
    assert.equal(client().error, 'fixture acknowledgement write failed');
    const pending = request('task.show', { session }, { taskId: task.taskId }).control;
    assert.equal(pending.active, 'submitting');
    assert.deepEqual([pending.used, pending.limit], [1, 1]);
    assert.deepEqual(resources.inspect().map(row => [row.operation, row.state]), [[operationId, 'held']]);
    assert.deepEqual(effectRows(), observed);

    // The child is held inside the fixture after its write and before it returns an outcome.
    assert.equal(processLiveFingerprint(identity.pid), identity.fingerprint);
    process.kill(identity.pid, 'SIGKILL');
    restoreCommit();
    let settled;
    do {
      assert.ok(Date.now() < until, 'The original command did not reconcile after interruption');
      settled = drive().result;
      if (settled.dispatch.state !== 'settled') await delay(60);
    } while (settled.dispatch.state !== 'settled');
    assert.equal(settled.run.state, 'failed');
    assert.equal(settled.run.id, nativeRun.id);
    assert.equal(settled.run.binding.operationId, operationId);
    const nativeReceipt = JSON.parse(readFileSync(join(nativeCommand, 'result.json'), 'utf8'));
    assert.deepEqual([nativeReceipt.state, nativeReceipt.signal, nativeReceipt.cleanup], ['failed', 'SIGKILL', 'confirmed']);
    assert.equal(count('dispatch-intent'), 1);
    assert.equal(count('workflow-intent'), 1);
    assert.equal(count('dispatch-settled'), 1);
    assert.deepEqual(resources.inspect().map(row => [row.operation, row.state]), [[operationId, 'released']]);
    assert.equal(resources.hasRelease(resources.originalLeases(operationId, 'task-controller:' + task.taskId),
      settled.dispatch.cleanupReceipt), true);
    assert.notEqual(processLiveFingerprint(identity.pid), identity.fingerprint);
    const final = request('task.show', { session }, { taskId: task.taskId }).control;
    assert.deepEqual([final.used, final.limit, final.active], [1, 1, null]);
    assert.deepEqual(drive().result, settled);
    assert.equal(client([generation, registry, projectId, successor]).error, 'cowork-task-binding-mismatch');
    assert.equal(readFileSync(join(successor, 'replay.mjs'), 'utf8'), broken);
    assert.equal(readFileSync(candidate, 'utf8'), fixed);
    assert.deepEqual(effectRows(), observed);
    return;
  }
  const first = drive();
  assert.equal(first.result.dispatch.state, 'submitted');
  const until = Date.now() + 18000;
  while (!effectRows().length) {
    assert.ok(Date.now() < until, 'The writer never entered');
    await delay(50);
  }
  assert.equal(readFileSync(candidate, 'utf8'), broken);
  const reconnected = drive();
  assert.notEqual(reconnected.pid, first.pid);
  assert.equal(reconnected.result.run.id, first.result.run.id);
  if (lostOwner) {
    const readInstalled = name => import(pathToFileURL(join(generation,
      'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
    const { processLiveFingerprint } = await readInstalled('process-owner');
    const { ResourceRegistry } = await readInstalled('resources');
    const { workspaceClaim } = await readInstalled('workspace-claims');
    const workerPid = effectRows()[0].pid;
    const ownerFile = join(dirname(database), 'workflow-runs', first.result.run.id, 'owner.json');
    const owner = JSON.parse(readFileSync(ownerFile, 'utf8'));
    assert.notEqual(owner.pid, workerPid);
    assert.equal(processLiveFingerprint(owner.pid), owner.fingerprint);
    const writerIdentity = processLiveFingerprint(workerPid);
    assert.ok(writerIdentity);
    t.after(() => {
      if (processLiveFingerprint(workerPid) === writerIdentity) process.kill(workerPid, 'SIGKILL');
    });
    process.kill(owner.pid, 'SIGKILL');
    while (processLiveFingerprint(owner.pid) === owner.fingerprint) {
      assert.ok(Date.now() < until, 'The owner survived the injected crash');
      await delay(30);
    }
    const unknown = drive();
    assert.equal(unknown.result.dispatch.state, 'unknown');
    assert.equal(unknown.result.run.id, first.result.run.id);
    assert.equal(processLiveFingerprint(workerPid), writerIdentity, 'The confined writer survived the workflow owner');
    const resources = new ResourceRegistry(env.PROJECT_GOVERNANCE_HOST_RESOURCES);
    t.after(() => resources.close());
    assert.throws(() => resources.acquire([workspaceClaim([project], 'writer', 'fixture:competing-writer')],
      'competing', 'competing-operation'), /WORKSPACE_BUSY/u);
    writeFileSync(gate, 'Attempt a confined write after loss of the workflow owner');
    let attempts;
    do {
      assert.ok(Date.now() < until, 'The surviving writer never completed its isolation probes');
      attempts = readFileSync(effects, 'utf8').trim().split('\n').map(JSON.parse);
      if (attempts.length < 4) await delay(30);
    } while (attempts.length < 4);
    assert.deepEqual(attempts.map(row => row.phase), ['entered', 'isolation', 'isolation', 'written']);
    assert.deepEqual(attempts.filter(row => row.phase === 'isolation').map(row => row.role), ['sealed', 'successor']);
    assert.ok(attempts.filter(row => row.phase === 'isolation').every(row => ['EPERM', 'EACCES'].includes(row.outcome)));
    assert.ok(['EPERM', 'EACCES'].includes(attempts.find(row => row.role === 'sealed').permissionChange));
    assert.ok(attempts.every(row => row.pid === workerPid));
    assert.equal(readFileSync(protectedCandidate, 'utf8'), fixed);
    assert.equal(readFileSync(join(secondCheckout, 'replay.mjs'), 'utf8'), broken);
    assert.equal(readFileSync(candidate, 'utf8'), fixed);
    await delay(Math.max(1, input.deadline - Date.now() + 25));
    const expired = drive().result;
    assert.equal(expired.dispatch.state, 'unknown');
    assert.equal(expired.run.id, first.result.run.id);
    assert.deepEqual(JSON.parse(readFileSync(ownerFile, 'utf8')), owner);
    assert.equal(client(ownerArgs, { ...input, deadline: input.deadline + 45000 }).error, 'desktop-workflow-dispatch-conflict');
    const durable = new host.Store(database, { readOnly: true });
    try {
      const state = durable.latestEvent(task.taskId, 'dispatch-control').detail;
      assert.deepEqual([state.deadline, state.used, state.limit], [input.deadline, 1, 1]);
    } finally { durable.close(); }
    assert.deepEqual(resources.inspect().map(row => [row.operation, row.state]), [[operationId, 'held']]);
    return;
  }
  let settlementDB;
  if (settleCut) {
    settlementDB = new DatabaseSync(database);
    t.after(() => settlementDB.close());
    settlementDB.exec(`CREATE TRIGGER fail_settlement BEFORE INSERT ON ledger
      WHEN NEW.kind='dispatch-settled' BEGIN SELECT RAISE(ABORT, 'fixture settlement write failed'); END`);
  }
  writeFileSync(gate, 'Continue the original writer');
  if (settleCut) {
    let observed;
    do {
      assert.ok(Date.now() < until, 'The dispatch did not reach the settlement cut');
      observed = client();
      if (!observed.error) await delay(40);
    } while (!observed.error);
    assert.equal(observed.error, 'fixture settlement write failed');
    const whileSettling = request('task.show', { session }, { taskId: task.taskId }).control;
    assert.deepEqual([whileSettling.active, whileSettling.used], ['settling', 1]);
    assert.equal(client().error, observed.error, 'A fresh client reconciles the same partially settled operation');
    assert.equal(settlementDB.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind='dispatch-settled'").get().n, 0);
    const { ResourceRegistry } = await import(pathToFileURL(join(generation,
      'node_modules/@organta/project-governance/dist/engine/src/resources.js')).href);
    const resources = new ResourceRegistry(env.PROJECT_GOVERNANCE_HOST_RESOURCES);
    try {
      assert.deepEqual(resources.inspect().map(row => [row.operation, row.state]), [[operationId, 'released']]);
    } finally { resources.close(); }
    settlementDB.exec('DROP TRIGGER fail_settlement');
  }
  let complete;
  do {
    assert.ok(Date.now() < until, 'The original writer never settled');
    complete = drive().result;
    if (complete.dispatch.state !== 'settled') await delay(80);
  } while (complete.dispatch.state !== 'settled');
  assert.equal(complete.run.state, 'succeeded');
  assert.match(complete.dispatch.cleanupReceipt, /^sha256:[a-f0-9]{64}$/u);
  assert.deepEqual(drive().result, complete);
  const observed = readFileSync(effects, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(observed.map(({ phase }) => phase), ['entered', 'written']);
  assert.equal(observed[0].pid, observed[1].pid);
  assert.throws(() => process.kill(observed[0].pid, 0), { code: 'ESRCH' });
  assert.equal(readFileSync(candidate, 'utf8'), fixed);
  git(project, 'add', 'replay.mjs');
  const runCheck = async verificationItem => {
    const { candidate } = request('check.capture', { session, verificationItem }, scope, true);
    const params = { session, verificationItem, candidate };
    let started;
    if (settleCut && verificationItem === 'Replay.V') {
      writeFileSync(modeFile, 'hold');
      const child = spawn(binding.executable, [binding.entry, binding.generation, project, binding.projectId, registry,
        '--application-project', sha(checkProfile)], { env, stdio: ['pipe', 'pipe', 'ignore'] });
      const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      try {
        const hello = JSON.parse((await lines.next()).value);
        assert.equal(hello.worktreeId, binding.worktreeId);
        child.stdin.write(JSON.stringify({ protocol: 1, requestId: randomUUID(), projectId, worktreeId: binding.worktreeId,
          operation: 'check.start', params, ...scope }) + '\n');
        const frame = JSON.parse((await lines.next()).value);
        assert.equal(frame.status, 'succeeded', JSON.stringify(frame));
        started = frame.result;
        watchedSeal = await sealedPacket(started.run_id);
        assert.equal(watchedSeal.records.find(row => row.path === 'replay.mjs').after_sha256, sha(fixed).slice(7));
        assert.notEqual(request('check.status', { session, run_id: started.run_id }, { taskId: task.taskId }, true).state, 'terminal');
        assert.equal(child.kill('SIGKILL'), true);
        assert.deepEqual(await exited, { code: null, signal: 'SIGKILL' });
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        await lines.return();
        writeFileSync(releaseCheck, 'Continue the original sealed check');
      }
    } else started = request('check.start', params, scope, true);
    const { run_id } = started;
    const cutoff = Date.now() + 25000;
    let status;
    do {
      assert.ok(Date.now() < cutoff, 'The independent check never settled');
      status = request('check.status', { session, run_id }, { taskId: task.taskId }, true);
      if (status.state !== 'terminal') await delay(75);
    } while (status.state !== 'terminal');
    return { submission: { session, verificationItem, candidate, run_id }, status };
  };
  const check = async verificationItem => {
    const { submission, status } = await runCheck(verificationItem);
    assert.equal(status.status, 'passed');
    return { submission, proof: request('check.qualify', submission, scope, true).proof };
  };
  const sameStage = { session, stage };
  if (lane === 'inconclusive') {
    for (const [mode, expected] of [['offline', 'failed'], ['skip', 'passed']]) {
      writeFileSync(modeFile, mode);
      const unqualified = await runCheck('Replay.V');
      assert.equal(unqualified.status.status, expected);
      const record = f.call(binding, project, mode === 'skip' ? 'check.qualify' : 'check.recordDefect', unqualified.submission, scope, true);
      assert.equal(record.error?.code, 'desktop-check-proof-unqualified');
      const open = f.call(binding, project, 'check.verifyStage', sameStage, scope, true);
      assert.equal(open.error?.code, 'desktop-stage-evidence-incomplete');
      assert.deepEqual(drive().result, complete);
      assert.deepEqual(readFileSync(effects, 'utf8').trim().split('\n').map(JSON.parse), observed);
    }
    writeFileSync(modeFile, 'normal');
  }
  const { proof: behaviorProof, submission: behaviorSubmission } = await check('Replay.V');
  if (lane === 'inconclusive') {
    writeFileSync(modeFile, 'contradictory');
    const failed = await runCheck('Replay.V');
    assert.equal(failed.status.status, 'failed');
    const defect = request('check.recordDefect', failed.submission, scope, true);
    assert.equal(defect.proof.subject_digest, behaviorProof.subject_digest);
    assert.equal(defect.proof.declaration_digest, behaviorProof.declaration_digest);
    const open = f.call(binding, project, 'check.verifyStage', sameStage, scope, true);
    assert.equal(open.error?.code, 'desktop-stage-evidence-contradictory');
    const { currentDesktopRepairAdvice } = await import(pathToFileURL(join(generation,
      'node_modules/@organta/project-governance/dist/engine/src/desktop-repair-advice.js')).href);
    const ledger = new host.Store(storePath, { readOnly: true });
    try {
      assert.throws(() => currentDesktopRepairAdvice(ledger, task.taskId, {
        item, stage, planDigest, revision: approved.version, source: defect.eventId, file: 'replay.mjs',
        candidate: defect.candidate, verificationItems: ['Replay.V'],
      }), /desktop-repair-handoff-contradictory/);
    } finally { ledger.close(); }
    assert.deepEqual(drive().result, complete);
    const view = request('task.show', { session }, { taskId: task.taskId }, true);
    assert.equal(view.control.used, 1);
    assert.equal(view.control.limit, 2, 'A separate available slot cannot turn a contradiction into a repair');
    assert.deepEqual(view.trace.stages[0].repairAdvice.map(row => row.recommendation), ['diagnose-check']);
    assert.deepEqual(view.trace.stages[0].verifications ?? [], []);
    assert.equal(readFileSync(effects, 'utf8').trim().split('\n').length, 2);
    return;
  }
  const verificationId = { ...scope, requestId: randomUUID() };
  if (settleCut) {
    assert.equal(behaviorProof.subject_digest, watchedSeal.subject_digest);
    assert.equal(settlementDB.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind='dispatch-settled'").get().n, 1);
    assert.equal(settlementDB.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind='check-qualified'").get().n, 1);
    settlementDB.exec(`CREATE TRIGGER fail_stage_confirmation BEFORE INSERT ON ledger
      WHEN NEW.kind='verify-stage-request' BEGIN SELECT RAISE(ABORT, 'fixture stage write failed'); END`);
    const failed = f.call(binding, project, 'check.verifyStage', sameStage, verificationId, true);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error?.code, 'desktop-operation-failed');
    assert.equal(settlementDB.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind='stage-checks-verified'").get().n, 0);
    const durable = request('check.status', { session, run_id: behaviorProof.run_id }, { taskId: task.taskId }, true);
    assert.equal(durable.status, 'passed');
    settlementDB.exec('DROP TRIGGER fail_stage_confirmation');
  }
  const proof = request('check.verifyStage', sameStage, verificationId, true);
  assert.equal(proof.candidate, behaviorProof.subject_digest);
  assert.equal(proof.obligations[0].runId, behaviorProof.run_id);
  if (settleCut) {
    assert.deepEqual(request('check.verifyStage', sameStage, verificationId, true), proof);
    assert.deepEqual(request('check.verifyStage', sameStage, { ...scope, requestId: randomUUID() }, true), proof);
    assert.equal(settlementDB.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind='stage-checks-verified'").get().n, 1);
    assert.equal(settlementDB.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind='check-qualified'").get().n, 1);
  }
  const architecture = (await check('Replay.R')).proof;
  assert.equal(architecture.subject_digest, proof.candidate);
  const stillOpen = f.call(binding, project, 'check.verifyStage', { session, stage: 'feature-review' }, scope, true);
  assert.equal(stillOpen.error?.code, 'desktop-feature-review-required');
  const reopened = request('task.show', { session }, { taskId: task.taskId }, true);
  assert.equal(reopened.task.taskId, task.taskId);
  assert.equal(reopened.task.version, approved.version);
  assert.equal(reopened.control.used, 1);
  const trace = reopened.trace.stages.find(row => row.stage === stage);
  assert.equal(trace.workflows.length, 1);
  assert.equal(trace.workflows[0].runId, complete.run.id);
  assert.deepEqual(trace.checks.map(row => row.id), [behaviorProof.run_id]);
  assert.equal(trace.verifications[0].candidate, proof.candidate);
  assert.deepEqual(trace.verifications[0].checkRuns, proof.obligations);
  assert.ok(trace.approval.items.includes(proof.obligations[0].item));
  assert.ok(trace.decisions.some(decision => decision.kind === 'workflow-admitted'));
  assert.ok(trace.decisions.some(decision =>
    decision.kind === 'check-admitted' && decision.evidence.some(ref => ref.id === behaviorProof.run_id)));
  const feature = reopened.trace.stages.find(row => row.stage === 'feature-review');
  assert.deepEqual(feature.checks.map(row => row.id), [architecture.run_id]);
  assert.deepEqual(feature.verifications ?? [], []);
  if (lane === 'stale-input') {
    const amendment = request('task.amend', { session, change: { kind: 'add', text: 'Keep the receipt for audit.' } }, scope);
    const { task: amended } = request('task.plan.approve', { session, plan: selected },
      { taskId: task.taskId, expectedRevision: amendment.revision });
    const next = { taskId: task.taskId, expectedRevision: amended.version };
    assert.equal(amended.taskId, task.taskId);
    assert.deepEqual(request('check.verifyStage', sameStage, verificationId, true), proof);
    const old = f.call(binding, project, 'check.qualify', behaviorSubmission, next, true);
    assert.equal(old.error?.code, 'desktop-check-proof-unqualified');
    const current = f.call(binding, project, 'check.verifyStage', sameStage, next, true);
    assert.equal(current.error?.code, 'desktop-stage-evidence-incomplete');

    const { DispatchController } = await import(pathToFileURL(join(generation,
      'node_modules/@organta/project-governance/dist/harness/src/controller/dispatch.js')).href);
    const ledger = new host.Store(storePath);
    try {
      const control = new DispatchController(ledger);
      assert.throws(() => control.recordTerminal(task.taskId, operationId, 'conflicting-result', complete.dispatch.cleanupReceipt),
        /controller-terminal-receipt-conflict/);
      assert.deepEqual(control.settledOperation(task.taskId, operationId), complete.dispatch);
    } finally { ledger.close(); }
    assert.deepEqual(drive().result, complete);
    assert.deepEqual(readFileSync(effects, 'utf8').trim().split('\n').map(JSON.parse), observed);
  }
  if (offline) {
    const offlineFacts = graphEvents();
    assert.equal(offlineFacts.find(row => row.kind === 'knowledge-graph-ack').count,
      ownerEvents.find(row => row.kind === 'knowledge-graph-ack').count);
    assert.ok(offlineFacts.find(row => row.kind === 'knowledge-graph-outbox').count >
      ownerEvents.find(row => row.kind === 'knowledge-graph-outbox').count);
    const graph = openGraph();
    try {
      const signal = AbortSignal.timeout(20000), published = await graph.syncProject(projectId, project, signal);
      assert.equal(published.state, 'ready');
      const after = graphPids();
      assert.equal(after.length, 1);
      assert.notEqual(after[0], originalGraphPid);
      assert.ok(published.position > beforeOutage.position);
      assert.deepEqual(await graph.syncProject(projectId, project, signal), published);
      const lineage = (start, direction, relations) => graph.retrieve(projectId, project, {
        kind: 'lineage', start, direction, relations, freshness: { minimumPosition: published.position },
        maximumDepth: 1, maximumItems: 6, maximumVisits: 3, maximumBytes: 12000, deadlineAt: Date.now() + 10000,
      }, signal);
      const checkNode = { kind: 'CheckRun', id: behaviorProof.run_id, revision: behaviorProof.result_digest };
      const linked = await lineage(checkNode, 'outgoing', ['runs', 'checks']);
      assert.equal(linked.state, 'ready', JSON.stringify(linked));
      const dispatchPath = join(binding.repository.storeDirectory, 'evidence/project-governance/check-runs', behaviorProof.run_id, 'dispatch.json');
      const policy = JSON.parse(readFileSync(dispatchPath, 'utf8')).desktopVerification.policyDigest;
      const definition = host.digest({ declaration: behaviorProof.declaration_digest, policy });
      assert.deepEqual(linked.edges.map(edge => [edge.relation, edge.to.kind, edge.to.id, edge.to.revision]).sort(), [
        ['checks', 'Candidate', proof.candidate, proof.candidate],
        ['runs', 'CheckDefinition', host.digest({ plan: host.digest({ path: planPath, batch: 'Replay' }), item: 'Replay.V' }), definition],
      ]);
    } finally { await graph.close(); }
  }
}

for (const lane of ['green', 'graph-offline', 'stale-input', 'inconclusive', 'commit-failure', 'seal-settle']) {
  const name = lane === 'graph-offline' ? 'loop/controller/graph-offline' : 'loop/pipeline/' + lane;
  test(name, {
    skip: !selection || process.platform !== 'darwin' || lane === 'graph-offline' && (!native || !nativeDigest || !installation),
    timeout: 110000,
  }, async t => {
    await controllerCheckpoint(t, lane);
    if (lane === 'seal-settle') await controllerCheckpoint(t, 'lost-owner');
  });
}
