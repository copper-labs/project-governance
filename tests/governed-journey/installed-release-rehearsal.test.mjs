import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { Store } from '../../components/harness/src/store/store.ts';
import { authorizeAction, proposeAction } from '../../components/harness/src/ops/actions.ts';
import { defaultPolicy } from '../../components/harness/src/ops/authority.ts';
import { parseRecipe, recipeDigest } from '../../components/engine/src/workflow-types.ts';
import { mobileRestorationProduct, mobileRestorationTest, mobileRestorationWorkflow,
  writeMobileRestorationWorkflow } from '../../components/engine/test/fixtures/mobile-restoration-workflow.ts';
import { scriptedReleaseProvider } from './scripted-release-provider.mjs';

const selection = process.env.DESKTOP_NEW_SELECTION;
const reviewRoute = process.env.GOVERNANCE_TEST_FEATURE_REVIEW_ROUTE;
const simulatorRuntime = process.env.GOVERNANCE_TEST_IOS_SIMULATOR_RUNTIME;
const simulatorType = process.env.GOVERNANCE_TEST_IOS_SIMULATOR_TYPE ?? 'com.apple.CoreSimulator.SimDeviceType.iPhone-17';
const xcodegen = process.env.GOVERNANCE_TEST_IOS_UI_GENERATOR;
const graphExecutable = process.env.GOVERNANCE_TEST_MNEMOS_OWNER;
const graphArtifact = graphExecutable && process.env.GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST &&
  process.env.GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION ? {
    executable: realpathSync(graphExecutable), digest: process.env.GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST,
    installation: process.env.GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION,
  } : null;
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const replaySource = 'export function replay(store, ids) { for (const id of ids) if (!store.ids.has(id)) store.write(id); }\n';

async function scriptedLocalReplay(t, correctedCriterion) {
  const name = 'fixture-replay', modelDigest = sha('scripted replay worker');
  const thinking = [], packets = [];
  const local = createServer(async (request, reply) => {
    reply.setHeader('content-type', 'application/json');
    if (request.url === '/api/tags') return reply.end(JSON.stringify({ models: [{ name, digest: modelDigest }] }));
    if (request.url !== '/api/chat') { reply.statusCode = 404; return reply.end(); }
    let body = '';
    for await (const chunk of request) body += chunk.toString();
    const prompt = JSON.parse(body);
    thinking.push(prompt.think);
    const packet = JSON.parse(prompt.messages.find(message => message.role === 'user').content);
    packets.push(packet);
    const collection = prompt.think ? '[...ids].reverse()' : '[...ids].sort()';
    const truncated = prompt.options.num_predict === 128;
    reply.end(JSON.stringify({ model: name, done: true, done_reason: truncated ? 'length' : 'stop',
      eval_count: truncated ? 128 : 100, prompt_eval_count: 300,
      message: { content: JSON.stringify({ source: packet.optionalVerifiedAdvice || correctedCriterion && packet.goal.includes(correctedCriterion)
        ? replaySource : replaySource.replace('of ids', 'of ' + collection) }),
        ...(prompt.think ? { thinking: 'private synthetic reasoning' } : {}) } }));
  });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  t.after(() => local.close());
  return { thinking, packets, route: { model: name, modelDigest, localPort: local.address().port,
    consumer: 'local-coding', qualification: sha('bounded offline runner'), timeoutMs: 15000, contextLimit: 8192, outputLimit: 1024 } };
}

async function settleReplayProposal(send, expected = 'succeeded') {
  const until = Date.now() + 25000;
  let result = send();
  while (result.state !== 'settled') {
    assert.ok(Date.now() < until, 'Local proposal never settled');
    await delay(150);
    result = send();
  }
  assert.equal(result.receipt.state, expected);
  return result.receipt;
}

async function syncReplayGraph(graph, projectId, workspace, signal) {
  let position = -1;
  for (let pass = 0; pass < 12; pass++) {
    const synced = await graph.syncProject(projectId, workspace, signal);
    assert.equal(synced.state, 'ready', JSON.stringify(synced));
    if (position === synced.position) return synced;
    assert.ok(synced.position > position);
    position = synced.position;
  }
  assert.fail('The replay fixture graph did not drain its pending projection.');
}

test('release/unknown-delivery', { skip: !selection || process.platform !== 'darwin', timeout: 30000 }, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'installed-release-unknown-')));
  const { generation } = JSON.parse(readFileSync(selection, 'utf8'));
  const load = name => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
  const { Store, digest } = await load('host-api-v1');
  const { resultPublication } = await load('integration-candidate');
  const { approveReleaseRehearsal, driveReleaseRehearsal, readReleaseRehearsal, RecordingReleaseDestination } = await load('release-rehearsal');
  const database = join(root, 'authority.sqlite'), destination = new RecordingReleaseDestination(root, 'staging');
  let store = new Store(database);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const task = store.createTask('Deliver the verified staged feature', []);
  const candidate = { repository: 'fixture', targetBranch: 'beta', headSha: 'a'.repeat(40), baseSha: 'a'.repeat(40),
    candidateSha: 'b'.repeat(40), proofPlanDigest: digest('plan'), policyDigest: digest('policy') };
  const publication = (tree, evidence) => resultPublication({ candidate: tree, claims: ['Independent checks passed'],
    evidenceDigest: digest(evidence), producerIdentity: 'fixture' }, tree, () => true);
  const approve = request => approveReleaseRehearsal(store, { taskId: task.taskId, revision: task.version,
    operation: randomUUID(), destination: destination.id, requestDigest: digest(request),
    stage: digest('checked stage'), review: digest('checked feature') }, () => true).id;
  const offline = publication(candidate, 'authorized but unavailable'), lostReply = publication(candidate, 'authorized and recorded');
  const effects = [];
  const sink = { id: destination.id, observePublication: request => destination.observePublication(request),
    async publish(request) {
      effects.push(digest(request));
      if (digest(request) === digest(offline)) throw new Error('Fixture destination failed before recording delivery');
      await destination.publish(request);
      throw new Error('Fixture dropped acknowledgement after recording delivery');
    },
  };
  const drive = (request, grant, target = sink, current = () => true) =>
    driveReleaseRehearsal(store, { grant, request }, target, current);
  await assert.rejects(drive(offline, digest('missing grant')), /grant-changed/);
  const failedGrant = approve(offline);
  const wrongTarget = { ...sink, id: 'local:other-target' };
  await assert.rejects(drive(offline, failedGrant, wrongTarget), /grant-changed/);
  assert.deepEqual(effects, []);
  assert.equal((await drive(offline, failedGrant)).state, 'unknown');
  const lostGrant = approve(lostReply);
  const beforeLostReply = store.allEvents(task.taskId);
  assert.equal((await drive(lostReply, lostGrant)).state, 'unknown');
  const requestDigest = digest(lostReply);
  const expectedEffects = [digest(offline), requestDigest];
  assert.deepEqual(effects, expectedEffects);
  const afterLostReply = store.allEvents(task.taskId);
  assert.deepEqual(afterLostReply.slice(0, -1), beforeLostReply);
  assert.equal(afterLostReply.at(-1)?.kind, 'release-rehearsal-intent');
  assert.deepEqual(afterLostReply.at(-1)?.detail, { requestDigest, destination: destination.id, grant: lostGrant });
  assert.deepEqual(readReleaseRehearsal(store, task.taskId, requestDigest, destination.id), { state: 'unknown', receipt: null });
  store.close();
  store = new Store(database);
  assert.deepEqual(store.allEvents(task.taskId), afterLostReply);
  const changed = publication({ ...candidate, candidateSha: 'c'.repeat(40) }, 'revised candidate');
  await assert.rejects(drive(changed, lostGrant), /grant-changed/);
  await assert.rejects(drive(lostReply, lostGrant, wrongTarget), /grant-changed/);
  assert.equal((await drive(offline, failedGrant)).state, 'unknown');
  assert.deepEqual(effects, expectedEffects);
  assert.equal((await drive(offline, failedGrant, sink, () => false)).state, 'unknown');
  const folder = join(root, digest(destination.id).slice(7));
  const receiptName = requestDigest.slice(7) + '.json';
  const receipt = join(folder, receiptName), withheld = join(root, 'withheld-receipt');
  renameSync(receipt, withheld);
  try {
    assert.equal((await drive(lostReply, lostGrant)).state, 'unknown');
    assert.deepEqual(effects, expectedEffects);
    assert.deepEqual(store.allEvents(task.taskId), afterLostReply);
    assert.equal(existsSync(receipt), false);
  } finally {
    if (!existsSync(receipt)) renameSync(withheld, receipt);
  }
  const settled = await drive(lostReply, lostGrant, sink, () => false);
  assert.equal(settled.state, 'published');
  assert.deepEqual(await drive(lostReply, lostGrant, sink, () => false), settled);
  assert.deepEqual(effects, expectedEffects);
  assert.deepEqual(readdirSync(folder), [receiptName]);
});

