/** On-demand view of the task ledger and original check-run owners. */
import { join } from "node:path";
import type { LedgerEvent } from "../../harness/src/model/types.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { DispatchController, type DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import { checkRunRoot } from "./check-run.ts";
import { readCheckRecord } from "./check-status.ts";
import { digest } from "./core.ts";
import { desktopDesignTrace } from "./desktop-design-trace.ts";
import { processLiveFingerprint } from "./process-owner.ts";
import { localModelObservation, matchesModelDispatch, remoteModelObservation } from "./desktop-model-trace.ts";
import { traceCheckTiming, traceModelUsage, traceWallMs } from "./desktop-trace-metrics.ts";
import type { LocalProposalReceipt } from "./desktop-local-proposal.ts";
import type { NativeProviderSpan } from "./provider-dispatch-adapter.ts";
import type { ReleaseTargetReuse } from "./desktop-release-targets.ts";
import { desktopRehearsalTrace, type ReleaseCheckMismatch } from "./desktop-release-rehearsal.ts";
import { featureReviewIntent } from "./desktop-feature-review-evidence.ts";
import { readTracePlan, readTraceReview, stageVerificationEvidence, traceDecision, type TraceDecision } from "./desktop-trace-governance.ts";

const maximumEvents = 100;
const isoTime = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
const opaque = (value: unknown) => typeof value === "string" && /^[\w.-]{1,100}$/u.test(value) ? value : null;
const hex = (value: unknown) => typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value) ? value : null;

interface CheckSpan {
  id: string;
  item: string | null;
  state: "queued" | "running" | "passed" | "warning" | "failed" | "unknown";
  startedAt: string | null;
  endedAt: string | null;
  elapsedMs: number | null;
  historicalEvidence: string | null;
}

interface WorkflowSpan {
  id: string;
  runId: string;
  item: string;
  state: string;
  startedAt: string | null;
  endedAt: string | null;
  elapsedMs: number | null;
  cleanupConfirmed: boolean;
  execution: "local-tool";
}

export interface DesktopTraceStage {
  stage: string;
  planDigest: string | null;
  revision: number;
  checks: CheckSpan[];
  workflows?: WorkflowSpan[];
  models?: Omit<LocalProposalReceipt, "stage" | "planDigest" | "revision" | "proposalDigest" | "packetDigest" | "candidateDigest" | "interfaceDigests">[];
  remoteModels?: Omit<NativeProviderSpan, "stage" | "planDigest" | "revision">[];
  designAssignments?: NonNullable<NonNullable<ReturnType<typeof desktopDesignTrace>>["assignment"]>[];
  approval?: { event: string; at: string; batch: string; items: string[] };
  decisions?: TraceDecision[];
  verifications?: { event: string; candidate: string; obligations: number; verifiedAt: string;
    checkRuns: { item: string; event: string; runId: string }[]; missing: string[]; featureReview?: string; reviewUnavailable?: true }[];
  repairAdvice?: { event: string; item: string; recommendation: string }[];
  targetReuses?: (ReleaseTargetReuse & { operationId: string })[];
  releaseCheckMismatches?: (Omit<ReleaseCheckMismatch, "revision" | "planDigest"> & { id: string })[];
}

export interface DesktopTaskTraceView {
  version: 1;
  revision: number | null;
  partial: boolean;
  wallMs: number | null;
  usageComplete: boolean;
  stages: (DesktopTraceStage & { wallMs: number | null; checkTiming: ReturnType<typeof traceCheckTiming> })[];
  usage: ReturnType<typeof traceModelUsage>;
  unlinked?: { event: string; kind: "assignment" | "check" | "workflow" | "review" | "release" }[];
}

