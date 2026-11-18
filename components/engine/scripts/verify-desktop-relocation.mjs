/** Verify that a moved app renews its own generated Git hooks under the selected runtime. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function verifyDesktopHookRelocation({ root, generation, registryPath, consumer, api, splitProfile, desktopGitEnvironment }) {
  const fixture = join(root, 'relocation'); mkdirSync(fixture);
  const formerNode = join(fixture, 'former-node');
  copyFileSync(process.execPath, formerNode, constants.COPYFILE_FICLONE);
  try {
    const policy = process.platform === 'darwin' ? `sha256:${createHash('sha256').update(splitProfile).digest('hex')}` : undefined;
    const inputs = { fixture, formerNode, generation, registryPath, consumer, api, desktopGitEnvironment, policy, splitProfile };
    await verifyCheckout(inputs, false);
    if (policy) await verifyCheckout(inputs, true);
  } finally { rmSync(formerNode, { force: true }); }
  console.log('Relocated Node renewed managed hooks and preserved policy, Git state and authored-hook refusals');
}

async function verifyCheckout({ fixture, formerNode, generation, registryPath, consumer, api, desktopGitEnvironment, policy, splitProfile }, isolated) {
  const name = isolated ? 'isolated' : 'legacy', root = join(fixture, name), hooksRoot = join(fixture, `${name}-hooks`);
  const linkage = join(fixture, `${name}-linked`), hooks = join(hooksRoot, 'primary'), linkedHooks = join(hooksRoot, 'linked');
  const projectId = randomUUID(), env = desktopGitEnvironment({ XDG_STATE_HOME: process.env.XDG_STATE_HOME });
  const git = (cwd, ...args) => execFileSync('/usr/bin/git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(hooksRoot); git(fixture, 'init', '-qb', 'main', root);
  git(root, 'config', 'user.name', 'Relocation Fixture'); git(root, 'config', 'user.email', 'relocation@example.invalid');
  git(root, 'commit', '--allow-empty', '-qm', 'Create relocation fixture');
  if (isolated) git(root, 'config', 'extensions.worktreeConfig', 'true');
  git(root, 'worktree', 'add', '-qb', 'linked', linkage);
  const enroll = (checkout, destination) => [generation, registryPath, projectId, checkout, destination, ...(isolated ? [policy] : [])];
  const install = checkout => enroll(checkout, checkout === root ? hooks : linkedHooks);
  const former = checkout => JSON.parse(execFileSync(formerNode, ['--input-type=module', '-e',
    `const api = await import(process.argv[1]); console.log(JSON.stringify(await api.prepareDesktopProject(...process.argv.slice(2))))`,
    pathToFileURL(consumer).href, ...install(checkout)], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));

  const original = former(root), originalRegistration = readFileSync(join(original.hooksDirectory, 'registration.json'), 'utf8');
  assert.equal(former(linkage).hooksDirectory, hooks);
  assert.throws(() => api.inspectDesktopHooks(root), /desktop-hook-registration-mismatch/u);
  await assert.rejects(api.prepareDesktopProject(...enroll(root, join(fixture, 'foreign-hook-root'))), /desktop-hook-registration-mismatch/u);
  const extra = join(hooks, 'post-commit'); writeFileSync(extra, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  await assert.rejects(api.prepareDesktopProject(...install(root)), /desktop-unregistered-hook/u);
  assert.equal(git(root, 'config', '--get', 'core.hooksPath'), hooks);
  rmSync(extra);
  const preCommit = join(hooks, 'pre-commit'), originalHook = readFileSync(preCommit);
  writeFileSync(preCommit, '#!/bin/sh\nexit 0\n');
  try { await assert.rejects(api.prepareDesktopProject(...install(root)), /desktop-hook-content-changed/u); }
  finally { writeFileSync(preCommit, originalHook); }
  const interrupted = join(hooksRoot, '.hooks-interrupted'); mkdirSync(interrupted);
  writeFileSync(join(interrupted, 'registration.json'), '{');

  const previousTip = git(root, 'rev-parse', 'HEAD');
  renameSync(formerNode, `${formerNode}-moved`);
  try {
    await assert.rejects(api.prepareDesktopProject(...install(linkage)), /desktop-hook-primary-reenrollment-required/u);
    const relocated = await api.prepareDesktopProject(...install(root));
    if (isolated) {
      assert.equal(git(linkage, 'config', '--get', 'core.hooksPath'), hooks);
      const observeLinked = () => api.observeDesktopHookLauncher(projectId, linkage, registryPath, hooksRoot);
      assert.deepEqual(observeLinked(), { node: formerNode });
      assert.throws(() => api.inspectDesktopHooks(linkage, undefined, true), /desktop-hook-registration-mismatch/u);
      git(root, 'config', '--worktree', 'core.hooksPath', join(fixture, 'foreign-hook-root'));
      try { assert.throws(observeLinked, /desktop-hook-registration-mismatch/u); }
      finally { git(root, 'config', '--worktree', 'core.hooksPath', relocated.hooksDirectory); }
      assert.equal(git(linkage, 'config', '--get', 'core.hooksPath'), hooks);
      assert.equal(readFileSync(join(hooks, 'registration.json'), 'utf8'), originalRegistration);
    }
    await verifyRelocatedRegistration({ api, install, relocated, root, hooks, originalRegistration, git, previousTip,
      env, policy: isolated ? policy : undefined, splitProfile, linkage });
    assert.equal(readFileSync(join(interrupted, 'registration.json'), 'utf8'), '{');
    if (!isolated && policy) {
      renameSync(`${formerNode}-moved`, formerNode);
      try { await verifyRelocationReuse(api, install(root), former, root, relocated); }
      finally { renameSync(formerNode, `${formerNode}-moved`); }
      const tightened = await api.prepareDesktopProject(...enroll(root, hooks), policy);
      assert.notEqual(tightened.hooksDirectory, relocated.hooksDirectory);
      assert.equal(tightened.checkPolicyDigest, policy);
      assert.equal(api.inspectDesktopHooks(root).node, relocated.executable);
    }
  } finally { renameSync(`${formerNode}-moved`, formerNode); }
}

async function verifyRelocationReuse(api, input, former, root, relocated) {
  const back = former(root);
  assert.deepEqual(await api.prepareDesktopProject(...input), relocated);
  assert.deepEqual(former(root), back);
  assert.deepEqual(await api.prepareDesktopProject(...input), relocated);
}

async function verifyRelocatedRegistration({ api, install, relocated, root, hooks, originalRegistration, git, previousTip, env, policy, splitProfile, linkage }) {
  assert.notEqual(relocated.hooksDirectory, hooks);
  assert.equal(git(root, 'config', '--get', 'core.hooksPath'), relocated.hooksDirectory);
  assert.equal(readFileSync(join(hooks, 'registration.json'), 'utf8'), originalRegistration);
  assert.equal(api.inspectDesktopHooks(root).node, relocated.executable);
  assert.equal(relocated.checkPolicyDigest, policy);
  assert.deepEqual(await api.prepareDesktopProject(...install(root)), relocated);
  assert.equal(git(root, 'rev-parse', 'HEAD'), previousTip);
  const hookEnv = policy ? { ...env, PROJECT_GOVERNANCE_CHECK_SANDBOX: splitProfile } : env;
  const runHook = cwd => execFileSync('/usr/bin/git', ['hook', 'run', 'pre-commit'], { cwd, env: hookEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  runHook(root);
  const linked = await api.prepareDesktopProject(...install(linkage));
  assert.equal(linked.hooksDirectory, relocated.hooksDirectory);
  assert.equal(linked.checkPolicyDigest, policy);
  assert.equal(git(linkage, 'rev-parse', 'HEAD'), previousTip);
  runHook(linkage);
}
