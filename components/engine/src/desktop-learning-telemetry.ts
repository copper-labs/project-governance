import { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import { recallDecisionKind, recallDeliveryKind, recallDisproofKind } from "./desktop-learning-recall.ts";

const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const outcomes = ["selected", "missing-observation", "no-eligible-lead", "ambiguous",
  "outside-budget", "exact-advice-priority", "disabled", "unavailable"] as const;

/** Count committed decisions and confirmed model deliveries in the bounded reporting window. */
export function readDesktopLearningTelemetry(store: Store, project: string, start: number, cutoff: number) {
  const iso = (time: number) => new Date(time).toISOString();
  const window = { start: iso(start), end: iso(cutoff), asOf: iso(cutoff) };
  const snapshot = store.projectEventWindow(window, [recallDecisionKind],
    [recallDecisionKind, recallDeliveryKind, recallDisproofKind]);
  const decisions = new Map<string, { pilot: boolean; lookupMs: number | null }>();
  const deliveries = new Map<string, string>(), disproved = new Set<string>();
  const counts = Object.fromEntries(outcomes.map(key => [key, 0])) as Record<typeof outcomes[number], number>;
  let partial = snapshot.partial;
  for (const task of snapshot.tasks) {
    if (task.partial) { partial = true; continue; }
    const taskDecisions = new Set<string>();
    const taskDeliveries = new Set<string>();
    for (const event of task.events) {
      const row = fields(event.detail);
      if (row.project !== project) continue;
      if (event.kind === recallDecisionKind && event.createdAt >= window.start && event.createdAt < window.end) {
        const { operation, mode, lookupMs } = row, state = fields(row.outcome).state;
        const outcome = outcomes.find(value => value === state);
        if (typeof operation !== "string" || event.eventId !== digest({ kind: recallDecisionKind, operation }) ||
            (mode !== "pilot" && mode !== "shadow") || !outcome) { partial = true; continue; }
        decisions.set(event.eventId, { pilot: mode === "pilot",
          lookupMs: typeof lookupMs === "number" && Number.isFinite(lookupMs) && lookupMs >= 0 ? lookupMs : null });
        taskDecisions.add(event.eventId);
        counts[outcome]++;
      } else if (event.kind === recallDeliveryKind && typeof row.decision === "string" && taskDecisions.has(row.decision) &&
          decisions.get(row.decision)?.pilot && typeof row.operationId === "string" &&
          event.eventId === digest({ kind: recallDeliveryKind, operationId: row.operationId }) &&
          row.decision === digest({ kind: recallDecisionKind, operation: row.operationId })) {
        deliveries.set(event.eventId, row.decision);
        taskDeliveries.add(event.eventId);
      } else if (event.kind === recallDisproofKind && typeof row.delivery === "string" && taskDeliveries.has(row.delivery)) {
        disproved.add(deliveries.get(row.delivery)!);
      }
    }
  }
  const timings = [...decisions.values()].flatMap(row => row.lookupMs === null ? [] : [row.lookupMs]).sort((a, b) => a - b);
  return { partial, assignments: decisions.size, outcomes: counts, pilot: [...decisions.values()].filter(row => row.pilot).length,
    delivered: new Set(deliveries.values()).size, disproved: disproved.size,
    timed: timings.length, lookupP95Ms: timings.length ? timings[Math.ceil(timings.length * 0.95) - 1]! : null };
}