function stageTime(stage: DesktopTraceStage, now: number) {
  const work = [...stage.checks, ...(stage.workflows ?? []), ...(stage.models ?? []), ...(stage.remoteModels ?? [])];
  const times = [...work.flatMap(step => [step.startedAt, step.endedAt]), ...(stage.decisions?.map(row => row.at) ?? []),
    ...(stage.verifications?.map(row => row.verifiedAt) ?? [])].flatMap(value => {
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) && time <= now ? [time] : [];
  });
  if (!times.length) return null;
  const running = work.some(step => step.state === "running");
  return (running ? now : Math.max(...times)) - Math.min(...times);
}

export function desktopTaskTrace(store: Store, taskId: string, observedAt = Date.now()): DesktopTaskTraceView {
  const task = store.readTask(taskId), revision = task?.version ?? null;
  const openedAt = task && (task.version === 1 ? task : store.readTask(taskId, 1))?.createdAt;
  const closed = task?.status === "accepted" || task?.status === "cancelled";
  const wallMs = traceWallMs(openedAt, closed ? Date.parse(store.taskStatusSince(task) ?? "") : observedAt);
  const newest = store.latestEvents(taskId, ["check-submitted", "check-qualified", "check-defect", "check-not-started",
    "workflow-intent", "workflow-observed", "stage-checks-verified", "dispatch-settled", "local-proposal-observed", "native-provider-observed", "check-repair-advice",
    "desktop-release-rehearsal-request", "release-check-candidate-mismatch",
    "desktop-design-intent", "design-dispatch-settled", "design-provider-observed"], maximumEvents + 1);
  const rows = newest.slice(0, maximumEvents).reverse();
  const stages = new Map<string, DesktopTraceStage>(), qualifications = new Map<string, { event: string; resultDigest: string }>();
  const stageFor = (stage: string, planDigest: string | null, revision: number) => {
    const key = JSON.stringify([revision, planDigest, stage]);
    const group: DesktopTraceStage = stages.get(key) ?? { stage, planDigest, revision, checks: [] };
    stages.set(key, group);
    return group;
  };
  let usageComplete = newest.length <= maximumEvents;
  let partial = !usageComplete;
  const unlinked: NonNullable<DesktopTaskTraceView["unlinked"]> = [];
  const markUnlinked = (row: LedgerEvent, kind: typeof unlinked[number]["kind"]) => {
    partial = true;
    const event = hex(row.eventId) ?? opaque(row.eventId);
    if (event) unlinked.push({ event, kind });
  };
  const authority = store.latestEvents(taskId, ["plan-approved", featureReviewIntent], maximumEvents + 1);
  if (authority.length > maximumEvents) partial = true;
  const approvals = new Map<string, NonNullable<ReturnType<typeof readTracePlan>>>();
  for (const row of authority.slice(0, maximumEvents).reverse()) {
    try {
      if (row.kind === "plan-approved") {
        const approved = readTracePlan(store, row);
        if (!approved) { partial = true; continue; }
        const { revision, planDigest, stageItems } = approved;
        partial ||= approved.partial;
        approvals.set(JSON.stringify([revision, planDigest]), approved);
        for (const stage of stageItems.size ? stageItems.keys() : ["batch"]) stageFor(stage, planDigest, revision);
      } else {
        const review = readTraceReview(store, row);
        if (!review) { markUnlinked(row, "review"); continue; }
        const group = stageFor("feature-review", review.planDigest, review.revision);
        (group.decisions ??= []).push(...review.decisions);
        partial ||= review.partial;
      }
    } catch { partial = true; }
  }
  const controller = new DispatchController(store), modelOperations = new Set<string>();
  const boundModel = ({ span, planDigest, revision }: NonNullable<ReturnType<typeof localModelObservation | typeof remoteModelObservation>>) => {
    try {
      if (!matchesModelDispatch(controller.settledOperation(taskId, span.operationId), taskId, span, planDigest, revision)) return false;
      modelOperations.add(span.operationId);
      return true;
    } catch { return false; }
  };
  const designOperations = new Set<string>();
  for (const row of rows) {
    const detail = row.detail as { request?: { operationId?: string }; id?: string; operationId?: string } | null;
    if (row.kind !== "desktop-design-intent" && row.kind !== "design-dispatch-settled" && row.kind !== "design-provider-observed")
      continue;
    const id = opaque(row.kind === "desktop-design-intent" ? detail?.request?.operationId :
      row.kind === "design-dispatch-settled" ? detail?.id : detail?.operationId);
    if (!id) { usageComplete = false; markUnlinked(row, "assignment"); continue; }
    if (designOperations.has(id)) continue;
    designOperations.add(id);
    try {
      const value = desktopDesignTrace(store, taskId, id);
      if (!value) { usageComplete = false; markUnlinked(row, "assignment"); continue; }
      const { stage, revision, model, assignment, decision } = value;
      if (!value.complete) usageComplete = false;
      const planDigest = null, key = JSON.stringify([revision, planDigest, stage]);
      const group = stages.get(key) ?? { stage, planDigest, revision, checks: [] };
      if (model) (group.remoteModels ??= []).push(model);
      if (assignment) (group.designAssignments ??= []).push(assignment);
      if (decision) (group.decisions ??= []).push(decision);
      stages.set(key, group);
    } catch { usageComplete = false; markUnlinked(row, "assignment"); }
  }
  for (const row of rows) {
    if (row.kind !== "check-qualified" && row.kind !== "check-defect") continue;
    const { proof } = row.detail as { proof?: { run_id?: string; result_digest?: string } };
    const resultDigest = hex(proof?.result_digest);
    if (proof?.run_id && hex(row.eventId) && resultDigest) qualifications.set(proof.run_id, { event: row.eventId, resultDigest });
  }
  const notStarted = new Map(rows.filter(row => row.kind === "check-not-started")
    .map(row => [(row.detail as { runId: string }).runId, row]));
  const recentWorkflows = new Map<string, LedgerEvent>();
  for (const row of rows) if (row.kind === "workflow-observed") {
    const detail = row.detail as Record<string, unknown>;
    if (typeof detail.operation === "string") recentWorkflows.set(detail.operation, row);
    else markUnlinked(row, "workflow");
  }
  const seen = new Set<string>();
  for (const row of rows) if (row.kind === "workflow-intent") {
    const { operation, item: rawItem, stage: rawStage, planDigest: rawPlan, revision: rawRevision } = row.detail as Record<string, unknown>;
    const stage = opaque(rawStage), planDigest = hex(rawPlan), item = opaque(rawItem), revision = Number(rawRevision);
    if (typeof operation !== "string" || !/^[a-f0-9-]{36}$/u.test(operation) || !stage || !planDigest || !item ||
        row.eventId !== digest({ kind: "desktop-workflow-dispatch", operation }) ||
        !Number.isSafeInteger(revision) || revision < 1) { markUnlinked(row, "workflow"); continue; }
    const group = stageFor(stage, planDigest, revision);
    const admitted = traceDecision(row, "workflow-admitted", { items: [item] });
    (group.decisions ??= []).push(admitted);
    const observed = recentWorkflows.get(operation)?.detail as Record<string, unknown> | undefined;
    const runId = opaque(observed?.runId), state = opaque(observed?.state);
    if (!runId || !state || !["queued", "running", "reconciling", "succeeded", "failed", "cancelled", "blocked", "unknown"].includes(state) ||
        observed?.revision !== revision || observed?.planDigest !== planDigest || observed?.stage !== stage || observed?.item !== item) {
      partial = true; continue;
    }
    if (state === "unknown" || (["succeeded", "failed", "cancelled", "blocked"].includes(state) && observed.cleanupConfirmed !== true))
      partial = true;
    recentWorkflows.delete(operation);
    admitted.evidence = [{ kind: "workflow", id: runId, item }];
    const startedAt = isoTime(observed.sessionStarted), endedAt = isoTime(observed.sessionEnded);
    const elapsedMs = startedAt && endedAt && Date.parse(endedAt) >= Date.parse(startedAt) ? Date.parse(endedAt) - Date.parse(startedAt) : null;
    (group.workflows ??= []).push({ id: operation, runId, item, state, startedAt, endedAt, elapsedMs,
      cleanupConfirmed: observed.cleanupConfirmed === true, execution: "local-tool" });
  }
  for (const row of recentWorkflows.values()) markUnlinked(row, "workflow");
  for (const row of rows) {
    if (row.kind !== "check-submitted") continue;
    const { runId: id, stage: rawStage, verification, revision } = row.detail as {
      runId: string; stage: string; verification?: { planDigest: string; item?: string }; revision: number;
    };
    const stage = opaque(rawStage), planDigest = hex(verification?.planDigest);
    if (!/^[a-f0-9-]{36}$/u.test(id)) {
      markUnlinked(row, "check"); continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    if (!stage || !planDigest || !Number.isSafeInteger(revision) || revision < 1) {
      markUnlinked(row, "check"); continue;
    }
    const item = opaque(verification?.item);
    const group = stageFor(stage, planDigest, revision), stopped = notStarted.get(id);
    const decision = traceDecision(row, "check-admitted", { ...(item ? { items: [item] } : {}),
      evidence: [{ kind: "check", id, ...(item ? { item } : {}) }] });
    (group.decisions ??= []).push(decision);
    if (stopped) {
      group.decisions.push(traceDecision(stopped, "check-not-started", { evidence: [{ kind: "decision", id: row.eventId }] }));
      continue;
    }
    let span: CheckSpan = { id, item, state: "unknown", startedAt: null, endedAt: null, elapsedMs: null, historicalEvidence: null };
    try {
      const directory = join(checkRunRoot(), id);
      const original = readCheckRecord(join(directory, "dispatch.json"));
      const binding = original?.taskBinding as { taskId?: string; revision?: string } | undefined;
      const verify = original?.desktopVerification as { planDigest?: string; item?: string } | undefined;
      if (original?.id !== id || binding?.taskId !== taskId ||
          binding.revision !== String(revision) || verify?.planDigest !== planDigest ||
          (item !== null && verify.item !== item)) throw new Error("Check binding unavailable");
      const intent = readCheckRecord(join(directory, "run.json"));
      const result = readCheckRecord(join(directory, "result.json"));
      const qualified = qualifications.get(id);
      const valid = result?.run_id === id && result.kind === "project-governance-check-run" &&
        (!qualified || digest(result) === qualified.resultDigest);
      const owner = intent?.owner as { pid?: number; fingerprint?: string } | null | undefined;
      const running = !result && intent?.id === id && intent.state === "running" && typeof owner?.pid === "number" &&
        Number.isSafeInteger(owner.pid) && owner.pid > 0 && typeof owner.fingerprint === "string" &&
        processLiveFingerprint(owner.pid) === owner.fingerprint;
      const state = valid && (result.status === "passed" || result.status === "warning" || result.status === "failed") ? result.status
        : running ? "running" : !result && intent?.id === id && intent.state === "queued" ? "queued" : "unknown";
      const startedAt = valid ? isoTime(result.started_at) : running ? isoTime(intent?.started_at) : null;
      const endedAt = valid ? isoTime(result.ended_at) : null;
      const elapsed = valid && typeof result.duration_ms === "number" && Number.isSafeInteger(result.duration_ms) && result.duration_ms >= 0
        ? result.duration_ms : running ? traceWallMs(startedAt, observedAt) : null;
      span = { id, item, state, startedAt, endedAt, elapsedMs: elapsed, historicalEvidence: valid ? qualified?.event ?? null : null };
      if (state === "unknown") partial = true;
    } catch {
      partial = true;
    }
    group.checks.push(span);
  }
  for (const row of rows) if (row.kind === "local-proposal-observed") {
    const value = localModelObservation(row);
    if (!value || !boundModel(value)) { markUnlinked(row, "assignment"); usageComplete = false; continue; }
    const { stage, planDigest, revision, span } = value;
    const key = JSON.stringify([revision, planDigest, stage]);
    const group = stages.get(key) ?? { stage, planDigest, revision, checks: [] };
    (group.models ??= []).push(span);
    stages.set(key, group);
  }
  for (const row of rows) if (row.kind === "stage-checks-verified") {
    const detail = row.detail as Record<string, unknown>;
    const stage = opaque(detail.stage), planDigest = hex(detail.planDigest), candidate = hex(detail.candidate);
    const verifiedAt = isoTime(row.createdAt), event = hex(row.eventId), revision = Number(detail.revision);
    const obligations = Array.isArray(detail.obligations) ? detail.obligations.length : 0;
    if (!stage || !planDigest || !candidate || !verifiedAt || !event || !Number.isSafeInteger(revision) || revision < 1 ||
        obligations < 1 || obligations > 32) { partial = true; continue; }
    const declared = approvals.get(JSON.stringify([revision, planDigest]))?.checkItems;
    const evidence = stageVerificationEvidence(store, row, { stage, planDigest, revision, candidate,
      ...(declared ? { requiredItems: declared.get(stage) ?? [] } : {}) });
    if (!evidence) { partial = true; continue; }
    const { complete, ...links } = evidence;
    partial ||= !complete;
    const group = stageFor(stage, planDigest, revision);
    (group.verifications ??= []).push({ event, candidate, obligations, verifiedAt, ...links });
  }
  for (const row of rows) if (row.kind === "native-provider-observed") {
    const value = remoteModelObservation(row);
    if (!value || !boundModel(value)) { markUnlinked(row, "assignment"); usageComplete = false; continue; }
    const { stage, planDigest, revision, span, complete } = value;
    if (!complete) { partial = true; usageComplete = false; }
    const key = JSON.stringify([revision, planDigest, stage]);
    const group = stages.get(key) ?? { stage, planDigest, revision, checks: [] };
    (group.remoteModels ??= []).push(span);
    stages.set(key, group);
  }
  for (const row of rows) if (row.kind === "check-repair-advice") {
    const value = row.detail as Record<string, unknown>;
    const stage = opaque(value.stage), planDigest = hex(value.planDigest), item = opaque(value.item);
    const event = hex(row.eventId), recommendation = opaque(value.recommendation), revision = Number(value.revision);
    if (!stage || !planDigest || !item || !event || !recommendation || !Number.isSafeInteger(revision) || revision < 1) {
      partial = true; continue;
    }
    const key = JSON.stringify([revision, planDigest, stage]);
    const group = stages.get(key) ?? { stage, planDigest, revision, checks: [] };
    (group.repairAdvice ??= []).push({ event, item, recommendation });
    stages.set(key, group);
  }
  for (const row of rows) if (row.kind === "desktop-release-rehearsal-request") {
    try {
      const release = desktopRehearsalTrace(store, row);
      if (release) {
        const group = stageFor("release", release.planDigest, release.revision);
        (group.decisions ??= []).push(...release.decisions);
        partial ||= release.partial;
      } else markUnlinked(row, "release");
    } catch { markUnlinked(row, "release"); }
    const saved = row.detail as { request?: { operationId: string; revision: number };
      publication?: { candidate?: { proofPlanDigest: string } }; targetReuse?: ReleaseTargetReuse[] };
    if (!saved.targetReuse) continue;
    const planDigest = hex(saved.publication?.candidate?.proofPlanDigest), revision = saved.request?.revision;
    const operationId = opaque(saved.request?.operationId);
    if (!planDigest || !revision || !Number.isSafeInteger(revision) || revision < 1 || !operationId ||
        !Array.isArray(saved.targetReuse) || saved.targetReuse.length > 12) { partial = true; continue; }
    const stage = "release", key = JSON.stringify([revision, planDigest, stage]);
    const group = stages.get(key) ?? { stage, planDigest, revision, checks: [] };
    for (const entry of saved.targetReuse) {
      if (!opaque(entry.requirement) || !opaque(entry.runId) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(entry.originalTree)) {
        partial = true; continue;
      }
      (group.targetReuses ??= []).push({ requirement: entry.requirement, runId: entry.runId, originalTree: entry.originalTree, operationId });
    }
    stages.set(key, group);
  }
  for (const row of rows) if (row.kind === "release-check-candidate-mismatch") {
    const { revision, planDigest, runtime, archiveDigest, policyDigest, candidateCommit, currentCandidate, checks } =
      row.detail as ReleaseCheckMismatch;
    const id = hex(row.eventId);
    if (!id || !hex(planDigest) || !hex(runtime) || !hex(archiveDigest) || !hex(policyDigest) ||
        !Number.isSafeInteger(revision) || revision < 1 ||
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(candidateCommit) || !hex(currentCandidate) ||
        !Array.isArray(checks) || !checks.length || checks.length > 32 ||
        checks.some(check => !opaque(check?.item) || !opaque(check.runId) || !hex(check.candidate)) ||
        checks.every(check => check.candidate === currentCandidate)) {
      partial = true; continue;
    }
    const stage = "release", key = JSON.stringify([revision, planDigest, stage]);
    const group = stages.get(key) ?? { stage, planDigest, revision, checks: [] };
    (group.releaseCheckMismatches ??= []).push({ id, runtime, archiveDigest, policyDigest, candidateCommit, currentCandidate,
      checks: checks.map(({ item, runId, candidate }) => ({ item, runId, candidate })) });
    stages.set(key, group);
  }
  for (const row of rows) if (row.kind === "dispatch-settled") {
    const operation = row.detail as DispatchIntent;
    if (operation.planDigest !== null && !operation.notStarted && operation.routeId !== "approved-native-workflow" &&
        !modelOperations.has(operation.id)) usageComplete = false;
  }
  const approvalFor = ({ revision, planDigest }: DesktopTraceStage) => approvals.get(JSON.stringify([revision, planDigest]));
  const stageOrder = (stage: DesktopTraceStage) => {
    if (stage.planDigest === null) return -1;
    const declared = approvalFor(stage)?.stageItems;
    const index = declared ? [...declared.keys()].indexOf(stage.stage) : -1;
    return index >= 0 ? index : stage.stage === "release" ? 130 : stage.stage === "feature-review" ? 129 : 128;
  };
  const visits = [...stages.values()].sort((left, right) => left.revision - right.revision || stageOrder(left) - stageOrder(right))
    .map(stage => {
      const approved = approvalFor(stage);
      const approval = approved && { event: approved.event, at: approved.at, batch: approved.batch,
        items: approved.stageItems.get(stage.stage) ?? (stage.stage === "batch" ? approved.items : []) };
      return { ...stage, ...(approval ? { approval } : {}), wallMs: stageTime(stage, observedAt), checkTiming: traceCheckTiming(stage.checks, observedAt),
        ...(stage.decisions ? { decisions: stage.decisions.sort((left, right) => left.sequence - right.sequence) } : {}) };
    });
  const usage = traceModelUsage(visits.flatMap(stage => stage.models ?? []), visits.flatMap(stage => stage.remoteModels ?? []))
    .sort((left, right) => Number(left.basis === "breakdown") - Number(right.basis === "breakdown"));
  usageComplete &&= usage.length <= maximumEvents;
  return { version: 1, revision, partial: partial || !usageComplete || visits.length > maximumEvents, wallMs, usageComplete, stages: visits.slice(-maximumEvents),
    usage: usage.slice(0, maximumEvents), ...(unlinked.length ? { unlinked: unlinked.slice(0, maximumEvents) } : {}) };
}
