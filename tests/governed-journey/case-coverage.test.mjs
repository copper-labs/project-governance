import test from 'node:test';
import assert from 'node:assert/strict';
import { assertComplete, requiredCases } from './case-coverage.mjs';

test('checkpoint requires every case to pass once at the selected batch and entry', () => {
  const batch = 2, entry = 'controller';
  const rows = requiredCases(batch, entry).map(id => ({ batch, entry, id, status: 'passed' }));
  assertComplete(batch, entry, rows.toReversed());
  for (const wrong of [[], rows.slice(1), [...rows, rows[0]], [{ ...rows[0], status: 'skipped' }, ...rows.slice(1)],
    [{ ...rows[0], entry: 'source' }, ...rows.slice(1)], [{ ...rows[0], batch: 1 }, ...rows.slice(1)]]) {
    assert.throws(() => assertComplete(batch, entry, wrong));
  }
  assert.throws(() => assertComplete(1, entry, rows));
  assert.throws(() => requiredCases(2, 'missing'));
});

test('signed design fixtures run offline and real subscription design runs in the live group', () => {
  const installed = requiredCases(4, 'installed');
  const live = requiredCases(4, 'live');
  assert.ok(installed.includes('surface/design-assignments'));
  assert.ok(!installed.includes('surface/design-codex'));
  assert.ok(live.includes('surface/design-codex'));
});
