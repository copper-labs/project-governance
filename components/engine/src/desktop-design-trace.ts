/** Join pre-approval assignments to their original controller and provider receipts. */
import { currentDesignApproval, isDesignWorkClass, type DesignLane } from "../../harness/src/controller/design-approval.ts";
import { DispatchController, type DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import { designModelObservation } from "./desktop-model-trace.ts";
import { traceDecision, type TraceDecision } from "./desktop-trace-governance.ts";

type DesignIntent = DesignLane & {
  request: { taskId: string; operationId: string };
  revision: number; packet: string; grant: string; route: string;
  model: string; effort: string; native?: { speed: "fast" | "standard" };
};

export function desktopDesignTrace(store: Store, taskId: string, id: string) {
  const row = store.readEvent(digest({ kind: "desktop-design-intent", operation: id }));
  const bound = row?.detail as DesignIntent | undefined;
  if (row?.kind !== "desktop-design-intent" || row.taskId !== taskId || !bound ||
      bound.request?.taskId !== taskId || bound.request.operationId !== id || !isDesignWorkClass(bound.workClass) ||
      !Number.isSafeInteger(bound.revision) || bound.revision < 1 || !Number.isSafeInteger(bound.slot) || bound.slot < 0)
    return null;
  const stage = { stage: bound.workClass, revision: bound.revision };
  const controller = new DispatchController(store, Date.now, bound);
  const original = controller.settledOperation(taskId, id) ?? controller.withdrawnOperation(taskId, id);
  const active = original ? null : controller.read(taskId)?.dispatch;
  const operation = original ?? (active?.id === id ? active : null);
  const status = (state: DispatchIntent["state"] | "not-started", complete: boolean, decision?: TraceDecision) =>
    ({ ...stage, assignment: { id, state }, model: null, complete, decision });
  if (!operation) return status("unknown", false);
  if (operation.id !== id || operation.taskId !== taskId || operation.assignmentId !== id ||
      operation.planDigest !== null || !operation.design || operation.taskVersion !== bound.revision ||
      operation.packetDigest !== bound.packet || operation.grant !== bound.grant || operation.routeId !== bound.route)
    return null;
  const approval = currentDesignApproval(store, taskId, bound, {
    ...operation, approval: operation.design.approval, briefDigest: operation.design.briefDigest,
  });
  if (approval.route.id !== bound.route || approval.destination !== "cloud-allowed") return null;
  const authority = store.readEvent(operation.design.approval)!;
  const decision = traceDecision(authority, "design-approved");
  if (operation.notStarted) return status("not-started", true, decision);
  if (operation.state !== "settled") return status(operation.state,
    ["intent", "prepared", "withdrawing", "withdrawn"].includes(operation.state), decision);
  if (!original || !operation.receipt || !operation.cleanupReceipt) return status("settled", false, decision);

  const receipt = store.readEvent(digest({ kind: "design-provider-observed", operation: id }));
  const observed = receipt?.taskId === taskId ? designModelObservation(receipt) : null;
  const span = observed?.span;
  if (!span || observed.stage !== stage.stage || observed.revision !== stage.revision ||
      observed.briefDigest !== approval.briefDigest || span.operationId !== id || span.item !== id ||
      span.model !== bound.model || span.requestedEffort !== bound.effort ||
      span.provider !== (bound.native ? "codex" : "claude") || span.speed !== bound.native?.speed)
    return status("settled", false, decision);
  return { ...stage, assignment: null, model: span, complete: observed.complete, decision };
}
