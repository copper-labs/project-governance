/** Read original governance decisions without rerunning a check or restoring authority. */
import type { LedgerEvent } from "../../harness/src/model/types.ts";
import { parsePlanReference } from "../../harness/src/model/plan-reference.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { canonical, digest } from "./core.ts";
import { featureReviewId, featureReviewIntent, featureReviewObserved, featureReviewUnavailable } from "./desktop-feature-review-evidence.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";

const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const traceDigest = (value: unknown) => typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value) ? value : null;
export const traceId = (value: unknown) => typeof value === "string" && /^[\w.-]{1,100}$/u.test(value) ? value : null;
const checkId = (value: unknown) => typeof value === "string" && /^[a-f0-9-]{36}$/u.test(value) ? value : null;
const exactRevision = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : null;

export interface TraceEvidence {
  kind: "check" | "decision" | "candidate" | "delivery" | "workflow";
  id: string;
  item?: string;
}

export interface TraceDecision {
  event: string;
  at: string;
  sequence: number;
  kind: "design-approved" | "check-admitted" | "check-not-started" | "workflow-admitted" | "review-approved" |
    "review-passed" | "review-findings" | "review-inconclusive" | "review-unavailable" | "review-withdrawn" |
    "release-approved" | "release-awaiting-readback" | "release-published" | "release-rejected";
  items?: string[];
  evidence?: TraceEvidence[];
}

export function traceDecision(row: LedgerEvent, kind: TraceDecision["kind"],
    fields: Pick<TraceDecision, "items" | "evidence"> = {}): TraceDecision {
  return { event: row.eventId, at: row.createdAt, sequence: row.seq, kind, ...fields };
}

export function readTracePlan(store: Store, row: LedgerEvent) {
  const detail = record(row.detail), revision = exactRevision(detail.version);
  if (revision === null || !traceDigest(row.eventId)) return null;
  let plan: ReturnType<typeof parsePlanReference>;
  try { plan = parsePlanReference(detail.plan); } catch { return null; }
  const approved = store.readTask(row.taskId, revision)?.items.find(item => item.kind === "plan-reference" && !item.revoked);
  const origin = store.taskRevisionEvent(row.taskId, revision), authorityRef = record(origin?.detail).authorityRef;
  const request = typeof authorityRef === "string" ? /^desktop-plan-approval:([a-f0-9-]{36})$/u.exec(authorityRef)?.[1] : null;
  if (approved?.provenance !== "operator" || approved.body !== canonical(plan) || !origin || origin.seq >= row.seq ||
      !request || row.eventId !== digest({ type: "desktop-plan-approval", requestId: request })) return null;
  const report = record(detail.report), stageItems = new Map<string, string[]>(), checkItems = new Map<string, string[]>();
  const hasReport = report.version === 1 && Array.isArray(report.items);
  const declared = hasReport ? report.items as unknown[] : [];
  let partial = detail.report !== undefined && (report.version !== 1 || !Array.isArray(report.items) || declared.length > 128);
  const items: string[] = [];
  for (const raw of declared.slice(0, 128)) {
    const item = record(raw), id = traceId(item.id);
    const stage = item.stage === undefined ? item.kind === "implementation" ? "batch" : null : traceId(item.stage);
    if (!id || items.includes(id) || (item.stage !== undefined && !stage)) { partial = true; continue; }
    items.push(id);
    if (!stage) continue;
    const list = stageItems.get(stage) ?? [];
    list.push(id);
    stageItems.set(stage, list);
    if (item.stage !== undefined) {
      const checks = checkItems.get(stage) ?? [];
      checks.push(id);
      checkItems.set(stage, checks);
    }
  }
  return { revision, planDigest: plan.definition_digest, batch: plan.batch, stageItems, items, event: row.eventId, at: row.createdAt, partial,
    checkItems: hasReport && !partial ? checkItems : null };
}

export function stageVerificationEvidence(store: Store, row: LedgerEvent, subject: {
  stage: string; planDigest: string; revision: number; candidate: string; requiredItems?: readonly string[];
}) {
  const { stage, planDigest, revision, candidate, requiredItems } = subject, detail = record(row.detail);
  if (!Array.isArray(detail.obligations) || !detail.obligations.length || detail.obligations.length > 32) return null;
  const verified = { stage, candidate, planDigest, obligations: detail.obligations,
    ...(detail.featureReview ? { featureReview: detail.featureReview } : {}) };
  if (row.eventId !== digest({ kind: row.kind, taskId: row.taskId, revision, verified })) return null;
  const checkRuns: { item: string; event: string; runId: string }[] = [];
  const missing: string[] = [];
  const items = new Set<string>();
  let files: string | null = null;
  for (const raw of detail.obligations) {
    const reference = record(raw), item = traceId(reference.item), runId = checkId(reference.runId), event = traceDigest(reference.event);
    if (!item || !runId || !event || items.has(item)) return null;
    items.add(item);
    const source = store.readEvent(event), original = record(source?.detail);
    const proof = record(original.proof), binding = record(original.verification);
    if (!source) { missing.push(item); continue; }
    if (source.kind !== "check-qualified" || source.taskId !== row.taskId || source.seq >= row.seq ||
        binding.item !== item || binding.planDigest !== planDigest || proof.task_id !== row.taskId ||
        proof.run_id !== runId || proof.stage !== stage || proof.subject_digest !== candidate ||
        !(typeof proof.task_revision === "string" && /^[1-9]\d*$/u.test(proof.task_revision) &&
          Number.isSafeInteger(Number(proof.task_revision)) && Number(proof.task_revision) <= revision)) return null;
    if (detail.featureReview !== undefined) {
      const measured = Array.isArray(original.candidate) ? digest(original.candidate) : null;
      if (!measured || (original.candidateDigest !== undefined && original.candidateDigest !== measured) ||
          (files && files !== measured)) return null;
      files = measured;
    }
    checkRuns.push({ item, event, runId });
  }
  if (requiredItems && (requiredItems.length !== items.size || requiredItems.some(item => !items.has(item)))) return null;
  let featureReview: string | undefined;
  if (detail.featureReview !== undefined) {
    const id = traceDigest(detail.featureReview);
    if (!id) return null;
    const source = store.readEvent(id), review = record(source?.detail);
    if (source && (source.kind !== featureReviewObserved || source.taskId !== row.taskId || source.seq >= row.seq ||
        review.plan !== planDigest || review.revision !== String(revision) || review.verdict !== "passed" ||
        (files && review.files !== files))) return null;
    if (source && files && traceDigest(review.intent)) {
      const intent = store.readEvent(String(review.intent));
      if (intent?.kind === featureReviewIntent && intent.taskId === row.taskId && intent.seq < source.seq &&
          readTraceReview(store, intent)?.decisions.some(decision => decision.event === id && decision.kind === "review-passed"))
        featureReview = id;
    }
  }
  const reviewUnavailable = detail.featureReview !== undefined && !featureReview;
  return { checkRuns, missing, ...(featureReview ? { featureReview } : {}),
    ...(reviewUnavailable ? { reviewUnavailable: true as const } : {}), complete: !missing.length && !reviewUnavailable };
}

