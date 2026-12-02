import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

function runPlySurface(t, file, { extraPaths = [], grep, timeout = 145000, env = {}, expected = 1 } = {}) {
  const keys = ['PLY_UI_PRODUCT_CHECKOUT', 'PLY_UI_PACKAGED_DESKTOP', 'PLY_UI_GOVERNANCE_SELECTION', ...extraPaths];
  const executionEnv = { ...process.env, ...env, PLY_UI_BACKGROUND: '1' };
  for (const key of keys) assert.ok(executionEnv[key] && isAbsolute(executionEnv[key]), `Supply an absolute path for ${key}`);
  const output = mkdtempSync(join(tmpdir(), 'ply-installed-surface-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const report = JSON.parse(execFileSync('npx', ['--no-install', 'playwright', 'test',
    file, '--reporter=json', '--retries=0', '--output', output, ...(grep ? ['--grep', grep] : [])], {
    cwd: executionEnv.PLY_UI_PRODUCT_CHECKOUT,
    env: executionEnv,
    timeout, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
  }));
  const { expected: passed, skipped, unexpected, flaky } = report.stats;
  assert.deepEqual([passed, skipped, unexpected, flaky], [expected, 0, 0, 0]);
}

const updatePaths = ['PLY_UI_PREVIOUS_PACKAGED_DESKTOP', 'PLY_UI_PACKAGED_DESKTOP', 'PLY_UI_GOVERNANCE_SELECTION'];
function runPlyUpdate(t, profile, file, { env = {}, required = false, ...options } = {}) {
  const keys = updatePaths.map(key => key.replace('PLY_UI_', `PLY_UI_${profile}_`));
  const overrides = {};
  if (required || keys.some(key => process.env[key] !== undefined)) {
    for (const [index, key] of keys.entries()) {
      const value = process.env[key];
      assert.ok(value && isAbsolute(value), `Supply an absolute path for ${key}`);
      overrides[updatePaths[index]] = value;
    }
  }
  runPlySurface(t, file, { ...options, extraPaths: [updatePaths[0]], env: { ...env, ...overrides } });
}

test('surface/composer-reconnect', { timeout: 150000 }, t => {
  assert.match(process.env.PLY_UI_COMPOSER_FIXTURE_PORT ?? '', /^\d{4,5}$/u);
  runPlySurface(t, 'tests/ui/governed-composer-reconnect.spec.ts');
});

test('surface/design-assignments', { timeout: 170000 }, t => {
  runPlySurface(t, 'tests/ui/design-assignments.spec.ts', { timeout: 160000,
    grep: 'signed Ply recovers a pinned design assignment and approves the saved writing draft',
    env: { PLY_UI_DESIGN_PROVIDER_FIXTURE: fileURLToPath(new URL('./scripted-release-provider.mjs', import.meta.url)) } });
});

test('surface/design-codex', { timeout: 170000 }, t => {
  runPlySurface(t, 'tests/ui/design-assignments.spec.ts', { timeout: 160000,
    grep: 'signed Ply pins a qualified Codex design route and reopens its original result',
    extraPaths: ['PLY_UI_CODEX_DESIGN_ROUTES'] });
});

test('U1', { timeout: 150000 }, t => {
  runPlyUpdate(t, 'APP_ONLY', 'tests/ui/governance-app-only-update.spec.ts', {
    grep: 'an app-only update preserves two private drafts' });
});

test('U2', { timeout: 220000 }, t => {
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/governance-update.spec.ts', {
    grep: 'a compatible packaged update renews workflow authority',
    timeout: 215000,
  });
});

test('U3', { timeout: 205000 }, t => {
  runPlyUpdate(t, 'MIGRATION', 'tests/ui/governance-update.spec.ts', {
    grep: 'a packaged update waits for a writer and resumes after an interrupted store copy',
    timeout: 200000,
  });
});
test('U4', { timeout: 295000 }, t => {
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/governance-update.spec.ts', {
    grep: 'a packaged update refuses an unfit candidate',
    timeout: 290000,
  });
});
test('U5', { timeout: 205000 }, t => {
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/governance-update.spec.ts', {
    grep: 'a packaged update recovers canonical activation after host acknowledgement fails',
    timeout: 200000,
  });
});

