/** Run native Git hooks and recover the original candidate result through the installed desktop API. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest } from '../src/core.ts';

function repository(root, desktopGitEnvironment) {
  const target = join(root, 'target');
  const git = (cwd, ...args) => execFileSync('/usr/bin/git', args, {
    cwd, env: desktopGitEnvironment({}), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const tip = cwd => ({ root: cwd, ref: git(cwd, 'symbolic-ref', 'HEAD'), commit: git(cwd, 'rev-parse', 'HEAD') });
  const record = (cwd, message) => {
    git(cwd, 'add', '--all'); git(cwd, 'commit', '-qm', message);
    return tip(cwd);
  };
  const write = (cwd, path, content) => writeFileSync(join(cwd, path), content);
  git(root, 'init', '-qb', 'main', target);
  git(target, 'config', 'user.name', 'Integration Fixture');
  git(target, 'config', 'user.email', 'fixture@example.invalid');
  mkdirSync(join(target, 'config/validation/packs'), { recursive: true });
  write(target, 'config/validation/packs/integration-fixture.yaml', JSON.stringify({
    id: 'integration-fixture', enforcement: 'blocking', stages: ['pre-commit'], path_globs: ['feature.txt', 'local-cache.bin'], change_packet_contract: 1,
    commands: [{ run: [process.execPath, '-e', `const fs = require('node:fs');
      const packet = JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET));
      const row = packet.records.find(entry => entry.path === 'feature.txt');
      const strict = fs.readFileSync('contract.txt', 'utf8') === 'strict';
      const feature = fs.readFileSync(row.after_path, 'utf8'), failed = strict && feature === 'legacy';
      const findings = failed ? [{rule_id:'fixture.compatibility',severity:'blocking',path:'feature.txt',message:'Strict contract cannot load legacy feature'}] : [];
      if (feature === 'verbose') for (let n = 0; n < 250; n++) findings.push({rule_id:'fixture.verbose',severity:'advisory',path:'feature.txt',message:n + ' ' + 'verbose check output '.repeat(185)});
      console.log(JSON.stringify({status:failed?'failed':'passed',findings,evidence:{subject_digest:packet.subject_digest,evaluated_paths:packet.records.map(entry=>entry.path)}}));`]}],
  }));
  write(target, 'contract.txt', 'compatible');
  write(target, '.gitignore', 'local-cache.bin\nscratch-fixture.bin\n');
  record(target, 'Create base project policy');
  const branch = (name, start, version) => {
    const checkout = join(root, name);
    git(target, 'worktree', 'add', '-qb', name, checkout, start.commit);
    write(checkout, 'feature.txt', version);
    if (version === 'verbose' || version === 'modern') {
      write(checkout, 'local-cache.bin', 'tracked by the candidate');
      git(checkout, 'add', '-f', '--', 'local-cache.bin');
    }
    return record(checkout, `Add the ${version} feature`);
  };
  const base = tip(target), bad = branch('legacy-feature', base, 'legacy'), good = branch('modern-feature', base, 'modern');
  write(target, 'contract.txt', 'strict');
  const destination = record(target, 'Tighten the runtime contract');
  return { target: destination, bad, good, linearBad: branch('linear-legacy-feature', destination, 'legacy'),
    linear: branch('linear-feature', destination, 'verbose'), git, tip, write };
}

async function waitCandidate(observe) {
  const deadline = Date.now() + 60_000;
  do {
    const result = await observe();
    if (result.state !== 'pending') return result;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error('Integration candidate did not finish');
}

export async function verifyIntegrationCandidates({ root, generation, registryPath, api, splitProfile, desktopGitEnvironment }) {
  const scratch = join(root, 'integration'); mkdirSync(scratch);
  const evidenceRoot = join(scratch, 'integration-evidence');
  mkdirSync(evidenceRoot, { recursive: true, mode: 0o700 });
  const repo = repository(scratch, desktopGitEnvironment), project = randomUUID();
  const policy = { profile: splitProfile, digest: `sha256:${createHash('sha256').update(splitProfile).digest('hex')}` };
  await api.prepareDesktopProject(generation, registryPath, project, repo.target.root, join(scratch, 'hooks'), policy.digest);
  for (const source of [repo.bad, repo.good, repo.linearBad, repo.linear])
    await api.prepareDesktopProject(generation, registryPath, project, source.root, join(scratch, 'unused-hooks'));
  const verified = new Map();
  for (const [source, disposition, expected] of [[repo.bad, 'merge', 'failed'], [repo.good, 'merge', 'verified'],
    [repo.linearBad, 'fast-forward', 'failed'], [repo.linear, 'fast-forward', 'verified']]) {
    const plan = api.previewDesktopIntegration(generation, registryPath, project, repo.target, source, policy.digest);
    assert.equal(plan.disposition, disposition);
    const operation = randomUUID(), allocation = join(scratch, operation), checkout = join(allocation, 'checkout');
    mkdirSync(allocation, { mode: 0o700 });
    const request = { operation, allocation, target: repo.target, source, disposition, tree: plan.tree, policy, evidenceRoot };
    const start = (input = request) => api.startDesktopIntegrationCandidate(generation, registryPath, project, input);
    const { requestDigest } = start();
    const reference = { projectId: project, allocation, requestDigest };
    const observe = (owner = project) => api.observeDesktopIntegrationCandidate(owner, allocation, requestDigest);
    assert.deepEqual(start(), { requestDigest });
    assert.throws(() => start({ ...request, tree: '0'.repeat(plan.tree.length) }), /identity conflict/u);
    await assert.rejects(observe('foreign-project'), /desktop-integration-request-mismatch/u);
    const result = await waitCandidate(observe);
    assert.equal(result.state, expected, JSON.stringify(result));
    assert.deepEqual(start(), { requestDigest });
    assert.deepEqual(await observe(), result);
    assert.equal(existsSync(checkout), true);
    assert.deepEqual(repo.tip(repo.target.root), repo.target);
    assert.deepEqual(repo.tip(source.root), source);
    for (const tip of [repo.target, source]) assert.equal(repo.git(tip.root, 'status', '--short'), '');
    if (expected === 'failed') {
      assert.match(result.output, /fixture.compatibility/u);
      assert.equal(repo.git(checkout, 'rev-parse', 'HEAD'), repo.target.commit);
      assert.equal(repo.git(checkout, 'status', '--short'), '');
      assert.throws(() => api.startDesktopIntegrationApply(reference), /candidate-unverified/u);
      assert.equal(existsSync(join(allocation, 'apply')), false);
      continue;
    }
    assert.equal(result.tree, plan.tree);
    if (disposition === 'fast-forward') {
      assert.equal(result.commit, source.commit);
      assert.equal(repo.git(checkout, 'status', '--short'), '');
      assert.equal(repo.git(checkout, 'rev-parse', 'HEAD'), repo.target.commit);
      const logged = statSync(join(allocation, 'command', 'stderr.log')).size;
      assert.equal(logged, 192 * 1024, 'The successful hook produced more output than the diagnostic tail retains');
    }
    else assert.equal(repo.git(checkout, 'show', '-s', '--format=%P', result.commit), `${repo.target.commit} ${source.commit}`);
    repo.write(checkout, 'feature.txt', 'changed after check');
    await assert.rejects(observe(), /candidate-dirty|Command failed/u);
    if (disposition === 'fast-forward') rmSync(join(checkout, 'feature.txt'));
    else repo.git(checkout, 'restore', '--', 'feature.txt');
    verified.set(disposition, { reference, result });
  }
  const relocated = join(scratch, 'relocated-runtime');
  cpSync(join(generation, 'node_modules'), join(relocated, 'node_modules'), { recursive: true });
  const consumer = join(relocated, 'consumer.mjs');
  writeFileSync(consumer, "export * from '@organta/project-governance/desktop/v1';\n");
  const observer = await import(pathToFileURL(consumer).href);
  await verifyInstalledApply(api, observer, repo, verified);
  const linear = verified.get('fast-forward');
  const linearApply = api.startDesktopIntegrationApply(linear.reference);
  assert.equal(repo.tip(repo.target.root).commit, repo.target.commit);
  await assert.rejects(api.prepareDesktopIntegrationRetirement(linear.reference, linearApply.requestDigest), /retirement-unintegrated/u);
  repo.git(repo.target.root, 'reset', '--hard', linear.result.commit);
  await verifyCandidateRetirement({ api, repo, reference: linear.reference, apply: linearApply, candidate: linear.result,
    source: repo.linear, target: repo.target, evidenceRoot, checkoutCommit: repo.target.commit });
  repo.git(repo.target.root, 'reset', '--hard', repo.target.commit);
  await verifyMergeApply({ api, generation, registryPath, project, scratch, repo, policy, evidenceRoot });
  const reservation = randomUUID(), partial = join(scratch, reservation);
  mkdirSync(join(partial, 'command'), { recursive: true });
  const proposed = { operation: reservation, allocation: partial, target: repo.target, source: repo.linear, disposition: 'fast-forward',
    tree: repo.git(repo.linear.root, 'rev-parse', 'HEAD^{tree}'), policy, evidenceRoot };
  const alias = join(scratch, 'evidence-alias'); symlinkSync(repo.target.root, alias);
  assert.throws(() => api.startDesktopIntegrationCandidate(generation, registryPath, project, { ...proposed, evidenceRoot: alias }), /allocation-invalid/u);
  assert.throws(() => api.startDesktopIntegrationCandidate(generation, registryPath, project, proposed), /submission-unresolved/u);
  await assert.rejects(api.observeDesktopIntegrationCandidate(project, partial, 'unavailable'), /submission-unresolved/u);
  console.log('Integration candidates passed native check, refusal, exact result replay and stale readback proof');
}

async function verifyInstalledApply(api, observer, repo, verified) {
  const linear = verified.get('fast-forward'), merge = verified.get('merge');
  const prepare = ({ reference }) => api.startDesktopIntegrationApply(reference);
  const observe = ({ reference }, { requestDigest }) => api.observeDesktopIntegrationApply(reference, requestDigest);
  const applied = prepare(linear);
  assert.deepEqual(prepare(linear), applied);
  await assert.rejects(api.observeDesktopIntegrationApply(linear.reference, 'foreign-digest'), /request-mismatch/u);
  assert.deepEqual(await waitCandidate(() => observe(linear, applied)), { state: 'applied', commit: linear.result.commit, tree: linear.result.tree });
  assert.deepEqual(prepare(linear), applied);
  assert.equal(repo.git(repo.target.root, 'rev-parse', 'HEAD'), linear.result.commit);
  assert.equal(repo.git(repo.target.root, 'status', '--short'), '');
  assert.deepEqual(observer.startDesktopIntegrationApply(linear.reference), applied);
  assert.deepEqual(await observer.observeDesktopIntegrationCandidate(linear.reference.projectId, linear.reference.allocation, linear.reference.requestDigest), linear.result);
  assert.deepEqual(await observer.observeDesktopIntegrationApply(linear.reference, applied.requestDigest),
    { state: 'applied', commit: linear.result.commit, tree: linear.result.tree });
  const receiptPath = join(linear.reference.allocation, 'apply', 'result.json'), receipt = readFileSync(receiptPath, 'utf8');
  const laterFile = join(repo.target.root, 'operator-added.txt');
  try {
    // Model a post-commit readback failure with real native ref evidence and confirmed process cleanup.
    writeFileSync(receiptPath, JSON.stringify({ ...JSON.parse(receipt), state: 'failed', exitCode: 1 }));
    writeFileSync(laterFile, 'preserve this later untracked file\n');
    assert.deepEqual(await observe(linear, applied), { state: 'applied', commit: linear.result.commit, tree: linear.result.tree });
    assert.equal(readFileSync(laterFile, 'utf8'), 'preserve this later untracked file\n');
  } finally { writeFileSync(receiptPath, receipt); rmSync(laterFile, { force: true }); }
  const stale = prepare(merge);
  const refusal = await waitCandidate(() => observe(merge, stale));
  assert.equal(refusal.state, 'refused');
  assert.match(refusal.output, /target-changed/u);
  await assert.rejects(api.prepareDesktopIntegrationRetirement(merge.reference, stale.requestDigest), /apply-unconfirmed/u);
  assert.equal(existsSync(join(merge.reference.allocation, 'apply', 'mutation.json')), false);
  assert.equal(repo.git(repo.target.root, 'rev-parse', 'HEAD'), linear.result.commit);
  assert.deepEqual(repo.tip(repo.linear.root), repo.linear);
  // A reset can restore the old tip after a write landed. The native reflog still records the operation.
  repo.git(repo.target.root, 'reset', '--hard', repo.target.commit);
  writeFileSync(receiptPath, JSON.stringify({ ...JSON.parse(receipt), state: 'failed', exitCode: 1 }));
  try {
    assert.equal((await observe(linear, applied)).state, 'unknown');
    await assert.rejects(api.prepareDesktopIntegrationRetirement(linear.reference, applied.requestDigest), /apply-unconfirmed/u);
  } finally { writeFileSync(receiptPath, receipt); }

  // Inject a lost write result and optional residue into the distinct refused operation, which never moved the ref.
  const mutationPath = join(merge.reference.allocation, 'apply', 'mutation.json');
  const target = api.enrollDesktopProject(merge.reference.projectId, repo.target.root);
  writeFileSync(mutationPath, JSON.stringify({ operation: merge.reference.allocation.split('/').at(-1),
    candidateRequest: merge.reference.requestDigest, commit: merge.result.commit, tree: merge.result.tree,
    targetIdentity: target.filesystemIdentity, targetWorktreeId: target.worktreeId }));
  try {
    assert.equal((await observe(merge, stale)).state, 'refused');
    repo.write(repo.target.root, 'local-cache.bin', 'ignored residue');
    assert.equal(repo.git(repo.target.root, 'status', '--short'), '');
    assert.equal((await observe(merge, stale)).state, 'unknown');
    assert.equal(readFileSync(join(repo.target.root, 'local-cache.bin'), 'utf8'), 'ignored residue');
  } finally { rmSync(mutationPath); rmSync(join(repo.target.root, 'local-cache.bin'), { force: true }); }
  console.log('Applied the fast-forward once, replayed it from a relocated runtime, refused a stale target and preserved ambiguous ignored residue');
}

async function verifyMergeApply({ api, generation, registryPath, project, scratch, repo, policy, evidenceRoot }) {
  const operation = randomUUID(), allocation = join(scratch, operation), source = repo.good, target = repo.target;
  mkdirSync(allocation, { mode: 0o700 });
  const plan = api.previewDesktopIntegration(generation, registryPath, project, target, source, policy.digest);
  const { requestDigest } = api.startDesktopIntegrationCandidate(generation, registryPath, project,
    { operation, allocation, target, source, disposition: plan.disposition, tree: plan.tree, policy, evidenceRoot });
  const reference = { projectId: project, allocation, requestDigest };
  const candidate = await waitCandidate(() => api.observeDesktopIntegrationCandidate(project, allocation, requestDigest));
  assert.equal(candidate.state, 'verified');
  const apply = api.startDesktopIntegrationApply(reference);
  assert.deepEqual(await waitCandidate(() => api.observeDesktopIntegrationApply(reference, apply.requestDigest)),
    { state: 'applied', commit: candidate.commit, tree: candidate.tree });
  assert.equal(repo.git(target.root, 'show', '-s', '--format=%H%n%T%n%P', 'HEAD'),
    `${candidate.commit}\n${candidate.tree}\n${target.commit} ${source.commit}`);
  assert.equal(repo.git(target.root, 'status', '--short'), '');
  assert.deepEqual(repo.tip(source.root), source);

  await verifyCandidateRetirement({ api, repo, reference, apply, candidate, source, target, evidenceRoot, checkoutCommit: candidate.commit });
}

async function verifyCandidateRetirement({ api, repo, reference, apply, candidate, source, target, evidenceRoot, checkoutCommit }) {
  const { allocation } = reference;
  const checkout = join(allocation, 'checkout'), runs = join(evidenceRoot, 'project-governance', 'check-runs');
  const history = readdirSync(runs).filter(id => /^[a-f0-9-]{36}$/u.test(id)).flatMap(id => {
    const directory = join(runs, id), intent = JSON.parse(readFileSync(join(directory, 'run.json'), 'utf8'));
    const path = join(directory, 'result.json');
    return intent.root === checkout ? [{ path, bytes: readFileSync(path) }] : [];
  });
  assert.ok(history.length, 'The retirement fixture must run the project check against the candidate');
  const prepare = () => api.prepareDesktopIntegrationRetirement(reference, apply.requestDigest);
  await assert.rejects(api.prepareDesktopIntegrationRetirement(reference, 'different-apply'), /request-mismatch/u);
  const previousEvidence = `${evidenceRoot}-original`;
  renameSync(evidenceRoot, previousEvidence);
  try {
    mkdirSync(evidenceRoot, { mode: 0o700 });
    await assert.rejects(prepare, /evidence-storage-changed/u);
  } finally {
    rmSync(evidenceRoot, { recursive: true });
    renameSync(previousEvidence, evidenceRoot);
  }
  const ignored = join(checkout, 'scratch-fixture.bin');
  writeFileSync(ignored, 'Preserve an unclassified artifact');
  await assert.rejects(prepare, /unclassified/u);
  assert.equal(readFileSync(ignored, 'utf8'), 'Preserve an unclassified artifact');
  rmSync(ignored);

  const intent = await prepare();
  assert.equal(intent.source.commit, checkoutCommit);
  assert.equal(intent.integratedCommit, candidate.commit);
  assert.ok(intent.evidenceEnrollment?.locator.startsWith('fs:'));
  const retirement = join(allocation, 'retirement'), journal = join(retirement, 'intent.json');
  mkdirSync(retirement, { mode: 0o700 });
  writeFileSync(journal, JSON.stringify({ binding: digest({ reference, applyDigest: apply.requestDigest }), intent, phase: 'staging' }),
    { mode: 0o600, flush: true });
  assert.equal(api.stageDesktopWorktreeRetirement(intent).state, 'staged');
  assert.equal(await api.retireDesktopIntegrationCandidate(reference, apply.requestDigest), 'retry');
  assert.equal(JSON.parse(readFileSync(journal, 'utf8')).phase, 'retry');
  assert.equal(repo.tip(checkout).commit, checkoutCommit);
  assert.equal(await api.retireDesktopIntegrationCandidate(reference, apply.requestDigest), 'removed');
  assert.equal(JSON.parse(readFileSync(journal, 'utf8')).phase, 'removing');
  assert.equal(existsSync(checkout), false);
  assert.equal(repo.git(target.root, 'rev-parse', 'HEAD'), candidate.commit);
  assert.deepEqual(repo.tip(source.root), source);
  assert.deepEqual(await api.observeDesktopIntegrationApply(reference, apply.requestDigest),
    { state: 'applied', commit: candidate.commit, tree: candidate.tree });
  assert.equal(await api.retireDesktopIntegrationCandidate(reference, apply.requestDigest), 'removed');
  for (const { path, bytes } of history) assert.deepEqual(readFileSync(path), bytes);
  console.log('Retired the exact integrated candidate and recovered removal without changing the merge or its check history');
}
