import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const local = name => new URL(name, import.meta.url);
const lines = path => readFileSync(path, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
export const lessons = lines(local('lessons.jsonl'));
export const queries = lines(local('queries.jsonl'));
export const labels = lines(local('labels.jsonl'));
export const limit = 3;
const words = value => value.trim().split(/\s+/).length;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const ranked = values => values.sort((a, b) => b.score - a.score || compare(a.id, b.id)).map(row => row.id);

export function eligible(query, lesson) {
  return query.scope === lesson.scope && lesson.destinations.includes(query.destination)
    && lesson.published <= query.cutoff && (lesson.withdrawn == null || query.cutoff < lesson.withdrawn);
}

function packet(lesson) {
  return lesson.symptom + ' ' + lesson.diagnostic + ' [evidence ' + lesson.id + ']';
}

const stop = new Set('a about after all an and are as at before but by for from in into is it its of on one or that the their this to when while with'.split(' '));
function terms(value) {
  return new Set((value.toLowerCase().match(/[a-z0-9_.]+/g) ?? []).filter(term => !stop.has(term)));
}

function lexical(text, docs) {
  const query = terms(text);
  return ranked(docs.map(doc => {
    const field = terms(doc.symptom + ' ' + doc.diagnostic + ' ' + doc.check);
    const shared = [...field].filter(term => query.has(term)).length;
    return { id: doc.id, score: shared / Math.sqrt(Math.max(1, field.size * query.size)) };
  }).filter(row => row.score > 0));
}

// The test graph materializes the two directions of Lesson --verified-by--> Check.
// Follow this single typed relationship, through visible lessons only.
function graph(query, docs, seeds, hops) {
  const counts = new Map();
  const add = (id, weight) => counts.set(id, (counts.get(id) ?? 0) + weight);
  if (hops >= 1 && query.check) {
    for (const doc of docs) if (doc.check === query.check) add(doc.id, 2);
  }
  if (hops >= 2) {
    for (const id of seeds.slice(0, limit)) {
      const check = docs.find(doc => doc.id === id).check;
      for (const doc of docs) if (doc.id !== id && doc.check === check) add(doc.id, 1);
    }
  }
  return ranked([...counts].map(([id, score]) => ({ id, score })));
}

function fuse(lists) {
  const scores = new Map();
  for (const list of lists) {
    [...new Set(list)].forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + rank + 1)));
  }
  return ranked([...scores].map(([id, score]) => ({ id, score })));
}

function unit(vector, dimension) {
  assert.ok(Array.isArray(vector) && vector.length === dimension && vector.every(Number.isFinite), 'invalid vector');
  const norm = Math.hypot(...vector);
  assert.ok(norm > 0 && Number.isFinite(norm), 'invalid norm');
  return vector.map(value => value / norm);
}

export function prepareVectors(data, allQueries = queries, allLessons = lessons) {
  assert.ok(typeof data.profile === 'string' && data.profile.trim(), 'missing profile');
  assert.ok(Number.isSafeInteger(data.dimension) && data.dimension > 0, 'invalid dimension');
  const queryIds = allQueries.map(query => query.id);
  const docIds = allLessons.map(doc => doc.id);
  assert.deepEqual(Object.keys(data.queries).sort(), queryIds.sort(), 'query vector coverage');
  assert.deepEqual(Object.keys(data.documents).sort(), docIds.sort(), 'document vector coverage');
  const queriesById = new Map(Object.entries(data.queries).map(([id, v]) => [id, unit(v, data.dimension)]));
  const docsById = new Map(Object.entries(data.documents).map(([id, views]) => {
    assert.ok(Array.isArray(views) && views.length > 0, 'missing lesson views');
    return [id, views.map(v => unit(v, data.dimension))];
  }));
  return (query, docs) => {
    const vector = queriesById.get(query.id);
    return ranked(docs.map(doc => ({ id: doc.id, score: Math.max(...docsById.get(doc.id)
      .map(view => view.reduce((sum, value, i) => sum + value * vector[i], 0))) })));
  };
}

