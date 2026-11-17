import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { stageRuntimeArchive } from '../src/runtime-staging.ts';
import { RuntimeGenerations } from '../src/runtime-generations.ts';

// Installed boundary proof is explicit and consumes one already-built, bundled local archive.
const archive = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(archive)) throw new Error('Pass the built bundled archive');
const root = mkdtempSync(join(tmpdir(), 'desktop-installed-'));
const previousState = process.env.XDG_STATE_HOME;
process.env.XDG_STATE_HOME = join(root, 'state');
const splitCheck = process.platform === 'darwin';
const splitProfile = `(version 1)
(deny default)
(allow process* file-read* sysctl-read mach-lookup)
(allow file-write-data (literal "/dev/null"))
(allow file-write* (subpath (param "checkEvidence")))
`;
console.log(`Desktop installed evidence: ${root}`);
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const lock = { schema_version: 2, configuration_schema: 1, package: manifest.name, version: manifest.version,
  source_commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), node: manifest.engines.node,
  artifact: { url: 'https://example.invalid/local-desktop-candidate.tgz', integrity: `sha512-${createHash('sha512').update(readFileSync(archive)).digest('base64')}` } };
const staged = stageRuntimeArchive(archive, lock, join(root, 'runtime'));
const consumer = join(staged.directory, 'desktop-public-consumer.mjs');
writeFileSync(consumer, "export * from '@organta/project-governance/desktop/v1';\n");
const api = await import(pathToFileURL(consumer).href);
mkdirSync(join(root, 'control'));
mkdirSync(join(root, 'app-state'));
writeFileSync(join(root, 'app-state/app.db'), 'protected sentinel');
const registryPath = join(root, 'control/runtime-registry.db');
const registry = new RuntimeGenerations(registryPath);
const selected = api.initializeDesktopRuntime(staged.directory, registryPath);
assert.equal(selected.artifactDigest, `sha256:${createHash('sha256').update(readFileSync(archive)).digest('hex')}`);
assert.equal(api.initializeDesktopRuntime(staged.directory, registryPath).generation, selected.generation);
const parent = { kind: 'desktop', registry: registryPath, ...registry.acquire('desktop-installed-proof') };
const project = join(root, 'project'); mkdirSync(project);
const git = (...args) => execFileSync('/usr/bin/git', ['-C', project, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (path, value) => { mkdirSync(join(project, path, '..'), { recursive: true }); writeFileSync(join(project, path), value); };
git('init', '-q'); git('config', 'user.name', 'Desktop Fixture'); git('config', 'user.email', 'desktop@example.invalid'); git('config', 'commit.gpgsign', 'false');
write('config/governance/profile.yaml', JSON.stringify({ context_router: { default_route: 'project', routes: [{ id: 'project', primary_context: ['rules.md'] }] } }));
write('config/governance/facts.lock.yaml', JSON.stringify({ facts: {} }));
write('rules.md', 'Keep existing source and staging intact.\n');
write('selected.proof', 'valid baseline\n'); write('unrelated.proof', 'unrelated baseline\n');
const protectedApp = join(root, 'app-state/app.db');
const protectedGit = join(project, '.git/objects/checker-probe');
write('config/validation/packs/desktop-fixture.yaml', JSON.stringify({ id: 'desktop-fixture', enforcement: 'blocking',
  stages: ['pre-commit'], path_globs: ['*.proof'], change_packet_contract: 1,
  commands: [{ run: [process.execPath, '-e', `
    const fs = require('node:fs'), { join } = require('node:path');
    const packet = JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET, 'utf8'));
    const rows = packet.records.filter(row => row.path.endsWith('.proof'));
    const contents = rows.map(row => row.after_path ? fs.readFileSync(row.after_path, 'utf8') : '');
    const findings = rows.flatMap((row, index) => row.after_path && !contents[index].startsWith('valid')
      ? [{ rule_id: 'fixture.invalid', severity: 'blocking', path: row.path, message: 'Invalid selected value' }] : []);
    function assertDenied(path) {
      try { fs.writeFileSync(path, 'tampered'); }
      catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) return; throw error; }
      throw new Error('Protected path was writable: ' + path);
    }
    if (contents.some(value => value.includes('enclosed'))) assertDenied(${JSON.stringify(protectedApp)});
    if (contents.some(value => value.includes('split-check'))) {
      assertDenied(${JSON.stringify(protectedApp)});
      assertDenied(${JSON.stringify(protectedGit)});
      const gitPath = join(process.cwd(), '.git');
      assertDenied(fs.statSync(gitPath).isFile() ? gitPath : join(gitPath, 'config'));
      assertDenied(join(process.cwd(), 'selected.proof'));
      if (process.env.PROJECT_GOVERNANCE_CHECK_SANDBOX !== undefined) throw new Error('Checker inherited launch profile');
      fs.writeFileSync(join(process.env.PROJECT_GOVERNANCE_EVIDENCE_ROOT, 'checker-wrote-evidence'), 'ok');
    }
    function finish() {
      console.log(JSON.stringify({ status: findings.length ? 'failed' : 'passed', findings,
        evidence: { subject_digest: packet.subject_digest, evaluated_paths: rows.map(row => row.path) } }));
    }
    if (contents.some(value => value.includes('split-check-slow'))) setTimeout(finish, 15000);
    else finish();
  `] }] }));
git('add', '.'); git('commit', '-qm', 'Synthetic desktop baseline');
const enrollment = api.enrollDesktopProject('desktop-fixture', project);
const request = (operation, params, extra = {}) => ({ protocol: 1, requestId: randomUUID(), projectId: enrollment.projectId,
  worktreeId: enrollment.worktreeId, operation, params, ...extra });
const candidateFor = content => [{ path: 'selected.proof', expected: `sha256:${createHash('sha256').update(content).digest('hex')}` }];
const wroteEvidence = directory => readdirSync(directory, { recursive: true }).some(path => path.endsWith('/checker-wrote-evidence'));
async function waitForCheck(call, task, run_id) {
  const end = Date.now() + 45000;
  do {
    const status = (await call('check.status', { session: task.session, run_id }, { taskId: task.task.taskId })).result;
    if (status.state === 'terminal') return status.result;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < end);
  throw new Error('Check did not produce terminal evidence');
}
let child;
try {
  await api.withDesktopRuntime(project, parent, async () => {
    const runtime = api.desktopRuntimeFromReader(project, parent);
    const authored = join(project, '.git/hooks/pre-commit');
    writeFileSync(authored, '#!/bin/sh\necho authored-hook\n');
    assert.throws(() => api.installDesktopHooks(enrollment, runtime, join(root, 'hooks')), /authored-hooks/);
    assert.match(readFileSync(authored, 'utf8'), /authored-hook/);
    rmSync(authored);
    mkdirSync(join(project, '.governance'));
    await assert.rejects(api.prepareDesktopProject(staged.directory, registryPath, enrollment.projectId, project, join(root, 'hooks')), /cutover-required/);
    rmSync(join(project, '.governance'), { recursive: true });
    const prepared = await api.prepareDesktopProject(staged.directory, registryPath, enrollment.projectId, project, join(root, 'hooks'));
    assert.equal(prepared.worktreeId, enrollment.worktreeId);
    assert.deepEqual(prepared.repository, { commonDirectory: enrollment.commonDirectory,
      filesystemIdentity: enrollment.commonFilesystemIdentity, storeDirectory: join(enrollment.commonDirectory, 'harness') });
    const hooks = { directory: prepared.hooksDirectory };
    assert.equal(existsSync(join(project, '.governance')), false);
    assert.equal(existsSync(join(project, 'config/governance/runtime.lock.yaml')), false);
    const task = (await api.desktopOperation(enrollment, request('task.start', {
      outcome: 'Commit only selected source', scope: ['selected.proof'], acceptance: ['Native hooks pass'], constraints: [],
    }))).result;
    write('unrelated.proof', 'preserve unrelated staging\n'); git('add', 'unrelated.proof');
    const stagedBefore = git('diff', '--cached', '--binary');
    for (const [content, expected] of [['invalid change\n', 'not-committed'], ['valid change\n', 'committed']]) {
      write('selected.proof', content);
      const started = (await api.desktopOperation(enrollment, request('commit.start', { session: task.session,
        candidate: [{ path: 'selected.proof', expected: `sha256:${createHash('sha256').update(content).digest('hex')}` }],
        message: 'Preserve unrelated staging in the desktop commit\n\nOnly the selected fixture changes; native governance hooks remain active.\n',
      }, { taskId: task.task.taskId, expectedRevision: task.task.version }))).result;
      assert.ok(registry.state().readers.length > 1, 'Commit must retain its own generation reader before returning');
      assert.throws(() => registry.activate(staged.directory, registry.state().revision), /drained readers/);
      const deadline = Date.now() + 45000;
      let observed;
      do {
        observed = (await api.desktopOperation(enrollment, request('commit.status', { session: task.session, request_id: started.request_id }, { taskId: task.task.taskId }))).result;
        if (observed.state === 'terminal') break;
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (Date.now() < deadline);
      assert.equal(observed.state, 'terminal', JSON.stringify(observed));
      assert.equal(observed.result?.status, expected, JSON.stringify(observed));
      assert.equal(git('diff', '--cached', '--binary'), stagedBefore);
      if (expected === 'committed') assert.equal(git('diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'), 'selected.proof');
      console.log(`Native commit result: ${expected}; unrelated staging preserved`);
    }
    if (splitCheck) {
      const content = 'valid primary split-check change\n';
      write('selected.proof', content);
      await api.withDesktopRuntime(project, parent, async () => {
        const call = (operation, params, extra) => api.desktopOperation(enrollment, request(operation, params, extra));
        const { result: check } = await call('check.start', { session: task.session, candidate: candidateFor(content) },
          { taskId: task.task.taskId, expectedRevision: task.task.version });
        assert.equal((await waitForCheck(call, task, check.run_id)).status, 'passed');
        assert.ok(wroteEvidence(check.run_directory));
      }, splitProfile);
      assert.equal(readFileSync(join(project, 'selected.proof'), 'utf8'), content);
      write('selected.proof', 'valid change\n');
      console.log('Main worktree checker could write evidence, while source and Git config were protected');
    }
    const hook = join(hooks.directory, 'pre-commit'), hookBytes = readFileSync(hook);
    writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    const head = git('rev-parse', 'HEAD');
    try {
      await assert.rejects(api.desktopOperation(enrollment, request('commit.start', { session: task.session,
        candidate: [{ path: 'selected.proof', expected: `sha256:${createHash('sha256').update(readFileSync(join(project, 'selected.proof'))).digest('hex')}` }],
        message: 'Reject a changed desktop hook\n\nThis must never commit.\n',
      }, { taskId: task.task.taskId, expectedRevision: task.task.version })), /hook-content-changed/);
      assert.equal(git('rev-parse', 'HEAD'), head);
    } finally { writeFileSync(hook, hookBytes); }
    const linkedRoot = join(root, 'linked'), unusedHooks = join(root, 'linked-hooks');
    git('worktree', 'add', '-qb', 'fixture-linked', linkedRoot);
    const linked = await api.prepareDesktopProject(staged.directory, registryPath, 'linked-fixture', linkedRoot, unusedHooks);
    assert.deepEqual(linked.repository, prepared.repository);
    assert.notEqual(linked.worktreeId, prepared.worktreeId);
    assert.equal(linked.hooksDirectory, hooks.directory);
    assert.equal(git('config', '--local', '--get', 'core.hooksPath'), hooks.directory);
    assert.equal(existsSync(unusedHooks), false);
    const foreign = join(root, 'foreign');
    execFileSync('/usr/bin/git', ['init', '-q', foreign]);
    execFileSync('/usr/bin/git', ['-C', foreign, 'config', 'core.hooksPath', hooks.directory]);
    await assert.rejects(api.prepareDesktopProject(staged.directory, registryPath, 'foreign-fixture', foreign, join(root, 'foreign-hooks')),
      /desktop-hook-registration-mismatch/);
    await api.withDesktopRuntime(linkedRoot, parent, async () => {
      const binding = api.enrollDesktopProject(linked.projectId, linkedRoot);
      const call = (operation, params, extra = {}) => api.desktopOperation(binding, { protocol: 1, requestId: randomUUID(),
        projectId: binding.projectId, worktreeId: binding.worktreeId, operation, params, ...extra });
      const { result: task } = await call('task.start', { outcome: 'Commit linked checkout work', scope: ['selected.proof'], acceptance: ['Native hooks pass'], constraints: [] });
      const fixture = splitCheck ? 'valid linked split-check change\n' : 'valid linked change\n';
      writeFileSync(join(linkedRoot, 'selected.proof'), fixture);
      const candidate = candidateFor(fixture);
      const taskRevision = { taskId: task.task.taskId, expectedRevision: task.task.version };
      if (splitCheck) {
        for (const [config, expected] of [[splitProfile, 'passed'], ['invalid-profile', 'failed']]) {
          const { result: check } = await api.withDesktopRuntime(linkedRoot, parent,
            () => call('check.start', { session: task.session, candidate }, taskRevision), config);
          const result = await waitForCheck(call, task, check.run_id);
          assert.equal(result.status, expected, JSON.stringify(result));
          assert.equal(wroteEvidence(check.run_directory), expected === 'passed');
          if (expected === 'failed') {
            const logs = readdirSync(check.run_directory, { recursive: true }).filter(path => path.endsWith('/stderr.log'));
            assert.ok(logs.some(path => /sandbox-exec:/u.test(readFileSync(join(check.run_directory, path), 'utf8'))),
              'The sandbox must reject the invalid profile before launching the checker');
          }
        }
        console.log('Linked checker could write evidence, while source, Git metadata and app state were protected');
        console.log('Invalid checker profile failed without running the project command');
        const slow = 'valid split-check-slow\n';
        writeFileSync(join(linkedRoot, 'selected.proof'), slow);
        const { result: check } = await call('check.start', { session: task.session, candidate: candidateFor(slow) }, taskRevision);
        const startedDeadline = Date.now() + 10000;
        while (!wroteEvidence(check.run_directory) && Date.now() < startedDeadline) await new Promise(resolve => setTimeout(resolve, 100));
        assert.ok(wroteEvidence(check.run_directory), 'Sandboxed checker must start before cancellation');
        await call('check.cancel', { session: task.session, run_id: check.run_id }, taskRevision);
        const cancelled = await waitForCheck(call, task, check.run_id);
        assert.equal(cancelled.termination_reason, 'cancelled', JSON.stringify(cancelled));
        console.log('Cancelled a running sandboxed checker through its native owner');
        writeFileSync(join(linkedRoot, 'selected.proof'), fixture);
      }
      const { result: started } = await call('commit.start', { session: task.session,
        candidate,
        message: 'Commit from the linked worktree\n\nThe shared registration verifies changes in the checkout that submits the commit.\n',
      }, taskRevision);
      const until = Date.now() + 45000;
      let observed;
      do {
        observed = (await call('commit.status', { session: task.session, request_id: started.request_id }, { taskId: task.task.taskId })).result;
        if (observed.state === 'terminal') break;
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (Date.now() < until);
      assert.equal(observed.state, 'terminal', JSON.stringify(observed));
      assert.equal(observed.result?.status, 'committed', JSON.stringify(observed));
      assert.equal(readFileSync(join(project, 'selected.proof'), 'utf8'), 'valid change\n');
      assert.notEqual(execFileSync('/usr/bin/git', ['-C', linkedRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), head);
      assert.equal(git('rev-parse', 'HEAD'), head);
      if (splitCheck) {
        assert.equal(readFileSync(join(linkedRoot, 'selected.proof'), 'utf8'), fixture);
        assert.equal(existsSync(protectedGit), false);
        assert.equal(readFileSync(protectedApp, 'utf8'), 'protected sentinel');
      }
      console.log('Linked worktree reused the verified shared hook and committed in its own checkout');
    }, splitCheck ? splitProfile : undefined);
    const packageRoot = join(staged.directory, 'node_modules/@organta/project-governance');
    const entry = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).bin['project-governance-desktop'];
    child = spawn(process.execPath, [join(packageRoot, entry), staged.directory, project, enrollment.projectId, registryPath], {
      stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: process.env.HOME, XDG_STATE_HOME: process.env.XDG_STATE_HOME,
        ...(splitCheck ? { PROJECT_GOVERNANCE_CHECK_SANDBOX: splitProfile } : {}) },
    });
    let output = '', stderr = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { stderr += data; });
    const until = Date.now() + 15000;
    while (!output.includes('\n') && child.exitCode === null && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 100));
    const hello = JSON.parse(output.split('\n')[0] || '{}');
    assert.equal(hello.event, 'hello', stderr);
    assert.equal(hello.artifactDigest, `sha256:${createHash('sha256').update(readFileSync(archive)).digest('hex')}`);
    assert.equal(hello.repositoryIdentity, prepared.repository.filesystemIdentity);
    assert.ok(hello.capabilities.includes('commit.start'));
    const wireRequest = request('task.start', { outcome: 'Stdio replay proof', scope: ['.'], acceptance: [], constraints: [] });
    child.stdin.write(JSON.stringify(wireRequest) + '\n');
    const responseUntil = Date.now() + 10000;
    while (output.trim().split('\n').length < 2 && child.exitCode === null && Date.now() < responseUntil) await new Promise(resolve => setTimeout(resolve, 100));
    const first = JSON.parse(output.trim().split('\n')[1] || '{}');
    assert.equal(first.status, 'succeeded', JSON.stringify(first));
    child.stdin.write(JSON.stringify(wireRequest) + '\n');
    while (output.trim().split('\n').length < 3 && child.exitCode === null && Date.now() < responseUntil) await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(JSON.parse(output.trim().split('\n')[2] || '{}'), first);
    if (splitCheck) {
      const content = 'valid stdio split-check change\n', task = first.result;
      write('selected.proof', content);
      const checkRequest = request('check.start', { session: task.session, candidate: candidateFor(content) },
        { taskId: task.task.taskId, expectedRevision: task.task.version });
      child.stdin.write(JSON.stringify(checkRequest) + '\n');
      const checkResponseUntil = Date.now() + 10000;
      while (output.trim().split('\n').length < 4 && child.exitCode === null && Date.now() < checkResponseUntil) await new Promise(resolve => setTimeout(resolve, 100));
      const response = JSON.parse(output.trim().split('\n')[3] || '{}');
      assert.equal(response.status, 'succeeded', JSON.stringify(response));
      const call = (operation, params, extra) => api.desktopOperation(enrollment, request(operation, params, extra));
      assert.equal((await waitForCheck(call, task, response.result.run_id)).status, 'passed');
      assert.ok(wroteEvidence(response.result.run_directory));
      assert.equal(readFileSync(join(project, 'selected.proof'), 'utf8'), content);
      console.log('Verified-generation stdio bound its launch profile to a real check');
    }
    const exit = once(child, 'exit'); child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGTERM'), 10000);
    try { assert.equal((await exit)[0], 0, stderr); } finally { clearTimeout(timer); }
    console.log('Verified-generation stdio handshake and graceful exit passed');
  });
  const deadline = Date.now() + 10000;
  while (registry.state().readers.length > 1 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(registry.state().readers.length, 1, JSON.stringify(registry.state()));
  writeFileSync(join(root, 'RESULT.json'), JSON.stringify({ status: 'passed', generation: staged.directory,
    cases: ['hook-rejection', 'selected-commit', 'unrelated-staging', 'no-project-runtime', 'verified-stdio', 'retained-reader-drain', 'authored-hook-preserved', 'hook-tampering-refused', 'active-generation-refused', 'linked-selected-commit', 'foreign-hook-refused', 'stdio-task-replay',
      ...(splitCheck ? ['linked-standalone-and-hook-check-sandbox', 'stdio-check-sandbox'] : [])] }, null, 2));
  const packageRoot = join(staged.directory, 'node_modules/@organta/project-governance');
  const entry = join(packageRoot, JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).bin['project-governance-desktop']);
  const sha = path => `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
  writeFileSync(join(root, 'CLIENT.json'), JSON.stringify({ executable: process.execPath, entry,
    args: [entry, staged.directory, project, enrollment.projectId, registryPath], cwd: project,
    projectId: enrollment.projectId, expectedWorktreeId: enrollment.worktreeId,
    nodeDigest: sha(process.execPath), entryDigest: sha(entry), artifactDigest: sha(archive),
    writableRoots: [project, join(root, 'state'), join(root, 'control')],
    protectedPaths: [packageRoot, join(root, 'hooks'), join(root, 'app-state')],
    environment: { PATH: process.env.PATH, HOME: process.env.HOME, XDG_STATE_HOME: join(root, 'state') },
  }, null, 2));
  console.log('Desktop installed component proof passed');
} catch (error) {
  writeFileSync(join(root, 'RESULT.json'), JSON.stringify({ status: 'failed', message: error.message }, null, 2));
  throw error;
} finally {
  if (child && child.exitCode === null) child.kill('SIGTERM');
  registry.release(parent.token, parent.owner); registry.close();
  if (previousState === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = previousState;
}
