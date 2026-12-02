/** Compare three routing policies using saved project reports and independent grading receipts. */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const policies = ['frontier-only', 'by-stage', 'local-first'];
const sha = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/u.test(value);
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const count = value => Number.isSafeInteger(value) && value >= 0;
const outcomes = ['verified', 'unresolved', 'cancelled', 'unknown'];
const modelMetrics = {
  localInput: report => report.models?.local?.input?.total,
  localOutput: report => report.models?.local?.output?.total,
  remoteInput: report => report.models?.remote?.input?.total,
  remoteOutput: report => report.models?.remote?.output?.total,
  frontierAssignments: report => report.models?.frontierAssignments,
  dispatchedFrontierCalls: report => report.models?.dispatchedFrontierCalls,
  localWorkerMs: report => {
    const time = report.models?.localWorkerMs;
    return time && time.reported === report.models?.local?.attempts ? time.total : null;
  },
  reportedSpendMicros: report => report.models?.reportedSpend?.micros,
};
const metrics = {
  ...modelMetrics,
  controls: report => report.taskActivity?.partial ? null : report.operator?.controls,
  amendments: report => report.taskActivity?.partial ? null : report.operator?.amendments,
  escalationOverrides: report => report.taskActivity?.partial ? null : report.operator?.escalationOverrides,
  observedOperatorWaitMs: report => report.taskActivity?.partial ? null : report.operator?.observedWaitMs,
};
const blank = () => ({ outcomes: Object.fromEntries(outcomes.map(state => [state, 0])),
  metrics: Object.fromEntries(Object.keys(metrics).map(key => [key, { total: null, trials: 0 }])),
  durations: [], incomplete: 0 });

export function compareRouting(manifest) {
  const { version, horizonMs, observedAt, trials } = manifest;
  if (version !== 1 || !count(horizonMs) || !horizonMs || !instant(observedAt) ||
      !Array.isArray(trials) || !trials.length || trials.length > 1000) throw new Error('Invalid routing comparison manifest');
  const at = Date.parse(observedAt), seen = new Set(), totals = Object.fromEntries(policies.map(policy => [policy, blank()]));
  let eligible = 0, immature = 0;
  for (const trial of trials) {
    if (!sha(trial.id) || seen.has(trial.id) || !sha(trial.fixture) || !sha(trial.budget) ||
        Object.keys(trial.arms ?? {}).length !== policies.length) throw new Error('Invalid or duplicate matched trial');
    seen.add(trial.id);
    const arms = policies.map(policy => {
      const arm = trial.arms[policy];
      if (!arm || !instant(arm.startedAt) || arm.fixture !== trial.fixture || arm.budget !== trial.budget)
        throw new Error('An arm has a different fixture, budget, or start boundary');
      const cutoff = Date.parse(arm.startedAt) + horizonMs;
      if (!Number.isFinite(new Date(cutoff).getTime()) || Date.parse(arm.startedAt) > at) throw new Error('Invalid arm horizon');
      return { policy, arm, cutoff };
    });
    if (arms.some(({ cutoff }) => cutoff > at)) { immature++; continue; }
    eligible++;
    for (const { policy, arm, cutoff } of arms) {
      const { report, grade } = arm, total = totals[policy];
      const end = new Date(cutoff).toISOString();
      if (report && (report.version !== 1 || report.window?.start !== arm.startedAt ||
          report.window?.end !== end || report.window?.asOf !== end)) throw new Error('Arm report does not use the frozen horizon');
      if (grade && (!outcomes.includes(grade.state) || !sha(grade.receipt) || !instant(grade.at) ||
          Date.parse(grade.at) < Date.parse(arm.startedAt))) throw new Error('Invalid independent grading receipt');
      const observedGrade = grade && Date.parse(grade.at) <= cutoff ? grade : null;
      const completeCohort = report?.partial === false && count(report.started) && report.started > 0;
      const outcome = observedGrade?.state ?? (completeCohort ? 'unresolved' : 'unknown');
      total.outcomes[outcome]++;
      if (!completeCohort || report.models?.partial || report.taskActivity?.partial) total.incomplete++;
      if (outcome === 'verified') total.durations.push(Date.parse(observedGrade.at) - Date.parse(arm.startedAt));
      if (!completeCohort) continue;
      for (const [key, select] of Object.entries(metrics)) {
        if (report.models?.partial && Object.hasOwn(modelMetrics, key)) continue;
        const value = select(report);
        if (value === undefined || value === null) continue;
        if (!count(value)) throw new Error('Invalid observed metric');
        const measure = total.metrics[key], sum = (measure.total ?? 0) + value;
        if (!count(sum)) throw new Error('Observed metric exceeds safe integer range');
        measure.total = sum;
        measure.trials++;
      }
    }
  }
  return { version: 1, horizonMs, observedAt, eligible, immature, policies: Object.fromEntries(policies.map(policy => {
    const { outcomes, metrics, durations, incomplete } = totals[policy];
    durations.sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    const medianVerifiedMs = !durations.length ? null : durations.length % 2 ? durations[middle] :
      (durations[middle - 1] + durations[middle]) / 2;
    return [policy, { outcomes, metrics, incomplete, medianVerifiedMs, verificationShare: eligible ? outcomes.verified / eligible : null,
      dispatchedFrontierCallsPerVerified: metrics.dispatchedFrontierCalls.trials === eligible && eligible && outcomes.verified
        ? metrics.dispatchedFrontierCalls.total / outcomes.verified : null }];
  })) };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Supply one local routing comparison manifest');
  const input = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  process.stdout.write(JSON.stringify(compareRouting(input), null, 2) + '\n');
}
