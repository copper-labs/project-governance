import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [operation, target, runtime] = process.argv.slice(2);
function targetState() {
  const { devices } = JSON.parse(execFileSync('/usr/bin/xcrun', ['simctl', 'list', 'devices', '--json'], {
    encoding: 'utf8', timeout: 3000,
  }));
  const matches = devices[runtime]?.filter(row => row.udid === target && row.isAvailable) ?? [];
  return matches.length === 1 ? matches[0].state : null;
}

if (operation === 'ready') {
  const deadline = Date.now() + 60000;
  while (true) {
    if (targetState() === 'Booted') {
      try {
        const home = execFileSync('/usr/bin/xcrun', ['simctl', 'getenv', target, 'HOME'], {
          encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'],
        }).trim();
        if (home.startsWith('/')) break;
      } catch { /* The exact simulator has not finished starting its service manager. */ }
    }
    if (Date.now() >= deadline) throw new Error('The exact simulator did not become ready');
    await delay(500);
  }
} else if (operation === 'inspect') {
  const state = targetState();
  if (state !== 'Booted') throw new Error('The exact simulator is not booted');
  const receipt = { device: target, runtime, state, scenario: 'target-lifecycle' };
  writeFileSync(join(process.env.PROJECT_GOVERNANCE_WORKFLOW_ARTIFACT_DIR, 'simulator.json'),
    JSON.stringify(receipt), { flag: 'wx', mode: 0o600 });
} else if (operation === 'package') {
  const { restore } = JSON.parse(process.env.PROJECT_GOVERNANCE_WORKFLOW_STAGE_ARTIFACTS_JSON);
  const app = join(restore, 'derived', 'Build', 'Products', 'Debug-iphonesimulator', 'GovernanceMobileRestore.app');
  const archive = join(process.env.PROJECT_GOVERNANCE_WORKFLOW_ARTIFACT_DIR, 'GovernanceMobileRestore.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, archive], { timeout: 12000, stdio: 'pipe' });
} else if (operation === 'shutdown') {
  try {
    execFileSync('/usr/bin/xcrun', ['simctl', 'shutdown', target], { timeout: 8000, stdio: 'pipe' });
  } catch { /* Only exact shutdown readback establishes cleanup. */ }
  const deadline = Date.now() + 16000;
  while (targetState() !== 'Shutdown') {
    if (Date.now() >= deadline) throw new Error('The exact simulator did not shut down');
    await delay(250);
  }
} else throw new Error('Unknown simulator lifecycle operation');
