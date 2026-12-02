import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Exercise the installed guarded transport with a local process and no native account. */
export async function scriptedReleaseProvider(generation, controls, registry, project, repairSource,
  { lessonReview = false, holdRepair = false, watchFor = [], plyRecoveryProfile = false, reportedReviewUsage = false, reviewModel, designRole, holdDesign = false } = {}) {
  const load = name => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
  const { digest, fileDigest, Store, authorizeProviderAssignment } = await load('host-api-v1');
  const { RuntimeGenerations } = await load('runtime-generations');
  const { withDesktopRuntime } = await load('desktop-runtime');
  const { submitProviderJob } = await load('provider-job');
  const { waitCommand } = await load('process-owner');
  const { nativeSubscriptionIdentity } = await load('provider-guard');
  assert.ok(designRole === undefined || ['research', 'architecture', 'writing'].includes(designRole));
  assert.ok(!holdDesign || designRole !== undefined);
  const role = designRole ?? (lessonReview ? 'lesson' : repairSource === undefined ? 'review' : 'repair'), owner = join(controls, 'scripted-' + role);
  mkdirSync(owner, { mode: 0o700 });
  const workspace = join(owner, 'qualification-input'), job = join(owner, 'qualification-job');
  const config = join(owner, 'binding.json'), executable = join(owner, 'worker.mjs');
  const invocations = join(owner, 'invocations.txt');
  const entered = join(owner, 'repair-entered'), release = join(owner, 'continue-repair');
  const observed = join(owner, 'repair-input.json');
  assert.ok(!plyRecoveryProfile || role === 'repair');
  assert.ok(reviewModel === undefined || role === 'review' && /^[a-z\d.-]+$/u.test(reviewModel));
  // The signed Ply recovery policy matches the configured model, effort, speed and allowance.
  const model = designRole ? 'fixture-' + designRole : plyRecoveryProfile ? 'gpt-6.2-sol' :
    { review: reviewModel ?? 'fixture-feature-review', repair: 'fixture-coding-successor', lesson: 'fixture-lesson-review' }[role];
  const effort = 'high';
  const policyFile = join(controls, designRole ? 'fixture-route-' + designRole + '.json'
    : { review: 'feature-review-routes.json', repair: 'hosted-repair-routes.json', lesson: 'lesson-review-routes.json' }[role]);
  mkdirSync(workspace, { mode: 0o700 });
  const accounts = { loggedIn: true, authMethod: 'claude.ai', email: 'reviewer@fixture.invalid', orgId: 'fixture-organization' };
  writeFileSync(executable, `#!${realpathSync(process.execPath)}
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
const argv = process.argv.slice(2);
if (argv[0] === '--version') { console.log('2.1.248 (Claude Code)'); process.exit(0); }
if (argv[0] === 'auth' && argv[1] === 'status') { console.log(${JSON.stringify(JSON.stringify(accounts))}); process.exit(0); }
assert.equal(argv[argv.indexOf('--tools') + 1], '');
assert.ok(argv.includes('--no-session-persistence'));
assert.equal(argv[argv.indexOf('--model') + 1], '${model}');
const input = readFileSync(0, 'utf8');
const assignment = JSON.parse(input);
const packet = JSON.parse(assignment.evidence);
const findings = [];
if (packet.diff?.includes("store.ids['add'](id)"))
  findings.push({ path: 'replay.mjs', message: 'The repair bypasses the persistent store for a queued edit.' });
if (packet.diff?.includes('if (id === "") continue;'))
  findings.push({ path: 'replay.mjs', message: 'The repair silently ignores a valid empty string ID.' });
let answer = JSON.stringify({ verdict: findings.length ? 'findings' : 'passed', findings,
  covered: findings.length ? [] : packet.requirements?.map(row => row.id) ?? [] });
if (assignment.role === 'bounded coding worker') {
  if (${watchFor.length} > 0) {
    const environmentLeaks = ${JSON.stringify(watchFor)}.filter(marker => Object.values(process.env).some(value => value.includes(marker)));
    appendFileSync(${JSON.stringify(observed)}, JSON.stringify({ input, argv, cwd: process.cwd(), environmentLeaks }) + '\\n');
  }
  assert.equal(packet.file?.path, 'replay.mjs');
  assert.equal(packet.observations.length, 1);
  assert.equal(packet.observations[0].evidence.length, 2);
  assert.ok(packet.criteria.includes('Preserve the first-arrival order of distinct edits.'));
  if (${holdRepair}) {
    writeFileSync(${JSON.stringify(entered)}, JSON.stringify(packet.criteria));
    const watchdog = Date.now() + 40000;
    while (!existsSync(${JSON.stringify(release)})) {
      if (Date.now() > watchdog) throw Error('Fixture never released the original hosted turn');
      await delay(40);
    }
  }
  answer = JSON.stringify({ path: packet.file.path, source: ${JSON.stringify(repairSource)} });
}
if (assignment.role === 'advisory repair lesson reviewer') {
  assert.equal(packet.path, 'replay.mjs');
  assert.equal(packet.baseline.outcome, 'failed');
  assert.equal(packet.fixed.outcome, 'passed');
  assert.ok(packet.requirements.includes('Preserve the first-arrival order of distinct edits.'));
  assert.ok(!JSON.stringify(assignment).includes('private-draft-'));
  assert.ok(!JSON.stringify(assignment).includes(${JSON.stringify(controls)}));
  answer = JSON.stringify(packet.baseline.source.includes('.sort()') ? { outcome: 'abstain' } : { outcome: 'suggested',
    diagnostic: 'Reversing a pending queue changes persistence order.', action: 'Walk the queue without sorting or reversing it.',
    exclusions: 'Only apply when the requirement calls for first-arrival order.',
    verification: 'Check distinct IDs persist in arrival order in a queue with repeats.' });
}
if (${JSON.stringify(designRole ?? null)} && assignment.role === ${JSON.stringify(designRole ?? null)}) {
  assert.deepEqual(Object.keys(packet), ['reviewedBrief']);
  assert.ok(!packet.reviewedBrief.includes('private-draft-'));
  if (${holdDesign}) {
    writeFileSync(${JSON.stringify(entered)}, 'Design turn remains in flight.');
    const watchdog = Date.now() + 35000;
    while (!existsSync(${JSON.stringify(release)})) {
      if (Date.now() > watchdog) throw Error('Fixture never released the original design turn');
      await delay(40);
    }
  }
  answer = '# ' + assignment.role + '\\n\\n' + packet.reviewedBrief;
}
const sessionId = randomUUID();
const continuation = argv.filter(value => /^(?:--(?:resume|continue|session-id|fork-session)|-[rc])(?:=|$)/u.test(value));
appendFileSync(${JSON.stringify(invocations)}, JSON.stringify({
  role: assignment.role === 'qualification' ? 'qualification' : '${role}', sessionId, continuation,
}) + '\\n');
console.log(JSON.stringify({ type: 'system', subtype: 'init', model: '${model}', effort: '${effort}',
  session_id: sessionId, permissionMode: 'dontAsk', tools: [] }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', structured_output:
  { outcome: 'completed', answer, artifacts: [], sources: [], checks: [], remaining: [] },
  ...(${reportedReviewUsage} && assignment.role !== 'qualification' ? { usage: { input_tokens: 412, output_tokens: 31, cache_read_input_tokens: 45 } } : {}) }));
`, { mode: 0o700 });
  writeFileSync(config, JSON.stringify({ version: 1, providers: { claude: { executable, model, effort } } }), { mode: 0o600 });
  const database = join(owner, 'qualification.sqlite');
  const store = new Store(database);
  let task;
  try { task = store.createTask('Qualify the offline reviewer transport', [{ kind: 'scope', provenance: 'operator', body: workspace }]); }
  finally { store.close(); }
  const subscriptionIdentity = nativeSubscriptionIdentity(executable);
  const request = { id: 'scripted-review-qualification', provider: 'claude', model, effort, workspace, config, access: 'reader',
    dataDestination: 'cloud-allowed', promptOnly: true, subscriptionIdentity, registry: join(owner, 'qualification-resources.sqlite'),
    deadlineMs: 10000, prompt: 'Read the synthetic qualification packet.', assignment: { role: 'qualification',
      constraints: 'No files or tools.', context: JSON.stringify({ requirements: [{ id: 'outcome' }] }) },
    decision: { version: 1, workspace, taskId: task.taskId, revision: String(task.version),
      requirement: task.outcome, acceptance: [], sourcePaths: [] } };
  const admission = join(owner, 'qualification-admission.json');
  authorizeProviderAssignment({ store: database, taskId: task.taskId, path: admission, request,
    operatorOverride: { model, effort, reason: 'Exercise the installed prompt-only transport with a local fixture' } });
  const generations = new RuntimeGenerations(registry);
  const reader = { kind: 'desktop', registry, ...generations.acquire('scripted-feature-review-qualification') };
  try {
    const submitted = await withDesktopRuntime(workspace, reader, () => submitProviderJob(job, { ...request, admission }));
    const { receipt } = await waitCommand(job, submitted.requestDigest, 15000);
    assert.equal(receipt?.state, 'succeeded', receipt?.reason);
    assert.equal(receipt.cleanup, 'confirmed');
    writeFileSync(policyFile, JSON.stringify({ version: 1, projects: {
      [project]: { id: 'scripted-' + role, enabled: true, model, effort, access: 'subscription', dataDestination: 'cloud-allowed',
        configuration: config, configurationDigest: fileDigest(config), subscriptionIdentity,
        ...(plyRecoveryProfile ? { speed: 'fast', seconds: 60 } : {}),
        proof: { job, requestDigest: submitted.requestDigest, resultDigest: receipt.providerResultDigest } },
    } }), { mode: 0o600 });
    assert.equal(digest({ organization: accounts.orgId, owner: accounts.email, provider: null }), subscriptionIdentity);
  } finally {
    try { generations.release(reader.token, reader.owner); } finally { generations.close(); }
  }
  const sessions = () => readFileSync(invocations, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return { model, policyFile, entered, release, observed, sessions, calls: () => sessions().map(entry => entry.role) };
}
