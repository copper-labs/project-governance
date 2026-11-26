import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { lessons } from './replay.mjs';
import { diagnose, sweep } from './hotspots.mjs';

test('groundkeeper/recurring-hotspots', () => {
  const events = readFileSync(new URL('hotspot-events.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const options = { scope: 'first', day: 20, position: 20, staleDays: 7, retryLimit: 3,
    taskLimit: 3, minShare: 0.4, coverageComplete: true };
  const report = sweep(events, lessons, options);
  assert.deepEqual(report.areas, [{ area: 'delivery', assigned: 6, affected: 3, open: 1, closedWithoutProof: 1, verifiedAfterRetries: 1, hotspot: true }]);
  const byTask = id => report.episodes.find(row => row.task === id);
  assert.equal(byTask('T1').aged, true);
  assert.deepEqual(byTask('T1').reasons, ['omitted for budget', 'retrieval miss']);
  assert.equal(byTask('T2').state, 'closed without proof');
  assert.deepEqual(byTask('T2').reasons, ['tried with failure']);
  assert.equal(byTask('T3').state, 'verified');
  assert.equal(byTask('T3').attempts, 3);
  assert.deepEqual(byTask('T3').reasons, ['lookup skipped', 'selection miss', 'use unconfirmed']);
  assert.equal(byTask('T5').aged, false);
  assert.deepEqual(byTask('T5').reasons, ['unknown']);
  assert.deepEqual(sweep([...events, ...events].reverse(), lessons, options), report);
  const refreshed = sweep(events, lessons, { ...options, position: 22 });
  assert.equal(refreshed.episodes.find(row => row.task === 'T1').state, 'verified');
  assert.deepEqual(refreshed.areas, [{ area: 'delivery', assigned: 6, affected: 2, open: 0, closedWithoutProof: 1, verifiedAfterRetries: 1, hotspot: false }]);
  const latest = sweep(events, lessons, { ...options, position: 22, day: 31 });
  const recurred = latest.episodes.filter(row => row.task === 'T1');
  assert.equal(recurred.length, 2);
  assert.equal(recurred[0].state, 'verified');
  assert.deepEqual(recurred[1].reasons, ['precedent unestablished at dispatch']);
  assert.deepEqual(sweep(events, lessons, { ...options, coverageComplete: false }),
    { coverage: 'incomplete', areas: [], episodes: [] });
  const single = events.filter(e => e.task === 'T3');
  assert.deepEqual(sweep(single, lessons, options).areas, [{ area: 'delivery', assigned: 1, affected: 1, open: 0, closedWithoutProof: 0, verifiedAfterRetries: 1, hotspot: false }]);
  const disposition = kind => ({ ...events[9], id: 'disposition', position: 21, day: 13, kind, task: 'T1' });
  for (const state of ['paused', 'waived']) {
    const changed = sweep([...events.slice(0, 20), disposition(state)], lessons, { ...options, position: 21 });
    assert.equal(changed.episodes.find(row => row.task === 'T1').state, state);
    assert.equal(changed.areas[0].affected, 2);
  }
  const laterCohort = sweep(events, lessons, { ...options, since: 8 });
  assert.equal(laterCohort.areas[0].assigned, 0);
  assert.ok(laterCohort.episodes.some(row => row.aged));
  const lookup = events.find(e => e.lookup?.ran).lookup;
  assert.equal(diagnose({ ...lookup, review: { complete: true, lesson: null } }, lessons), 'no known precedent');
  assert.equal(diagnose({ ...lookup, review: null }, lessons), 'precedent unreviewed');
  assert.equal(diagnose({ ...lookup, review: { lesson: 'R17', factsAtDispatch: true } }, lessons), 'precedent unestablished at dispatch');
  assert.equal(diagnose({ ...lookup, review: { lesson: 'R03', factsAtDispatch: false } }, lessons), 'precedent unestablished at dispatch');
});
