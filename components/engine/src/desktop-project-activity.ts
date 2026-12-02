/** Project telemetry consumes model receipts from the same ledger snapshot as item outcomes. */
import type { LedgerEvent } from "../../harness/src/model/types.ts";
import type { DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import { digest } from "./core.ts";
import { localModelObservation, matchesModelDispatch, remoteModelObservation } from "./desktop-model-trace.ts";
import { traceModelUsage } from "./desktop-trace-metrics.ts";
import { releaseRehearsalResultKey } from "./release-rehearsal.ts";

type Local = NonNullable<ReturnType<typeof localModelObservation>>["span"];
type Remote = NonNullable<ReturnType<typeof remoteModelObservation>>["span"];
export const projectActivityKinds = ["dispatch-settled", "local-proposal-observed", "native-provider-observed",
  "operator-control", "escalation-consumed", "release-rehearsal-intent", "release-rehearsal-result",
  "local-proposal-apply-intent", "local-proposal-applied"];
const object = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};

function measure(values: readonly (number | null)[]) {
  const reported = values.filter(value => value !== null);
  const sum = reported.reduce((total, value) => total + value, 0);
  return { total: reported.length && Number.isSafeInteger(sum) ? sum : null, reported: reported.length };
}

export type CodingOutcome = "local-first-pass" | "local-retry" | "frontier-assisted" | "local-unresolved" | "unknown";
export function projectCodingOutcome(events: LedgerEvent[], task: string, item: string, proofRevision: number,
    inBatch: (plan: string, revision: number) => boolean, verdict: LedgerEvent | undefined, checks: LedgerEvent[]): CodingOutcome | null {
  const attempts = new Map<string, DispatchIntent>();
  const bound = (row: DispatchIntent) => row.taskId === task && row.assignmentId === item &&
    row.planDigest !== null && inBatch(row.planDigest, row.taskVersion) && row.routeId !== "approved-native-workflow";
  for (const event of events) {
    if (event.kind !== "dispatch-control" || verdict && event.seq > verdict.seq) continue;
    const row = object(object(event.detail).dispatch) as unknown as DispatchIntent;
    if (!bound(row) || typeof row.id !== "string") continue;
    if (row.notStarted) attempts.delete(row.id);
    else if (["submitting", "submitted", "unknown", "settling", "settled"].includes(row.state)) attempts.set(row.id, row);
  }
  const first = attempts.values().next().value;
  if (first?.routeId !== "local-proposal") return null;
  if (!verdict) return "local-unresolved";
  const ledger = new Map(events.map(event => [event.eventId, event]));
  const matching = [...attempts.values()].filter(row => {
    const key = digest({ kind: "desktop-proposal-apply", taskId: task, proposalOperation: row.id });
    const intent = ledger.get(key), applied = ledger.get(digest({ kind: "local-proposal-applied", operation: key }));
    const input = object(intent?.detail), result = object(applied?.detail);
    if (intent?.kind !== "local-proposal-apply-intent" || applied?.kind !== "local-proposal-applied" ||
        row.taskVersion !== proofRevision || input.revision !== proofRevision || input.proposalOperation !== row.id || result.proposal !== row.id ||
        result.state !== "applied" || result.candidate !== input.proposalDigest || typeof input.candidate !== "string") return false;
    return checks.every(check => {
      const candidates = object(check.detail).candidate;
      return check.seq > applied.seq && Array.isArray(candidates) &&
        candidates.some(file => object(file).path === input.candidate && object(file).expected === result.candidate);
    });
  });
  if (matching.length !== 1) return "unknown";
  if (matching[0]!.routeId !== "local-proposal") return "frontier-assisted";
  if ([...attempts.values()].some(row => row.routeId !== "local-proposal")) return "unknown";
  return attempts.size === 1 ? "local-first-pass" : "local-retry";
}

