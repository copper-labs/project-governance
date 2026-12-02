import { parseArgs } from 'node:util';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { assertComplete } from '../../../tests/governed-journey/case-coverage.mjs';

const { values } = parseArgs({ options: {
  case: { type: 'string' }, batch: { type: 'string' }, entry: { type: 'string' }, list: { type: 'boolean' },
  component: { type: 'string' }, contract: { type: 'string' }, suite: { type: 'string' },
} });
const inventory = JSON.parse(readFileSync('tests/governed-journey/required-cases.json', 'utf8'));
const source = 'tests/governed-journey/journey.test.mjs';
const controller = 'components/engine/test/controller-execution.test.ts';
const desktopController = 'tests/governed-journey/installed-controller-checkpoint.test.mjs';
const readyFiles = new Map([
  ...inventory.find(group => group.batch === 1 && group.entry === 'source').cases.map(id => [id, source]),
  ...['loop/pipeline/green', 'registration/fresh', 'registration/existing-enrollment', 'loop/controller/graph-offline',
    'loop/pipeline/stale-input', 'loop/pipeline/inconclusive', 'loop/pipeline/commit-failure', 'loop/pipeline/seal-settle']
    .map(id => [id, desktopController]),
  ['loop/controller/dispatch-recovery', controller],
  ['loop/pipeline/control-race', controller],
  ['loop/pipeline/lost-ack', controller],
  ['loop/controller/expired-grant', controller],
  ['loop/controller/changed-session', controller],
  ['design/controller-scope', 'components/engine/test/controller-design.test.ts'],
  ['design/controller-recovery', 'components/engine/test/controller-design.test.ts'],
  ['design/controller-renewal', 'components/engine/test/controller-design.test.ts'],
  ['design/controller-renewal-expiry', 'components/engine/test/controller-design.test.ts'],
  ['design/installed-guarded-assignments', 'tests/governed-journey/installed-design-assignment.test.mjs'],
  ['live/design-claude', 'tests/governed-journey/installed-design-assignment.test.mjs'],
  ['live/design-codex', 'tests/governed-journey/installed-design-assignment.test.mjs'],
  ['routing/matched-horizons', 'tests/governed-journey/routing-comparison.test.mjs'],
  ['routing/matched-policy-fixtures', 'tests/governed-journey/routing-comparison.test.mjs'],
  ['groundkeeper/integrity', 'components/engine/test/desktop-groundkeeper.test.ts'],
  ['graph/contract-replay', 'components/engine/test/mnemos-learning-graph.test.ts'],
  ['graph/rebuild-generation', 'components/engine/test/mnemos-learning-graph.test.ts'],
  ['graph/recover-lost-projection', 'components/engine/test/mnemos-learning-graph.test.ts'],
  ['groundkeeper/recurring-hotspots', 'tests/learning-feedback/hotspots.test.mjs'],
  ['learning/recall-replay', 'tests/learning-feedback/recall.test.mjs'],
  ['learning/repair-pair', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['learning/transfer', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['groundkeeper/use-gap', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['pipeline/learn-after-repair', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['groundkeeper/usage-receipts', 'components/engine/test/desktop-lesson-usage.test.ts'],
  ['groundkeeper/lesson-evidence', 'components/engine/test/desktop-lesson-usage.test.ts'],
  ['loop/controller/recover-real-workflow', controller],
  ['I1', 'tests/desktop-update/installed-runtime.test.mjs'],
  ['registration/installed-coexistence', 'tests/desktop-update/installed-runtime.test.mjs'],
  ['registration/installed-existing-enrollment', 'tests/desktop-update/installed-runtime.test.mjs'],
  ['update/installed-reader-and-rollback', 'tests/desktop-update/installed-runtime.test.mjs'],
  ['update/installed-workflow-renewal', 'tests/desktop-update/installed-runtime.test.mjs'],
  ['approval/linked-specification', 'components/engine/test/desktop-specification-approval.test.ts'],
  ['loop/pipeline/local-proposal-installed', 'components/engine/test/desktop-application-project.test.ts'],
  ['loop/pipeline/local-proposal-recovery', 'components/engine/test/desktop-application-project.test.ts'],
  ['loop/pipeline/scripted-installed', 'components/engine/test/desktop-application-project.test.ts'],
  ['steering/operator-amendment', 'components/engine/test/desktop-task-amendment.test.ts'],
  ['steering/informal-followup-inbox', 'components/engine/test/desktop-task-followup.test.ts'],
  ['routing/comparable-defects', 'components/engine/test/desktop-repair-advice.test.ts'],
  ['release/rehearsal-recovery', 'components/engine/test/release-rehearsal.test.ts'],
  ['release/unknown-delivery', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['pipeline/installed-release-rehearsal', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['pipeline/release-artifact', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['release/reuse-declared-workflow-input', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['release/reuse-independent-document', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['release/target-inputs-changed-after-run', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['pipeline/review-finding', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['loop/pipeline/whole-feature', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['loop/pipeline/escalate', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ...['routing/retained-defect-withdrawn-criterion', 'routing/retained-defect-superseded', 'routing/retained-defect-single-failure']
    .map(id => [id, 'tests/governed-journey/installed-release-rehearsal.test.mjs']),
  ['loop/pipeline/follow-up', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['loop/pipeline/resource-scope', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['pipeline/requirements-to-release', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['pipeline/repair-with-device', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['surface/composer-reconnect', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['surface/design-assignments', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['surface/design-codex', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['surface/device-release-reconnect', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['surface/whole-development-journey', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E01', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E02', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E03', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E04', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E05', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E06', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E07', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E08', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E09', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E10', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E11', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E12', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E13', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E14', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E15', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E16', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E17', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E18', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E19', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E20', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E21', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E22', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E23', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E24', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['E25', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U1', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U2', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U3', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U4', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U5', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U6', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U7', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U8', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U9', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U10', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U11', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['U12', 'tests/governed-journey/installed-desktop-surface.test.mjs'],
  ['surface/installed-intake-replay', desktopController],
  ['live/feature-review', 'tests/governed-journey/installed-release-rehearsal.test.mjs'],
  ['live/subscription-reader', 'tests/governed-journey/subscription-reader.test.mjs'],
  ['live/subscription-prompt-only', 'tests/governed-journey/subscription-reader.test.mjs'],
  ['live/repair-handoff-auto', 'components/engine/test/desktop-application-project.test.ts'],
  ['live/repair-handoff-pin', 'components/engine/test/desktop-application-project.test.ts'],
  ['live/repair-handoff-codex', 'components/engine/test/desktop-application-project.test.ts'],
  ['live/route-capabilities', 'tests/governed-journey/route-capabilities.test.mjs'],
  ['live/simulator-ownership', 'components/engine/test/desktop-simulator-owner.test.ts'],
  ['live/simulator-mobile-restore', 'components/engine/test/desktop-simulator-owner.test.ts'],
  ['live/simulator-installed', 'components/engine/test/desktop-simulator-owner.test.ts'],
  ['pipeline/target-evidence', 'components/engine/test/desktop-simulator-owner.test.ts'],
  ['live/simulator-release-artifact', 'components/engine/test/desktop-simulator-owner.test.ts'],
  ['live/simulator-operator-workflow', 'components/engine/test/desktop-simulator-owner.test.ts'],
  ['live/simulator-rejected-result', 'components/engine/test/desktop-simulator-owner.test.ts'],
]);
if (Boolean(values.batch) !== Boolean(values.entry)) throw new Error('Supply both batch and entry');
if ([values.case, values.batch, values.component, values.contract, values.suite].filter(Boolean).length > 1)
  throw new Error('Select one case, batch entry, component, contract or suite');
if (values.component && values.component !== 'controller' || values.contract && !['native', 'direct'].includes(values.contract) ||
    values.suite && values.suite !== 'pipeline') throw new Error('Unknown loop selection');
const contracts = {
  native: ['live/subscription-reader', 'live/subscription-prompt-only', 'live/repair-handoff-auto', 'live/repair-handoff-pin', 'live/repair-handoff-codex', 'live/route-capabilities'],
  direct: ['loop/pipeline/local-proposal-installed', 'loop/pipeline/scripted-installed', 'loop/controller/recover-real-workflow'],
};
const selected = (group, id) => {
  if (values.case) return id === values.case;
  if (values.batch) return group.batch === Number(values.batch) && group.entry === values.entry;
  if (values.component) return group.entry === values.component;
  if (values.contract) return contracts[values.contract].includes(id);
  if (values.suite) return group.entry !== 'live' && /^(?:loop\/)?pipeline\//.test(id);
  return values.list || ['source', 'component', 'controller', 'adapter', 'installed', 'installed-archive'].includes(group.entry);
};
const groups = inventory.map(group => ({ ...group, cases: group.cases.filter(id => selected(group, id)) })).filter(group => group.cases.length);
const ids = groups.flatMap(group => group.cases);
if (!ids.length) throw new Error('Unknown loop selection');
if (values.list) {
  for (const group of groups) for (const id of group.cases) if (ids.includes(id))
    console.log(`${group.batch}\t${group.entry}\t${readyFiles.has(id) ? 'registered' : 'pending'}\t${id}`);
  process.exit(0);
}
const missing = ids.filter(id => !readyFiles.has(id));
if (missing.length) throw new Error(`Selected cases still need their qualifying entry: ${missing.join(', ')}`);

if (values.case?.startsWith('journey/')) process.env.GOV_JOURNEY_CASE = values.case.slice('journey/'.length);
else delete process.env.GOV_JOURNEY_CASE;

const pattern = id => new RegExp('^' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'u');
const files = [...new Set(ids.map(id => resolve(readyFiles.get(id))))];
const results = [];
// Native graph fixtures share the operator-supplied disposable installation within a grouped run.
const stream = run({ files, testNamePatterns: ids.map(pattern), ...(groups.some(group => group.entry === 'adapter') ? { concurrency: 1 } : {}) });
stream.on('test:pass', row => {
  if (!ids.includes(row.name)) return;
  const group = groups.find(group => group.cases.includes(row.name));
  results.push({ id: row.name, batch: group.batch, entry: group.entry, status: row.skip || row.todo ? 'skipped' : 'passed' });
});
stream.on('test:fail', () => { process.exitCode = 1; });
stream.compose(spec).pipe(process.stdout);
await new Promise((resolve, reject) => { stream.once('end', resolve); stream.once('error', reject); });
if (values.case) {
  if (results.length !== 1 || results[0].status !== 'passed') process.exitCode = 1;
} else for (const group of groups) assertComplete(group.batch, group.entry,
  results.filter(row => row.batch === group.batch && row.entry === group.entry));
