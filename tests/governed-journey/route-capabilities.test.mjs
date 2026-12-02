import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const selection = process.env.DESKTOP_NEW_SELECTION;
const qualification = process.env.GOVERNANCE_TEST_CODEX_REPAIR_ROUTE;

test('live/route-capabilities', { skip: process.platform !== 'darwin' || !selection || !qualification, timeout: 90000 }, async t => {
  const generation = realpathSync(JSON.parse(readFileSync(selection, 'utf8')).generation);
  const load = name => import(pathToFileURL(join(generation, 'node_modules/@organta/project-governance/dist/engine/src', name + '.js')).href);
  const { desktopHostedRepairRoute, qualifiedDesktopHostedRoute } = await load('desktop-remote-repair');
  const { proposeCodexRepair } = await load('codex-repair-native');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'governance-route-capabilities-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const policy = join(root, 'hosted-repair-routes.json');
  const permission = join(root, 'coding-recovery.json');
  const workspace = join(root, 'workspace');
  mkdirSync(workspace, { mode: 0o700 });
  const registry = join(root, 'runtime.db');
  const project = randomUUID();
  const other = randomUUID();
  const configured = JSON.parse(readFileSync(qualification, 'utf8'));
  const privateWrite = (file, body) => writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
  privateWrite(policy, { version: 1, projects: { [project]: { ...configured, enabled: true } } });
  const route = desktopHostedRepairRoute(registry, project, workspace);
  assert.ok(route?.native, 'This checkpoint requires a qualified native subscription route');
  assert.equal(route.model, 'gpt-6.2-sol');
  assert.equal(route.effort, 'high');
  assert.equal(route.speed, 'fast');
  assert.equal(desktopHostedRepairRoute(registry, other, workspace), null);
  assert.match(qualifiedDesktopHostedRoute(route), /^sha256:[a-f0-9]{64}$/u);
  for (const change of [{ effort: 'medium' }, { speed: 'standard' }, { subscriptionIdentity: 'sha256:' + '0'.repeat(64) }]) {
    assert.throws(() => qualifiedDesktopHostedRoute({ ...route, ...change }), /desktop-remote-repair-route-unqualified/u);
  }
  const path = 'queue.mjs';
  const packet = {
    native: route.native, approval: route.approvalFile, permission: { path: permission, project }, workspace,
    model: route.model, effort: route.effort, speed: route.speed, subscriptionIdentity: route.subscriptionIdentity,
    path, prompt: 'Return a proposal for the synthetic module queue.mjs containing exactly this line: ' +
      'export const marker = "PLY-ROUTE-CAPABILITY";',
  };
  privateWrite(permission, { version: 1, projects: { [project]: { allowsHosted: false } } });
  await assert.rejects(proposeCodexRepair(packet, 60000), /permission-changed/u);
  privateWrite(permission, { version: 1, projects: { [project]: { allowsHosted: true } } });
  await assert.rejects(proposeCodexRepair({ ...packet, permission: { path: permission, project: other } }, 60000),
    /permission-changed/u);
  const approvedPolicy = readFileSync(policy, 'utf8');
  writeFileSync(policy, approvedPolicy + '\n');
  await assert.rejects(proposeCodexRepair(packet, 60000), /permission-changed/u);
  writeFileSync(policy, approvedPolicy);
  await assert.rejects(proposeCodexRepair({ ...packet, subscriptionIdentity: 'sha256:' + '0'.repeat(64) }, 60000),
    { message: 'desktop-remote-repair-native-account-changed' });
  const result = await proposeCodexRepair(packet, 60000);
  assert.equal(result.path, path);
  assert.equal(result.model, 'gpt-6.2-sol');
  assert.equal(result.effort, 'high');
  assert.equal(result.speed, 'fast');
  assert.match(result.source.trim(), /^export const marker\s*=\s*["']PLY-ROUTE-CAPABILITY["'];?$/u);
});
