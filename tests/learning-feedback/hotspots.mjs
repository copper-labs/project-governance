// Replay the proposed Groundkeeper sweep on synthetic owner receipts.
import assert from 'node:assert/strict';
import { eligible } from './replay.mjs';

export function diagnose(lookup, library) {
  if (!lookup || !lookup.complete) return 'unknown';
  const review = lookup.review;
  if (!review) return 'precedent unreviewed';
  if (!review.lesson) return review.complete ? 'no known precedent' : 'unknown';
  const doc = library.find(record => record.id === review.lesson);
  if (!doc || !eligible(lookup.query, doc) || !review.factsAtDispatch) return 'precedent unestablished at dispatch';
  if (!lookup.ran) return 'lookup skipped';
  if (!lookup.shortlist.includes(doc.id)) return 'retrieval miss';
  if (lookup.selected !== doc.id) return 'selection miss';
  if (lookup.omitted === 'budget') return 'omitted for budget';
  if (!lookup.delivered) return 'delivery unconfirmed';
  if (!lookup.useWitness) return 'use unconfirmed';
  return 'tried with failure';
}

export function sweep(events, library, { scope, day, since = 0, position, staleDays, retryLimit, taskLimit, minShare, coverageComplete }) {
  if (!coverageComplete) return { coverage: 'incomplete', areas: [], episodes: [] };
  const areas = new Map(), episodes = new Map(), history = [], receipts = new Map();
  for (const event of events) {
    if (event.scope !== scope || event.day > day || event.position > position) continue;
    if (receipts.has(event.id)) assert.deepEqual(receipts.get(event.id), event, 'conflicting source receipt');
    receipts.set(event.id, event);
  }
  // Use occurrence order to interpret late observations; preserve the source cutoff for replay.
  for (const e of [...receipts.values()].sort((a, b) => a.day - b.day || a.position - b.position)) {
    const area = areas.get(e.area) ?? new Map();
    areas.set(e.area, area);
    if (e.kind === 'assigned') {
      if (!area.has(e.task)) area.set(e.task, e.day);
      continue;
    }
    if (!area.has(e.task)) continue;
    const key = JSON.stringify([e.task, e.area, e.criterion, e.revision, e.subject]);
    let row = episodes.get(key);
    if (e.kind === 'failed' && e.independent) {
      if (!row || ['verified', 'waived', 'closed without proof'].includes(row.state)) {
        row = { task: e.task, area: e.area, criterion: e.criterion, revision: e.revision, subject: e.subject,
          state: 'open', opening: e.id, first: e.day, activity: e.day, attempts: new Set(), reasons: new Set(), receipts: [] };
        // A recurrence has its own episode. The area still counts this task once.
        history.push(row);
        episodes.set(key, row);
      }
      if (!row.attempts.has(e.attempt)) row.activity = e.day;
      row.attempts.add(e.attempt);
      row.reasons.add(diagnose(e.lookup, library));
    } else if (row) {
      if (e.kind === 'passed' && e.independent && e.acceptedCandidate) row.state = 'verified';
      if (e.kind === 'closed' && ['paused', 'open'].includes(row.state)) row.state = 'closed without proof';
      if (e.kind === 'waived' && row.state !== 'verified') row.state = 'waived';
      if (e.kind === 'paused' && row.state === 'open') row.state = 'paused';
      if (e.kind === 'resumed' && row.state === 'paused') { row.state = 'open'; row.activity = e.day; }
    }
    if (row) row.receipts.push(e.id);
  }
  const details = history.map(row => ({
    ...row, attempts: row.attempts.size, reasons: [...row.reasons].sort(),
    aged: row.state === 'open' && day - row.activity >= staleDays,
  }));
  const report = [];
  for (const [area, tasks] of areas) {
    const cohort = new Set([...tasks].filter(([, assigned]) => assigned >= since).map(([task]) => task));
    const rows = details.filter(e => e.area === area && cohort.has(e.task));
    const group = predicate => new Set(rows.filter(predicate).map(e => e.task));
    const open = group(e => e.state === 'open' && (e.aged || e.attempts >= retryLimit));
    const closed = group(e => e.state === 'closed without proof');
    const slow = group(e => e.state === 'verified' && e.attempts >= retryLimit);
    const affected = new Set([...open, ...closed, ...slow]);
    const share = cohort.size ? affected.size / cohort.size : 0;
    report.push({ area, assigned: cohort.size, affected: affected.size, open: open.size,
      closedWithoutProof: closed.size, verifiedAfterRetries: slow.size, hotspot: affected.size >= taskLimit && share >= minShare });
  }
  return { coverage: 'complete', areas: report, episodes: details };
}
