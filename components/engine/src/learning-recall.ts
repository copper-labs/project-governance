/** Direct cue evaluation and bounded ranking for an already authorized assignment. */
export interface RecallObservation {
  event: string;
  subject: string;
  criterion: string;
  evidence: string;
  facts: readonly string[];
}

export interface TransferCue {
  id: string;
  revision: string;
  diagnosticId: string;
  lesson: string;
  lessonRevision: string;
  requires: readonly string[];
  excludes: readonly string[];
  diagnostic: string;
  disproof: string;
  summary: string;
  cost: 1 | 2 | 3;
  check: string;
  sourceRun?: string;
  checkDeclaration?: string;
}

export interface RecallInput {
  observations: readonly RecallObservation[];
  searchText: string;
  budgetWords: number;
  suppressed?: ReadonlySet<string>;
  entryDeclarations?: readonly string[];
}

const order = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const words = (text: string) => text.match(/\S+/gu)?.length ?? 0;
const terms = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []);
const cueOrder = (left: TransferCue, right: TransferCue) =>
  order(left.lesson, right.lesson) || order(left.revision, right.revision) || order(left.id, right.id);

export function renderRecallDiagnostic(cue: TransferCue) {
  return JSON.stringify({ kind: "related-diagnostic", diagnostic: cue.diagnostic, disproof: cue.disproof,
    reference: cue.id });
}

/**
 * An observation belongs to one subject and occurrence. Callers provide an explicit comparison
 * as its own observation when its proof binds both sides. Search terms supply no deciding facts.
 */
export function decideLearningRecall(input: RecallInput, scopedCues: readonly TransferCue[]) {
  const eligible: { cue: TransferCue; observations: string[] }[] = [];
  for (const cue of scopedCues) {
    if (!cue.requires.length || input.suppressed?.has(cue.diagnosticId)) continue;
    const support = input.observations.filter(observation => {
      const facts = new Set(observation.facts);
      return cue.requires.every(fact => facts.has(fact)) && !cue.excludes.some(fact => facts.has(fact));
    });
    if (support.length) eligible.push({ cue, observations: [...new Set(support.map(row => row.evidence))].sort(order) });
  }

  const requestedWords = terms(input.searchText.slice(0, 2048));
  const declarations = new Set(input.entryDeclarations);
  const ranked = scopedCues.map(cue => {
    const summary = terms(cue.summary);
    const checkNeighbor = Boolean(cue.sourceRun && cue.checkDeclaration && declarations.has(cue.checkDeclaration));
    return { cue, wordHits: [...requestedWords].filter(term => summary.has(term)).length, checkNeighbor };
  }).filter(row => row.wordHits || row.checkNeighbor)
    .sort((left, right) => Number(right.checkNeighbor) - Number(left.checkNeighbor) ||
      right.wordHits - left.wordHits || cueOrder(left.cue, right.cue));
  const shortlist: { cue: string; revision: string; checkDeclaration?: string; sourceRun?: string }[] = [];
  const lessons = new Set<string>();
  for (const row of ranked) {
    if (lessons.has(row.cue.lesson)) continue;
    lessons.add(row.cue.lesson);
    shortlist.push({ cue: row.cue.id, revision: row.cue.revision, ...(row.checkNeighbor ? {
      checkDeclaration: row.cue.checkDeclaration, sourceRun: row.cue.sourceRun } : {}) });
    if (shortlist.length === 3) break;
  }

  // Keep the direct evaluation independent of the search shortlist. Exclude no fact because it ranked poorly.
  eligible.sort((left, right) => right.cue.requires.length - left.cue.requires.length ||
    left.cue.cost - right.cue.cost || cueOrder(left.cue, right.cue));
  const bound = eligible.length;
  const best = eligible[0];
  if (!best) return { state: "no-eligible-lead", shortlist, bound } as const;
  const conflicting = eligible.some(other => other.cue.requires.length === best.cue.requires.length &&
    other.cue.cost === best.cue.cost && other.cue.diagnosticId !== best.cue.diagnosticId);
  if (conflicting) return { state: "ambiguous", shortlist, bound } as const;
  if (words(best.cue.diagnostic) + words(best.cue.disproof) + 2 > Math.min(99, input.budgetWords))
    return { state: "outside-budget", shortlist, bound } as const;
  return { state: "selected", selected: { cue: best.cue.id, revision: best.cue.revision,
    lesson: best.cue.lesson, lessonRevision: best.cue.lessonRevision, diagnosticId: best.cue.diagnosticId },
    observations: best.observations, shortlist, bound } as const;
}
