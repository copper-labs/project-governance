import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { proposeLocalRepair } from '../../../components/engine/src/local-repair-worker.ts';

const { values } = parseArgs({ options: {
  case: { type: 'string' }, model: { type: 'string' }, digest: { type: 'string' },
  first: { type: 'string', default: 'control' },
} });
const cases = JSON.parse(readFileSync(new URL('./repair_lesson_cases.json', import.meta.url), 'utf8'));
if (process.platform !== 'darwin' || !values.case || !Object.hasOwn(cases, values.case) ||
    !values.model || !values.digest || !['control', 'with-lesson'].includes(values.first))
  throw new Error('Select a case, model, digest and first arm for the macOS evaluator');

const { lesson, assertions, ...packet } = cases[values.case];
const node = realpathSync(process.execPath), profile = fileURLToPath(new URL('./node-evaluator.sb', import.meta.url));
const arms = values.first === 'control' ? ['control', 'with-lesson'] : ['with-lesson', 'control'];
for (const arm of arms) {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'repair-lesson-trial-')));
  try {
    const diagnostic = arm === 'control' ? packet.diagnostic : packet.diagnostic + '\n' + lesson;
    const proposal = await proposeLocalRepair({ ...packet, diagnostic, model: values.model, modelDigest: values.digest,
      contextLimit: 4096, outputLimit: 600, timeoutMs: 60000 });
    writeFileSync(join(workspace, 'check.mjs'), assertions, { mode: 0o600 });
    writeFileSync(join(workspace, 'candidate.mjs'), proposal.source, { mode: 0o600 });
    const check = spawnSync('/usr/bin/sandbox-exec', ['-D', `node=${node}`, '-D', `fixture=${workspace}`, '-f', profile,
      node, '--permission', `--allow-fs-read=${workspace}`, 'check.mjs'],
      { cwd: workspace, env: { PATH: '/usr/bin:/bin' }, timeout: 10000, encoding: 'utf8' });
    const state = check.status === 0 ? 'passed'
      : check.status === 1 && /AssertionError|SyntaxError/.test(check.stderr ?? '') ? 'candidate-failed' : 'evaluator-unavailable';
    console.log(JSON.stringify({ case: values.case, model: values.model, arm, state,
      inputTokens: proposal.inputTokens, outputTokens: proposal.outputTokens }));
  } finally { rmSync(workspace, { recursive: true, force: true }); }
}
