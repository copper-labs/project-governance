/** Orchestrates two durable owners. A provider adapter is the authority for the original send and loss of write capability. */
import { DispatchController, type DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import { ResourceRegistry } from "./resources.ts";

export type WorkerReadback =
  | { state: "pending"; handle: string }
  | { state: "terminal"; outcomeReceipt: string; cleanupReceipt: string | null }
  | { state: "unknown" };
export type WorkerObservation = WorkerReadback | { state: "not-started"; outcomeReceipt: string; cleanupReceipt: string };

/** Only an adapter with a definite pre-send refusal can withdraw otherwise runnable work. */
export class UnsentDispatchRefusal extends Error {}

export interface BoundedWorker {
  send(dispatch: DispatchIntent): Promise<WorkerObservation>;
  observe(dispatch: DispatchIntent): Promise<WorkerReadback>;
}

export async function continueDispatch(options: {
  controller: DispatchController;
  resources: ResourceRegistry;
  taskId: string;
  operationId: string;
  assertGrant(dispatch: DispatchIntent, phase: "reserve" | "send"): void;
  worker(dispatch: DispatchIntent): BoundedWorker;
  withdrawPaused?: boolean;
}) {
  const { controller, resources, taskId, operationId } = options;
  let state = controller.read(taskId);
  if (!state?.dispatch || state.dispatch.id !== operationId) throw new Error("controller-operation-mismatch");
  let dispatch = state.dispatch;
  if (["settled", "withdrawn"].includes(dispatch.state)) return state;
  const owner = `task-controller:${taskId}`;
  const withdraw = (refusal?: string) => {
    controller.beginWithdrawal(taskId, operationId, refusal);
    return controller.withdraw(taskId, operationId, unsent => {
      const held = resources.inspect().some(row => row.owner === owner && row.operation === operationId && row.state === "held");
      if (!held) return;
      const [lease] = resources.originalLeases(operationId, owner);
      if (!lease || lease.resource !== unsent.resource ||
          (unsent.leaseGeneration !== null && unsent.leaseGeneration !== lease.generation))
        throw new Error("controller-lease-mismatch");
      resources.release([lease], `controller-stopped-before-send:${operationId}`);
    });
  };
  if (dispatch.state === "withdrawing" ||
      ((state.control !== "paused" || options.withdrawPaused) && controller.canWithdraw(taskId, state))) return withdraw();
  if (state.control === "paused" && ["intent", "prepared"].includes(dispatch.state)) return state;
  if (dispatch.state === "intent") {
    try {
      state = controller.bindLease(taskId, operationId, intent => {
        options.assertGrant(intent, "reserve");
        const [lease] = resources.acquire([intent.resource], owner, operationId);
        return lease!.generation;
      });
    } catch (error) {
      if (error instanceof UnsentDispatchRefusal) return withdraw(error.message);
      throw error;
    }
    dispatch = state.dispatch!;
    if (dispatch.state !== "prepared" || state.control !== "runnable") return state;
  }
  const [lease] = resources.originalLeases(operationId, owner);
  if (!lease || lease.generation !== dispatch.leaseGeneration || lease.resource !== dispatch.resource)
    throw new Error("controller-lease-mismatch");
  const finish = (current: DispatchIntent) => {
    if (current.state !== "settling" || !current.cleanupReceipt) throw new Error("controller-cleanup-unconfirmed");
    resources.release([lease], current.cleanupReceipt);
    return controller.settle(taskId, operationId);
  };
  if (dispatch.state === "settling") return finish(dispatch);
  const worker = options.worker(dispatch);
  let observation;
  if (dispatch.state === "prepared") {
    // Another controller can read this state but only one commits the submitting transition.
    try {
      state = controller.claim(taskId, operationId, ready => {
        options.assertGrant(ready, "send");
        resources.assertHeld(lease);
      });
    } catch (error) {
      if (error instanceof UnsentDispatchRefusal) return withdraw(error.message);
      if (dispatch.design && (error as Error).message === "controller-dispatch-not-claimable") {
        const current = controller.read(taskId);
        if (current?.dispatch?.id === operationId && (current.control !== "paused" || options.withdrawPaused) &&
            controller.canWithdraw(taskId, current))
          return withdraw();
      }
      throw error;
    }
    dispatch = state.dispatch!;
    if (dispatch.state !== "submitting") throw new Error("controller-dispatch-not-claimed");
    try { observation = await worker.send(dispatch); }
    catch { return controller.unknown(taskId, operationId); }
  } else {
    // Submitting already crossed the ambiguity boundary. Recovery only asks the original adapter.
    try { observation = await worker.observe(dispatch); }
    catch { return controller.unknown(taskId, operationId); }
  }
  if (observation.state === "pending") return controller.acknowledge(taskId, operationId, observation.handle);
  if (observation.state === "terminal" || observation.state === "not-started") {
    const recorded = controller.recordTerminal(taskId, operationId, observation.outcomeReceipt, observation.cleanupReceipt,
      observation.state === "not-started");
    return recorded.dispatch?.state === "settling" ? finish(recorded.dispatch) : recorded;
  }
  return controller.unknown(taskId, operationId);
}
