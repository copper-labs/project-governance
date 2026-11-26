/** Replay frozen public inputs with claim-specific denominators. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decideLearningRecall } from '../../components/engine/src/learning-recall.ts';
import { eligible, lessons, queries, labels, predict, prepareVectors, score } from './replay.mjs';

const [folder, seal, supportSeal, ...vectorArgs] = process.argv.slice(2);
const sha256 = /^[0-9a-f]{64}$/u;
assert.ok(folder && sha256.test(seal ?? '') && sha256.test(supportSeal ?? '') &&
  vectorArgs.length % 2 === 0 && vectorArgs.length <= 12,
  'usage: node tests/learning-feedback/replay-public.mjs <frozen corpus directory> <corpus SHA-256> <synthetic-inputs SHA-256> [<vectors.json> <SHA-256>]…');
const readLines = raw => raw.toString('utf8').trim().split(/\r?\n/u).map(line => JSON.parse(line));
const digest = raw => createHash('sha256').update(raw).digest('hex');
const manifest = readFileSync(join(folder, 'frozen.json'));
assert.equal(digest(manifest), seal, 'prepared manifest differs from approved seal');
const files = JSON.parse(manifest);
const support = readFileSync(join(folder, 'synthetic-inputs.json'));
assert.equal(digest(support), supportSeal, 'synthetic inputs manifest differs from pinned seal');
const syntheticDigests = JSON.parse(support);
assert.deepEqual(Object.keys(syntheticDigests).sort(), ['labels.jsonl', 'lessons.jsonl', 'synthetic-occurrences.jsonl']);
function fixture(name) {
  const bytes = readFileSync(new URL(name, import.meta.url));
  assert.equal(digest(bytes), syntheticDigests[name], name + ' differs from pinned synthetic inputs');
  return bytes;
}
assert.deepEqual(readLines(fixture('lessons.jsonl')), lessons);
assert.deepEqual(readLines(fixture('labels.jsonl')), labels);
const encoders = [];
for (let index = 0; index < vectorArgs.length; index += 2) {
  const [name, hash] = vectorArgs.slice(index, index + 2);
  assert.ok(sha256.test(hash), 'invalid vector input SHA-256');
  const bytes = readFileSync(name);
  assert.equal(digest(bytes), hash, 'vector input differs from pinned seal');
  const data = JSON.parse(bytes);
  assert.ok(typeof data.profile === 'string' && /^[\w@./-]{1,180}$/u.test(data.profile) &&
    !encoders.some(row => row.profile === data.profile), 'invalid or repeated vector profile');
  encoders.push({ profile: data.profile, rank: prepareVectors(data), dimension: data.dimension, sha256: hash });
}
const expected = ['context', 'context-history', 'context-intakes', 'jetbrains', 'mozilla', 'multimodal',
  'nebius', 'public-judgments', 'synthetic', 'vibe', 'vibe-history'];
assert.deepEqual(Object.keys(files).sort(), expected);
function table(source) {
  const file = readFileSync(join(folder, source + '.jsonl'));
  assert.equal(digest(file), files[source].sha256, source);
  const input = readLines(file);
  assert.equal(input.length, files[source].rows, source);
  return input;
}
function distribution(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const group = key(row);
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

function syntheticCue(row, check = row.check) {
  return { id: row.id, revision: row.id, lesson: row.id, lessonRevision: '1',
    diagnosticId: row.id, requires: row.requires, excludes: row.excludes, summary: row.symptom,
    diagnostic: row.diagnostic, disproof: '', cost: 1, check };
}

function compareSyntheticArms(records, legacy) {
  const raw = fixture('synthetic-occurrences.jsonl');
  const scopes = readLines(raw);
  const byCase = new Map(scopes.map(row => [row.id, row]));
  assert.equal(byCase.size, scopes.length, 'duplicate occurrence scope');
  for (const { id, active, background } of scopes) {
    const names = [...active, ...background];
    assert.equal(new Set(names).size, names.length, id + ' overlapping occurrence');
    assert.deepEqual([...names].sort(), [...records.find(row => row.id === id).facts].sort(), id + ' occurrence coverage');
  }
  const byId = new Map(labels.map(label => [label.id, label]));
  const encoderArm = profile => 'boundTopThreeWordsGraphVector/' + profile;
  const arms = ['flatDirect', 'boundDirect', 'boundTopThreeWords', 'boundTopThreeWordsGraph',
    ...encoders.map(({ profile }) => encoderArm(profile))];
  const classify = (selected, label) => {
    const lead = selected.state === 'selected' ? selected.selected.lesson : null;
    return { lead, state: selected.state, result: lead ? label.acceptable.includes(lead) ? 'useful' : 'wrong' :
      label.acceptable.length ? 'miss' : 'correctSilence' };
  };
  const rows = records.map(row => {
    const scope = byCase.get(row.id), label = byId.get(row.id);
    const visible = lessons.filter(cue => eligible(row, cue) && !row.tried?.includes(cue.id)).map(cue => syntheticCue(cue));
    const rawObservation = { event: row.id, subject: row.id, criterion: row.check ?? '', evidence: row.id, facts: row.facts };
    const pick = (facts, cues) => classify(decideLearningRecall({
      observations: [{ ...rawObservation, facts }], searchText: row.text, budgetWords: row.budgetWords,
    }, cues), label);
    const boundFacts = scope?.active ?? row.facts;
    const top = (method, vectors) => {
      const shortlist = new Set(predict(row, lessons, { method, vectors }).shortlist);
      return visible.filter(cue => shortlist.has(cue.id));
    };
    return { id: row.id, split: label.split, family: label.family,
      flatDirect: pick(row.facts, visible), boundDirect: pick(boundFacts, visible),
      boundTopThreeWords: pick(boundFacts, top('lexical')), boundTopThreeWordsGraph: pick(boundFacts, top('lexical+graph')),
      ...Object.fromEntries(encoders.map(({ profile, rank }) =>
        [encoderArm(profile), pick(boundFacts, top('lexical+graph+vector', rank))])) };
  });
  const groups = { all: rows, development: rows.filter(row => row.split === 'development'),
    challenge: rows.filter(row => row.split === 'challenge'), scopedExamples: rows.filter(row => byCase.has(row.id)) };
  for (const family of new Set(rows.map(row => row.family))) groups['family/' + family] = rows.filter(row => row.family === family);
  const counts = (cases, arm) => Object.assign({ useful: 0, wrong: 0, miss: 0, correctSilence: 0 },
    distribution(cases, row => row[arm].result));
  const legacyLeads = new Map(legacy.map(row => [row.id, row.lead]));
  return { occurrenceAnnotations: { cases: scopes.length, sha256: digest(raw) },
    ...(encoders.length ? { encoders: encoders.map(({ profile, dimension, sha256 }) => ({ profile, dimension, sha256 })) } : {}),
    fixtureDigests: Object.fromEntries(['lessons.jsonl', 'labels.jsonl'].map(name =>
      [name, digest(readFileSync(new URL(name, import.meta.url)))])),
    groups: Object.fromEntries(Object.entries(groups).map(([group, cases]) =>
      [group, Object.fromEntries(arms.map(arm => [arm, counts(cases, arm)]))])),
    directStates: Object.fromEntries(arms.slice(0, 2).map(arm => [arm, distribution(rows, row => row[arm].state)])),
    changedFromLegacy: rows.filter(row => row.flatDirect.lead !== legacyLeads.get(row.id))
      .map(({ id, flatDirect }) => ({ id, legacyLead: legacyLeads.get(id), flatDirect })),
    changedByBinding: rows.filter(row => row.flatDirect.lead !== row.boundDirect.lead)
      .map(({ id, flatDirect, boundDirect }) => ({ id, flatDirect, boundDirect })) };
}

function synthetic() {
  const records = table('synthetic');
  assert.deepEqual(records, queries);
  const legacy = records.map(row => predict(row, lessons, { method: 'lexical+graph' }));
  const baseline = score(legacy).totals;
  const matchedComparison = compareSyntheticArms(records, legacy);
  return { cases: records.length, baseline, direct: matchedComparison.groups.all.flatDirect, matchedComparison };
}

function context() {
  const original = table('context'), history = table('context-history'), intakes = table('context-intakes');
  const judgmentsRaw = readFileSync(new URL('public-judgments.jsonl', import.meta.url));
  assert.equal(digest(judgmentsRaw), files['public-judgments'].sha256, 'public judgments differ from their approved seal');
  const judgments = readLines(judgmentsRaw);
  assert.equal(judgments.length, files['public-judgments'].rows);
  assert.equal(original.length, history.length);
  const intakeByTarget = new Map(intakes.map(row => [row.target, row]));
  const histories = new Map(history.map(row => [JSON.stringify([row.target, row.prior]), row]));
  const authored = judgments.filter(row => row.judgment === 'useful-diagnostic').map(row => {
    const pair = histories.get(JSON.stringify([row.target, row.prior]));
    assert.ok(pair?.case === 'historical-candidate');
    return { id: row.prior, revision: pair.source_merge_commit, lesson: row.prior, lessonRevision: pair.source_merge_commit,
      diagnosticId: row.prior, requires: row.requires, excludes: [], diagnostic: row.diagnostic,
      disproof: row.disproof, summary: pair.prior_title, check: '', cost: 1, merged: pair.merged };
  });
  const evidence = (id, facts, subject = id) => ({ event: id, subject, criterion: '', evidence: id, facts });
  const distractors = lessons.map(row => syntheticCue(row, ''));
  const candidates = opened => authored.filter(cue => Date.parse(cue.merged) < Date.parse(opened));
  const select = (searchText, cutoff, observations) => decideLearningRecall({ searchText, budgetWords: 99, observations },
    [...candidates(cutoff), ...distractors]);
  const outcomes = { expectedAuthoredCue: 0, wrongLead: 0, miss: 0, unscored: 0, provenanceExcluded: 0 };
  const probes = { correctSilence: 0, wrongLead: 0, byCause: {} };
  for (const row of judgments) {
    const pair = histories.get(JSON.stringify([row.target, row.prior]));
    assert.ok(pair);
    if (row.judgment === 'unknown') { outcomes.unscored++; continue; }
    if (row.judgment === 'reject-provenance') {
      assert.equal(pair.case, 'same-resolving-pr');
      outcomes.provenanceExcluded++;
      continue;
    }
    const intake = intakeByTarget.get(row.target);
    assert.ok(intake && pair.case === 'historical-candidate');
    const observed = [evidence(row.target, row.observed)];
    const shown = select(intake.title, intake.opened, observed);
    outcomes[shown.state !== 'selected' ? 'miss' : shown.selected.lesson === row.prior ? 'expectedAuthoredCue' : 'wrongLead']++;
    assert.ok(row.requires.length >= 2, 'scope probe needs at least two required facts');
    const [first, ...others] = row.requires;
    const changed = [
      ['differentSubjects', intake.opened, [
        evidence(row.target, [first]), evidence(row.target, others, row.target + '/elsewhere'),
      ]],
      ['missingFact', intake.opened, [evidence(row.target, row.observed.filter(fact => fact !== first))]],
      ['atSourceMerge', pair.merged, observed],
    ];
    for (const [cause, cutoff, observations] of changed) {
      const outcome = select(intake.title, cutoff, observations);
      const selected = outcome.state === 'selected';
      const key = selected ? 'wrongLead' : 'correctSilence';
      probes[key]++;
      const counts = probes.byCause[cause] ??= { correctSilence: 0, wrongLead: 0 };
      counts[key]++;
    }
  }
  assert.equal(probes.wrongLead, 0, 'public counterfactuals must abstain');
  return { chronology: distribution(history, row => row.case), historicalIntakes: intakes.length,
    authoredCues: authored.length, eligibleAuthoredCueIntakePairs: intakes.reduce((count, row) => count + candidates(row.opened).length, 0),
    judgments: outcomes, scoredJudgments: outcomes.expectedAuthoredCue + outcomes.wrongLead + outcomes.miss,
    counterfactualProbes: probes,
    judgmentDigest: digest(judgmentsRaw) };
}

function vibe() {
  const rows = table('vibe'), histories = table('vibe-history');
  const ids = new Set(rows.map(row => row.target));
  assert.deepEqual(new Set(histories.map(row => row.target)), ids);
  let links = 0;
  for (const row of histories) {
    for (const candidate of row.candidates) {
      assert.notEqual(candidate.id, row.target.toLowerCase());
      assert.ok(Date.parse(candidate.merged) < Date.parse(row.cutoff));
      links++;
    }
  }
  return { cutoff: distribution(histories, row => row.case), links,
    targetsWithMoreThanThreeEligibleLinks: histories.filter(row => row.candidates.length > 3).length, rankLabels: 0 };
}

function nebius() {
  const rows = table('nebius');
  const runs = rows.reduce((count, row) => count + row.sampled, 0);
  return { issues: rows.length, sampledRuns: runs, observedOutcomes: distribution(rows, row => {
    assert.equal(row.sampled, row.passed + row.failed + row.unknown);
    if (row.passed === row.sampled) return 'allPassed';
    if (row.passed) return 'somePassed';
    if (row.unknown) return 'unknown';
    return 'noRecordedPass';
  }) };
}

function mozilla() {
  return distribution(table('mozilla'), row => row.fixed_by.length
    ? row.cross_file ? 'fixedCrossFile' : 'otherFixed'
    : row.introduced_by.length ? 'noFixWithIntroducingCommit' : 'noFixAndMissingIntroducingCommit');
}

function jetbrains() {
  return distribution(table('jetbrains'), row => {
    assert.notEqual(row.sha_fail, row.sha_success);
    assert.ok(row.observed_steps.length);
    return row.versions.length > 1 ? 'publishedInBothVersions' : 'priorVersionOnly';
  });
}

function multimodal() {
  return distribution(table('multimodal'), row =>
    row.split + (row.intake_image_refs?.length ? 'WithIntakeImageReference' : 'WithoutIntakeImageReference'));
}

console.log(JSON.stringify({ corpus: digest(manifest), syntheticInputs: digest(support), synthetic: synthetic(), context: context(),
  vibe: vibe(), nebius: nebius(), mozilla: mozilla(), jetbrains: jetbrains(), multimodal: multimodal() }, null, 2));
