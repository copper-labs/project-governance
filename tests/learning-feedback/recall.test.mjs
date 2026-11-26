import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { lessons, queries, labels, predict, prepareVectors, score } from './replay.mjs';

test('learning/recall-replay', () => {
  const results = queries.map(q => predict(q, lessons));
  const query = id => queries.find(q => q.id === id);
  const result = id => results.find(row => row.id === id);
  const compare = (id, changes, pattern) => assert.throws(() =>
    score(results.map(row => row.id === id ? { ...row, ...changes } : row)), pattern);
  const { totals } = score(results);
  assert.equal(totals.all.cases, labels.length);
  assert.ok(totals.all.positive >= 30 && totals.all.negative >= 25);
  for (const family of new Set(labels.map(l => l.family))) {
    assert.equal(new Set(labels.filter(l => l.family === family).map(l => l.split)).size, 1);
  }
  for (const id of ['Q01', 'Q07', 'Q08', 'Q33', 'Q34', 'Q57']) {
    assert.ok(labels.find(l => l.id === id).acceptable.includes(result(id).lead), id);
  }
  for (const id of ['Q14', 'Q32', 'Q37', 'Q40', 'Q55', 'Q58']) assert.equal(result(id).lead, null, id);
  for (const episode of ['editor', 'footer']) {
    const steps = queries.filter(q => q.episode === episode).sort((a, b) => a.step - b.step);
    assert.deepEqual(steps.map(q => q.step), [1, 2, 3]);
    const tried = [];
    for (const q of steps) {
      assert.deepEqual(q.tried ?? [], tried);
      const current = predict({ ...q, tried: [...tried] }, lessons);
      if (current.lead) tried.push(current.lead);
    }
  }
  for (const row of [...queries, ...lessons].filter(r => r.image)) {
    const png = readFileSync(new URL(row.image, import.meta.url));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  }
  assert.equal(query('Q33').image, query('Q34').image);
  assert.notEqual(result('Q33').lead, result('Q34').lead);

  // Hidden near-duplicates cannot compete for any of the three visible slots.
  const hidden = Array.from({ length: 1000 }, (_, i) => ({
    ...lessons[2], id: 'hidden-' + i, symptom: query('Q07').text, scope: 'third',
  }));
  assert.deepEqual(predict(query('Q07'), [...hidden, ...lessons]), result('Q07'));
  assert.deepEqual(queries.map(q => predict(q, [...lessons].reverse())), results);
  compare('Q07', { shortlist: ['R17'], lead: null }, /ineligible/);
  compare('Q16', { shortlist: ['R20'], lead: null }, /ineligible/);
  compare('Q33', { shortlist: ['R18'], lead: null }, /ineligible/);
  compare('Q27', { shortlist: ['R19'], lead: null }, /ineligible/);
  compare('Q14', { shortlist: ['R03'], lead: null }, /ineligible/);
  compare('Q40', { shortlist: ['R11'], lead: 'R11' }, /budget/);
  compare('Q07', { shortlist: ['R03', 'R03'] }, /duplicate candidate/);
  compare('Q07', { lead: 'absent' }, /unranked/);
  assert.throws(() => score(results.slice(1)), /coverage/);
  assert.throws(() => score([...results, results[0]]), /duplicate prediction/);
  const none = score(queries.map(q => ({ id: q.id, shortlist: [], lead: null }))).totals.all;
  assert.equal(none.usefulLeads, 0); assert.equal(none.correctAbstentions, none.negative);

  // Ground truth stays separate. A plausible but wrong legal lead must lower quality.
  const positive = score([{ id: 'Q03', shortlist: ['R02'], lead: 'R02' }], [query('Q03')],
    labels.filter(l => l.id === 'Q03')).totals.all;
  const wrong = score([{ id: 'Q03', shortlist: ['R01', 'R02'], lead: 'R01' }], [query('Q03')],
    labels.filter(l => l.id === 'Q03')).totals.all;
  assert.equal(positive.usefulLeads, 1);
  assert.equal(wrong.shortlistHits, 1); assert.equal(wrong.wrongLeads, 1); assert.equal(wrong.usefulLeads, 0);

  const subset = lessons.slice(0, 2);
  const data = { profile: 'synthetic-control', dimension: 2, queries: { Q03: [1, 0] },
    documents: { R01: [[0, 1]], R02: [[1, 0], [1, 0]] } };
  const vectors = prepareVectors(data, [query('Q03')], subset);
  assert.deepEqual(predict(query('Q03'), subset, { method: 'vector', vectors }),
    { id: 'Q03', shortlist: ['R02', 'R01'], lead: 'R02' });
  assert.throws(() => prepareVectors({ ...data, queries: { Q03: [0, 0] } }, [query('Q03')], subset), /norm/);
  assert.throws(() => prepareVectors({ ...data, dimension: 3 }, [query('Q03')], subset), /vector/);
});
