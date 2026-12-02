/** Groundkeeper reads bounded owner evidence and supplies findings for an authorized reviewer. */
import { canonical } from "./core.ts";
import { graphScopeEquals, type GraphScope, type SharingClass, type TrustedGraphBinding } from "./learning-graph-port.ts";

interface Receipt extends GraphScope {
  owner: string;
  position: number;
  id: string;
  occurredAt: number;
  visibility: string;
  sharingClass: SharingClass;
}

type LessonRevision = { id: string; revision: string };
type ReceiptReference = { owner: string; id: string };

export type LessonReceipt = Receipt & (
  | { kind: "delivery"; lesson: LessonRevision; task: string; attempt: string; workerClass: string }
  | { kind: "use"; delivery: ReceiptReference; attempt: string; candidate: string; witness: "procedure" | "targeted-test" | "self-report" }
  | { kind: "observation"; delivery: ReceiptReference; attempt: string; observation: "declined" | "action-hidden" }
  | { kind: "task-state"; task: string; state: "open" | "closed" }
  | { kind: "check"; delivery: ReceiptReference; attempt: string; candidate: string; independent: boolean; outcome: "pass" | "fail" | "inconclusive" }
);

interface UsageWindow {
  start: number;
  end: number;
  cutoff: number;
  positions: Readonly<Record<string, number>>;
  lesson: LessonRevision;
  workerClass?: string;
}

const key = (owner: string, id: string) => canonical([owner, id]);

export function lessonUsage(binding: TrustedGraphBinding, window: UsageWindow, receipts: readonly LessonReceipt[]) {
  if (!binding.actions.includes("read")) throw new Error("groundkeeper-read-unauthorized");
  if (![window.start, window.end, window.cutoff].every(Number.isSafeInteger) ||
      window.start >= window.end || window.end > window.cutoff)
    throw new Error("groundkeeper-invalid-window");
  const visible = new Map<string, LessonReceipt>(), conflicts = new Set<string>();
  for (const receipt of receipts) {
    if (!graphScopeEquals(receipt, binding.scope) || !binding.visibility.includes(receipt.visibility) ||
        !binding.sharing.includes(receipt.sharingClass) || !Number.isSafeInteger(receipt.position) || receipt.position < 1 ||
        !Number.isSafeInteger(receipt.occurredAt) || receipt.occurredAt > window.cutoff ||
        !Object.hasOwn(window.positions, receipt.owner) || receipt.position > window.positions[receipt.owner]!)
      continue;
    const identity = key(receipt.owner, receipt.id), earlier = visible.get(identity);
    if (earlier && canonical(earlier) !== canonical(receipt)) conflicts.add(identity);
    else visible.set(identity, receipt);
  }
  for (const identity of conflicts) visible.delete(identity);

  const deliveries = new Map<string, Extract<LessonReceipt, { kind: "delivery" }>>();
  const cohort = new Map<string, Set<string>>();
  for (const [identity, receipt] of visible) {
    if (receipt.kind !== "delivery" || receipt.lesson.id !== window.lesson.id ||
        receipt.lesson.revision !== window.lesson.revision ||
        (window.workerClass && receipt.workerClass !== window.workerClass)) continue;
    deliveries.set(identity, receipt);
    if (receipt.occurredAt < window.start || receipt.occurredAt >= window.end) continue;
    const related = cohort.get(receipt.task) ?? new Set<string>();
    related.add(identity);
    cohort.set(receipt.task, related);
  }

  const taskStates = new Map<string, Extract<LessonReceipt, { kind: "task-state" }>>();
  const uses = new Map<string, Map<string, number>>();
  const observations = new Map<string, Set<"declined" | "action-hidden">>();
  let lastUse: number | null = null;
  for (const receipt of visible.values()) {
    if (receipt.kind === "task-state") {
      // One task state stream. Contradictory owners cannot supply a task's status.
      const previous = taskStates.get(receipt.task);
      if (previous && previous.owner !== receipt.owner) { conflicts.add(receipt.task); continue; }
      if (!previous || receipt.position > previous.position) taskStates.set(receipt.task, receipt);
      continue;
    }
    if (receipt.kind !== "use" && receipt.kind !== "observation") continue;
    const deliveryKey = key(receipt.delivery.owner, receipt.delivery.id);
    const delivered = deliveries.get(deliveryKey);
    if (!delivered || delivered.attempt !== receipt.attempt || receipt.occurredAt < delivered.occurredAt) continue;
    if (receipt.kind === "observation") {
      const prior = observations.get(deliveryKey) ?? new Set();
      prior.add(receipt.observation);
      observations.set(deliveryKey, prior);
    } else if (receipt.witness !== "self-report" && receipt.candidate) {
      const candidates = uses.get(deliveryKey) ?? new Map<string, number>();
      candidates.set(receipt.candidate, Math.min(candidates.get(receipt.candidate) ?? Infinity, receipt.occurredAt));
      uses.set(deliveryKey, candidates);
      lastUse = Math.max(lastUse ?? -Infinity, receipt.occurredAt);
    }
  }

  const coverage = { observed: 0, open: 0, declined: 0, actionHidden: 0, unconfirmed: 0 };
  const outcomes = { pass: 0, fail: 0, inconclusive: 0, missing: 0 };
  const observedOutcomes = new Set<string>();
  for (const receipt of visible.values()) {
    if (receipt.kind !== "check" || !receipt.independent) continue;
    const deliveryKey = key(receipt.delivery.owner, receipt.delivery.id);
    const delivered = deliveries.get(deliveryKey);
    const applied = uses.get(deliveryKey)?.get(receipt.candidate);
    if (!delivered || delivered.attempt !== receipt.attempt || !receipt.candidate ||
        receipt.occurredAt < (applied ?? delivered.occurredAt) || !cohort.get(delivered.task)?.has(deliveryKey)) continue;
    outcomes[receipt.outcome]++;
    observedOutcomes.add(deliveryKey);
  }
  for (const [task, attempts] of cohort) {
    const ids = [...attempts], applied = ids.filter(id => uses.has(id));
    outcomes.missing += ids.filter(id => !observedOutcomes.has(id)).length;
    if (applied.length) coverage.observed++; else if (!conflicts.has(task) && taskStates.get(task)?.state === "open") coverage.open++;
    else if (ids.some(id => observations.get(id)?.has("declined"))) coverage.declined++;
    else if (ids.some(id => observations.get(id)?.has("action-hidden"))) coverage.actionHidden++;
    else coverage.unconfirmed++;
  }
  const delivered = cohort.size;
  return { delivered, observedUse: coverage.observed, lastUse, share: delivered ? coverage.observed / delivered : null,
    coverage, outcomes, partial: conflicts.size > 0 };
}

/** Same historical cutoff and comparable positions are required before absence can establish a mismatch. */
export function graphIntegrity(input: {
  expected: string | null;
  observed: string | null;
  requiredPosition: number;
  observedPosition: number | null;
  completeAtCutoff: boolean;
}): "match" | "mismatch" | "pending" | "unknown" {
  if (input.observedPosition === null) return "unknown";
  if (input.observedPosition < input.requiredPosition) return "pending";
  if (!input.completeAtCutoff) return "unknown";
  return input.expected === input.observed ? "match" : "mismatch";
}
