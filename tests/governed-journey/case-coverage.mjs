// Batch and entry together identify the required set. Results come from the runner at that entry.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const groups = JSON.parse(readFileSync(new URL('required-cases.json', import.meta.url), 'utf8'));
const keys = groups.map(group => JSON.stringify([group.batch, group.entry]));
const ids = groups.flatMap(group => group.cases);
assert.equal(new Set(keys).size, keys.length, 'duplicate batch and entry');
assert.equal(new Set(ids).size, ids.length, 'duplicate required case');
assert.ok(groups.every(group => group.cases.length > 0), 'empty required group');

export function requiredCases(batch, entry) {
  const group = groups.find(group => group.batch === batch && group.entry === entry);
  assert.ok(group, 'unknown batch and entry');
  return [...group.cases];
}

export function assertComplete(batch, entry, results) {
  const required = requiredCases(batch, entry);
  for (const result of results) {
    assert.equal(result.batch, batch);
    assert.equal(result.entry, entry);
    assert.equal(result.status, 'passed', result.id);
  }
  assert.deepEqual(results.map(result => result.id).sort(), required.sort(), 'required case coverage');
}
