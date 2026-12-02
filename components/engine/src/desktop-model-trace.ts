/** Normalize the same model receipts for task traces and project reporting. */
import type { LedgerEvent } from "../../harness/src/model/types.ts";
import type { DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import { isDesignWorkClass } from "../../harness/src/controller/design-approval.ts";
import { digest } from "./core.ts";
import type { LocalProposalReceipt } from "./desktop-local-proposal.ts";
import type { NativeProviderSpan } from "./provider-dispatch-adapter.ts";

const isoTime = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
const opaque = (value: unknown) => typeof value === "string" && /^[\w.-]{1,100}$/u.test(value) ? value : null;
const hex = (value: unknown) => typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value) ? value : null;

export function matchesModelDispatch(operation: DispatchIntent | null | undefined, task: string, span: {
  operationId: string; item: string; execution: "local-model" | "remote-model";
}, planDigest: string, revision: number) {
  const local = span.execution === "local-model";
  return !!operation && operation.id === span.operationId && operation.taskId === task && operation.state === "settled" &&
    operation.assignmentId === span.item && operation.planDigest === planDigest && operation.taskVersion === revision &&
    operation.routeId !== "approved-native-workflow" && (local || !operation.notStarted) &&
    (operation.routeId === "local-proposal") === local;
}

export function localModelObservation(row: LedgerEvent) {
  if (!row.detail || typeof row.detail !== "object") return null;
  const { stage: rawStage, planDigest: rawPlan, revision, operationId, item, execution, model, modelDigest, routing,
    state, startedAt, endedAt, elapsedMs, inputTokens, outputTokens, thinking, failure, limits, lessonOmitted,
    lessonDeliveryUnconfirmed } = row.detail as LocalProposalReceipt;
  const stage = opaque(rawStage), planDigest = hex(rawPlan);
  const counter = (value: number | null) => value === null || (Number.isSafeInteger(value) && value >= 0);
  if (!stage || !planDigest || !opaque(item) || !/^[a-f0-9-]{36}$/u.test(operationId) ||
      !hex(modelDigest) || !/^[\w.:/-]{1,200}$/u.test(model) ||
      execution !== "local-model" || !["succeeded", "failed", "cancelled", "not-started", "artifact-unavailable"].includes(state) ||
      (state !== "not-started" && (!isoTime(startedAt) || !isoTime(endedAt))) || !counter(elapsedMs) || !counter(inputTokens) || !counter(outputTokens) ||
      !Number.isSafeInteger(revision) || revision < 1 ||
      row.eventId !== digest({ kind: row.kind, operationId })) return null;
  return { stage, planDigest, revision, span: { operationId, item, execution, model, modelDigest, state, startedAt, endedAt, elapsedMs,
    inputTokens, outputTokens, ...(routing ? { routing } : {}), ...(typeof thinking === "boolean" ? { thinking } : {}),
    ...(limits && { limits: { contextTokens: limits.contextTokens, outputTokens: limits.outputTokens, timeoutMs: limits.timeoutMs } }),
    ...(lessonOmitted === true ? { lessonOmitted: true as const } : {}),
    ...(lessonDeliveryUnconfirmed === true ? { lessonDeliveryUnconfirmed: true as const } : {}),
    ...(failure === "generation-limit" || failure === "timeout" ? { failure } : {}) } };
}

function providerObservation(row: LedgerEvent) {
  if (!row.detail || typeof row.detail !== "object") return null;
  const { stage: rawStage, revision, operationId, item, execution, provider, model, requestedEffort, speed,
    state, startedAt, endedAt, elapsedMs, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, modelUsage,
    usageIncomplete } = row.detail as NativeProviderSpan;
  const stage = opaque(rawStage);
  const count = (value: unknown) => value === null || typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  if (!stage || !opaque(operationId) || !opaque(item) || execution !== "remote-model" ||
      (provider !== "claude" && provider !== "codex") ||
      (provider === "codex" ? speed !== "fast" && speed !== "standard" : speed !== undefined) ||
      !opaque(requestedEffort) || typeof model !== "string" || !/^[\w.:/-]{1,200}$/u.test(model) ||
      !["succeeded", "failed", "cancelled"].includes(state) || !isoTime(startedAt) || !isoTime(endedAt) ||
      ![elapsedMs, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens].every(count) ||
      !Number.isSafeInteger(revision) || revision < 1 ||
      row.eventId !== digest({ kind: row.kind, operation: operationId })) return null;
  const usableBreakdown = modelUsage === undefined || (Array.isArray(modelUsage) && modelUsage.length <= 64 &&
    modelUsage.every(entry => entry && typeof entry.model === "string" && /^[\w.:/-]{1,200}$/u.test(entry.model) &&
      count(entry.inputTokens) && count(entry.outputTokens)) && new Set(modelUsage.map(entry => entry.model)).size === modelUsage.length);
  return { stage, revision, span: { operationId, item, execution, provider, model, requestedEffort, ...(speed ? { speed } : {}), state, startedAt, endedAt,
    elapsedMs, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens,
    ...(usableBreakdown && modelUsage ? { modelUsage: modelUsage.map(({ model, inputTokens, outputTokens }) =>
      ({ model, inputTokens, outputTokens })) } : {}) }, complete: usableBreakdown && !usageIncomplete };
}

export function remoteModelObservation(row: LedgerEvent) {
  const value = providerObservation(row);
  const planDigest = hex((row.detail as NativeProviderSpan | null)?.planDigest);
  return row.kind === "native-provider-observed" && value && planDigest ? { ...value, planDigest } : null;
}

export function designModelObservation(row: LedgerEvent) {
  const value = providerObservation(row);
  const scope = row.detail as { planDigest?: unknown; briefDigest?: unknown } | null;
  const briefDigest = hex(scope?.briefDigest);
  return row.kind === "design-provider-observed" && value && isDesignWorkClass(value.stage) &&
    scope?.planDigest === null && briefDigest ? { ...value, briefDigest } : null;
}
