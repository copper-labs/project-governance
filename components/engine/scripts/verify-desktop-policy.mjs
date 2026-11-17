import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

async function verifyUntrustedPreviousOwners({ root, main, worktree, generation, registryPath, api, legacyLinked, runGit }) {
  const registered = join(legacyLinked.hooksDirectory, 'registration.json');
  const original = readFileSync(registered, 'utf8');
  const legacy = JSON.parse(original), { runtime, enrollment } = legacy;
  const sibling = join(root, 'strict-sibling');
  runGit(main, ['worktree', 'add', '--quiet', '--detach', '--', sibling]);
  runGit(sibling, ['config', '--worktree', 'core.hooksPath', legacyLinked.hooksDirectory]);
  const cases = [
    ['newer revision', { runtime: { ...runtime, revision: runtime.revision + 1 } }],
    ['foreign registry', { runtime: { ...runtime, registry: join(root, 'another-registry') } }],
    ['foreign project', { enrollment: { ...enrollment, projectId: 'foreign-project' } }],
    ['changed runtime', { runtime: { ...runtime, lockDigest: `sha256:${'b'.repeat(64)}` } }],
    ['different profile', { checkPolicyDigest: `sha256:${'c'.repeat(64)}` }],
    ['sibling owner', { enrollment: api.enrollDesktopProject(legacyLinked.projectId, sibling), runtime: { ...runtime, root: sibling } }],
  ];
  try {
    for (const [label, variation] of cases) {
      writeFileSync(registered, JSON.stringify({ ...legacy, ...variation }));
      await assert.rejects(api.prepareDesktopProject(generation, registryPath, legacyLinked.projectId, worktree, join(root, 'unused-hooks')),
        /desktop-check-policy-(required|registration-changed)/, label);
      assert.equal(runGit(worktree, ['config', '--worktree', '--get', 'core.hooksPath']), legacyLinked.hooksDirectory, label);
    }
  } finally {
    writeFileSync(registered, original);
    runGit(main, ['worktree', 'remove', '--', sibling]);
  }
}

async function verifyWorktreeCreation({ root, main, generation, registryPath, api, profileDigest, runGit }) {
  const operation = randomUUID(), allocation = join(root, operation), destination = join(allocation, 'checkout');
  mkdirSync(allocation);
  const base = runGit(main, ['rev-parse', 'HEAD']);
  const create = (commit, policy) => api.createDesktopWorktree(generation, registryPath, 'required-main', main, destination, operation, commit, policy);
  const original = readFileSync(join(main, 'selected.proof'), 'utf8');
  await assert.rejects(create(base, `sha256:${'0'.repeat(64)}`), /desktop-check-policy-required/);
  await assert.rejects(create('0'.repeat(base.length), profileDigest), /desktop-worktree-base-changed/);
  assert.equal(existsSync(destination), false);
  await create(base, profileDigest);
  assert.equal(runGit(destination, ['symbolic-ref', 'HEAD']), `refs/heads/ply/${operation}`);
  assert.equal(runGit(destination, ['rev-parse', 'HEAD']), base);
  assert.equal(runGit(destination, ['status', '--porcelain']), '');
  assert.equal(readFileSync(join(main, 'selected.proof'), 'utf8'), original);
  const enrolled = await api.prepareDesktopProject(generation, registryPath, 'required-main', destination, join(allocation, 'hooks'));
  assert.equal(enrolled.checkPolicyDigest, profileDigest);
  const target = { root: main, ref: runGit(main, ['symbolic-ref', 'HEAD']), commit: base };
  const origin = { root: destination, ref: `refs/heads/ply/${operation}`, commit: base };
  const preview = policy => api.previewDesktopIntegration(generation, registryPath, 'required-main', target, origin, policy);
  assert.throws(() => preview(`sha256:${'0'.repeat(64)}`), /desktop-check-policy-required/);
  assert.throws(() => preview(profileDigest), /desktop-integration-target-dirty/);
  assert.equal(readFileSync(join(main, 'selected.proof'), 'utf8'), original);
  runGit(main, ['restore', '--', 'selected.proof']);
  assert.equal(preview(profileDigest).disposition, 'already-integrated');
  await create(base, profileDigest);
  runGit(main, ['worktree', 'lock', '--reason', 'initializing', '--', destination]);
  await assert.rejects(create(base, profileDigest), /desktop-worktree-not-ready/);
  runGit(main, ['worktree', 'unlock', '--', destination]);
  writeFileSync(join(destination, 'selected.proof'), 'A checkout edit must survive refusal\n');
  await assert.rejects(create(base, profileDigest), /desktop-worktree-not-ready/);
  assert.throws(() => preview(profileDigest), /desktop-integration-source-dirty/);
  assert.equal(readFileSync(join(destination, 'selected.proof'), 'utf8'), 'A checkout edit must survive refusal\n');
  runGit(destination, ['restore', '--', 'selected.proof']);
  runGit(main, ['worktree', 'remove', '--', destination]);
  // Model an interrupted checkout that retained the branch but left no working directory.
  await create(base, profileDigest);
  assert.equal(runGit(destination, ['symbolic-ref', 'HEAD']), `refs/heads/ply/${operation}`);
  runGit(main, ['worktree', 'remove', '--', destination]);
  await assert.rejects(create('0'.repeat(base.length), profileDigest), /desktop-worktree-reserved-branch-changed/);
  assert.equal(runGit(main, ['rev-parse', `refs/heads/ply/${operation}`]), base);
}

