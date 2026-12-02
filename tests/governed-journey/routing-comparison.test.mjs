import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRouting } from '../../docs/research/task-steering-suite/routing-comparison.mjs';
import { repairDisposition, selectRoute } from '../../components/harness/src/controller/routing.ts';

const stamp = milliseconds => new Date(Date.UTC(2026, 10, 22) + milliseconds).toISOString();
const digest = character => 'sha256:' + character.repeat(64);
const horizonMs = 1000, fixture = digest('a'), budget = digest('b');
const trial = (key, started, outcomes) => ({ id: digest(key), fixture, budget,
  arms: Object.fromEntries(['frontier-only', 'by-stage', 'local-first'].map((policy, index) => {
    const starts = started + index * 100;
    const start = stamp(starts), end = stamp(starts + horizonMs);
    const grade = outcomes[index] ? { state: outcomes[index], at: stamp(starts + 500), receipt: digest('e') } : undefined;
    return [policy, { fixture, budget, startedAt: start, grade, report: {
      version: 1, window: { start, end, asOf: end }, started: 1, partial: false,
      models: { local: { input: { total: index ? 100 : null } },
        remote: { input: { total: index === 2 ? null : 200 } },
        frontierAssignments: index === 2 ? 0 : 1, dispatchedFrontierCalls: index === 2 ? 0 : null },
    } }];
  })) });
const manifest = () => ({ version: 1, horizonMs, observedAt: stamp(4000), trials: [
  trial('1', 0, ['verified', 'verified', 'verified']),
  trial('2', 500, ['unresolved', undefined, 'cancelled']),
  trial('3', 2950, ['verified', 'verified', 'verified']),
] });

test('routing/matched-horizons', () => {
  const input = manifest(), report = compareRouting(input);
  assert.equal(report.eligible, 2);
  assert.equal(report.immature, 1);
  assert.equal(report.policies['frontier-only'].verificationShare, 0.5);
  assert.equal(report.policies['frontier-only'].outcomes.unresolved, 1);
  assert.equal(report.policies['by-stage'].outcomes.unresolved, 1);
  assert.equal(report.policies['local-first'].outcomes.cancelled, 1);
  assert.equal(report.policies['local-first'].medianVerifiedMs, 500);
  assert.deepEqual(report.policies['frontier-only'].metrics.remoteInput, { total: 400, trials: 2 });
  assert.deepEqual(report.policies['frontier-only'].metrics.dispatchedFrontierCalls, { total: null, trials: 0 });
  assert.equal(report.policies['frontier-only'].dispatchedFrontierCallsPerVerified, null);
  assert.equal(report.policies['local-first'].dispatchedFrontierCallsPerVerified, 0);
  assert.doesNotMatch(JSON.stringify(report), /sha256:/);

  const different = manifest();
  different.trials[0].arms['by-stage'].budget = digest('d');
  assert.throws(() => compareRouting(different), /different fixture, budget/);

  const widened = manifest();
  widened.trials[0].arms['by-stage'].report.window.asOf = stamp(1200);
  assert.throws(() => compareRouting(widened), /frozen horizon/);

  const late = manifest();
  late.trials[0].arms['by-stage'].grade.at = stamp(2000);
  assert.equal(compareRouting(late).policies['by-stage'].outcomes.verified, 0);
  const missing = manifest();
  missing.trials[0].arms['by-stage'].grade = undefined;
  missing.trials[0].arms['by-stage'].report = undefined;
  assert.equal(compareRouting(missing).policies['by-stage'].outcomes.unknown, 1);

  const unobserved = manifest();
  const empty = unobserved.trials[0].arms['local-first'];
  empty.grade = undefined;
  empty.report.started = 0;
  const partial = unobserved.trials[1].arms['local-first'];
  partial.report.partial = true;
  const local = compareRouting(unobserved).policies['local-first'];
  assert.equal(local.outcomes.unknown, 1);
  assert.equal(local.outcomes.cancelled, 1);
  assert.deepEqual(local.metrics.dispatchedFrontierCalls, { total: null, trials: 0 });
  assert.equal(local.incomplete, 2);

  const incompleteUsage = manifest();
  incompleteUsage.trials[0].arms['frontier-only'].report.models.partial = true;
  const frontier = compareRouting(incompleteUsage).policies['frontier-only'];
  assert.equal(frontier.outcomes.verified, 1);
  assert.equal(frontier.incomplete, 1);
  assert.deepEqual(frontier.metrics.frontierAssignments, { total: 1, trials: 1 });
  assert.deepEqual(frontier.metrics.remoteInput, { total: 200, trials: 1 });
  const localTimes = manifest();
  Object.assign(localTimes.trials[0].arms['local-first'].report.models, {
    local: { attempts: 2 }, localWorkerMs: { total: 900, reported: 1 },
  });
  Object.assign(localTimes.trials[1].arms['local-first'].report.models, {
    local: { attempts: 2 }, localWorkerMs: { total: 1300, reported: 2 },
  });
  assert.deepEqual(compareRouting(localTimes).policies['local-first'].metrics.localWorkerMs, { total: 1300, trials: 1 });
});