export function projectTaskActivity(events: LedgerEvent[], task: string, interval: { from: number; until: number | undefined },
    inCohort: (item: string, plan: string, revision: number) => boolean) {
  const attempts = new Map<string, DispatchIntent>(), settlements = new Map<string, DispatchIntent>();
  const inInterval = (event: LedgerEvent) => event.seq >= interval.from && (interval.until === undefined || event.seq < interval.until);
  const overrides = new Set<string>();
  let operatorCommands = 0, amendments = 0, awaitingOperatorMs = 0, operatorWaits = 0;
  let waitStarted: number | null = null;
  for (const event of events) {
    const payload = object(event.detail);
    if (event.kind === "dispatch-control" || event.kind === "dispatch-settled") {
      const row = object(event.kind === "dispatch-control" ? payload.dispatch : payload) as unknown as DispatchIntent;
      if (!row.id || row.taskId !== task || row.planDigest === null || row.routeId === "approved-native-workflow" ||
          !inCohort(row.assignmentId, row.planDigest, row.taskVersion)) continue;
      if (row.notStarted) attempts.delete(row.id);
      else if (["submitting", "submitted", "unknown", "settling", "settled"].includes(row.state)) attempts.set(row.id, row);
      if (event.kind === "dispatch-settled" && event.eventId === digest(["dispatch-settled", row.id])) settlements.set(row.id, row);
    }
    if (!inInterval(event)) continue;
    if (event.kind === "operator-control") operatorCommands++;
    if (event.kind === "task-amended") amendments++;
    if (event.kind === "escalation-consumed" && typeof payload.authorization === "string") overrides.add(payload.authorization);
    if (event.kind === "task-revision") {
      const time = Date.parse(event.createdAt);
      if (payload.status === "needs-input") {
        if (waitStarted === null && Number.isFinite(time)) waitStarted = time;
      } else if (waitStarted !== null) {
        if (Number.isFinite(time) && time >= waitStarted) { awaitingOperatorMs += time - waitStarted; operatorWaits++; }
        waitStarted = null;
      }
    }
  }
  const observed = new Set<string>(), local: Local[] = [], remote: Remote[] = [];
  let partial = false;
  for (const event of events) {
    const value = event.kind === "local-proposal-observed" ? localModelObservation(event)
      : event.kind === "native-provider-observed" ? remoteModelObservation(event) : null;
    if (!value || !attempts.has(value.span.operationId) || observed.has(value.span.operationId)) continue;
    const { span, planDigest, revision } = value;
    if (!matchesModelDispatch(settlements.get(span.operationId), task, span, planDigest, revision)) continue;
    if ("complete" in value && !value.complete) partial = true;
    observed.add(span.operationId);
    if (span.execution === "local-model") local.push(span);
    else remote.push(span);
  }
  const unobserved = attempts.size - observed.size;
  const release = { pending: 0, published: 0, rejected: 0, unknown: 0 };
  const results = new Map(events.filter(row => row.kind === "release-rehearsal-result").map(row => [row.eventId, row]));
  for (const event of events) if (event.kind === "release-rehearsal-intent" && inInterval(event)) {
    const { requestDigest, destination } = object(event.detail);
    if (typeof requestDigest !== "string" || typeof destination !== "string" ||
        event.eventId !== digest({ kind: "release-rehearsal-intent", requestDigest, destination })) { release.unknown++; continue; }
    const result = results.get(releaseRehearsalResultKey(requestDigest, destination));
    if (!result) { release.pending++; continue; }
    const row = object(result.detail);
    if (result.seq <= event.seq || row.requestDigest !== requestDigest ||
        (row.state !== "published" && row.state !== "rejected")) release.unknown++;
    else release[row.state]++;
  }
  return { local, remote, unobserved, partial: partial || unobserved > 0,
    truncated: interval.until !== undefined, operatorCommands, amendments, escalationOverrides: overrides.size,
    awaitingOperatorMs, operatorWaits, release };
}

export function summarizeProjectActivity(tasks: ReturnType<typeof projectTaskActivity>[], incomplete: boolean, verified: number) {
  const local = tasks.flatMap(row => row.local), remote = tasks.flatMap(row => row.remote);
  const unobserved = tasks.reduce((sum, row) => sum + row.unobserved, 0);
  const coverage = traceModelUsage(local, remote).filter(row => row.basis !== "breakdown");
  const usage = (access: "local" | "remote", expected: number) => {
    const rows = coverage.filter(row => row.access === access);
    return { attempts: expected, input: { total: measure(rows.map(row => row.inputTokens)).total,
      reported: rows.reduce((sum, row) => sum + row.inputReported, 0) },
    output: { total: measure(rows.map(row => row.outputTokens)).total,
      reported: rows.reduce((sum, row) => sum + row.outputReported, 0) } };
  };
  const operatorWaits = tasks.reduce((sum, row) => sum + row.operatorWaits, 0);
  const dispatchedFrontierCalls = tasks.length && !incomplete && !remote.length && !unobserved ? 0 : null;
  return {
    models: {
      local: usage("local", local.length), remote: usage("remote", remote.length), unobserved,
      partial: incomplete || tasks.some(row => row.partial) ||
        [...local, ...remote].some(row => row.inputTokens === null || row.outputTokens === null),
      localWorkerMs: measure(local.map(row => row.elapsedMs)),
      // Current hosted receipts count native assignments. They do not enumerate provider calls or charges.
      frontierAssignments: remote.length, dispatchedFrontierCallCoverage: remote.length || unobserved ? 0 : null,
      dispatchedFrontierCalls, dispatchedFrontierCallsPerVerified: verified > 0 ? dispatchedFrontierCalls : null,
      reportedSpend: null,
    },
    taskActivity: { scope: "until-next-cohort-item" as const, partial: incomplete || tasks.some(row => row.truncated) },
    operator: {
      controls: tasks.reduce((sum, row) => sum + row.operatorCommands, 0),
      amendments: tasks.reduce((sum, row) => sum + row.amendments, 0),
      escalationOverrides: tasks.reduce((sum, row) => sum + row.escalationOverrides, 0),
      waits: operatorWaits, observedWaitMs: operatorWaits ? tasks.reduce((sum, row) => sum + row.awaitingOperatorMs, 0) : null,
    },
    release: {
      pending: tasks.reduce((sum, row) => sum + row.release.pending, 0),
      published: tasks.reduce((sum, row) => sum + row.release.published, 0),
      rejected: tasks.reduce((sum, row) => sum + row.release.rejected, 0),
      unknown: tasks.reduce((sum, row) => sum + row.release.unknown, 0),
    },
  };
}
