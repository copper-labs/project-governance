/** A rotating local integrity check compares canonical graph assertions with a bounded backend read. */
import type { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import { latestDesktopGraphBatchSequence, nextDesktopGraphBatch } from "./desktop-graph-outbox.ts";
import { desktopGraphCursor } from "./desktop-graph-pump.ts";
import { graphIntegrity } from "./groundkeeper.ts";
import type { GraphEvent, GraphLookup, GraphScope, LookupResult } from "./learning-graph-port.ts";

type Cursor = { after: number; offset: number };
type Progress = {
  newChanges: Cursor;
  sweep: Cursor & { cutoff: number; incomplete?: true };
  findings: number;
  incompleteThrough?: number;
};
type Outcome = ReturnType<typeof graphIntegrity>;
type Query = (lookup: GraphLookup, signal: AbortSignal) => Promise<LookupResult>;
const checkpoint = "groundkeeper-position";
const cursor = (): Cursor => ({ after: 0, offset: 0 });
const immutableRelations = new Set(["executes", "implements", "requiresCheck", "runs", "checks", "forTask", "usesRun",
  "checksCandidate", "addresses", "startsFrom", "produced"]);

function nextEdge(store: Store, scope: GraphScope, generation: string, position: Cursor, cutoff = Infinity) {
  const envelope = nextDesktopGraphBatch(store, scope, generation, position.after);
  if (!envelope || envelope.ledgerSequence > cutoff) return { done: true as const };
  const events = envelope.batch.events;
  const index = events.findIndex((event, index) => index >= position.offset &&
    event.operation === "edge-assert" && immutableRelations.has(event.value.relation));
  const advanced = index < 0 || index === events.length - 1
    ? { after: envelope.ledgerSequence, offset: 0 } : { after: position.after, offset: index + 1 };
  return { done: false as const, advanced, ledgerSequence: envelope.ledgerSequence,
    event: index < 0 ? null : events[index] as Extract<GraphEvent, { operation: "edge-assert" }> };
}

/** A continuous change stream still leaves one reserved check against a frozen sweep cutoff. */
export async function runDesktopGroundkeeper(store: Store, scope: GraphScope, generation: string, read: Query,
    signal: AbortSignal) {
  const stream = `groundkeeper:${digest(scope)}`;
  const previous = store.latestEvent(stream, checkpoint);
  const progress = previous?.detail as Progress | undefined ?? { newChanges: cursor(), sweep: { ...cursor(), cutoff: 0 }, findings: 0 };
  const latest = latestDesktopGraphBatchSequence(store, scope);
  const sweep = progress.sweep.cutoff ? progress.sweep : { ...cursor(), cutoff: latest };
  const next: Progress = { ...progress, sweep };
  const observed: { event: Extract<GraphEvent, { operation: "edge-assert" }>; result: Outcome; position: number | null }[] = [];
  for (const lane of ["newChanges", "sweep"] as const) {
    if (signal.aborted) break;
    const item = nextEdge(store, scope, generation, next[lane], lane === "sweep" ? sweep.cutoff : latest);
    if (item.done) {
      if (lane === "sweep") {
        if (!sweep.incomplete && next.incompleteThrough !== undefined && sweep.cutoff >= next.incompleteThrough)
          delete next.incompleteThrough;
        next.sweep = { ...cursor(), cutoff: 0 };
      }
      continue;
    }
    let incomplete = false;
    if (item.event) {
      const event = item.event, edge = event.value;
      const view = await read({ kind: "lineage", scope, start: edge.from, direction: "outgoing", relations: [edge.relation],
        freshness: { generation }, maximumDepth: 1, maximumItems: 128, maximumVisits: 64,
        maximumBytes: 128 * 1024, deadlineAt: Date.now() + 3000 }, signal);
      const coverage = "coverage" in view && view.coverage.generation === generation &&
        view.coverage.project === scope.project && view.coverage.origin === scope.origin ? view.coverage : null;
      const position = coverage?.position ?? null;
      const found = coverage !== null && (view.state === "ready" || view.state === "degraded")
        ? view.edges.find(candidate => candidate.id === edge.id && candidate.revision === edge.revision) : undefined;
      const result = graphIntegrity({ expected: digest(edge), observed: found ? digest(found) : null,
        requiredPosition: event.sequence, observedPosition: position, completeAtCutoff: view.state === "ready" || found !== undefined });
      observed.push({ event, result, position });
      const truncated = view.state === "degraded" && view.omission !== "deadline" && view.omission !== "stale";
      if (result === "pending" || (result === "unknown" && !truncated)) continue;
      incomplete = result === "unknown";
      if (incomplete) next.incompleteThrough = Math.max(next.incompleteThrough ?? 0, item.ledgerSequence);
    }
    if (lane === "sweep") next.sweep = { ...item.advanced, cutoff: sweep.cutoff, ...(incomplete || sweep.incomplete ? { incomplete: true } : {}) };
    else next.newChanges = item.advanced;
  }
  if (!signal.aborted) store.atomic(() => {
    if (store.latestEvent(stream, checkpoint)?.eventId !== previous?.eventId) return;
    for (const observation of observed) {
      if (observation.result !== "match" && observation.result !== "mismatch") continue;
      const key = `groundkeeper-finding:${digest({ scope, event: observation.event.eventId })}`;
      const current = store.latestEvent(key, "groundkeeper-integrity-finding")?.detail as { result: Outcome } | undefined;
      if (current?.result === observation.result || (!current && observation.result === "match")) continue;
      next.findings += observation.result === "mismatch" ? 1 : -1;
      store.appendEvent(key, "groundkeeper-integrity-finding", { scope, result: observation.result, checkedAt: Date.now(),
        source: observation.event.eventId, expectedPosition: observation.event.sequence, observedPosition: observation.position,
        relation: observation.event.value.relation, edge: observation.event.value.id });
    }
    if (digest(next) !== digest(progress)) store.appendEvent(stream, checkpoint, next);
  });
  const projectionPending = desktopGraphCursor(store, scope, generation).ledgerSequence < latest;
  const sampled = (outcome: Outcome) => observed.some(item => item.result === outcome);
  const incomplete = next.incompleteThrough !== undefined || sampled("unknown");
  return {
    state: signal.aborted ? "unknown" : next.findings ? "needs-review"
      : projectionPending || sampled("pending") ? "pending" : incomplete ? "unknown" : "ready",
    observations: signal.aborted ? 0 : observed.length, openFindings: next.findings,
  } as const;
}
