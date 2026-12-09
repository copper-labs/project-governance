/** Adapt the focused native tests to the governed check envelope and bind the original inputs. */
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { snapshotSourceInputs, snapshotNodeToolchain } from './check-4-1-source.mjs';

const root = realpathSync(process.cwd());
const tests = ["components/engine/test/android-removed-workflow.test.ts", "components/engine/test/device-custody.test.ts", "components/engine/test/device-workflow-continuity.test.ts", "components/engine/test/workflow-store.test.ts", "components/engine/test/worktree-ownership.test.ts", "components/engine/test/workflow-worker.test.ts", "components/engine/test/physical-cleanup.test.ts", "components/engine/test/resources.test.ts", "components/engine/test/maintainability.test.ts", "components/engine/test/runtime-command-classification.test.ts"];
const closure = {
  trees: ['components/engine/src','components/harness/src','node_modules','components/harness/node_modules'],
  files: ['package.json','package-lock.json','components/harness/package.json','components/harness/package-lock.json',
    ...tests,'components/engine/test/fixtures/removed-package-adb.mjs','components/engine/test/fixtures/workflow-owner-release.ts','components/engine/scripts/check-device-workflow-continuity.mjs',
    'components/engine/scripts/check-4-1-source.mjs','config/validation/packs/device-workflow-continuity.yaml',
    'config/policies/code-quality-dispositions.yaml']
};
try {
  const before = snapshotSourceInputs(root,closure), tool = snapshotNodeToolchain();
  const run = spawnSync(process.execPath, ['--test',...tests], {
    cwd: root, stdio: ['ignore',process.stderr,process.stderr], timeout: 90000 });
  if (run.error || run.status !== 0 || !isDeepStrictEqual(before,snapshotSourceInputs(root,closure)) ||
      !isDeepStrictEqual(tool,snapshotNodeToolchain())) throw new Error('Source check failed or its inputs changed');
  console.log(JSON.stringify({status:'passed',findings:[],input_manifest:{version:1,status:'complete',files:before}}));
} catch {
  console.log(JSON.stringify({status:'failed',findings:[{severity:'blocking',rule_id:'device-workflow-continuity.source',message:'Inspect native check output and source inputs.'}]}));
  process.exitCode = 1;
}
