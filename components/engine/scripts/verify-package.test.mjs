import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL_SUITES, buildReceipt, parseVerifyArgs, resolveSuiteSelection } from './verify-package.mjs';

test('default suite selection covers every receipt suite with full scope', () => {
  const selection = resolveSuiteSelection(null);
  assert.equal(selection.proofScope, 'full');
  assert.deepEqual(selection.selected, ALL_SUITES.map(suite => suite.name));
  assert.deepEqual(selection.omitted, []);
});

test('explicit suites reject unknown names and pull required dependencies transitively', () => {
  assert.throws(() => resolveSuiteSelection(''), /empty/i);
  assert.throws(() => resolveSuiteSelection('unknownSuite'), /Unknown verification suite/);
  const pilot = resolveSuiteSelection('decisionPilot');
  assert.equal(pilot.proofScope, 'partial');
  assert.deepEqual(pilot.selected, ['staging', 'decisionPilot']);
  assert.ok(pilot.omitted.includes('installedLint'));
  const pub = resolveSuiteSelection('maintainedPublication');
  assert.deepEqual(pub.selected, ['firstPush', 'maintainedPublication']);
});

test('partial receipt never reports passed and marks every omitted suite explicitly', () => {
  const selection = resolveSuiteSelection('pythonParser,installedLint');
  const { exitCode, receipt } = buildReceipt({
    root: '/private/tmp/proof-root',
    version: '4.11.8',
    selection,
    results: {
      pythonParser: { status: 'passed' },
      installedLint: { status: 'passed' },
    },
    timingsMs: { pythonParser: 1200, installedLint: 4500 },
  });
  assert.equal(exitCode, 0);
  assert.equal(receipt.status, 'partial');
  assert.equal(receipt.proof_scope, 'partial');
  assert.deepEqual(receipt.selected_suites, ['pythonParser', 'installedLint']);
  assert.equal(receipt.omitted_suites.length, ALL_SUITES.length - 2);
  for (const name of receipt.omitted_suites) {
    assert.deepEqual(receipt[name], { status: 'omitted', reason: 'not-selected-by-explicit-suites' });
  }
  const unqualified = buildReceipt({
    root: '/private/tmp/proof-root',
    version: '4.11.8',
    selection,
    results: {
      pythonParser: { status: 'passed' },
      installedLint: { status: 'unqualified' },
    },
    timingsMs: { pythonParser: 1200, installedLint: 10 },
  });
  assert.equal(unqualified.exitCode, 2);
  assert.equal(unqualified.receipt.status, 'partial');
});

test('full receipt reflects installedLint qualification and parses CLI concurrency options', () => {
  const parsed = parseVerifyArgs(['release.tgz', '.', '--suites', 'greenfield,prompt', '--concurrency=3'], {});
  assert.deepEqual(parsed, { archiveArg: 'release.tgz', toolArg: '.', suitesCsv: 'greenfield,prompt', concurrency: 3 });
  const envDefault = parseVerifyArgs(['release.tgz', '.'], { GOVERNANCE_VERIFY_CONCURRENCY: '2' });
  assert.equal(envDefault.concurrency, 2);
  const fullSelection = resolveSuiteSelection(null);
  const allResults = Object.fromEntries(ALL_SUITES.map(suite => [suite.name, { status: 'passed' }]));
  const fullPassed = buildReceipt({ root: '/private/tmp/full', version: '4.11.8', selection: fullSelection, results: allResults, timingsMs: {} });
  assert.equal(fullPassed.exitCode, 0);
  assert.equal(fullPassed.receipt.status, 'passed');
  const fullUnqualified = buildReceipt({
    root: '/private/tmp/full',
    version: '4.11.8',
    selection: fullSelection,
    results: { ...allResults, installedLint: { status: 'unqualified' } },
    timingsMs: {},
  });
  assert.equal(fullUnqualified.exitCode, 2);
  assert.equal(fullUnqualified.receipt.status, 'unqualified');
});
