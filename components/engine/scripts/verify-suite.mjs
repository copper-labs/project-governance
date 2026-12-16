import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { verifyBatchReview } from './verify-batch-review.mjs';
import { verifyDecisionExperiments } from './verify-decision-experiments.mjs';
import { verifyDecisionPilot } from './verify-decision-pilot.mjs';
import { verifyGreenfield } from './verify-greenfield.mjs';
import { verifyInstalledLint } from './verify-installed-lint.mjs';
import { verifyMajorDelivery } from './verify-major-delivery.mjs';
import { verifyPublicApiReview } from './verify-public-api-review.mjs';
import { verifyRc6Prompt } from './verify-rc6-prompt.mjs';

function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp-${process.pid}`;
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n');
  renameSync(temp, path);
}

/** Run one installed verification suite inside an isolated worker process and record its JSON result. */
export async function runSuiteWorker(options) {
  const { suite, pkg, archive, output, generation, lintToolRoot } = options;
  const started = performance.now();
  let result;
  if (suite === 'decisionPilot') result = await verifyDecisionPilot(pkg, { generationDirectory: generation });
  else if (suite === 'experiments') result = await verifyDecisionExperiments(pkg);
  else if (suite === 'prompt') result = await verifyRc6Prompt(pkg, archive);
  else if (suite === 'greenfield') result = await verifyGreenfield(pkg, archive);
  else if (suite === 'batchReview') result = await verifyBatchReview(pkg, archive);
  else if (suite === 'majorDelivery') result = await verifyMajorDelivery(pkg, archive);
  else if (suite === 'publicApiReview') result = await verifyPublicApiReview(pkg);
  else if (suite === 'installedLint') {
    result = lintToolRoot
      ? await verifyInstalledLint(pkg, archive, lintToolRoot)
      : { status: 'unqualified', reason: 'qualified-backend-tools-explicitly-unavailable', execution: 'not-performed' };
  } else {
    throw new Error(`Unknown worker suite: ${suite}`);
  }
  const durationMs = Math.round(performance.now() - started);
  writeJsonAtomic(output, { suite, status: 'passed', durationMs, result });
  return { suite, durationMs, result };
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    allowPositionals: false,
    options: {
      suite: { type: 'string' },
      pkg: { type: 'string' },
      archive: { type: 'string' },
      output: { type: 'string' },
      generation: { type: 'string' },
      'lint-tool-root': { type: 'string' },
    },
  });
  if (!values.suite || !values.pkg || !values.archive || !values.output) {
    throw new Error('Expected --suite, --pkg, --archive, and --output');
  }
  const output = resolve(values.output);
  const started = performance.now();
  try {
    await runSuiteWorker({
      suite: values.suite,
      pkg: realpathSync(resolve(values.pkg)),
      archive: realpathSync(resolve(values.archive)),
      output,
      generation: values.generation ? realpathSync(resolve(values.generation)) : undefined,
      lintToolRoot: values['lint-tool-root'] ? realpathSync(resolve(values['lint-tool-root'])) : null,
    });
  } catch (error) {
    const durationMs = Math.round(performance.now() - started);
    writeJsonAtomic(output, {
      suite: values.suite,
      status: 'failed',
      durationMs,
      error: {
        message: error instanceof Error ? error.message : String(error),
        proofDirectory: error && typeof error === 'object' && 'proofDirectory' in error ? error.proofDirectory : null,
        stack: error instanceof Error ? error.stack : null,
      },
    });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  await main();
}