export function predict(query, allLessons, { method = 'lexical+graph', hops = 2, vectors } = {}) {
  const docs = allLessons.filter(doc => eligible(query, doc) && !(query.tried ?? []).includes(doc.id));
  const wordsRank = method.includes('lexical') ? lexical(query.text, docs) : [];
  const exact = method === 'bound-check' ? graph(query, docs, [], 1) : [];
  const semantic = method.includes('vector') ? vectors(query, docs) : [];
  const seeds = fuse([wordsRank, semantic]);
  const linked = method.includes('graph') ? graph(query, docs, seeds, hops) : [];
  const shortlist = fuse([wordsRank, semantic, linked, exact]).slice(0, limit);
  const selected = shortlist.map(id => docs.find(doc => doc.id === id)).find(doc =>
    doc.requires.every(cue => query.facts.includes(cue)) && !doc.excludes.some(cue => query.facts.includes(cue))
    && words(packet(doc)) <= query.budgetWords);
  return { id: query.id, shortlist, lead: selected?.id ?? null };
}

function unique(rows, key) {
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length, 'duplicate ' + key);
}

export function score(predictions, allQueries = queries, gold = labels, allLessons = lessons) {
  unique(predictions, 'prediction'); unique(allQueries, 'query'); unique(gold, 'label'); unique(allLessons, 'lesson');
  const ids = allQueries.map(q => q.id).sort();
  assert.deepEqual(predictions.map(p => p.id).sort(), ids, 'prediction coverage');
  assert.deepEqual(gold.map(l => l.id).sort(), ids, 'label coverage');
  const totals = {};
  const misses = [];
  for (const q of allQueries) {
    const { split, family, acceptable } = gold.find(l => l.id === q.id);
    const p = predictions.find(row => row.id === q.id);
    assert.ok(Array.isArray(p.shortlist) && p.shortlist.length <= limit, q.id + ' shortlist limit');
    assert.equal(new Set(p.shortlist).size, p.shortlist.length, q.id + ' duplicate candidate');
    assert.ok(p.lead === null || p.shortlist.includes(p.lead), q.id + ' unranked or missing lead');
    for (const id of [...p.shortlist, ...acceptable]) {
      const doc = allLessons.find(doc => doc.id === id);
      assert.ok(doc && eligible(q, doc) && !(q.tried ?? []).includes(id), q.id + ' ineligible lesson ' + id);
    }
    if (p.lead !== null) {
      assert.ok(words(packet(allLessons.find(doc => doc.id === p.lead))) <= q.budgetWords, q.id + ' packet budget');
    }
    const positive = acceptable.length > 0;
    const hit = positive && acceptable.some(id => p.shortlist.includes(id));
    const good = positive && acceptable.includes(p.lead);
    const wrong = p.lead !== null && !good;
    if (wrong || (positive && !good)) misses.push({ id: q.id, family, reason: wrong ? 'wrong lead' : hit ? 'not selected' : 'not retrieved', lead: p.lead });
    for (const group of ['all', split, 'family/' + family]) {
      const t = totals[group] ??= { cases: 0, positive: 0, negative: 0, shortlistHits: 0, usefulLeads: 0, wrongLeads: 0, correctAbstentions: 0 };
      t.cases++; t.positive += Number(positive); t.negative += Number(!positive); t.shortlistHits += Number(hit);
      t.usefulLeads += Number(good); t.wrongLeads += Number(wrong); t.correctAbstentions += Number(!positive && p.lead === null);
    }
  }
  return { totals, misses };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { vectors: { type: 'string' }, predictions: { type: 'string' }, hops: { type: 'string', default: '2' }, details: { type: 'boolean' } } });
  assert.ok(!(values.predictions && values.vectors), 'choose an external prediction file or a vector file');
  assert.ok(['0', '1', '2'].includes(values.hops), 'hops must be 0, 1 or 2');
  const hops = Number(values.hops);
  const data = values.vectors && JSON.parse(readFileSync(values.vectors, 'utf8'));
  const vectors = data && prepareVectors(data);
  const runs = values.predictions ? [['external', lines(values.predictions)]] : [
    ...['bound-check', 'lexical', 'lexical+graph'].map(method => [method, queries.map(q => predict(q, lessons, { method, hops }))]),
    ...(vectors ? ['vector', 'lexical+vector', 'lexical+vector+graph'].map(method =>
      [method + ' / ' + data.profile, queries.map(q => predict(q, lessons, { method, vectors, hops }))]) : []),
  ];
  for (const [method, rows] of runs) {
    const { totals, misses } = score(rows);
    if (values.details) console.log(JSON.stringify({ method, hops, totals, misses }));
    else {
      console.log(method);
      console.table(Object.fromEntries(['all', 'development', 'challenge'].map(key => [key, totals[key]])));
    }
  }
}