test('routing/matched-policy-fixtures', () => {
  const routes = [
    { id: 'local', model: 'fixture-local', access: 'local', session: 'local-session', contextLimit: 4096,
      maximumCharge: 0, capabilities: ['repair'], available: true, evidence: 'fixture-qualification' },
    { id: 'frontier', model: 'fixture-frontier', access: 'subscription', session: 'hosted-session', contextLimit: 4096,
      maximumCharge: null, capabilities: ['repair'], available: true, evidence: 'fixture-qualification' },
  ];
  const orders = { 'frontier-only': { implementation: ['frontier'] },
    'by-stage': { implementation: ['local'] }, 'local-first': { implementation: ['local'] } };
  const specimens = [
    { id: digest('1'), expected: 6, local: [1, 2, 3], frontier: [6] },
    { id: digest('2'), expected: 9, local: [9], frontier: [0, 0, 0] },
  ];
  const trials = specimens.map((specimen, number) => {
    const frozen = trial(String(number + 1), number * 1500, []);
    frozen.id = specimen.id;
    for (const [policy, arm] of Object.entries(frozen.arms)) {
      const submissions = [], outcomesByRoute = { local: 0, frontier: 0 };
      let escalationUsed = false, escalation;
      for (let index = 0; index < 3; index++) {
        const picked = selectRoute(routes, orders[policy], {
          id: 'repair', workClass: 'implementation', authorizedRoutes: ['local', 'frontier'],
          permittedAccess: ['local', 'subscription'], requiredCapabilities: ['repair'], contextUnits: 300,
          dispatchesRemaining: 3 - index, chargeRemaining: null, authorSessions: [], requiresExactModel: true,
          ...(escalation ? { escalateOnce: escalation } : {}),
        });
        assert.equal(picked.state, 'selected');
        const route = picked.route.id;
        const proposal = specimen[route][outcomesByRoute[route]++] ?? null;
        const result = { candidate: 'fixture-candidate-' + index, itemId: 'repair', criterionId: 'expected-value',
          criterionRevision: 'v1', checkRevision: 'oracle-v1', environment: 'fixture',
          outcome: proposal === specimen.expected ? 'pass' : 'defect', independentlyObserved: true };
        const decision = repairDisposition(result, submissions, { pinned: false, escalationUsed, remainingDispatches: 2 - index });
        submissions.push(result);
        if (decision === 'verified-criterion') {
          arm.grade = { state: 'verified', at: new Date(Date.parse(arm.startedAt) + (index + 1) * 100).toISOString(), receipt: digest('c') };
          break;
        }
        if (decision === 'escalate' && policy === 'local-first') {
          escalation = { assignmentId: 'repair', routeId: 'frontier', authorization: 'approved-fixture-handoff' };
          escalationUsed = true;
        }
      }
      arm.report.models = {
        frontierAssignments: outcomesByRoute.frontier, dispatchedFrontierCalls: outcomesByRoute.frontier ? null : 0,
        local: { input: { total: outcomesByRoute.local ? outcomesByRoute.local * 30 : null } },
      };
    }
    return frozen;
  });
  const result = compareRouting({ version: 1, horizonMs, observedAt: stamp(4000), trials });
  assert.equal(result.eligible, 2);
  assert.equal(result.policies['frontier-only'].outcomes.verified, 1);
  assert.equal(result.policies['by-stage'].outcomes.verified, 1);
  assert.equal(result.policies['local-first'].outcomes.verified, 2);
  assert.equal(result.policies['frontier-only'].metrics.frontierAssignments.total, 4);
  assert.equal(result.policies['local-first'].metrics.frontierAssignments.total, 1);
  assert.equal(result.policies['local-first'].dispatchedFrontierCallsPerVerified, null);
});