test('U6', { timeout: 235000 }, t => {
  runPlyUpdate(t, 'MIGRATION', 'tests/ui/task-plan.spec.ts', {
    env: replayFixture,
    grep: 'Ply keeps successor writes and recovers a release after refusing rollback',
    timeout: 230000,
  });
});
test('U7', { timeout: 370000 }, t => {
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/governance-update.spec.ts', {
    env: replayFixture,
    grep: 'a packaged update applies shared recovery defaults',
    timeout: 165000,
  });
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/task-plan.spec.ts', {
    env: replayFixture,
    grep: 'Ply blocks an inherited hosted step after updating shared defaults',
    timeout: 200000,
  });
});
test('U8', { timeout: 170000 }, t => {
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/governance-update.spec.ts', {
    grep: 'two concurrent packaged launches observe one update',
    timeout: 165000,
  });
});
test('U9', { timeout: 190000 }, t => {
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/governance-update.spec.ts', {
    grep: 'a packaged update rolls back verified pre-write failure',
    timeout: 185000,
  });
});
test('U10', { timeout: 225000 }, t => {
  runPlyUpdate(t, 'COMPATIBLE', 'tests/ui/governance-update.spec.ts', {
    grep: 'a packaged update uses bundled bytes offline',
    timeout: 220000,
  });
});

test('U11', { timeout: 200000 }, t => {
  runPlyUpdate(t, 'CATALOG', 'tests/ui/governance-app-only-update.spec.ts', {
    grep: 'an interrupted app catalog migration reopens',
    timeout: 195000,
  });
});
const compatibleReceiptUpdate = 'Ply activates a compatible runtime with the original receipt still unknown';
const migratingReceiptUpdate = 'Ply delays store conversion until its original release receipt';
const runReceiptUpdate = (t, profile, grep, required = false) =>
  runPlyUpdate(t, profile, 'tests/ui/task-plan.spec.ts', { required, env: replayFixture, grep, timeout: 230000 });
test('U12 compatible', { timeout: 235000 }, t => runReceiptUpdate(t, 'COMPATIBLE', compatibleReceiptUpdate));
test('U12 migration', { timeout: 235000 }, t => runReceiptUpdate(t, 'MIGRATION', migratingReceiptUpdate));
test('U12', { timeout: 470000 }, t => {
  runReceiptUpdate(t, 'COMPATIBLE', compatibleReceiptUpdate);
  runReceiptUpdate(t, 'MIGRATION', migratingReceiptUpdate, true);
});

test('E07', { timeout: 150000 }, t => {
  runPlySurface(t, 'tests/ui/check-reconnect.spec.ts');
});

test('E08', { timeout: 170000 }, t => {
  runPlySurface(t, 'tests/ui/writer-handoff.spec.ts', { timeout: 165000 });
});

const replayFixture = {
  PLY_UI_GOVERNANCE_TEST_FIXTURES: fileURLToPath(new URL('../../components/engine/test/fixtures/', import.meta.url)),
  PLY_UI_GOVERNANCE_SCRIPTED_PROVIDER: fileURLToPath(new URL('./scripted-release-provider.mjs', import.meta.url)),
};
for (const [id, grep] of [
  ['E01', 'Ply takes a new replay requirement through approval, checks, review and release'],
  ['E02', 'Ply requires explicit plan approval after a looks good follow-up'],
  ['E03', 'Ply withdraws a requirement across reconnect and releases against the remaining criterion'],
  ['E05', 'Ply hands two comparable local failures to the approved successor in Auto'],
  ['E06', 'Ply honors a declined pinned repair and consumes one later approval'],
  ['E09', 'Ply keeps a failed repair local when a hosted route is configured'],
]) test(id, { timeout: 245000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', { grep, timeout: 240000, env: replayFixture });
});