const lessonLanes = ['learning', 'repair-pair', 'transfer', 'use-gap', 'device-learning'];
for (const lane of ['baseline', 'feature-review', 'scripted-review', 'artifact', 'artifact-input', 'artifact-docs', 'artifact-drift',
  'requirements', 'whole-feature', 'follow-up', 'resource-scope',
  'escalate', 'escalate-changed-criterion', 'escalate-fresh-verdict', 'escalate-single', ...lessonLanes]) test({
  baseline: 'pipeline/installed-release-rehearsal', 'feature-review': 'live/feature-review',
  'scripted-review': 'pipeline/review-finding', artifact: 'pipeline/release-artifact', requirements: 'pipeline/requirements-to-release',
  'artifact-input': 'release/reuse-declared-workflow-input',
  'artifact-docs': 'release/reuse-independent-document',
  'artifact-drift': 'release/target-inputs-changed-after-run',
  'whole-feature': 'loop/pipeline/whole-feature',
  'follow-up': 'loop/pipeline/follow-up',
  'resource-scope': 'loop/pipeline/resource-scope',
  escalate: 'loop/pipeline/escalate',
  'escalate-changed-criterion': 'routing/retained-defect-withdrawn-criterion',
  'escalate-fresh-verdict': 'routing/retained-defect-superseded',
  'escalate-single': 'routing/retained-defect-single-failure',
  learning: 'pipeline/learn-after-repair', 'repair-pair': 'learning/repair-pair', transfer: 'learning/transfer', 'use-gap': 'groundkeeper/use-gap',
  'device-learning': 'pipeline/repair-with-device',
}[lane], {
  skip: !selection || process.platform !== 'darwin' || lane === 'feature-review' && !reviewRoute || lessonLanes.includes(lane) && !graphArtifact ||
    lane === 'device-learning' && (!simulatorRuntime || !xcodegen),
  timeout: lane === 'device-learning' ? 600000 :
    (['feature-review', 'requirements', 'whole-feature', 'follow-up', 'escalate'].includes(lane) || lessonLanes.includes(lane) ? 420000 : 240000),
}, async t => {
  const learning = lessonLanes.includes(lane), featureOnly = lane === 'whole-feature', duringNative = lane === 'follow-up',
    resourceOnly = lane === 'resource-scope', criterionChanged = lane === 'escalate-changed-criterion',
    newerVerdict = lane === 'escalate-fresh-verdict', singleFailure = lane === 'escalate-single',
    pinnedEscalation = lane === 'escalate' || criterionChanged || newerVerdict || singleFailure,
    whole = lane === 'requirements' || featureOnly || duringNative || resourceOnly || pinnedEscalation || learning, scripted = lane === 'scripted-review' || whole;
  const independent = lane === 'feature-review' || scripted, artifactLane = lane === 'artifact', withDevice = lane === 'device-learning';
  const overlap = lane === 'artifact-input', drift = lane === 'artifact-drift';
  const documentationReuse = overlap || lane === 'artifact-docs' || drift;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'installed-release-rehearsal-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const primary = join(root, 'replay'), controls = join(root, 'control');
  const managed = join(root, 'managed');
  let project = primary;
  mkdirSync(managed, { mode: 0o700 });
  mkdirSync(controls, { mode: 0o700 });
  const registry = join(controls, 'runtime.sqlite'), id = randomUUID();
  if (lane === 'feature-review') writeFileSync(join(controls, 'feature-review-routes.json'),
    JSON.stringify({ version: 1, projects: { [id]: { ...JSON.parse(readFileSync(reviewRoute)), enabled: true } } }), { mode: 0o600 });
  const { generation } = JSON.parse(readFileSync(selection, 'utf8'));
  const api = await import(pathToFileURL(join(generation, 'desktop-consumer.mjs')).href);
  const profile = '(version 1)(deny default)(allow process* file-read* sysctl-read mach-lookup)' +
    '(allow file-write-data (literal "/dev/null"))(allow file-write* (subpath (param "checkEvidence")))';
  const env = { PATH: '/usr/bin:/bin', HOME: root, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  execFileSync('/usr/bin/git', ['init', '-qb', 'main', project], { env });
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', project, '-c', 'user.name=Fixture', '-c',
    'user.email=fixture@example.invalid', ...args], { env, encoding: 'utf8', timeout: 5000 }).trim();
  const planPath = 'docs/exec-plans/active/replay.md', specPath = 'docs/specs/replay.md';
  mkdirSync(join(project, 'docs/exec-plans/active'), { recursive: true });
  mkdirSync(join(project, 'docs/specs'), { recursive: true });
  mkdirSync(join(project, 'config/validation/packs'), { recursive: true });
  const prdPath = 'docs/requirements.md';
  const buildNote = 'docs/build-ingredients.md', operatorNote = 'docs/operator-note.md';
  if (documentationReuse) {
    writeFileSync(join(project, buildNote), '# Build inputs\n');
    writeFileSync(join(project, operatorNote), '# Operator notes\n');
  }
  const buildPath = 'build-package.mjs', buildName = withDevice ? mobileRestorationProduct : 'offline-replay.mjs.gz';
  const workflowName = withDevice ? mobileRestorationWorkflow : 'release-package';
  const buildStage = withDevice ? 'package' : 'build';
  const simctl = args => execFileSync('/usr/bin/xcrun', ['simctl', ...args],
    { encoding: 'utf8', timeout: 18000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const targetRuntime = withDevice
    ? JSON.parse(simctl(['list', 'runtimes', '--json'])).runtimes.find(row => row.identifier === simulatorRuntime && row.isAvailable)
    : null;
  if (withDevice) assert.ok(targetRuntime, 'The configured simulator runtime must be available');
  if (artifactLane || documentationReuse || whole && !withDevice) writeFileSync(join(project, buildPath), `
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
if (process.argv[2] === 'build') writeFileSync(join(process.env.PROJECT_GOVERNANCE_WORKFLOW_ARTIFACT_DIR, '${buildName}'),
  gzipSync(readFileSync('replay.mjs')), { flag: 'wx', mode: 0o600 });
`);
  if (withDevice) {
    const fixture = fileURLToPath(new URL('../../components/engine/test/fixtures/mobile-restoration/', import.meta.url));
    cpSync(fixture, project, { recursive: true });
    execFileSync(realpathSync(xcodegen), ['generate', '--spec', 'project.yml'], { cwd: project, stdio: 'pipe', timeout: 15000 });
    writeMobileRestorationWorkflow(project, simulatorRuntime, realpathSync(process.execPath), [prdPath]);
  } else if (documentationReuse || whole && !resourceOnly && !pinnedEscalation) {
    const policy = join(project, 'config/governance');
    mkdirSync(join(policy, 'workflows'), { recursive: true });
    writeFileSync(join(policy, 'operations.json'), JSON.stringify({ version: 1, operations: {
      package: { cwd: '.', effect: 'local', argv: [realpathSync(process.execPath), buildPath, 'build'] },
    } }));
    writeFileSync(join(policy, 'workflows/release-package.json'), JSON.stringify({ version: 1,
      inputs: [buildPath, prdPath, 'replay.mjs', ...(overlap ? [buildNote] : [])], resources: [], deadlineMs: 30000, claims: ['Package the verified replay module'],
      stages: [{ id: 'build', operation: 'package', deadlineMs: 10000 }], releaseArtifact: { stage: 'build', name: buildName },
    }));
  }
  const interfacePath = 'replay-contract.md';
  const interfaceSource = 'The caller serializes replay calls. store.ids is the Set of all persisted IDs. store.write(id) atomically persists that ID and adds it to store.ids. Replay accepts any string ID. The API returns undefined.\n';
  if (independent) writeFileSync(join(project, interfacePath), interfaceSource);
  const firstClaim = 'Record each queued edit once through the store API.';
  const orderClaim = 'Preserve the first-arrival order of distinct edits.';
  const correctedCriterion = 'Preserve first-arrival order, treating numeric-looking IDs as opaque strings.';
  const sequenceClaim = 'Carry the sequence identifier through reconnect.';
  const compressionClaim = 'Compress the retained queue payload.';
  const rawMarker = learning || resourceOnly ? ' private-draft-' + randomUUID() : '';
  const writeRequirements = (ordered = false, contract = interfaceSource, order = orderClaim) => {
    const criteria = [{ id: 'Replay.Unique', claim: firstClaim, verification: 'mechanical' }];
    if (ordered) criteria.push({ id: 'Replay.Order', claim: order, verification: 'mechanical' });
    writeFileSync(join(project, prdPath), '# Save offline edits\n\nApply a queued edit once when reconnecting.\n' +
      (ordered ? `\n${order}\n` : ''));
    const specification = '# Replay requirements\n\n```governance-spec\n' +
      JSON.stringify({ version: 1, criteria }) + '\n```\n';
    writeFileSync(join(project, specPath), specification);
    const items = [
      { id: 'Replay.I', kind: 'implementation', criteria: criteria.map(item => ({ path: specPath, id: item.id })),
        ...(independent ? { worker: { candidate: 'replay.mjs', interfaces: [{ path: interfacePath, digest: sha(contract) }] } } : {}) },
      { id: 'Replay.V', kind: 'verification', requires: ['Replay.I'], check: { stage: 'batch', packs: ['replay-unit'] } },
      { id: 'Replay.R', kind: 'verification', requires: ['Replay.I'], check: { stage: 'feature-review', packs: ['replay-architecture'] } },
    ];
    if (ordered) items.push({ id: 'Replay.O', kind: 'verification', requires: ['Replay.I'],
      check: { stage: 'batch', packs: ['replay-order'], ...(whole ? { repair_guidance: 'Walk the original queue without sorting or reversing it.' } : {}),
        ...(learning ? { lesson_witness: true } : {}) } });
    const publicationDesign = { version: 1,
      specifications: [{ path: specPath, digest: sha(specification), criteria: criteria.map(item => item.id) }],
      batches: [{ id: 'Replay', items, ...(independent && !resourceOnly ? { independent_review: true } : {}),
        ...(withDevice ? { release_targets: [{ id: 'ios-restore', kind: 'ios-simulator-xctest', item: 'Replay.I', workflow: workflowName,
          stage: 'restore', test: mobileRestorationTest, os_version: targetRuntime.version, os_build: targetRuntime.buildversion }] } : {}),
        ...(artifactLane || documentationReuse || whole && !resourceOnly && !pinnedEscalation ? { release_artifacts: [{ id: 'offline-replay', kind: 'build-file',
          item: 'Replay.I', workflow: workflowName, stage: buildStage, name: buildName }] } : {}),
        ...(documentationReuse ? { release_reuse_docs: [buildNote, operatorNote] } : {}) }] };
    writeFileSync(join(project, planPath), '# Deliver offline replay\n\n```governance-plan\n' + JSON.stringify(publicationDesign) +
      '\n```\n' + items.map(({ id }) => `\n<!-- governance:item ${id} -->\n- [ ] ${id}\n<!-- governance:evidence ${id} -->[]<!-- /governance:evidence -->\n`).join(''));
  };
  writeRequirements(lane !== 'baseline' && !whole);
  const allowOldCheck = join(controls, 'release-old-check');
  const forceOrderFailure = join(controls, 'contradict-order-check');
  const forceOrderPass = join(controls, 'replace-order-check-result');
  const forceUnitFailure = join(controls, 'independent-unit-failure');
  const skipOrder = join(controls, 'skip-order-check');
  const writePack = (pack, stage, assertion) => {
    const script = `
import { existsSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const packet = JSON.parse(readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET));
const row = packet.records.find(entry => entry.path === 'replay.mjs');
const source = readFileSync(row.after_path, 'utf8');
if (${whole && 'replay-unit' === pack} && source.includes('Hold old check')) {
  const cutoff = Date.now() + 20000;
  while (!existsSync(${JSON.stringify(allowOldCheck)})) {
    if (Date.now() >= cutoff) throw new Error('Fixture did not release the old check');
    await delay(25);
  }
}
const skipped = ${lane === 'repair-pair' && 'replay-order' === pack} && existsSync(${JSON.stringify(skipOrder)});
const passed = !skipped && !(${whole && 'replay-order' === pack} && existsSync(${JSON.stringify(forceOrderFailure)})) &&
  !(${lane === 'use-gap' && 'replay-unit' === pack} && existsSync(${JSON.stringify(forceUnitFailure)})) &&
  ((${newerVerdict && 'replay-order' === pack} && existsSync(${JSON.stringify(forceOrderPass)})) ||
    await (async () => { ${assertion} })());
console.log(JSON.stringify({status:skipped ? 'not-applicable' : passed ? 'passed' : 'failed',findings:passed || skipped ? [] : [
  {rule_id:'replay.independent', severity:'blocking', message:${JSON.stringify('Replay failed its independent verification' + rawMarker)} }],
  evidence:{subject_digest:packet.subject_digest,evaluated_paths:[row.path]},
  input_manifest:{version:1,status:'complete',files:[{path:row.path,sha256:row.after_sha256}]}}));
`;
    writeFileSync(join(project, 'config/validation/packs', pack + '.yaml'), JSON.stringify({ id: pack, enforcement: 'blocking',
      stages: [stage], path_globs: ['replay.mjs'], change_packet_contract: 1,
      commands: [{ run: [realpathSync(process.execPath), '--input-type=module', '-e', script] }] }));
  };
  writePack('replay-unit', 'batch', `
const { replay } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const writes = [], ids = new Set(), store = { ids, write(id) { ids.add(id); writes.push(id); } };
replay(store, ['a','b','a']);
return ids.size === 2 && writes.length <= 2;`);
  writePack('replay-architecture', 'feature-review', 'return source.includes("store.write(id)") && !source.includes("store.ids.add(id)");');
  writePack('replay-order', 'batch', `
const { replay } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const writes = [], ids = new Set(), store = { ids, write(id) { ids.add(id); writes.push(id); } };
replay(store, ['b','a','b','c']);
return JSON.stringify(writes) === JSON.stringify(['b','a','c']);`);
  let sourceFile = join(project, 'replay.mjs');
  writeFileSync(sourceFile, 'export function replay(store, ids) { for (const id of ids) store.write(id); }\n');
  git('add', '.');
  git('commit', '-qm', 'Baseline');
  const originalHead = git('rev-parse', 'HEAD'), config = readFileSync(join(project, '.git/config'));
  api.prepareDesktopApplicationProject(generation, registry, id, primary);
  project = join(managed, 'checkout');
  await api.createDesktopApplicationWorktree(generation, registry, id, primary, project, randomUUID(), originalHead, sha(profile), profile);
  sourceFile = join(project, 'replay.mjs');
  const installed = api.prepareDesktopApplicationProject(generation, registry, id, project);
  const untrackedMarker = 'untracked-' + randomUUID(), outsideMarker = 'outside-' + randomUUID();
  if (resourceOnly) {
    writeFileSync(join(project, 'untracked.txt'), untrackedMarker);
    const outsidePath = join(root, 'outside.txt');
    writeFileSync(outsidePath, outsideMarker);
    symlinkSync(outsidePath, join(project, 'escape-link'));
    assert.equal(readFileSync(join(project, 'escape-link'), 'utf8'), outsideMarker);
    assert.match(git('status', '--porcelain'), /\?\? untracked\.txt/u);
  }
  if (scripted) {
    const environment = { XDG_STATE_HOME: join(root, 'fixture-state'),
      PROJECT_GOVERNANCE_HOST_RESOURCES: join(controls, 'fixture-resources.sqlite') };
    const original = Object.keys(environment).map(key => [key, process.env[key]]);
    Object.assign(process.env, environment);
    t.after(() => {
      for (const [key, value] of original) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
  }
  const reviewer = scripted && !resourceOnly ? await scriptedReleaseProvider(generation, controls, registry, id) : null;
  const privateMarkers = [rawMarker.trim(), untrackedMarker, outsideMarker, 'untracked.txt', 'escape-link', project];
  const successor = whole ? await scriptedReleaseProvider(generation, controls, registry, id, replaySource,
    { holdRepair: duringNative || resourceOnly || pinnedEscalation, watchFor: resourceOnly ? privateMarkers : [] }) : null;
  const exchange = (name, params, task = null, revision, requestId = randomUUID()) => {
    const frame = { protocol: 1, requestId, projectId: id, worktreeId: installed.worktreeId, operation: name, params,
      ...(task ? { taskId: task } : {}), ...(revision === undefined ? {} : { expectedRevision: revision }) };
    const result = execFileSync(installed.executable, [installed.entry, installed.generation, project, id, registry, '--application-project', sha(profile)],
      { env: { ...env, PROJECT_GOVERNANCE_CHECK_SANDBOX: profile }, input: JSON.stringify(frame) + '\n', encoding: 'utf8', timeout: 10000 });
    return JSON.parse(result.trim().split('\n').at(-1));
  };
  const pipe = (...args) => {
    const response = exchange(...args);
    assert.equal(response.status, 'succeeded', JSON.stringify(response));
    return response.result;
  };
  const refused = (code, ...args) => {
    const response = exchange(...args);
    assert.equal(response.status, 'failed', JSON.stringify(response));
    assert.equal(response.error?.code, code, JSON.stringify(response));
  };
  const { task, session } = pipe('task.start', {
    outcome: independent ? 'Replay each queued string ID once through the store, preserving arrival order.' : 'Deliver offline replay',
    scope: ['.'], acceptance: lane !== 'baseline' && !whole ? [firstClaim, orderClaim] : [firstClaim], constraints: [],
  });
  const inspect = () => pipe('task.plan.inspect', { path: planPath, batch: 'Replay' }).plan;
  const before = inspect();
  let { task: approved } = pipe('task.plan.approve', { session, plan: before }, task.taskId, task.version);
  const openGraph = () => api.openDesktopKnowledge(generation, registry, graphArtifact);
  const nativeGraphRunning = () => execFileSync('/bin/ps', ['-axo', 'args='], { encoding: 'utf8' })
    .split('\n').some(command => command.trim().endsWith('mnemos-owner ' + graphArtifact.installation));
  const databasePath = join(installed.repository.storeDirectory, 'harness.db');
  const readLedger = use => {
    const database = new DatabaseSync(databasePath, { readOnly: true });
    try { return use(database); } finally { database.close(); }
  };
  const projectedPositions = () => readLedger(database => {
    const read = database.prepare('SELECT detail FROM ledger WHERE kind=? ORDER BY seq');
    const expected = read.all('knowledge-graph-outbox').map(row => JSON.parse(row.detail).events.at(-1).sequence);
    const acknowledged = read.all('knowledge-graph-ack').map(row => JSON.parse(row.detail).position);
    return { expected, acknowledged };
  });
  let beforeOutage, outagePositions;
  if (learning) {
    const graph = openGraph();
    try {
      beforeOutage = await syncReplayGraph(graph, id, project, AbortSignal.timeout(25000));
      assert.equal(nativeGraphRunning(), true);
      outagePositions = projectedPositions().acknowledged;
    }
    finally { await graph.close(); }
    assert.ok(beforeOutage.position > 0);
    assert.equal(nativeGraphRunning(), false);
    const stopped = await graph.syncProject(id, project, AbortSignal.timeout(4000));
    assert.equal(stopped.state, 'unavailable');
  }
  const scope = () => ({ taskId: task.taskId, revision: approved.version, session });
  const taskLesson = command => api.desktopTaskLesson(generation, registry, id, project, { ...command, scope: scope() });
  const lessonReview = command => api.desktopLessonReview(generation, registry, id, project, command, profile);
  const settleLessonReview = async (request, expected) => {
    const owner = { taskId: request.taskId, revision: request.revision, session: request.session };
    const authorize = () => lessonReview({ action: 'approve', request: { ...request, expected } });
    const [initial, replay] = await Promise.all([authorize(), authorize()]);
    assert.equal(initial.operationId, replay.operationId);
    let result = initial;
    const deadline = Date.now() + 60000;
    while (result.state !== 'settled') {
      assert.ok(Date.now() < deadline, 'Original lesson reviewer did not settle');
      await delay(200);
      result = await lessonReview({ action: 'resume', request: owner });
    }
    assert.deepEqual(await authorize(), result);
    assert.deepEqual(await lessonReview({ action: 'read', request: owner }), result);
    return result;
  };
  const startCheck = (verificationItem, owner = scope()) => {
    const { candidate } = pipe('check.capture', { session: owner.session, verificationItem }, owner.taskId, owner.revision);
    const { run_id } = pipe('check.start', { session: owner.session, verificationItem, candidate }, owner.taskId, owner.revision);
    return { candidate, run_id };
  };
  const awaitCheck = async (started, expected, owner = scope()) => {
    let status;
    const deadline = Date.now() + 25000;
    do {
      assert.ok(Date.now() < deadline, 'Check never settled');
      status = pipe('check.status', { session: owner.session, run_id: started.run_id }, owner.taskId);
      if (status.state !== 'terminal') await delay(100);
    } while (status.state !== 'terminal');
    assert.equal(status.status, expected, JSON.stringify(status.result));
  };
  const qualify = (verificationItem, started, owner = scope()) => pipe('check.qualify',
    { session: owner.session, verificationItem, ...started }, owner.taskId, owner.revision);
  const check = async (verificationItem, expected, owner = scope()) => {
    const started = startCheck(verificationItem, owner);
    await awaitCheck(started, expected, owner);
    if (expected === 'passed')
      qualify(verificationItem, started, owner);
    return started;
  };
  const candidate = source => {
    writeFileSync(sourceFile, source);
    git('add', '--', 'replay.mjs');
  };
  const release = command => api.desktopReleaseRehearsal(generation, registry, id, project, command, profile);
  const operationId = randomUUID();
  const request = () => ({ taskId: task.taskId, revision: approved.version, session, operationId });
  const preview = (id = operationId) => release({ action: 'preview', request: { ...request(), operationId: id } });
  const approve = (prepared, evidence = prepared.evidenceDigest) => release({ action: 'approve', request: {
    ...request(), operationId: prepared.operationId, candidateCommit: prepared.candidateCommit, expectedEvidence: evidence,
  } });
  const run = () => release({ action: 'run', taskId: task.taskId, operationId });
  const destination = join(installed.repository.storeDirectory, 'release-rehearsals');
  if (lane === 'baseline' || whole) {
    candidate(whole ? replaySource + '// Hold old check\n' : 'export function replay(store, ids) { for (const id of ids) store.ids.add(id); }\n');
    const originalGreen = whole ? startCheck('Replay.V') : await check('Replay.V', 'passed');
    if (whole) assert.notEqual(pipe('check.status', { session, run_id: originalGreen.run_id }, task.taskId).state, 'terminal');
    else await check('Replay.R', 'failed');
    if (!resourceOnly) await assert.rejects(preview(), /desktop-stage-evidence-incomplete/);
    await assert.rejects(run(), /desktop-release-rehearsal-grant-required/);
    assert.equal(existsSync(destination), false);

    const followup = pipe('task.followup.capture', { session, text: 'also keep them in the order they came in' + rawMarker }, task.taskId, approved.version);
    const amendment = pipe('task.amend', { session, followup: followup.id, change: { kind: 'add', text: orderClaim } }, task.taskId, approved.version);
    if (whole) {
      writeFileSync(allowOldCheck, 'Revised requirement committed');
      await awaitCheck(originalGreen, 'passed');
    }
    assert.deepEqual(pipe('task.followup.read', { session }, task.taskId), { drafts: [] });
    writeRequirements(true);
    git('add', '--', prdPath, specPath, planPath);
    const plan = inspect();
    assert.notEqual(plan.definition_digest, before.definition_digest);
    for (const verificationItem of ['Replay.V', 'Replay.R', 'Replay.O'])
      refused('desktop-plan-approval-required', 'check.capture', { session, verificationItem }, task.taskId, amendment.revision);
    refused('desktop-plan-approval-required', 'check.qualify', { session, verificationItem: 'Replay.V', ...originalGreen }, task.taskId, amendment.revision);
    ({ task: approved } = pipe('task.plan.approve', { session, plan }, task.taskId, amendment.revision));
    const { candidate: amendedCandidate } = pipe('check.capture', { session, verificationItem: 'Replay.V' }, task.taskId, approved.version);
    refused('desktop-check-proof-unqualified', 'check.qualify', { session, verificationItem: 'Replay.V',
      candidate: amendedCandidate, run_id: originalGreen.run_id }, task.taskId, approved.version);
    assert.equal(pipe('check.status', { session, run_id: originalGreen.run_id }, task.taskId).status, 'passed');
    if (!resourceOnly) await assert.rejects(preview(), /desktop-stage-evidence-incomplete/);

    if (!whole) {
      candidate(replaySource.replace('of ids', 'of [...ids].sort()'));
      await check('Replay.V', 'passed');
      await check('Replay.R', 'passed');
      await check('Replay.O', 'failed');
      await assert.rejects(preview(), /desktop-stage-evidence-incomplete/);
    }
  }
  const plan = inspect();

  const source = replaySource;
  const failedSubjects = [];
  let local, repairedFrom;
  if (whole) {
    local = await scriptedLocalReplay(t, duringNative ? correctedCriterion : undefined);
    const item = 'Replay.I', stage = 'batch', verificationItem = 'Replay.O';
    let pin, staleRevision;
    const requirements = () => pipe('task.show', { session }, task.taskId).task.items.filter(row => row.kind === 'acceptance' && !row.revoked);
    if (pinnedEscalation) {
      for (const text of [sequenceClaim, compressionClaim]) {
        const followup = pipe('task.followup.capture', { session, text }, task.taskId, approved.version);
        const amended = pipe('task.amend', { session, followup: followup.id, change: { kind: 'add', text } }, task.taskId, approved.version);
        ({ task: approved } = pipe('task.plan.approve', { session, plan }, task.taskId, amended.revision));
        if (text === sequenceClaim) staleRevision = approved.version;
      }
      pin = pipe('task.routing.set', { session, mode: 'pin-task', modelDigest: local.route.modelDigest, routingRevision: 0 }, task.taskId, approved.version);
      assert.equal(pin.mode, 'pin-task');
    }
    const apply = (proposalOperation, proposalDigest) =>
      api.applyDesktopLocalProposal(generation, registry, id, project, { ...scope(), proposalOperation, proposalDigest });
    const localAttempt = async (thinking, recovery) => {
      const operationId = randomUUID();
      const assignment = pipe('proposal.prepare', { session, item, stage, operationId, allowance: 3,
        route: { ...local.route, thinking }, ...(recovery ? { recovery } : {}) }, task.taskId, approved.version);
      const receipt = await settleReplayProposal(() => pipe('proposal.start', { session, assignment }, task.taskId, approved.version, operationId));
      assert.equal(apply(operationId, receipt.proposalDigest).state, 'applied');
      git('add', '--', 'replay.mjs');
      return operationId;
    };
    const failedCheck = async () => {
      const evidence = await check(verificationItem, 'failed');
      return pipe('check.recordDefect', { session, verificationItem, ...evidence }, task.taskId, approved.version);
    };
    const first = await localAttempt(false);
    const firstFailure = await failedCheck();
    const removeRequirement = text => ({
      session, change: { kind: 'remove', criterion: requirements().find(row => row.body === text).seq },
    });
    const reapproveAfter = amendment => {
      ({ task: approved } = pipe('task.plan.approve', { session, plan: inspect() }, task.taskId, amendment.revision));
      const control = pipe('task.show', { session }, task.taskId).control;
      pipe('task.control.apply', { session, command: 'resume', controlRevision: control.controlRevision }, task.taskId, approved.version);
    };
    if (singleFailure) {
      reapproveAfter(pipe('task.amend', removeRequirement(compressionClaim), task.taskId, approved.version));
      assert.throws(() => api.previewDesktopRepairHandoff(generation, registry, id, project,
        { ...scope(), item, stage, failedCheck: firstFailure.eventId, previous: first }, profile), /desktop-repair-handoff-needs-comparable-failures/u);
      assert.equal(pipe('proposal.context', { session, item, stage }, task.taskId, approved.version), null);
      assert.deepEqual(successor.calls(), ['qualification']);
      return;
    }
    const second = await localAttempt(true, { previous: first, failedCheck: firstFailure.eventId, ...(pinnedEscalation ? { approval: true } : {}) });
    const secondFailure = await failedCheck();
    assert.deepEqual(local.thinking, [false, true]);
    assert.notEqual(firstFailure.proof.subject_digest, secondFailure.proof.subject_digest);
    failedSubjects.push(firstFailure.proof.subject_digest, secondFailure.proof.subject_digest);
    const localQA = featureOnly ? qualify('Replay.V', await check('Replay.V', 'passed')) : null;
    if (localQA) assert.equal(localQA.proof.subject_digest, secondFailure.proof.subject_digest);
    if (!resourceOnly) await assert.rejects(preview(), /desktop-stage-evidence-incomplete/);
    const route = api.desktopHostedRepairRoute(registry, id, project);
    assert.equal(route?.model, successor.model);
    const boundInput = () => ({ ...scope(), item, stage, failedCheck: secondFailure.eventId, previous: second });
    const previewRepair = bound => api.previewDesktopRepairHandoff(generation, registry, id, project, bound, profile);
    let bound = boundInput(), inspected = previewRepair(bound);
    if (pinnedEscalation) {
      const original = bound;
      assert.equal(inspected.pinned, true);
      assert.equal(inspected.remainingDispatches, 2);
      assert.ok(inspected.packet.criteria.includes(compressionClaim));
      const unaffected = qualify('Replay.V', await check('Replay.V', 'passed'));
      const oldAcceptance = requirements().find(row => row.body === orderClaim);
      const removed = requirements().find(row => row.body === compressionClaim);
      assert.ok(removed && oldAcceptance);
      if (criterionChanged) {
        const amended = pipe('task.amend', { session, change: { kind: 'replace', criterion: oldAcceptance.seq, text: correctedCriterion } },
          task.taskId, approved.version);
        reapproveAfter(amended);
        assert.throws(() => previewRepair(boundInput()), /desktop-repair-handoff-evidence-changed/u);
        assert.equal(pipe('proposal.context', { session, item, stage }, task.taskId, approved.version), null);
        assert.equal(pipe('task.show', { session }, task.taskId).control.used, 2);
        assert.deepEqual(successor.calls(), ['qualification']);
        return;
      }
      const amend = removeRequirement(compressionClaim);
      refused('desktop-task-revision-changed', 'task.amend', amend, task.taskId, staleRevision);
      const command = randomUUID();
      const amendment = pipe('task.amend', amend, task.taskId, original.revision, command);
      assert.deepEqual(pipe('task.amend', amend, task.taskId, original.revision, command), amendment);
      refused('desktop-request-id-conflict', 'task.amend', { session, change: { kind: 'remove', criterion: oldAcceptance.seq } },
        task.taskId, original.revision, command);
      const active = requirements();
      assert.ok(active.some(row => row.body === sequenceClaim));
      assert.ok(!active.some(row => row.body === compressionClaim));
      assert.deepEqual(active.find(row => row.body === orderClaim), oldAcceptance);
      const control = pipe('task.show', { session }, task.taskId).control;
      assert.deepEqual([control.state, control.used, control.limit], ['paused', 2, 4]);
      assert.throws(() => previewRepair(original), /desktop-task-revision-changed|desktop-repair-handoff-task-changed|cowork-task-/u);
      reapproveAfter(amendment);
      bound = boundInput();
      assert.equal(pipe('check.status', { session, run_id: unaffected.proof.run_id }, task.taskId).status, 'passed');
      assert.throws(() => previewRepair({ ...bound, failedCheck: firstFailure.eventId }), /desktop-repair-handoff-evidence-changed/u);
      const context = pipe('proposal.context', { session, item, stage }, task.taskId, approved.version);
      assert.deepEqual(context, { failedCheck: secondFailure.eventId, retainedPrevious: second, observedKeys: [] });
      inspected = previewRepair(bound);
      assert.equal(inspected.evidenceRevision, original.revision);
      assert.deepEqual(inspected.packet.observations[0].runs, [secondFailure.eventId, firstFailure.eventId]);
      assert.ok(inspected.packet.criteria.includes(sequenceClaim));
      assert.ok(!inspected.packet.criteria.includes(compressionClaim));
      const bytes = readFileSync(sourceFile);
      writeFileSync(sourceFile, Buffer.concat([bytes, Buffer.from('// Changed after the retained check\n')]));
      try { assert.throws(() => previewRepair(bound), /desktop-repair-handoff-evidence-changed/u); }
      finally { writeFileSync(sourceFile, bytes); }
      assert.equal(previewRepair(bound).packetDigest, inspected.packetDigest);
      if (newerVerdict) {
        const accepted = { ...bound, operationId: randomUUID(), mode: 'escalate-once', route, packetDigest: inspected.packetDigest };
        api.confirmDesktopRemoteRepair(generation, registry, id, project, accepted, profile);
        writeFileSync(forceOrderPass, 'Replace the outcome on the same synthetic candidate');
        const next = qualify('Replay.O', await check('Replay.O', 'passed'));
        assert.equal(next.proof.subject_digest, secondFailure.proof.subject_digest);
        assert.throws(() => previewRepair(bound), /desktop-repair-handoff-evidence-changed/u);
        assert.equal(pipe('proposal.context', { session, item, stage }, task.taskId, approved.version), null);
        await assert.rejects(api.driveDesktopRemoteRepair(generation, registry, id, project, accepted, profile),
          /desktop-repair-handoff-evidence-changed/u);
        assert.equal(pipe('task.show', { session }, task.taskId).control.used, 2);
        assert.deepEqual(successor.calls(), ['qualification']);
        return;
      }
      assert.deepEqual(successor.calls(), ['qualification']);
    }
    let handoff = { ...bound, operationId: randomUUID(), mode: 'auto', route, packetDigest: inspected.packetDigest };
    if (pinnedEscalation) {
      await assert.rejects(api.driveDesktopRemoteRepair(generation, registry, id, project, handoff, profile), /desktop-remote-repair-packet-changed/u);
      handoff = { ...handoff, mode: 'escalate-once' };
      await assert.rejects(api.driveDesktopRemoteRepair(generation, registry, id, project, handoff, profile), /desktop-remote-repair-approval-changed/u);
      const confirmation = api.confirmDesktopRemoteRepair(generation, registry, id, project, handoff, profile);
      assert.equal(api.confirmDesktopRemoteRepair(generation, registry, id, project, handoff, profile), confirmation);
      assert.deepEqual(successor.calls(), ['qualification']);
    }
    const clients = new Set();
    const callFromProcess = (request, race) => new Promise((resolve, reject) => {
      const entry = pathToFileURL(join(generation, 'desktop-consumer.mjs')).href;
      const program = 'import {readFileSync,writeFileSync,existsSync} from "node:fs"; import {setTimeout as delay} from "node:timers/promises";' +
        'const {entry,args,race}=JSON.parse(readFileSync(0,"utf8"));const api=await import(entry);' +
        'if(race){writeFileSync(race.ready,String(process.pid));while(!existsSync(race.start)) await delay(20)}' +
        'try {console.log(JSON.stringify({pid:process.pid,result:await api.driveDesktopRemoteRepair(...args)}))}' +
        'catch(error){console.log(JSON.stringify({pid:process.pid,error:error.message}))}';
      const child = spawn(process.execPath, ['--input-type=module', '-e', program], {
        env: { ...env, XDG_STATE_HOME: process.env.XDG_STATE_HOME, PROJECT_GOVERNANCE_HOST_RESOURCES: process.env.PROJECT_GOVERNANCE_HOST_RESOURCES },
        stdio: ['pipe', 'pipe', 'pipe'], timeout: 20000,
      });
      let output = '', diagnostic = '';
      child.stdout.setEncoding('utf8').on('data', text => { output += text; });
      child.stderr.setEncoding('utf8').on('data', text => { diagnostic += text; });
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.on('close', code => {
        if (code !== 0) return reject(new Error(diagnostic || 'Hosted repair client exited before replying'));
        try { resolve(JSON.parse(output)); } catch (error) { reject(error); }
      });
      child.stdin.end(JSON.stringify({ entry, args: [generation, registry, id, project, request, profile], race }));
    });
    const send = async () => {
      if (!featureOnly && !resourceOnly && !pinnedEscalation) return api.driveDesktopRemoteRepair(generation, registry, id, project, handoff, profile);
      const reply = await callFromProcess(handoff);
      assert.equal(reply.error, undefined);
      clients.add(reply.pid);
      return reply.result;
    };
    let losingOperation;
    if (resourceOnly) {
      const before = pipe('task.show', { session }, task.taskId).control;
      assert.deepEqual([before.used, before.limit], [2, 3]);
      assert.equal(inspected.remainingDispatches, 1);
      const checkStatus = pipe('check.status', { session, run_id: secondFailure.proof.run_id }, task.taskId);
      assert.ok(JSON.stringify(checkStatus).includes(rawMarker), 'The predecessor check actually produced the local-only marker');
      const readInstalled = name => import(pathToFileURL(join(generation,
        'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
      const { ResourceRegistry } = await readInstalled('resources');
      const { workspaceClaim } = await readInstalled('workspace-claims');
      const resources = new ResourceRegistry(process.env.PROJECT_GOVERNANCE_HOST_RESOURCES);
      const competing = { ...handoff, operationId: randomUUID() };
      try {
        const lease = resources.acquire([workspaceClaim([project], 'exclusive', 'fixture:exclusive-workspace')], 'fixture-exclusive', 'fixture-workspace-held');
        try {
          const operations = [handoff, competing];
          const raceStart = join(controls, 'release-competing-clients');
          const raceFlags = operations.map(row => ({ ready: join(controls, 'ready-' + row.operationId), start: raceStart }));
          const replies = Promise.allSettled(operations.map((row, index) => callFromProcess(row, raceFlags[index])));
          const cutoff = Date.now() + 10000;
          try {
            while (!raceFlags.every(row => existsSync(row.ready))) {
              assert.ok(Date.now() < cutoff, 'Two clients did not reach the same start gate');
              await delay(30);
            }
          } finally { writeFileSync(raceStart, 'Permit both contenders to call the installed entry'); }
          const results = (await replies).map(row => {
            if (row.status === 'rejected') throw row.reason;
            return row.value;
          });
          assert.notEqual(results[0].pid, results[1].pid);
          assert.deepEqual(results.map(row => row.pid), raceFlags.map(row => Number(readFileSync(row.ready, 'utf8'))));
          const admitted = results.findIndex(row => /^WORKSPACE_BUSY:/u.test(row.error));
          assert.notEqual(admitted, -1, JSON.stringify(results));
          assert.match(results[1 - admitted].error, /desktop-repair-handoff-awaits-controller|controller-dispatch-outstanding/u);
          handoff = operations[admitted];
          losingOperation = operations[1 - admitted];
          assert.deepEqual(successor.calls(), ['qualification']);
          assert.equal(existsSync(successor.observed), false);
          const blocked = pipe('task.show', { session }, task.taskId).control;
          assert.deepEqual([blocked.used, blocked.limit, blocked.active], [2, 3, 'intent']);
          assert.deepEqual(resources.inspect().filter(row => row.state === 'held').map(row => row.operation), ['fixture-workspace-held']);
        } finally { resources.release(lease, 'fixture-writer-finished'); }
      } finally { resources.close(); }
    }
    let result = await send();
    if (featureOnly || duringNative || resourceOnly || pinnedEscalation) assert.notEqual(result.state, 'settled');
    const until = Date.now() + 35000;
    let correction;
    if (pinnedEscalation) {
      while (!existsSync(successor.entered)) {
        assert.ok(Date.now() < until, 'The approved successor did not start');
        await delay(40);
      }
      const approvedCriteria = JSON.parse(readFileSync(successor.entered, 'utf8'));
      assert.ok(approvedCriteria.includes(sequenceClaim) && approvedCriteria.includes(orderClaim));
      assert.ok(!approvedCriteria.includes(compressionClaim));
      assert.equal((await send()).state, 'submitted');
      assert.ok(clients.size > 1);
      writeFileSync(successor.release, 'Finish the one approved repair');
    }
    if (resourceOnly) {
      while (!existsSync(successor.entered)) {
        assert.ok(Date.now() < until, 'Winning worker never received its packet');
        await delay(50);
      }
      const inputLog = () => readFileSync(successor.observed, 'utf8').trim().split('\n').map(JSON.parse);
      const [observed] = inputLog();
      const received = JSON.parse(observed.input), transferred = JSON.parse(received.evidence);
      for (const marker of privateMarkers) assert.ok(
        ![observed.input, received.evidence, observed.cwd, ...observed.argv].some(value => value.includes(marker)),
        'The remote worker received private fixture data');
      assert.deepEqual(observed.environmentLeaks, []);
      assert.deepEqual(Object.keys(transferred).sort(), ['approvedCheckGuidance', 'criteria', 'diagnostic', 'file', 'interfaces', 'observations']);
      assert.deepEqual([transferred.file.path, ...transferred.interfaces.map(row => row.path)], ['replay.mjs', interfacePath]);
      assert.equal(transferred.file.contents, readFileSync(sourceFile, 'utf8'));
      assert.equal(transferred.interfaces[0].contents, interfaceSource);
      assert.ok(!observed.argv.some(argument => argument.startsWith('--add-dir')));
      assert.ok(!existsSync(join(observed.cwd, 'untracked.txt')) && !existsSync(join(observed.cwd, 'escape-link')));
      const view = pipe('task.show', { session }, task.taskId).control;
      assert.deepEqual([view.used, view.limit], [3, 3]);
      const refused = await callFromProcess(losingOperation);
      assert.match(refused.error, /desktop-repair-handoff-awaits-controller|controller-dispatch-outstanding/u);
      assert.deepEqual(pipe('task.show', { session }, task.taskId).control, view);
      assert.deepEqual(inputLog(), [observed]);
      const { ResourceRegistry } = await import(pathToFileURL(join(generation,
        'node_modules/@organta/project-governance/dist/engine/src/resources.js')).href);
      const resources = new ResourceRegistry(process.env.PROJECT_GOVERNANCE_HOST_RESOURCES);
      try {
        assert.deepEqual(resources.inspect().filter(row => row.state === 'held' && row.owner === 'task-controller:' + task.taskId)
          .map(row => row.operation), [handoff.operationId]);
      } finally { resources.close(); }
      writeFileSync(successor.release, 'Finish the one permitted successor');
    }
    if (duringNative) {
      while (!existsSync(successor.entered)) {
        assert.ok(Date.now() < until, 'The provider never entered the original hosted turn');
        await delay(70);
      }
      const originalCriteria = JSON.parse(readFileSync(successor.entered, 'utf8'));
      assert.ok(originalCriteria.includes(orderClaim));
      assert.ok(!originalCriteria.includes(correctedCriterion));
      const view = () => pipe('task.show', { session }, task.taskId);
      assert.equal(view().control.used, 3);
      const old = view().task.items.find(row => row.kind === 'acceptance' && !row.revoked && row.body === orderClaim);
      assert.ok(old);
      const draft = pipe('task.followup.capture', { session, text: 'actually keep that order even when IDs look numeric' }, task.taskId, approved.version);
      const edit = { session, followup: draft.id, change: { kind: 'replace', criterion: old.seq, text: correctedCriterion } };
      const editId = randomUUID(), oldRevision = approved.version;
      correction = pipe('task.amend', edit, task.taskId, oldRevision, editId);
      assert.deepEqual(pipe('task.amend', edit, task.taskId, oldRevision, editId), correction);
      assert.equal(view().task.version, correction.revision);
      assert.equal(view().control.used, 3);
      assert.deepEqual(successor.calls(), ['qualification']);
      writeFileSync(successor.release, 'Finish the unchanged original turn');
    }
    while (result.state !== 'settled') {
      assert.ok(Date.now() < until, 'Scripted successor never settled');
      await delay(150);
      result = await send();
    }
    assert.equal(result.outcome, 'proposed', JSON.stringify(result));
    assert.deepEqual(await send(), result);
    if (featureOnly) assert.ok(clients.size > 1, 'A new client recovered the original hosted operation');
    assert.deepEqual(successor.calls(), ['qualification', 'repair']);
    if (duringNative) {
      await assert.rejects(async () => api.applyDesktopLocalProposal(generation, registry, id, project, {
        taskId: task.taskId, revision: correction.revision, session, proposalOperation: handoff.operationId, proposalDigest: result.proposalDigest,
      }), /desktop-(?:proposal-|task-|plan-)|cowork-task-/);
      assert.equal(readFileSync(sourceFile, 'utf8'), source.replace('of ids', 'of [...ids].reverse()'));
      writeRequirements(true, interfaceSource, correctedCriterion);
      git('add', '--', prdPath, specPath, planPath);
      const revisedPlan = inspect();
      assert.notEqual(revisedPlan.definition_digest, plan.definition_digest);
      ({ task: approved } = pipe('task.plan.approve', { session, plan: revisedPlan }, task.taskId, correction.revision));
      const paused = pipe('task.show', { session }, task.taskId).control;
      assert.equal(paused.state, 'paused');
      assert.equal(paused.active, null);
      assert.equal(paused.used, 3);
      const resumed = pipe('task.control.apply', { session, command: 'resume', controlRevision: paused.controlRevision },
        task.taskId, approved.version);
      assert.equal(resumed.state, 'runnable');
      assert.equal(resumed.used, paused.used);
      assert.equal(resumed.limit, paused.limit);
      const nextOperation = await localAttempt(false);
      const currentPacket = local.packets.at(-1);
      const criteria = JSON.parse(currentPacket.goal).criteria;
      assert.ok(criteria.includes(correctedCriterion));
      assert.ok(criteria.includes(firstClaim));
      assert.ok(!criteria.includes(orderClaim));
      const passed = qualify('Replay.O', await check('Replay.O', 'passed'));
      const live = pipe('task.show', { session }, task.taskId);
      assert.equal(live.task.taskId, task.taskId);
      assert.equal(live.control.used, 4);
      const old = live.trace.stages.find(row => row.stage === 'batch' && row.revision === bound.revision);
      const current = live.trace.stages.find(row => row.stage === 'batch' && row.revision === approved.version);
      assert.deepEqual(old.remoteModels.map(row => row.operationId), [handoff.operationId]);
      assert.deepEqual(current.models.map(row => row.operationId), [nextOperation]);
      assert.ok(current.checks.some(row => row.id === passed.proof.run_id));
      return;
    }
    assert.equal(apply(handoff.operationId, result.proposalDigest).state, 'applied');
    assert.equal(readFileSync(sourceFile, 'utf8'), source);
    git('add', '--', 'replay.mjs');
    if (pinnedEscalation) {
      for (const checkItem of ['Replay.V', 'Replay.O', 'Replay.R']) await check(checkItem, 'passed');
      assert.deepEqual(pipe('task.routing.read', { session }, task.taskId), pin);
      const view = pipe('task.show', { session }, task.taskId);
      assert.deepEqual([view.control.used, view.control.limit, view.control.active], [3, 4, null]);
      const reviewRequest = { ...scope(), operationId: randomUUID() };
      const review = command => api.desktopFeatureReview(generation, registry, id, project, command, profile);
      const reviewed = await review({ action: 'preview', request: reviewRequest });
      await assert.rejects(review({ action: 'drive', request: { ...reviewRequest, expected: reviewed.identity } }), /desktop-feature-review-pin-conflict/u);
      refused('desktop-feature-review-required', 'check.verifyStage', { session, stage: 'feature-review' }, task.taskId, approved.version);
      assert.deepEqual(reviewer.calls(), ['qualification']);
      assert.deepEqual(successor.calls(), ['qualification', 'repair']);
      return;
    }
    if (resourceOnly) {
      await check('Replay.O', 'passed');
      const view = pipe('task.show', { session }, task.taskId);
      assert.deepEqual([view.control.used, view.control.limit], [3, 3]);
      assert.deepEqual(view.trace.stages.find(row => row.stage === 'batch' && row.revision === approved.version)
        .remoteModels.map(row => row.operationId), [handoff.operationId]);
      assert.deepEqual(successor.calls(), ['qualification', 'repair']);
      return;
    }
    repairedFrom = { proposalOperation: handoff.operationId, failedCheck: secondFailure.eventId };
  }
  const review = command => api.desktopFeatureReview(generation, registry, id, project, command, profile);
  const reviewRequest = () => ({ taskId: task.taskId, revision: approved.version, session, operationId: randomUUID() });
  const driveReview = async (request, expected) => {
    const stopAt = Date.now() + 110000;
    const { taskId, session, revision } = request, scope = { taskId, session, revision };
    let result = await review({ action: 'drive', request: { ...request, expected } });
    const submitted = await review({ action: 'read', request: scope });
    assert.equal(submitted.operationId, request.operationId);
    while (result.state !== 'settled') {
      assert.ok(Date.now() < stopAt, 'Independent review did not settle');
      await delay(250);
      result = await review({ action: 'resume', request: scope });
      assert.equal(result.operationId, request.operationId);
    }
    if (!result.review) {
      const job = join(installed.repository.storeDirectory, 'feature-reviews', request.operationId, 'job');
      const load = name => existsSync(join(job, name)) ? JSON.parse(readFileSync(join(job, name), 'utf8')) : null;
      const native = load('result.json'), completion = load('provider-result.json'), face = completion?.completion;
      let answer;
      try { answer = JSON.parse(face?.answer); } catch { /* Capture only structure from native evidence. */ }
      t.diagnostic(JSON.stringify({ reason: result.reason, native: native?.state, nativeReason: native?.reason,
        provider: completion?.state, stated: face?.outcome, keys: answer && Object.keys(answer),
        coverCount: answer?.covered?.length, findCount: answer?.findings?.length, fenced: face?.answer?.startsWith('```'),
        findingKeys: answer?.findings?.map(row => Object.keys(row)), verdict: answer?.verdict,
        permissions: completion?.identity?.permissions, remaining: face?.remaining?.length }));
    }
    assert.ok(result.review, 'Independent reviewer returned no qualified verdict');
    assert.deepEqual((await review({ action: 'drive', request: { ...request, expected } })).review, result.review);
    assert.deepEqual((await review({ action: 'read', request: scope })).review, result.review);
    return result.review;
  };
  if (independent && !whole) {
    candidate(scripted ? `export function replay(store, ids) {
  for (const id of ids) {
    if (id === "") continue;
    if (id === "late") { store.ids['add'](id); continue; }
    if (!store.ids.has(id)) store.write(id);
  }
}
` :
      source.replace('if (!store.ids.has(id))', 'if (id !== "late" && !store.ids.has(id))'));
    for (const item of ['Replay.V', 'Replay.R', 'Replay.O']) await check(item, 'passed');
    await assert.rejects(preview(), /desktop-feature-review-required/);
    const earlier = reviewRequest(), earlierPreview = await review({ action: 'preview', request: earlier });
    assert.equal(earlierPreview.model, reviewer?.model ?? 'claude-opus-5-5');
    const failed = await driveReview(earlier, earlierPreview.identity);
    assert.equal(failed.verdict, 'findings');
    assert.ok(failed.findings.some(row => row.path === 'replay.mjs'));
    if (reviewer) assert.deepEqual(failed.findings.map(row => row.message).sort(), [
      'The repair bypasses the persistent store for a queued edit.',
      'The repair silently ignores a valid empty string ID.',
    ]);
    await assert.rejects(preview(), /desktop-feature-review-findings/);
    const repeat = reviewRequest(), sameInput = await review({ action: 'preview', request: repeat });
    await assert.rejects(review({ action: 'drive', request: { ...repeat, expected: sameInput.identity } }), /desktop-feature-review-findings/);
    candidate(source);
    await assert.rejects(preview(), /desktop-stage-evidence-incomplete/);
  }
  if (!whole) candidate(source);
  const units = await check('Replay.V', 'passed');
  const architecture = await check('Replay.R', 'passed');
  const order = await check('Replay.O', 'passed');
  let lesson, verifiedRepair, savedDraft, lessonReviewer;
  if (learning) {
    const passed = qualify('Replay.O', order);
    const repair = { ...scope(), ...repairedFrom, passingCheck: passed.eventId };
    const inspected = taskLesson({ action: 'read' });
    assert.deepEqual(inspected.lessons, []);
    assert.equal(inspected.repair.before, failedSubjects[1]);
    assert.equal(inspected.repair.after, passed.proof.subject_digest);
    assert.equal(inspected.repair.passedRun, order.run_id);
    const previewRepair = (repairId = inspected.repair.id, subject = scope()) =>
      api.desktopLessonReviewEvidence(generation, registry, id, project, subject, repairId);
    const pair = await previewRepair();
    assert.equal(pair.path, 'replay.mjs');
    assert.equal(pair.check.item, 'Replay.O');
    assert.equal(pair.baseline.outcome, 'failed');
    assert.equal(pair.fixed.outcome, 'passed');
    assert.deepEqual(pair.requirements, [firstClaim, orderClaim]);
    assert.equal(pair.baseline.source, replaySource.replace('of ids', 'of [...ids].reverse()'));
    assert.equal(pair.fixed.source, replaySource);
    assert.equal(pair.baseline.sourceDigest, sha(pair.baseline.source));
    assert.equal(pair.fixed.sourceDigest, sha(pair.fixed.source));
    assert.equal(pair.baseline.subject, failedSubjects[1]);
    assert.equal(pair.fixed.run, order.run_id);
    assert.ok(!JSON.stringify(pair).includes(rawMarker.trim()));
    assert.ok(!JSON.stringify(pair).includes(root), 'The packet exposes no host paths');
    writeFileSync(sourceFile, '// Different live worktree\n');
    try { assert.deepEqual(await previewRepair(), pair); }
    finally { writeFileSync(sourceFile, source); }
    const failedDirectory = join(installed.repository.storeDirectory, 'evidence/project-governance/check-runs', pair.baseline.run);
    const run = JSON.parse(readFileSync(join(failedDirectory, 'run.json'), 'utf8'));
    const index = run.scope.records.findIndex(record => record.path === 'replay.mjs');
    assert.ok(index >= 0);
    const snapshot = join(failedDirectory, 'packet', `${index}-after.source`), parked = join(controls, 'parked-review-evidence');
    const recordRepair = (input = repair) => api.recordDesktopRepair(generation, registry, id, project, input);
    if (lane === 'repair-pair') {
      const other = qualify('Replay.V', units);
      assert.throws(() => recordRepair({ ...repair, passingCheck: other.eventId }), /desktop-repair-not-comparable/);
      const checker = join(project, 'config/validation/packs/replay-order.yaml'), original = readFileSync(checker, 'utf8');
      try {
        const changed = JSON.parse(original);
        changed.commands[0].run[3] += '\n// Deliberately different checker revision.';
        writeFileSync(checker, JSON.stringify(changed));
        git('add', '--', 'config/validation/packs/replay-order.yaml');
        refused('desktop-check-candidate-unavailable', 'check.capture', { session, verificationItem: 'Replay.O' },
          task.taskId, approved.version);
      } finally {
        writeFileSync(checker, original);
        git('add', '--', 'config/validation/packs/replay-order.yaml');
      }
      writeFileSync(skipOrder, 'Do not exercise the ordering assertion');
      try {
        const skipped = startCheck('Replay.O');
        await awaitCheck(skipped, 'passed');
        const originalSkippedRun = JSON.parse(readFileSync(join(failedDirectory, '..', skipped.run_id, 'result.json'), 'utf8'));
        assert.equal(originalSkippedRun.results.find(pack => pack.pack_id === 'replay-order').commands[0].status, 'not-applicable');
        refused('desktop-check-proof-unqualified', 'check.qualify', { session, verificationItem: 'Replay.O', ...skipped },
          task.taskId, approved.version);
        assert.throws(() => recordRepair({ ...repair, passingCheck: sha(skipped.run_id) }), /desktop-repair-evidence-order-unavailable/);
      } finally { rmSync(skipOrder); }
    }
    renameSync(snapshot, parked);
    try {
      await assert.rejects(previewRepair(), /desktop-lesson-review-source-unavailable/);
      assert.throws(() => recordRepair(), /desktop-repair-source-unavailable/);
      writeFileSync(snapshot, pair.baseline.source, { mode: 0o400, flag: 'wx' });
      await assert.rejects(previewRepair(), /desktop-lesson-review-source-changed/);
      assert.throws(() => recordRepair(), /desktop-repair-source-changed/);
    } finally {
      rmSync(snapshot, { force: true });
      renameSync(parked, snapshot);
    }
    assert.deepEqual(await previewRepair(), pair);
    await assert.rejects(previewRepair(sha('a different repair')), /desktop-lesson-review-repair-changed/);
    await assert.rejects(previewRepair(undefined, { ...scope(), revision: approved.version - 1 }), /desktop-lesson-task-changed/);
    const specFile = join(project, specPath), approvedSpec = readFileSync(specFile);
    writeFileSync(specFile, approvedSpec.toString().replace('first-arrival order', 'lexical order'));
    try { await assert.rejects(previewRepair(), /desktop-plan-specification-changed/); }
    finally { writeFileSync(specFile, approvedSpec); }
    let reviewRequest = { ...scope(), repair: inspected.repair.id, operationId: randomUUID() };
    const previewReview = () => lessonReview({ action: 'preview', request: reviewRequest });
    await assert.rejects(previewReview(), /desktop-lesson-review-route-unavailable/);
    lessonReviewer = await scriptedReleaseProvider(generation, controls, registry, id, undefined, { lessonReview: true });
    let ready = await previewReview();
    assert.equal(ready.model, lessonReviewer.model);
    assert.equal(ready.packet, pair.identity);
    assert.deepEqual(lessonReviewer.calls(), ['qualification']);
    const approveReview = expected => lessonReview({ action: 'approve', request: { ...reviewRequest, expected } });
    await assert.rejects(approveReview(sha('different packet')), /desktop-lesson-review-packet-changed/);
    const policy = readFileSync(lessonReviewer.policyFile);
    writeFileSync(lessonReviewer.policyFile, Buffer.concat([policy, Buffer.from('\n')]));
    try { await assert.rejects(approveReview(ready.identity), /desktop-lesson-review-packet-changed/); }
    finally { writeFileSync(lessonReviewer.policyFile, policy); }
    renameSync(snapshot, parked);
    try { await assert.rejects(approveReview(ready.identity), /desktop-lesson-review-source-unavailable/); }
    finally { renameSync(parked, snapshot); }
    assert.deepEqual(lessonReviewer.calls(), ['qualification']);
    // Hold the workspace after exact approval. A changed route or grant must stop it on reopen.
    const module = name => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
    const { ResourceRegistry, resourceRegistryPath } = await module('resources');
    const { workspaceClaim } = await module('workspace-claims');
    const resources = new ResourceRegistry(process.env.PROJECT_GOVERNANCE_HOST_RESOURCES ?? resourceRegistryPath());
    try {
      for (const cut of ['route', 'snapshot', 'grant']) {
        const held = resources.acquire([workspaceClaim([project], 'exclusive', 'fixture-review-cut')], 'fixture-review-cut', randomUUID());
        try { await assert.rejects(approveReview(ready.identity), /WORKSPACE_BUSY/); }
        finally { resources.release(held, 'fixture-review-cut-ended'); }
        assert.equal((await lessonReview({ action: 'read', request: scope() })).operationId, ready.operationId);
        const changed = cut === 'route' ? lessonReviewer.policyFile : cut === 'snapshot' ? snapshot :
          join(installed.repository.storeDirectory, 'lesson-reviews', ready.operationId, 'admission.json');
        const beforeCut = readFileSync(changed);
        if (cut === 'snapshot') renameSync(snapshot, parked);
        else writeFileSync(changed, cut === 'route' ? Buffer.concat([beforeCut, Buffer.from('\n')]) :
          JSON.stringify({ ...JSON.parse(beforeCut), bindingDigest: sha('different grant') }));
        try {
          const withdrawn = await lessonReview({ action: 'resume', request: scope() });
          assert.deepEqual(withdrawn.result, { outcome: 'unavailable', reason: 'not-started', mayRetry: true });
        } finally {
          if (cut === 'snapshot') renameSync(parked, snapshot);
          else writeFileSync(changed, beforeCut);
        }
        assert.deepEqual(lessonReviewer.calls(), ['qualification']);
        reviewRequest = { ...reviewRequest, operationId: randomUUID() };
        ready = await previewReview();
      }
    } finally { resources.close(); }
    const suggested = await settleLessonReview(reviewRequest, ready.identity);
    assert.equal(suggested.result.outcome, 'suggested');
    assert.equal(suggested.result.wording.action, 'Walk the queue without sorting or reversing it.');
    assert.deepEqual(taskLesson({ action: 'read' }).lessons, []);
    assert.deepEqual(lessonReviewer.calls(), ['qualification', 'lesson']);
    await assert.rejects(lessonReview({ action: 'preview', request: { ...reviewRequest, operationId: randomUUID() } }),
      /desktop-lesson-review-allowance-unavailable/);
    const reviewStage = pipe('task.show', { session }, task.taskId).trace.stages.find(stage => stage.stage === 'lesson-review');
    assert.deepEqual(reviewStage.remoteModels.map(row => row.operationId), [ready.operationId]);
    savedDraft = { action: 'save', id: randomUUID(), command: randomUUID(), repair: inspected.repair.id,
      expected: null, useWitness: true, wording: {
      ...suggested.result.wording, diagnostic: 'Sorting or reversing a pending queue changes persistence order.',
    } };
    const saved = taskLesson(savedDraft);
    assert.deepEqual(taskLesson(savedDraft), saved);
    [lesson] = saved.lessons;
    assert.equal(lesson.state, 'draft');
    assert.equal(lesson.revision, '1');
    verifiedRepair = recordRepair();
    if (lane === 'repair-pair') {
      renameSync(snapshot, parked);
      try { assert.deepEqual(recordRepair(), verifiedRepair, 'A previously recorded pair remains exact history'); }
      finally { renameSync(parked, snapshot); }
    }
  }
  const verify = stage => pipe('check.verifyStage', { session, stage }, task.taskId, approved.version);
  let reviewEvidence;
  if (independent) {
    refused('desktop-feature-review-required', 'check.verifyStage', { session, stage: 'feature-review' }, task.taskId, approved.version);
    const request = reviewRequest(), prepared = await review({ action: 'preview', request });
    candidate(source + '// Changed since the operator inspected the packet.\n');
    await assert.rejects(review({ action: 'drive', request: { ...request, expected: prepared.identity } }), /desktop-feature-review/);
    candidate(source);
    const accepted = await driveReview(request, prepared.identity);
    assert.equal(accepted.verdict, 'passed', JSON.stringify(accepted.findings));
    reviewEvidence = accepted.evidence;
    assert.equal(verify('feature-review').featureReview, accepted.evidence);
    if (reviewer) assert.deepEqual(reviewer.calls(), whole ? ['qualification', 'review'] : ['qualification', 'review', 'review']);
  }
  if (featureOnly) {
    const repaired = qualify('Replay.O', order);
    const repair = api.recordDesktopRepair(generation, registry, id, project, { ...scope(), ...repairedFrom, passingCheck: repaired.eventId });
    const batch = verify('batch'), feature = verify('feature-review');
    assert.equal(repair.before, failedSubjects[1]);
    assert.equal(repair.after, batch.candidate);
    assert.equal(feature.candidate, batch.candidate);
    assert.equal(feature.featureReview, reviewEvidence);
    const reopened = pipe('task.show', { session }, task.taskId);
    assert.equal(reopened.task.taskId, task.taskId);
    assert.equal(reopened.task.version, approved.version);
    assert.equal(reopened.control.used, 4);
    assert.deepEqual(reopened.trace.stages.find(row => row.stage === 'batch' && row.revision === approved.version)
      .remoteModels.map(row => row.model), [successor.model]);
    assert.deepEqual(reopened.trace.stages.find(row => row.stage === 'feature-review' && row.revision === approved.version)
      .remoteModels.map(row => row.model), [reviewer.model]);
    assert.equal(existsSync(destination), false);
    return;
  }
  let originalArtifact, builtBytes, buildArtifact;
  if (documentationReuse) {
    const workflow = command => api.desktopReleaseWorkflow(generation, registry, id, project, command, profile);
    const original = { ...request(), operationId: randomUUID() };
    const build = { ...original, item: 'Replay.I', workflow: workflowName };
    const inspected = await workflow({ action: 'preview', request: build });
    let history = await workflow({ action: 'approve', request: { ...build, expected: inspected.identity } });
    if (drift) {
      const nativeState = () => readLedger(db =>
        db.prepare('SELECT state FROM engine_run WHERE operation_id=?').get(original.operationId)?.state);
      const deadline = Date.now() + 25000;
      while (['queued', 'running', 'reconciling', undefined].includes(nativeState())) {
        assert.ok(Date.now() < deadline, 'The native package owner did not finish');
        await delay(100);
      }
      assert.equal(nativeState(), 'succeeded');
      assert.equal(history.finished, false);
      candidate(source + '\n// The staged release input changed before qualification.\n');
    }
    const deadline = Date.now() + 25000;
    while (!history.finished) {
      assert.ok(Date.now() < deadline, 'The package workflow did not settle');
      await delay(200);
      history = await workflow({ action: 'resume', request: original });
    }
    if (drift) {
      assert.equal(history.state, 'blocked', JSON.stringify(history));
      assert.equal(history.reason, 'release-target-inputs-changed');
      assert.deepEqual(await workflow({ action: 'resume', request: original }), history);
      candidate(source);
      await assert.rejects(preview(), /desktop-release-artifact-required/);
      const retry = { ...build, operationId: randomUUID() };
      const fresh = await workflow({ action: 'preview', request: retry });
      let current = await workflow({ action: 'approve', request: { ...retry, expected: fresh.identity } });
      const retryDeadline = Date.now() + 25000;
      while (!current.finished) {
        assert.ok(Date.now() < retryDeadline, 'The new package workflow did not settle');
        await delay(200);
        current = await workflow({ action: 'resume', request: retry });
      }
      assert.equal(current.state, 'succeeded', JSON.stringify(current));
      assert.deepEqual(await workflow({ action: 'resume', request: original }), history);
      assert.ok((await preview()).artifacts.length);
      assert.equal(existsSync(destination), false);
      return;
    }
    assert.equal(history.state, 'succeeded', JSON.stringify(history));
    assert.equal((await preview()).targetReuse, undefined);
    const oldNote = readFileSync(join(project, operatorNote), 'utf8');
    writeFileSync(join(project, operatorNote), oldNote + '\nA wording change.\n');
    git('add', '--', operatorNote);
    for (const item of ['Replay.V', 'Replay.R', 'Replay.O']) await check(item, 'passed');
    if (overlap) await assert.rejects(preview(), /desktop-release-artifact-required/);
    else {
      const runs = pipe('task.show', { session }, task.taskId).trace.stages.flatMap(stage => stage.workflows ?? []);
      assert.equal(runs.length, 1);
      assert.deepEqual((await preview()).targetReuse, [
        { requirement: 'offline-replay', runId: runs[0].runId, originalTree: inspected.candidateTree },
      ]);
    }
    assert.equal(existsSync(destination), false);
    return;
  }
  if (whole) {
    await assert.rejects(preview(), withDevice ? /desktop-release-target-evidence-required/ : /desktop-release-artifact-required/);
    const simulator = withDevice ? simctl(['create', 'Governance repair-to-release proof', simulatorType, simulatorRuntime]) : null;
    if (simulator) {
      t.after(() => {
        try { simctl(['shutdown', simulator]); } catch { /* The workflow normally shuts down its own device. */ }
        simctl(['delete', simulator]);
      });
      assert.match(simulator, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu);
    }
    const workflow = command => api.desktopReleaseWorkflow(generation, registry, id, project, command, profile);
    const scope = { taskId: task.taskId, revision: approved.version, session, operationId: randomUUID() };
    const request = { ...scope, item: 'Replay.I', workflow: workflowName, ...(simulator ? { simulator } : {}) };
    const inspected = await workflow({ action: 'preview', request });
    assert.equal(inspected.candidateTree, git('write-tree'));
    const workflowApproval = { action: 'approve', request: { ...request, expected: inspected.identity } };
    if (withDevice) {
      writeFileSync(sourceFile, source + '// Unstaged drift before device approval\n');
      try { await assert.rejects(workflow(workflowApproval), /git diff --quiet/); }
      finally { writeFileSync(sourceFile, source); }
    }
    let history = await workflow(workflowApproval);
    const until = Date.now() + (withDevice ? 455000 : 25000);
    while (!history.finished) {
      assert.ok(Date.now() < until, 'Original package workflow did not settle');
      await delay(200);
      history = await workflow({ action: 'resume', request: scope });
    }
    assert.equal(history.state, 'succeeded', JSON.stringify(history));
    assert.equal(history.operationId, scope.operationId);
    assert.deepEqual(await workflow({ action: 'read', request: scope }), history);
    const outputs = join(installed.repository.storeDirectory, 'workflow-runs');
    const files = readdirSync(outputs, { recursive: true, encoding: 'utf8' }).filter(path => path.endsWith('/' + buildName));
    assert.equal(files.length, 1);
    originalArtifact = join(outputs, files[0]);
    builtBytes = readFileSync(originalArtifact);
    if (withDevice) {
      const bundles = readdirSync(outputs, { recursive: true, encoding: 'utf8' }).filter(path => path.endsWith('/result.xcresult'));
      assert.equal(bundles.length, 1);
      const bundle = join(outputs, bundles[0]);
      const app = 'GovernanceMobileRestore.app';
      const testedApp = join(bundle, '..', 'derived', 'Build', 'Products', 'Debug-iphonesimulator', app);
      assert.equal(readFileSync(join(testedApp, 'replay.mjs'), 'utf8'), source);
      for (const name of ['replay.mjs', 'GovernanceMobileRestore', 'Info.plist']) {
        const packaged = execFileSync('/usr/bin/unzip', ['-p', originalArtifact, app + '/' + name], { timeout: 10000 });
        assert.deepEqual(packaged, readFileSync(join(testedApp, name)), name + ' differs from the tested app');
      }
      renameSync(bundle, bundle + '.withheld');
      try { await assert.rejects(preview(), /desktop-release-target-evidence-required/); }
      finally { renameSync(bundle + '.withheld', bundle); }
      const { devices } = JSON.parse(simctl(['list', 'devices', '--json']));
      assert.equal(devices[simulatorRuntime].find(row => row.udid === simulator)?.state, 'Shutdown');
    } else assert.equal(gunzipSync(builtBytes).toString(), source);
    const taskView = pipe('task.show', { session }, task.taskId);
    assert.equal(taskView.control.used, 5);
    const stage = taskView.trace.stages.find(row => row.stage === 'batch' && row.revision === approved.version);
    assert.deepEqual(stage.models.map(row => row.thinking), [false, true]);
    assert.deepEqual(stage.remoteModels.map(row => row.model), [successor.model]);
    assert.equal(stage.workflows.length, 1);
    assert.doesNotMatch(JSON.stringify(taskView.trace), /private synthetic reasoning/);
  }
  if (artifactLane) {
    await assert.rejects(preview(), /desktop-release-artifact-required/);
    const policy = defaultPolicy(), deadline = Date.now() + 200000;
    buildArtifact = async mode => {
      const recipe = parseRecipe({ version: 1, id: 'release-package', workspace: project, resources: [],
        inputs: [planPath, specPath, prdPath, 'replay.mjs', buildPath].map(path => ({ path, digest: sha(readFileSync(join(project, path))) })),
        operations: { package: { argv: [realpathSync(process.execPath), buildPath, mode], cwd: project, effect: 'local' } },
        stages: [{ id: 'build', operation: 'package', deadlineMs: 12000 }], releaseArtifact: { stage: 'build', name: buildName },
        deadlineMs: 20000, policyRevision: policy.revision, claims: ['Package the platform-neutral replay module'] });
      const database = join(installed.repository.storeDirectory, 'harness.db'), store = new Store(database);
      const authority = { operation: 'check', scope: [project], targets: [], destination: null, policyRevision: policy.revision };
      let action;
      try { action = authorizeAction(store, proposeAction(store, task.taskId, authority), authority, policy, project); }
      finally { store.close(); }
      const assignment = { item: 'Replay.I', stage: 'batch' };
      const grant = await api.approveDesktopWorkflow(generation, registry, id, project, { taskId: task.taskId, expectedRevision: approved.version,
        session, planDigest: plan.definition_digest, assignment, recipe, enrollmentId: randomUUID(), expiresAt: new Date(deadline + 60000).toISOString() });
      const binding = { taskId: task.taskId, taskVersion: approved.version, actionId: action.actionId, authorityRef: `workspace-workflow:${grant.id}`,
        recipe, recipeDigest: recipeDigest(recipe), operationId: randomUUID() };
      const input = { run: binding, session, planDigest: plan.definition_digest, ...assignment, deadline, dispatchLimit: 3 };
      const pollUntil = Date.now() + 30000;
      let state;
      do {
        assert.ok(Date.now() < pollUntil, 'Original package workflow did not settle');
        state = await api.driveDesktopWorkflow(generation, registry, id, project, input);
        assert.notEqual(state.run?.state, 'unknown');
        if (state.dispatch?.state !== 'settled') await delay(250);
      } while (state.dispatch?.state !== 'settled');
      return state.run;
    };
    assert.equal((await buildArtifact('omit')).state, 'failed');
    await assert.rejects(preview(), /desktop-release-artifact-required/);
    const built = await buildArtifact('build');
    assert.equal(built.state, 'succeeded');
    originalArtifact = join(installed.repository.storeDirectory, 'workflow-runs', built.id, 'commands', `${built.id}-0-artifacts`, buildName);
    builtBytes = readFileSync(originalArtifact);
    assert.equal(gunzipSync(builtBytes).toString(), source);
    const originalStat = statSync(originalArtifact);
    writeFileSync(originalArtifact, 'Modified after the workflow sealed it');
    await assert.rejects(preview(), /desktop-release-artifact-required/);
    writeFileSync(originalArtifact, builtBytes);
    utimesSync(originalArtifact, originalStat.atime, originalStat.mtime);
    candidate(source + '// Different staged tree with the same public behavior.\n');
    for (const item of ['Replay.V', 'Replay.R', 'Replay.O']) await check(item, 'passed');
    await assert.rejects(preview(), /desktop-release-artifact-required/);
    candidate(source);
  }
  const batch = verify('batch'), feature = verify('feature-review');
  assert.deepEqual(batch.obligations.map(row => [row.item, row.runId]), [['Replay.V', units.run_id], ['Replay.O', order.run_id]]);
  assert.deepEqual(feature.obligations.map(row => [row.item, row.runId]), [['Replay.R', architecture.run_id]]);
  assert.equal(batch.candidate, feature.candidate);
  if (whole) {
    assert.equal(feature.featureReview, reviewEvidence);
    for (const failed of failedSubjects) assert.notEqual(batch.candidate, failed);
  }
  const inspected = await preview(), fixed = inspected.candidateCommit;
  if (artifactLane || whole) assert.deepEqual(inspected.artifacts, [{ name: buildName, digest: sha(builtBytes), bytes: builtBytes.length }]);
  assert.equal(inspected.revision, approved.version);
  assert.equal(inspected.planDigest, plan.definition_digest);
  assert.equal((await preview()).evidenceDigest, inspected.evidenceDigest);
  await assert.rejects(approve(inspected, sha('foreign verification')), /desktop-release-rehearsal-verification-changed/);
  await assert.rejects(release({ action: 'approve', request: { ...request(), candidateCommit: fixed } }), /desktop-release-rehearsal-evidence-required/);
  const grant = await approve(inspected);
  assert.equal(grant.publication.candidate.candidateSha, fixed);
  assert.equal(grant.publication.candidate.proofPlanDigest, plan.definition_digest);
  assert.deepEqual(grant.publication.claims, [firstClaim, orderClaim]);
  assert.deepEqual(await approve(inspected), grant);
  writeFileSync(sourceFile, source + '// Unstaged drift\n');
  await assert.rejects(run(), /release-rehearsal-proof-changed/);
  assert.equal(readdirSync(destination, { recursive: true }).filter(file => String(file).endsWith('.json')).length, 0);
  writeFileSync(sourceFile, source);
  const read = () => release({ action: 'read', taskId: task.taskId });
  if (withDevice) {
    const ledger = new DatabaseSync(databasePath, { timeout: 5000 });
    let recordedEffect;
    try {
      // The destination commits its receipt before the host can persist the result.
      ledger.exec(`CREATE TRIGGER fixture_drop_release_result BEFORE INSERT ON ledger
        WHEN NEW.kind='release-rehearsal-result' BEGIN SELECT RAISE(ABORT, 'fixture release result lost'); END`);
      await assert.rejects(run(), /fixture release result lost/);
      const recorded = readdirSync(destination, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.json'));
      assert.equal(recorded.length, 1);
      recordedEffect = join(destination, recorded[0]);
      const unresolved = await read();
      assert.equal(unresolved.operationId, operationId);
      assert.equal(unresolved.state, 'unknown');
      ledger.exec('DROP TRIGGER fixture_drop_release_result');
    } finally { ledger.close(); }
    // During an outage the original receipt cannot be observed. Reconciliation must not create another one.
    const hidden = recordedEffect + '.withheld';
    renameSync(recordedEffect, hidden);
    try {
      assert.equal((await run()).state, 'unknown');
      assert.equal(existsSync(recordedEffect), false);
    } finally { renameSync(hidden, recordedEffect); }
  }
  const outcome = await run();
  assert.equal(outcome.state, 'published');
  assert.equal((await read()).receipt, outcome.readbackIdentity);
  await assert.rejects(approve(await preview(randomUUID())), /desktop-release-rehearsal-evidence-already-approved/);
  if (artifactLane) {
    assert.equal((await buildArtifact('omit')).state, 'failed');
    await assert.rejects(preview(randomUUID()), /desktop-release-artifact-required/);
    rmSync(originalArtifact);
    const history = await read();
    assert.equal(history.artifactsAvailable, true);
    assert.deepEqual(history.artifacts, inspected.artifacts);
    const retained = readdirSync(destination, { recursive: true }).filter(path => String(path).endsWith('/' + buildName));
    assert.equal(retained.length, 1);
    const retainedPath = join(destination, retained[0]);
    assert.deepEqual(readFileSync(retainedPath), builtBytes);
    chmodSync(retainedPath, 0o600);
    writeFileSync(retainedPath, 'Corrupt the destination file after confirmed delivery');
    chmodSync(retainedPath, 0o400);
    assert.equal((await read()).artifactsAvailable, false);
    assert.equal((await read()).receipt, outcome.readbackIdentity);
  }
  if (whole) {
    rmSync(originalArtifact);
    const history = await read();
    assert.equal(history.revision, approved.version);
    assert.equal(history.artifactsAvailable, true);
    const retained = readdirSync(destination, { recursive: true, encoding: 'utf8' }).filter(path => path.endsWith('/' + buildName));
    assert.equal(retained.length, 1);
    const retainedBytes = readFileSync(join(destination, retained[0]));
    assert.deepEqual(retainedBytes, builtBytes);
    const packagedSource = withDevice
      ? execFileSync('/usr/bin/unzip', ['-p', join(destination, retained[0]), 'GovernanceMobileRestore.app/replay.mjs'], { timeout: 10000 })
      : gunzipSync(retainedBytes);
    assert.equal(packagedSource.toString(), source);
    const { replay } = await import('data:text/javascript;base64,' + packagedSource.toString('base64'));
    const writes = [], ids = new Set(), store = { ids, write(id) { ids.add(id); writes.push(id); } };
    replay(store, ['b', 'a', 'b', '', 'c']);
    replay(store, ['a', '', 'c']);
    assert.deepEqual(writes, ['b', 'a', '', 'c']);
    if (!learning) {
      writeFileSync(forceOrderFailure, 'Inject an inconsistent outcome on the same bytes.');
      const sameCandidateReview = reviewRequest();
      assert.equal((await review({ action: 'preview', request: sameCandidateReview })).revision, approved.version);
      const contradictory = await check('Replay.O', 'failed');
      const { proof } = pipe('check.recordDefect', { session, verificationItem: 'Replay.O', ...contradictory }, task.taskId, approved.version);
      assert.equal(proof.subject_digest, batch.candidate);
      await assert.rejects(review({ action: 'preview', request: sameCandidateReview }), /desktop-feature-review-checks-incomplete/);
      await assert.rejects(preview(randomUUID()), /desktop-stage-evidence-contradictory/);
    }
  }
  assert.equal((await read()).operationId, operationId);
  writeFileSync(sourceFile, '// Later edit\n');
  assert.deepEqual(await run(), outcome);
  const receipts = readdirSync(destination, { recursive: true }).filter(file => String(file).endsWith('.json'));
  assert.equal(receipts.length, 1);
  const receipt = JSON.parse(readFileSync(join(destination, receipts[0]), 'utf8'));
  assert.equal(receipt.artifact, fixed);
  if (artifactLane || whole) assert.deepEqual(receipt.artifacts, inspected.artifacts);
  assert.equal(receipt.evidence, grant.publication.evidenceDigest);
  if (withDevice) t.diagnostic(JSON.stringify({ approvedRevision: approved.version, candidate: fixed,
    tree: git('show', '-s', '--format=%T', fixed), runtime: simulatorRuntime, test: mobileRestorationTest,
    artifact: inspected.artifacts[0].digest, publicationEvidence: receipt.evidence }));
  assert.equal(git('show', `${fixed}:replay.mjs`), source.trim());
  assert.ok(git('show', `${fixed}:${prdPath}`).includes(orderClaim));
  assert.ok(git('show', `${fixed}:${specPath}`).includes('Replay.Order'));
  assert.equal(git('rev-parse', 'HEAD'), originalHead);
  assert.deepEqual(readFileSync(join(primary, '.git/config')), config);

  if (learning) {
    assert.equal(nativeGraphRunning(), false);
    const backlog = projectedPositions();
    assert.deepEqual(backlog.acknowledged, outagePositions);
    assert.ok(backlog.expected.length > outagePositions.length);
    const originalLesson = lesson;
    assert.deepEqual(taskLesson({ action: 'read' }).lessons, [originalLesson]);
    const edit = { ...savedDraft, command: randomUUID(), expected: lesson.contentDigest,
      wording: { ...savedDraft.wording, action: 'Read the original queue from beginning to end and skip IDs the store already has.' } };
    [lesson] = taskLesson(edit).lessons;
    assert.equal(lesson.id, originalLesson.id);
    assert.equal(lesson.revision, '2');
    assert.throws(() => taskLesson({ ...edit, command: randomUUID() }), /desktop-lesson-draft-stale/);
    const assignment = { item: 'Replay.I', stage: 'batch' };
    const consumer = async (outcome, currentPlan = plan, contract = interfaceSource) => {
      candidate(replaySource.replace('of ids', 'of [...ids].sort()'));
      const next = pipe('task.start', { outcome, acceptance: [firstClaim, orderClaim], constraints: [], scope: ['.'] });
      const { task: revision } = pipe('task.plan.approve', { session: next.session, plan: currentPlan }, next.task.taskId, next.task.version);
      const recipient = { taskId: next.task.taskId, revision: revision.version, session: next.session };
      assert.notEqual(recipient.taskId, task.taskId);
      const use = (command, params, requestId) =>
        pipe(command, { session: recipient.session, ...params }, recipient.taskId, recipient.revision, requestId);
      const ordering = await check('Replay.O', 'failed', recipient);
      const failed = use('check.recordDefect', { verificationItem: 'Replay.O', ...ordering });
      const observed = use('proposal.context', assignment);
      assert.equal(observed.failedCheck, failed.eventId);
      assert.deepEqual(observed.observedKeys, [`check:${failed.proof.findings[0]}`, `interface:${sha(contract)}`]);
      return { recipient, use, observed };
    };
    const consumerWords = 'Keep the reconnect queue in the order users made their edits.';
    const { recipient, use, observed } = await consumer(consumerWords);
    const attempt = randomUUID();
    const lookup = (graph, position, observedKeys = observed.observedKeys, reader = recipient) => graph.retrieve(id, project, {
      kind: 'lessons', task: reader.taskId, attempt, stage: assignment.stage, observedKeys,
      capabilities: ['direct-proposal'], consumer: 'local-coding', freshness: { minimumPosition: position },
      maximumItems: 6, maximumVisits: 12, maximumBytes: 8192, deadlineAt: Date.now() + 5000,
    }, AbortSignal.timeout(8000));
    let ready;
    const assertDrained = () => {
      const { expected, acknowledged } = projectedPositions();
      assert.deepEqual(acknowledged, expected);
    };
    const recoveredGraph = openGraph();
    try {
      const caughtUp = await syncReplayGraph(recoveredGraph, id, project, AbortSignal.timeout(30000));
      assert.equal(nativeGraphRunning(), true);
      assert.ok(caughtUp.position > beforeOutage.position);
      assertDrained();
      const pending = await lookup(recoveredGraph, caughtUp.position);
      assert.equal(pending.state, 'ready');
      assert.deepEqual(pending.matches, []);
      if (lane === 'repair-pair') {
        const withheld = use('proposal.prepare', { ...assignment, route: local.route, operationId: randomUUID(),
          lessonHint: { id: lesson.id, revision: lesson.revision, failedCheck: observed.failedCheck } });
        assert.equal(withheld.lesson, undefined);
        await settleReplayProposal(() => use('proposal.start', { assignment: withheld }, withheld.operationId));
        assert.equal(local.packets.at(-1).optionalVerifiedAdvice, undefined);
      }
      const activation = { action: 'activate', id: lesson.id, sequence: 0, command: randomUUID(), expected: lesson.contentDigest };
      assert.throws(() => taskLesson({ ...activation, expected: originalLesson.contentDigest }), /desktop-lesson-draft-stale/);
      const foreign = { ...scope(), taskId: recipient.taskId, revision: recipient.revision, session: recipient.session };
      assert.throws(() => api.desktopTaskLesson(generation, registry, id, project, { ...activation, scope: foreign }), /desktop-lesson-unavailable/);
      const finish = { action: 'finish-activation', id: lesson.id, sequence: 1, expected: lesson.contentDigest };
      assert.throws(() => taskLesson(finish), /desktop-lesson-activation-unavailable/);
      assert.throws(() => api.desktopTaskLesson(generation, registry, id, project, { ...finish, scope: foreign }), /desktop-lesson-unavailable/);
      // Simulate the host stopping after the durable decision, before acknowledging it.
      api.setDesktopLessonDisposition(generation, registry, id, project, {
        id: activation.id, sequence: 0, command: activation.command, contentDigest: activation.expected, state: 'active',
      });
      assert.equal(taskLesson({ action: 'read' }).lessons[0].state, 'activating');
      const amendment = pipe('task.amend', { session, change: { kind: 'add', text: 'Retain the delivery receipt for future inspection.' } },
        task.taskId, approved.version);
      approved = { ...approved, version: amendment.revision };
      const activated = taskLesson(finish);
      assert.equal(activated.lessons[0].state, 'active');
      assert.deepEqual(taskLesson(finish), activated);
      ready = await syncReplayGraph(recoveredGraph, id, project, AbortSignal.timeout(30000));
      assert.ok(ready.position > caughtUp.position);
    } finally { await recoveredGraph.close(); }

    const graph = openGraph();
    try {
      assert.deepEqual(await graph.syncProject(id, project, AbortSignal.timeout(8000)), ready);
      assert.equal(nativeGraphRunning(), true);
      assertDrained();
      const matched = await lookup(graph, ready.position);
      assert.equal(matched.state, 'ready');
      assert.deepEqual(matched.matches.map(({ lesson: match }) => [match.id, match.revision]), [[lesson.id, lesson.revision]]);
      const incomplete = await lookup(graph, ready.position, observed.observedKeys.filter(key => key.startsWith('check:')));
      assert.equal(incomplete.state, 'ready');
      assert.deepEqual(incomplete.matches, []);
      assert.ok(!JSON.stringify(matched).includes(rawMarker.trim()));
      const lineage = await graph.retrieve(id, project, {
        kind: 'lineage', start: { kind: 'Attempt', id: verifiedRepair.attempt, revision: verifiedRepair.id },
        direction: 'outgoing', relations: ['startsFrom', 'produced'], freshness: { minimumPosition: ready.position },
        maximumDepth: 1, maximumItems: 6, maximumVisits: 3, maximumBytes: 8192, deadlineAt: Date.now() + 5000,
      }, AbortSignal.timeout(8000));
      assert.equal(lineage.state, 'ready');
      assert.deepEqual(Object.fromEntries(lineage.edges.map(edge => [edge.relation, edge.to.id])),
        { startsFrom: verifiedRepair.before, produced: verifiedRepair.after });
      assert.equal(lineage.edges.length, 2);
      assert.ok(!JSON.stringify(lineage).includes(rawMarker.trim()));
      const { id: lessonId, revision: lessonRevision } = matched.matches[0].lesson;
      const prepared = use('proposal.prepare', { ...assignment, operationId: attempt, route: local.route,
        lessonHint: { id: lessonId, revision: lessonRevision, failedCheck: observed.failedCheck } });
      const send = () => use('proposal.start', { assignment: prepared }, attempt);
      const proposed = await settleReplayProposal(send);
      assert.deepEqual(send().receipt, proposed);
      assert.deepEqual(local.packets.slice(0, -1).map(packet => packet.optionalVerifiedAdvice),
        Array(lane === 'repair-pair' ? 3 : 2).fill(undefined));
      assert.equal(JSON.parse(local.packets.at(-1).optionalVerifiedAdvice).action, lesson.action);
      assert.ok(!JSON.stringify(local.packets).includes(rawMarker.trim()));
      const deliveries = readLedger(database => database.prepare(
        "SELECT detail FROM ledger WHERE task_id=? AND kind='lesson-delivered'").all(recipient.taskId)
        .map(row => JSON.parse(row.detail)));
      assert.deepEqual(deliveries.map(delivery => [delivery.operationId, delivery.lesson, delivery.revision, delivery.digest]),
        [[attempt, lessonId, lessonRevision, lesson.contentDigest]]);
      const applied = api.applyDesktopLocalProposal(generation, registry, id, project,
        { ...recipient, proposalOperation: attempt, proposalDigest: proposed.proposalDigest });
      assert.equal(applied.state, 'applied');
      git('add', '--', 'replay.mjs');
      const readUsage = () => {
        const cutoff = Date.now() + 1;
        return graph.lessonUsage(id, project, { lesson: lesson.id, revision: lesson.revision, start: 0, end: cutoff, cutoff });
      };
      const delivered = await readUsage();
      assert.deepEqual([delivered.delivered, delivered.observedUse, delivered.outcomes.missing], [1, 0, 1]);
      await check('Replay.O', 'passed', recipient);
      const secondLesson = api.desktopTaskLesson(generation, registry, id, project, { action: 'read', scope: recipient });
      const secondRequest = { ...recipient, repair: secondLesson.repair.id, operationId: randomUUID() };
      const secondPreview = await lessonReview({ action: 'preview', request: secondRequest });
      const abstained = await settleLessonReview(secondRequest, secondPreview.identity);
      assert.deepEqual(abstained.result, { outcome: 'abstain' });
      assert.deepEqual(lessonReviewer.calls(), ['qualification', 'lesson', 'lesson']);
      assert.deepEqual(api.desktopTaskLesson(generation, registry, id, project, { action: 'read', scope: recipient }).lessons, []);
      const verified = await readUsage();
      assert.deepEqual([verified.delivered, verified.observedUse, verified.outcomes.pass, verified.outcomes.missing], [1, 1, 1, 0]);
      const synced = await syncReplayGraph(graph, id, project, AbortSignal.timeout(30000));
      assert.ok(synced.position > ready.position);
      assertDrained();
      const audit = await graph.auditProject(id, project, AbortSignal.timeout(20000));
      assert.equal(audit.state, 'ready');
      assert.equal(audit.openFindings, 0);
      if (lane === 'repair-pair') return;
      if (lane === 'use-gap') {
        const load = name => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
        const { retainDesktopLessonDelivery } = await load('desktop-lesson-usage');
        const { lessonUsage } = await load('groundkeeper');
        const target = { id: lesson.id, revision: lesson.revision };
        const start = Date.now() - 3600000, cutoff = Date.now() + 3600000;
        const acceptedAt = new Date(Date.now() - 300).toISOString(), window = { lesson: lesson.id, revision: lesson.revision, start, end: cutoff, cutoff };
        const store = new Store(databasePath);
        try {
          for (let index = 0; index < 499; index++)
            retainDesktopLessonDelivery(store, id, `gap-task-${index}`, `gap-attempt-${index}`, target, 'local-model', acceptedAt);
          retainDesktopLessonDelivery(store, id, 'gap-task-0', 'gap-attempt-0', target, 'local-model', acceptedAt);
          retainDesktopLessonDelivery(store, id, 'gap-task-0', 'gap-retry-0', target, 'local-model', acceptedAt);
        } finally { store.close(); }
        const beforeLate = await graph.lessonUsage(id, project, window);
        assert.deepEqual([beforeLate.delivered, beforeLate.observedUse, beforeLate.coverage.unconfirmed], [500, 1, 499]);
        assert.deepEqual(beforeLate.outcomes, { pass: 1, fail: 0, inconclusive: 0, missing: 500 });
        assert.equal(beforeLate.share, 1 / 500);
        assert.ok(beforeLate.lastUse >= start && beforeLate.lastUse < cutoff);
        const readReport = async (owner, asOf = {}) => {
          let cursor = { ...asOf }, report;
          for (let page = 0; page < 30; page++) {
            report = await owner.lessonReviewPage(id, project, { start, end: cutoff, cutoff, ...cursor });
            assert.equal(report.partial, false);
            if (report.rows.length) {
              assert.equal(report.rows.length, 1);
              return report;
            }
            assert.notEqual(report.nextAfter, null);
            cursor = { sourcePosition: report.sourcePosition, ledgerPosition: report.ledgerPosition, after: report.nextAfter };
          }
          assert.fail('Groundkeeper did not return the use gap');
        };
        const originalReport = await readReport(graph), positions = { sourcePosition: originalReport.sourcePosition, ledgerPosition: originalReport.ledgerPosition };
        assert.deepEqual(originalReport.rows.map(row => [row.deliveryGap, row.position, row.lastUse]), [[499, beforeLate.position, beforeLate.lastUse]]);
        await graph.close();
        writeFileSync(forceUnitFailure, 'One independent check reports a defect after the observed action.');
        try {
          const failure = await check('Replay.V', 'failed', recipient);
          const first = use('check.recordDefect', { verificationItem: 'Replay.V', ...failure });
          assert.equal(use('check.recordDefect', { verificationItem: 'Replay.V', ...failure }).eventId, first.eventId);
        } finally { rmSync(forceUnitFailure); }
        const reopened = openGraph();
        try {
          assert.equal((await reopened.syncProject(id, project, AbortSignal.timeout(10000))).state, 'ready');
          assert.deepEqual(await reopened.lessonUsage(id, project, { ...window, position: beforeLate.position }), beforeLate);
          const latest = await reopened.lessonUsage(id, project, window);
          assert.deepEqual([latest.delivered, latest.observedUse, latest.lastUse], [500, 1, beforeLate.lastUse]);
          assert.deepEqual(latest.outcomes, { pass: 1, fail: 1, inconclusive: 0, missing: 500 });
          assert.deepEqual((await readReport(reopened, positions)).rows, originalReport.rows);
          assert.deepEqual((await readReport(reopened)).rows[0].outcomes, latest.outcomes);
        } finally { await reopened.close(); }

        const scope = { origin: 'retained-evidence', project: 'use-gap' };
        const binding = { scope, issuer: 'owner', principal: 'limited-reader', profile: 'local', actions: ['read'],
          visibility: ['project'], sharing: ['local-only'] };
        const shares = { ...scope, owner: 'owner', sharingClass: 'local-only', occurredAt: Date.parse(acceptedAt) };
        const visible = Array.from({ length: 500 }, (_, index) => ({ ...shares, kind: 'delivery', lesson: target,
          position: index + 1, id: `delivered-${index}`, task: `task-${index}`, attempt: `attempt-${index}`,
          visibility: 'project', workerClass: 'local-model' }));
        const witnesses = visible.map((delivery, index) => ({ ...shares, kind: 'use', witness: 'targeted-test',
          position: index + 501, id: `witness-${index}`, delivery: { owner: 'owner', id: delivery.id }, attempt: delivery.attempt,
          candidate: 'checked', occurredAt: shares.occurredAt + 1 + index, visibility: index ? 'protected' : 'project' }));
        const usage = { start, end: cutoff, cutoff, lesson: target, positions: { owner: 1000 } };
        const restricted = lessonUsage(binding, usage, [...visible, ...witnesses, witnesses[0]]);
        assert.deepEqual([restricted.delivered, restricted.observedUse, restricted.coverage.unconfirmed, restricted.lastUse],
          [500, 1, 499, witnesses[0].occurredAt]);
        const authorized = lessonUsage({ ...binding, visibility: ['project', 'protected'] }, usage, [...visible, ...witnesses]);
        assert.deepEqual([authorized.delivered, authorized.observedUse, authorized.lastUse], [500, 500, witnesses.at(-1).occurredAt]);
        return;
      }
      if (lane === 'transfer') {
        const short = await consumer(consumerWords);
        const clipped = short.use('proposal.prepare', { ...assignment, route: { ...local.route, outputLimit: 128 }, operationId: randomUUID(),
          lessonHint: { id: lessonId, revision: lessonRevision, failedCheck: short.observed.failedCheck } });
        assert.equal(clipped.lesson.contentDigest, lesson.contentDigest);
        const cutoff = await settleReplayProposal(() => short.use('proposal.start', { assignment: clipped }, clipped.operationId), 'failed');
        assert.equal(cutoff.failure, 'generation-limit');
        assert.ok(local.packets.at(-1).optionalVerifiedAdvice, 'An observed cutoff still confirms the model received the advice');
        const clippedUsage = await readUsage();
        assert.deepEqual([clippedUsage.delivered, clippedUsage.observedUse, clippedUsage.outcomes.missing], [2, 1, 1]);
        const unconfirmed = await consumer(consumerWords);
        const uncertain = unconfirmed.use('proposal.prepare', { ...assignment, route: local.route, operationId: randomUUID(),
          lessonHint: { id: lessonId, revision: lessonRevision, failedCheck: unconfirmed.observed.failedCheck } });
        const startUncertain = () => unconfirmed.use('proposal.start', { assignment: uncertain }, uncertain.operationId);
        assert.notEqual(startUncertain().state, 'settled');
        // In a disposable ledger, lose the one authorization before reading back the native result.
        const ledger = new DatabaseSync(databasePath);
        try {
          assert.equal(ledger.prepare("DELETE FROM ledger WHERE task_id=? AND kind='lesson-advice-authorized' AND json_extract(detail,'$.operationId')=?")
            .run(unconfirmed.recipient.taskId, uncertain.operationId).changes, 1);
        } finally { ledger.close(); }
        const uncertainReceipt = await settleReplayProposal(startUncertain);
        assert.equal(uncertainReceipt.lessonDeliveryUnconfirmed, true);
        assert.equal((await readUsage()).delivered, 2, 'A missing authorization cannot increase the confirmed delivery count');

        const incompatibleContract = interfaceSource + 'This adapter uses an independently versioned durable store.\n';
        try {
          writeFileSync(join(project, interfacePath), incompatibleContract);
          writeRequirements(true, incompatibleContract);
          git('add', '--', interfacePath, prdPath, specPath, planPath);
          const incompatible = await consumer(consumerWords, inspect(), incompatibleContract);
          assert.equal(incompatible.observed.observedKeys[0], observed.observedKeys[0], 'Both tasks see the same failure signature');
          const absent = await lookup(graph, synced.position, incompatible.observed.observedKeys, incompatible.recipient);
          assert.equal(absent.state, 'ready');
          assert.deepEqual(absent.matches, []);
          const blockedHint = incompatible.use('proposal.prepare', { ...assignment, route: local.route, operationId: randomUUID(),
            lessonHint: { id: lessonId, revision: lessonRevision, failedCheck: incompatible.observed.failedCheck } });
          assert.equal(blockedHint.lesson, undefined, 'The owner refuses even a forged graph hint across the changed interface');
          await settleReplayProposal(() => incompatible.use('proposal.start', { assignment: blockedHint }, blockedHint.operationId));
          assert.equal(local.packets.at(-1).optionalVerifiedAdvice, undefined);
        } finally {
          writeFileSync(join(project, interfacePath), interfaceSource);
          writeRequirements(true);
          git('add', '--', interfacePath, prdPath, specPath, planPath);
        }
        const later = await consumer(consumerWords);
        const active = await lookup(graph, synced.position, later.observed.observedKeys, later.recipient);
        assert.deepEqual(active.matches.map(row => row.lesson.revision), [lessonRevision]);
        const next = later.use('proposal.prepare', { ...assignment, route: local.route, operationId: randomUUID(),
          lessonHint: { id: lessonId, revision: lessonRevision, failedCheck: later.observed.failedCheck } });
        assert.equal(next.lesson.contentDigest, lesson.contentDigest);
        taskLesson({ action: 'withdraw', id: lesson.id, sequence: 1, command: randomUUID(), expected: lesson.contentDigest });
        assert.deepEqual((await lookup(graph, synced.position, later.observed.observedKeys, later.recipient)).matches, active.matches,
          'This graph is deliberately behind the authoritative withdrawal');
        const omitted = await settleReplayProposal(() => later.use('proposal.start', { assignment: next }, next.operationId));
        assert.equal(omitted.lessonOmitted, true);
        assert.equal(local.packets.at(-1).optionalVerifiedAdvice, undefined);
        const trace = pipe('task.show', { session: later.recipient.session }, later.recipient.taskId).trace;
        const span = trace.stages.flatMap(stage => stage.models ?? []).find(row => row.operationId === next.operationId);
        assert.equal(span.lessonOmitted, true, 'The affected task and plan item are visible in the trace');
        assert.equal((await readUsage()).delivered, 2, 'Withdrawal preserves the earlier deliveries only');
        const syncedWithdrawal = await syncReplayGraph(graph, id, project, AbortSignal.timeout(30000));
        assert.deepEqual((await lookup(graph, syncedWithdrawal.position, later.observed.observedKeys, later.recipient)).matches, []);
        return;
      }
      const replacement = { ...edit, expected: lesson.contentDigest, command: randomUUID(),
        wording: { ...edit.wording, action: 'Iterate the queue in arrival order. Consult the persisted ID set before each write.' } };
      const [pending] = taskLesson(replacement).lessons;
      assert.deepEqual([pending.revision, pending.state, pending.activeRevision], ['3', 'draft', '2']);
      const [dismissed] = taskLesson({ action: 'dismiss', id: lesson.id, sequence: 1, command: randomUUID(),
        expected: pending.contentDigest }).lessons;
      assert.deepEqual([dismissed.revision, dismissed.state, dismissed.activeRevision], ['3', 'dismissed', '2']);
      const [updated] = taskLesson({ ...replacement, expected: dismissed.contentDigest, command: randomUUID() }).lessons;
      assert.equal(updated.revision, '4');
      assert.equal(updated.id, lesson.id);
      api.setDesktopLessonDisposition(generation, registry, id, project, {
        id: updated.id, sequence: 2, command: randomUUID(), contentDigest: updated.contentDigest, state: 'active',
      });
      const [unconfirmed] = taskLesson({ action: 'read' }).lessons;
      assert.deepEqual([unconfirmed.state, unconfirmed.activeRevision], ['activating', '2']);
      assert.deepEqual((await lookup(graph, synced.position)).matches.map(match => match.lesson.revision), ['2']);

      const later = await consumer('Replay pending edits in their original sequence after the connection returns.');
      const beforeSwitch = randomUUID(), hint = revision => ({ id: lesson.id, revision, failedCheck: later.observed.failedCheck });
      const prepareWith = (operationId, revision) => later.use('proposal.prepare', {
        ...assignment, operationId, route: local.route, lessonHint: hint(revision),
      });
      const olderId = randomUUID();
      const older = prepareWith(olderId, '2');
      await settleReplayProposal(() => later.use('proposal.start', { assignment: older }, olderId));
      assert.equal(JSON.parse(local.packets.at(-1).optionalVerifiedAdvice).action, lesson.action);
      const oldUsage = await readUsage();
      assert.deepEqual([oldUsage.delivered, oldUsage.observedUse, oldUsage.outcomes.missing], [2, 1, 1]);
      const reportCutoff = Date.now() + 1;
      const report = async snapshot => {
        const rows = [];
        let cursor = snapshot ?? {};
        for (let page = 0; page < 24; page++) {
          const result = await graph.lessonReviewPage(id, project,
            { start: 0, end: reportCutoff, cutoff: reportCutoff, ...cursor });
          assert.equal(result.partial, false);
          rows.push(...result.rows);
          const positions = { sourcePosition: result.sourcePosition, ledgerPosition: result.ledgerPosition };
          if (result.nextAfter === null) return { rows, positions };
          cursor = { ...positions, after: result.nextAfter };
        }
        assert.fail('The usage report did not finish.');
      };
      const earlierReport = await report();
      assert.deepEqual(earlierReport.rows.map(({ revision, disposition }) => [revision, disposition]), [['2', 'active']]);
      const stale = prepareWith(beforeSwitch, '2');
      assert.equal(stale.lesson.contentDigest, lesson.contentDigest);
      assert.equal(prepareWith(randomUUID(), '4').lesson, undefined, 'an unacknowledged replacement is still private');
      const finish = { action: 'finish-activation', id: updated.id, sequence: 3, expected: updated.contentDigest };
      const switched = taskLesson(finish);
      assert.equal(switched.lessons[0].state, 'active');
      assert.deepEqual(taskLesson(finish), switched);
      assert.deepEqual((await lookup(graph, synced.position)).matches.map(match => match.lesson.revision), ['2']);
      assert.equal(prepareWith(randomUUID(), '2').lesson, undefined, 'a stale graph result cannot authorize the old wording');
      await settleReplayProposal(() => later.use('proposal.start', { assignment: stale }, beforeSwitch));
      assert.equal(local.packets.at(-1).optionalVerifiedAdvice, undefined, 'the dispatch refreshes an already prepared lesson');

      const projected = await syncReplayGraph(graph, id, project, AbortSignal.timeout(30000));
      const newMatches = await lookup(graph, projected.position);
      assert.deepEqual(newMatches.matches.map(match => match.lesson.revision), ['4']);
      assert.deepEqual(await report(earlierReport.positions), earlierReport);
      assert.deepEqual((await report()).rows.map(({ revision, disposition }) => [revision, disposition]), [['2', 'superseded']]);
      const replacementOutbox = readLedger(database => database.prepare(
        "SELECT detail FROM ledger WHERE kind='knowledge-graph-outbox' ORDER BY seq DESC LIMIT 1").get().detail);
      assert.deepEqual(JSON.parse(replacementOutbox).events.map(event => [event.operation, event.value.revision]),
        [['node-retract', '2'], ['node-assert', '4'], ['edge-assert', '1']]);
      const withReplacement = randomUUID(), preparedReplacement = prepareWith(withReplacement, newMatches.matches[0].lesson.revision);
      await settleReplayProposal(() => later.use('proposal.start', { assignment: preparedReplacement }, withReplacement));
      assert.equal(JSON.parse(local.packets.at(-1).optionalVerifiedAdvice).action, updated.action);
      const cutoff = Date.now() + 1, currentUsage = await graph.lessonUsage(id, project,
        { lesson: updated.id, revision: updated.revision, start: 0, end: cutoff, cutoff });
      assert.deepEqual([currentUsage.delivered, currentUsage.observedUse, currentUsage.outcomes.missing], [1, 0, 1]);
      const [lastDraft] = taskLesson({ ...replacement, expected: updated.contentDigest, command: randomUUID() }).lessons;
      api.setDesktopLessonDisposition(generation, registry, id, project, {
        id: updated.id, sequence: 3, command: randomUUID(), contentDigest: lastDraft.contentDigest, state: 'active',
      });
      const withdrawal = { action: 'withdraw', id: updated.id, sequence: 4, command: randomUUID(), expected: lastDraft.contentDigest };
      assert.equal(taskLesson(withdrawal).lessons[0].state, 'withdrawn');
      assert.throws(() => taskLesson({ action: 'finish-activation', id: updated.id, sequence: 4,
        expected: lastDraft.contentDigest }), /desktop-lesson-activation-unavailable/);
      const retired = await syncReplayGraph(graph, id, project, AbortSignal.timeout(30000));
      assert.deepEqual((await lookup(graph, retired.position)).matches, []);
      assert.deepEqual((await readUsage()).outcomes, oldUsage.outcomes);
    } finally { await graph.close(); }

    readLedger(evidence => {
      const matches = kind => evidence.prepare('SELECT count(*) AS count FROM ledger WHERE kind=? AND instr(detail,?)>0')
        .get(kind, rawMarker.trim()).count;
      assert.equal(matches('task-followup-captured'), 1);
      assert.equal(matches('knowledge-graph-outbox'), 0);
    });
  }
});