/** A review verdict belongs to the admitted attempt and its settled native receipt. */
export function readTraceReview(store: Store, row: LedgerEvent) {
  const intent = record(row.detail), operation = checkId(intent.operation), planDigest = traceDigest(intent.plan);
  const revision = typeof intent.revision === "string" && /^[1-9]\d*$/u.test(intent.revision) ? exactRevision(Number(intent.revision)) : null;
  const packet = traceDigest(intent.packet), candidate = traceDigest(intent.files);
  if (!operation || !planDigest || revision === null || !packet || !candidate ||
      row.eventId !== featureReviewId(featureReviewIntent, operation)) return null;
  const items = Array.isArray(intent.requirements) && intent.requirements.length <= 128 && intent.requirements.every(traceId)
    ? intent.requirements as string[] : undefined;
  const capped = intent.requirements !== undefined && !items;
  const decisions = [traceDecision(row, "review-approved", { ...(items?.length ? { items } : {}),
    evidence: [{ kind: "candidate", id: candidate }] })];
  const result = (partial: boolean) => ({ planDigest, revision, decisions, partial: partial || capped });
  const prior = [{ kind: "decision" as const, id: row.eventId }];
  const observed = store.readEvent(featureReviewId(featureReviewObserved, operation));
  const unavailable = store.readEvent(featureReviewId(featureReviewUnavailable, operation));
  const terminal = observed ?? unavailable;
  const controller = new DispatchController(store);
  let dispatch: ReturnType<DispatchController["settledOperation"]>, withdrawn: ReturnType<DispatchController["withdrawnOperation"]>;
  try {
    dispatch = controller.settledOperation(row.taskId, operation);
    withdrawn = dispatch ? null : controller.withdrawnOperation(row.taskId, operation);
  } catch { return result(true); }
  if (!terminal) {
    const ended = dispatch ?? withdrawn;
    if (!ended) return result(false);
    if (ended.taskId !== row.taskId || ended.planDigest !== planDigest || ended.taskVersion !== revision ||
        ended.packetDigest !== packet || ended.state !== (withdrawn ? "withdrawn" : "settled")) return result(true);
    const ownerKind = withdrawn ? "dispatch-withdrawn" : "dispatch-settled";
    const owner = store.readEvent(digest([ownerKind, operation]));
    if (!owner || owner.taskId !== row.taskId || owner.kind !== ownerKind || owner.seq <= row.seq) return result(true);
    decisions.push(traceDecision(owner, withdrawn ? "review-withdrawn" : "review-unavailable", { evidence: prior }));
    return result(!withdrawn);
  }
  const proof = record(terminal.detail);
  if (observed && unavailable || terminal.taskId !== row.taskId || terminal.seq <= row.seq || proof.intent !== row.eventId ||
      !dispatch || dispatch.taskId !== row.taskId || dispatch.state !== "settled" ||
      dispatch.packetDigest !== packet || dispatch.planDigest !== planDigest || dispatch.taskVersion !== revision ||
      dispatch.receipt !== proof.receipt || dispatch.cleanupReceipt !== proof.cleanup)
    return result(true);
  const verdict = proof.verdict;
  const kind = terminal.kind === featureReviewUnavailable ? "review-unavailable" : terminal.kind !== featureReviewObserved ||
    !traceDigest(dispatch.receipt) || !traceDigest(dispatch.cleanupReceipt) ||
    proof.packet !== packet || proof.files !== candidate || proof.plan !== planDigest || proof.revision !== String(revision) ||
    proof.project !== intent.project || proof.runtime !== intent.runtime || proof.head !== intent.head || proof.tree !== intent.tree ? null :
    verdict === "passed" ? "review-passed" : verdict === "findings" ? "review-findings" : verdict === "inconclusive" ? "review-inconclusive" : null;
  if (kind) decisions.push(traceDecision(terminal, kind, { evidence: prior }));
  return result(!kind);
}