async function enrollRequiredPolicy({
  root, project, main, worktree, hooks, generation, registryPath, api, profileDigest, splitProfile, runGit, entryEnvironment,
}) {
  // Copy the synthetic repository before applying the no-transport policy to managed Git.
  runGit(project, ['clone', '--quiet', '--no-local', '--', project, main], { ...entryEnvironment, GIT_ALLOW_PROTOCOL: 'file' });
  runGit(main, ['config', 'user.name', 'Desktop Fixture']);
  runGit(main, ['config', 'user.email', 'desktop@example.invalid']);
  runGit(main, ['config', 'extensions.worktreeConfig', 'true']);
  const globalConfig = join(root, 'global-hooks-config'), originalGlobal = process.env.GIT_CONFIG_GLOBAL;
  writeFileSync(globalConfig, '[core]\n\thooksPath = /authored-hooks\n');
  process.env.GIT_CONFIG_GLOBAL = globalConfig;
  try {
    await assert.rejects(api.prepareDesktopProject(generation, registryPath, 'required-main', main, hooks, profileDigest), /desktop-authored-hooks-require-reconciliation/);
    assert.equal(runGit(main, ['config', '--default', 'none', '--get', 'core.hooksPath']), 'none');
  } finally {
    if (originalGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = originalGlobal;
  }
  const legacy = await api.prepareDesktopProject(generation, registryPath, 'required-main', main, hooks);
  runGit(main, ['worktree', 'add', '-qb', 'strict-linked', worktree]);
  if (runGit(worktree, ['config', '--default', 'none', '--get', 'core.hooksPath']) === legacy.hooksDirectory)
    runGit(worktree, ['config', '--worktree', '--unset', 'core.hooksPath']);
  const legacyLinked = await api.prepareDesktopProject(generation, registryPath, 'required-linked', worktree, join(root, 'legacy-linked-hooks'));
  assert.notEqual(legacyLinked.hooksDirectory, legacy.hooksDirectory);
  runGit(main, ['config', 'core.fsmonitor', '/unexpected-monitor']);
  try {
    await assert.rejects(api.prepareDesktopProject(generation, registryPath, 'required-main', main, hooks, profileDigest), /desktop-git-configuration-refused/);
    assert.equal(runGit(main, ['config', '--get', 'core.hooksPath']), legacy.hooksDirectory);
    assert.equal(existsSync(join(main, '.git/harness/desktop-check-policy.json')), false);
  } finally { runGit(main, ['config', '--unset', 'core.fsmonitor']); }
  const configured = await api.prepareDesktopProject(generation, registryPath, 'required-main', main, hooks, profileDigest);
  assert.notEqual(configured.hooksDirectory, legacy.hooksDirectory);
  assert.equal(configured.checkPolicyDigest, profileDigest);
  // Simulate interruption after publishing the repository policy but before changing the pointer.
  runGit(main, ['config', '--worktree', 'core.hooksPath', legacy.hooksDirectory]);
  const mainBeforeRetry = runGit(main, ['rev-parse', 'HEAD']);
  writeFileSync(join(main, 'selected.proof'), 'valid legacy main hook must now refuse\n');
  assert.throws(() => runGit(main, ['commit', '--only', '-qm', 'Legacy main hook must refuse', '--', 'selected.proof']),
    error => /requires a managed desktop commit/u.test(String(error.stderr)));
  assert.equal(runGit(main, ['rev-parse', 'HEAD']), mainBeforeRetry);
  const repaired = await api.prepareDesktopProject(generation, registryPath, 'required-main', main, hooks, profileDigest);
  assert.equal(repaired.hooksDirectory, configured.hooksDirectory);
  const inherited = await api.prepareDesktopProject(generation, registryPath, 'required-main', main, hooks);
  assert.equal(inherited.checkPolicyDigest, profileDigest);
  await verifyWorktreeCreation({ root, main, generation, registryPath, api, profileDigest, runGit });
  const treeBeforeAdoption = runGit(worktree, ['rev-parse', 'HEAD']);
  writeFileSync(join(worktree, 'selected.proof'), 'valid old hook must now refuse\n');
  assert.throws(() => runGit(worktree, ['commit', '--only', '-qm', 'Old hook must not bypass policy', '--', 'selected.proof']),
    error => /requires a managed desktop commit/u.test(String(error.stderr)));
  assert.equal(runGit(worktree, ['rev-parse', 'HEAD']), treeBeforeAdoption);
  await verifyUntrustedPreviousOwners({ root, main, worktree, generation, registryPath, api, legacyLinked, runGit });
  const prepared = await api.prepareDesktopProject(generation, registryPath, 'required-linked', worktree, join(root, 'unused-hooks'));
  assert.equal(prepared.hooksDirectory, configured.hooksDirectory);
  assert.equal(prepared.checkPolicyDigest, profileDigest);
  const args = [prepared.entry, prepared.generation, worktree, prepared.projectId, prepared.registry, profileDigest];
  assert.throws(() => execFileSync(prepared.executable, args, {
    env: entryEnvironment, cwd: worktree, input: '', stdio: 'pipe', timeout: 15000,
  }), error => error.status === 1 && error.stdout.length === 0);
  const hello = execFileSync(prepared.executable, args, {
    env: { ...entryEnvironment, PROJECT_GOVERNANCE_CHECK_SANDBOX: splitProfile },
    cwd: worktree, input: '', encoding: 'utf8', stdio: 'pipe', timeout: 15000,
  });
  assert.equal(JSON.parse(hello.trim()).checkPolicyDigest, profileDigest);
  await assert.rejects(api.prepareDesktopProject(generation, registryPath, 'required-linked', worktree, join(root, 'unused-hooks'),
    `sha256:${'0'.repeat(64)}`), /check-policy-registration-changed/);
  return { configured, prepared, legacyLinked, args };
}

async function verifyManagedExecution({
  root, main, worktree, configured, prepared, legacyLinked, args, entryEnvironment, consumer, api, parent,
  desktopGitEnvironment, splitProfile, profileDigest, runGit, candidateFor, withIsolatedChecks, waitForCheck, waitForCommit,
}) {
  const original = runGit(main, ['rev-parse', 'HEAD']);
  const content = 'valid required split-check change\n';
  writeFileSync(join(worktree, 'selected.proof'), content);
  const commit = ['commit', '--only', '-qm', 'Policy proof', '--', 'selected.proof'];
  for (const env of [desktopGitEnvironment({}), { ...desktopGitEnvironment({}), PROJECT_GOVERNANCE_CHECK_SANDBOX: splitProfile + '\n' }]) {
    assert.throws(() => runGit(worktree, commit, env), error => /requires a managed desktop commit/u.test(String(error.stderr)));
    assert.equal(runGit(worktree, ['rev-parse', 'HEAD']), original);
  }
  execFileSync(join(configured.hooksDirectory, 'pre-push'), ['origin', main], {
    cwd: worktree, input: `refs/heads/strict-linked ${original} refs/heads/strict-linked ${original}\n`,
    stdio: 'pipe', env: { ...desktopGitEnvironment({}), XDG_STATE_HOME: process.env.XDG_STATE_HOME }, timeout: 15000,
  });
  const bound = api.enrollDesktopProject(prepared.projectId, worktree);
  const call = (operation, params, extra = {}) => api.desktopOperation(bound, {
    protocol: 1, requestId: randomUUID(), projectId: bound.projectId, worktreeId: bound.worktreeId, operation, params, ...extra,
  });
  const { result: task } = await call('task.start', { outcome: 'Verify required policy', scope: ['selected.proof'], acceptance: [], constraints: [] });
  const ref = { taskId: task.task.taskId, expectedRevision: task.task.version };
  const params = { session: task.session, candidate: candidateFor(content) };
  const commitParams = { ...params, message: 'Commit with the registered checker policy\n\nThe shared hook checks the selected linked worktree before Git advances.\n' };
  runGit(worktree, ['config', '--worktree', 'core.hooksPath', legacyLinked.hooksDirectory]);
  try {
    const stale = await api.withDesktopRuntime(worktree, parent, () => call('check.start', params, ref));
    assert.deepEqual(stale.error, { code: 'desktop-check-policy-required' });
    const isolated = await withIsolatedChecks(worktree, () => call('check.start', params, ref));
    assert.deepEqual(isolated.error, { code: 'desktop-check-policy-required' });
    assert.throws(() => runGit(worktree, commit), error => /requires a managed desktop commit/u.test(String(error.stderr)));
    assert.equal(runGit(worktree, ['rev-parse', 'HEAD']), original);
  } finally { runGit(worktree, ['config', '--worktree', 'core.hooksPath', configured.hooksDirectory]); }
  const refused = await api.withDesktopRuntime(worktree, parent, () => call('commit.start', commitParams, ref));
  assert.deepEqual(refused.error, { code: 'desktop-check-policy-required' });
  const checkRequest = { protocol: 1, requestId: randomUUID(), projectId: bound.projectId, worktreeId: bound.worktreeId,
    operation: 'check.start', params, ...ref };
  const direct = JSON.parse(execFileSync(prepared.executable, ['--input-type=module', '-e', `
    import { desktopOperation } from ${JSON.stringify(pathToFileURL(consumer).href)};
    console.log(JSON.stringify(await desktopOperation(${JSON.stringify(bound)}, ${JSON.stringify(checkRequest)})));
  `], { cwd: worktree, env: entryEnvironment, encoding: 'utf8', stdio: 'pipe', timeout: 15000 }));
  assert.deepEqual(direct.error, { code: 'desktop-check-policy-required' });
  const blocked = execFileSync(prepared.executable, args.slice(0, -1), {
    env: entryEnvironment, cwd: worktree, encoding: 'utf8', stdio: 'pipe', timeout: 15000,
    input: JSON.stringify({ ...checkRequest, requestId: randomUUID() }) + '\n',
  }).trim().split('\n').map(JSON.parse);
  assert.deepEqual(blocked[1].error, { code: 'desktop-check-policy-required' });
  await withIsolatedChecks(worktree, async () => {
    const { result: check } = await call('check.start', params, ref);
    const checked = await waitForCheck(call, task, check.run_id);
    assert.equal(checked.status, 'passed');
    assert.equal(checked.check_policy_digest, profileDigest);
    const { result: started } = await call('commit.start', commitParams, ref);
    const committed = await waitForCommit(call, task, started.request_id);
    assert.equal(committed.result?.status, 'committed', JSON.stringify(committed));
    assert.equal(runGit(main, ['rev-parse', 'HEAD']), original);
    assert.notEqual(runGit(worktree, ['rev-parse', 'HEAD']), original);
  });
  const runsRoot = join(root, 'state/project-governance/check-runs');
  const hookEvidence = readdirSync(runsRoot).some(run => {
    const receipt = join(runsRoot, run, 'result.json');
    if (!existsSync(receipt)) return false;
    const result = JSON.parse(readFileSync(receipt, 'utf8'));
    const original = JSON.parse(readFileSync(join(runsRoot, run, 'run.json'), 'utf8'));
    return original.root === bound.context.worktree && original.trigger === 'hook' &&
      result.plan?.stage === 'pre-commit' && result.check_policy_digest === profileDigest;
  });
  assert.ok(hookEvidence, 'Expected evidence bound to the registered policy');
}

// Exercise registered policy tightening and prepare both clients from the installed package.
export async function verifyRequiredPolicy({
  root, project, splitProfile, generation, registryPath, consumer, api, parent,
  desktopGitEnvironment, withIsolatedChecks, candidateFor, waitForCheck, waitForCommit,
}) {
  const main = join(root, 'required-policy'), worktree = join(root, 'required-linked'), hooks = join(root, 'required-hooks');
  const profileDigest = `sha256:${createHash('sha256').update(splitProfile).digest('hex')}`;
  const runGit = (cwd, args, env = desktopGitEnvironment({})) => execFileSync('/usr/bin/git', ['-C', cwd, ...args], {
    env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const entryEnvironment = { ...desktopGitEnvironment({}), XDG_STATE_HOME: process.env.XDG_STATE_HOME };
  const { configured, prepared, legacyLinked, args } = await enrollRequiredPolicy({
    root, project, main, worktree, hooks, generation, registryPath, api, profileDigest, splitProfile, runGit, entryEnvironment,
  });
  await verifyManagedExecution({
    root, main, worktree, configured, prepared, legacyLinked, args, entryEnvironment, consumer, api, parent,
    desktopGitEnvironment, splitProfile, profileDigest, runGit, candidateFor, withIsolatedChecks, waitForCheck, waitForCommit,
  });
  writeFileSync(join(root, 'POLICY-CLIENTS.json'), JSON.stringify([configured, prepared].map(selected => ({
    executable: selected.executable, nodeDigest: selected.nodeDigest, entry: selected.entry, entryDigest: selected.entryDigest,
    args: [selected.entry, selected.generation, selected.workspace, selected.projectId, selected.registry],
    cwd: selected.workspace, projectId: selected.projectId, expectedWorktreeId: selected.worktreeId, artifactDigest: selected.artifactDigest,
    repository: selected.repository, checkPolicy: { profile: splitProfile, digest: profileDigest },
    writableRoots: [], protectedPaths: [join(root, 'app-state')],
    environment: { PATH: '/usr/bin:/bin', XDG_STATE_HOME: join(root, 'state') },
  })), null, 2));
  console.log('Required check policy blocked missing and changed launches, then passed a linked governed commit');
}