test('E04', { timeout: 270000 }, t => {
  runPlySurface(t, 'tests/ui/followup-target.spec.ts', { timeout: 265000, env: replayFixture });
});

test('E10', { timeout: 150000 }, t => {
  runPlySurface(t, 'tests/ui/assertion-integrity.spec.ts');
});

test('E11', { timeout: 395000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply withholds release for lint findings, architectural findings and mixed check candidates',
    timeout: 390000, env: replayFixture,
  });
});

function runPlyDeviceSurface(t, grep, timeout, extraPaths = []) {
  assert.ok(process.env.GOVERNANCE_TEST_IOS_SIMULATOR_RUNTIME, 'Supply the installed simulator runtime identifier');
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    extraPaths: ['GOVERNANCE_TEST_IOS_UI_GENERATOR', ...extraPaths],
    grep,
    timeout,
    env: replayFixture,
  });
}

test('surface/device-release-reconnect', { timeout: 530000 }, t => {
  runPlyDeviceSurface(t, 'Ply resumes an approved iPhone simulator workflow', 525000);
});

test('E12', { timeout: 530000 }, t => {
  runPlyDeviceSurface(t, 'Ply reuses device evidence for an approved documentation edit', 525000);
});

test('E13', { timeout: 530000 }, t => {
  runPlyDeviceSurface(t, 'Ply requires an iPhone result after the desktop restore workflow passes', 525000, ['PLY_UI_DESKTOP_CHROME']);
});

test('surface/whole-development-journey', { timeout: 690000 }, t => {
  runPlyDeviceSurface(t, 'Ply repairs, reviews, releases and reuses the replay lesson', 685000);
});

test('E14', { timeout: 690000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply releases during a graph outage and replays the original repair evidence twice',
    timeout: 685000, env: replayFixture,
  });
});

test('E15', { timeout: 690000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply omits a withdrawn lesson after out of order graph replay and reports a repair link mismatch',
    timeout: 685000, env: replayFixture,
  });
});
test('E16', { timeout: 690000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply distinguishes lesson delivery from observed use and keeps raw chat out of its review export',
    timeout: 685000, env: replayFixture,
  });
});

test('E17', { timeout: 220000 }, t => {
  runPlyUpdate(t, 'APP_ONLY', 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply updates while a local release receipt is unconfirmed',
    timeout: 215000,
  });
});

for (const [id, grep] of [
  ['E18', 'Ply (keeps a staging grant bound to its selected local destination|refuses an unsent legacy rehearsal after the plan adopts named destinations)'],
  ['E21', 'Ply (reconciles a staging receipt after the candidate and selected destination change|observes a legacy receipt after the plan adopts named destinations)'],
]) test(id, { timeout: 180000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', { grep, timeout: 175000, expected: 2 });
});

test('E19', { timeout: 440000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply resumes overlapping checks',
    timeout: 435000, expected: 2, env: replayFixture,
  });
});

test('E20', { timeout: 780000 }, t => {
  runPlyDeviceSurface(t, 'Ply recovers the amended replay release', 775000);
});

test('E22', { timeout: 620000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply refuses withdrawn advice from a prepared dispatch', timeout: 615000, env: replayFixture,
  });
});

test('E23', { timeout: 270000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply escalates only current comparable defects', timeout: 265000, env: replayFixture,
  });
});

test('E24', { timeout: 620000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply preserves a withdrawn lesson across a scoped graph rebuild', timeout: 615000, env: replayFixture,
  });
});

test('E25', { timeout: 260000 }, t => {
  runPlySurface(t, 'tests/ui/task-plan.spec.ts', {
    grep: 'Ply reconciles a held writer release race', timeout: 255000, env: replayFixture,
  });
});
