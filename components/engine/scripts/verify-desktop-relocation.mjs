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
    await verifyCheckout({ fixture, formerNode, generation, registryPath, consumer, api, desktopGitEnvironment });
    if (process.platform === 'darwin') {
      const policy = `sha256:${createHash('sha256').update(splitProfile).digest('hex')}`;
      await verifyCheckout({ fixture, formerNode, generation, registryPath, consumer, api, desktopGitEnvironment, policy, splitProfile });
    }
  } finally { rmSync(formerNode, { force: true }); }
  console.log('Relocated Node renewed managed hooks and preserved policy, Git state and authored-hook refusals');
}

async function verifyCheckout({ fixture, formerNode, generation, registryPath, consumer, api, desktopGitEnvironment, policy, splitProfile }) {
  const name = policy ? 'isolated' : 'legacy', root = join(fixture, name), hooksRoot = join(fixture, `${name}-hooks`);
  const linkage = join(fixture, 'linked'), hooks = join(hooksRoot, 'primary'), linkedHooks = join(hooksRoot, 'linked');
  const projectId = randomUUID(), env = desktopGitEnvironment({ XDG_STATE_HOME: process.env.XDG_STATE_HOME });
  const git = (cwd, ...args) => execFileSync('/usr/bin/git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(hooksRoot); git(fixture, 'init', '-qb', 'main', root);
  git(root, 'config', 'user.name', 'Relocation Fixture'); git(root, 'config', 'user.email', 'relocation@example.invalid');
  git(root, 'commit', '--allow-empty', '-qm', 'Create relocation fixture');
  if (policy) { git(root, 'config', 'extensions.worktreeConfig', 'true'); git(root, 'worktree', 'add', '-qb', 'linked', linkage); }
  const enroll = (checkout, destination) => [generation, registryPath, projectId, checkout, destination, ...(policy ? [policy] : [])];
  const install = checkout => enroll(checkout, checkout === root ? hooks : linkedHooks);
  const former = checkout => JSON.parse(execFileSync(formerNode, ['--input-type=module', '-e',
    `const api = await import(process.argv[1]); console.log(JSON.stringify(await api.prepareDesktopProject(...process.argv.slice(2))))`,
    pathToFileURL(consumer).href, ...install(checkout)], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));

  const original = former(root), originalRegistration = readFileSync(join(original.hooksDirectory, 'registration.json'), 'utf8');
  if (policy) assert.equal(former(linkage).hooksDirectory, hooks);
  const extra = join(hooks, 'post-commit'); writeFileSync(extra, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  await assert.rejects(api.prepareDesktopProject(...install(root)), /desktop-unregistered-hook/u);
  assert.equal(git(root, 'config', '--get', 'core.hooksPath'), hooks);
  rmSync(extra);

  const previousTip = git(root, 'rev-parse', 'HEAD');
  renameSync(formerNode, `${formerNode}-moved`);
  let relocated;
  try { relocated = await api.prepareDesktopProject(...install(root)); }
  finally { renameSync(`${formerNode}-moved`, formerNode); }
  assert.notEqual(relocated.hooksDirectory, hooks);
  assert.equal(git(root, 'config', '--get', 'core.hooksPath'), relocated.hooksDirectory);
  assert.equal(readFileSync(join(original.hooksDirectory, 'registration.json'), 'utf8'), originalRegistration);
  assert.equal(api.inspectDesktopHooks(root).node, relocated.executable);
  assert.equal(relocated.checkPolicyDigest, policy);
  assert.deepEqual(await api.prepareDesktopProject(...install(root)), relocated);
  assert.equal(git(root, 'rev-parse', 'HEAD'), previousTip);
  if (policy) {
    const linked = await api.prepareDesktopProject(...install(linkage));
    assert.equal(linked.hooksDirectory, relocated.hooksDirectory);
    assert.equal(linked.checkPolicyDigest, policy);
    assert.equal(git(linkage, 'rev-parse', 'HEAD'), previousTip);
    const runHook = execFileSync('/usr/bin/git', ['hook', 'run', 'pre-commit'], { cwd: linkage,
      env: { ...env, PROJECT_GOVERNANCE_CHECK_SANDBOX: splitProfile }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.equal(typeof runHook, 'string');
  }
}
