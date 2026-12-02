import { desktopRuntimeResources } from "./desktop-runtime.ts";
/** Apply only the native owner's sealed proposal, in an app-managed task checkout. */
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { Store } from "../../harness/src/store/store.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { approvedDesktopAssignment } from "./desktop-task-plan.ts";
import { assertManagedCheckout } from "./desktop-managed-checkout.ts";
import { coworkFileApply, coworkFileIdentity, syncCoworkFile } from "./cowork-files.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { digest } from "./core.ts";
import { localProposalRunRoot, type LocalProposalReceipt } from "./desktop-local-proposal.ts";
import { readRemoteRepairProposal, remoteRepairProposalBinding } from "./desktop-remote-repair.ts";
import { settledLocalRepair } from "./local-repair-worker.ts";
import { canObserveSynchronousEffect, synchronousEffectOwner, type SynchronousEffectOwner } from "./process-owner.ts";
import { ResourceRegistry } from "./resources.ts";
import { codingRepairAllowed } from "./codex-repair-native.ts";
import { workspaceClaim, workspaceClaimsConflict } from "./workspace-claims.ts";

export const desktopProposalAppliedId = (operation: string) => digest({ kind: "local-proposal-applied", operation });

export interface DesktopProposalApply {
  taskId: string;
  revision: number;
  session: string;
  proposalOperation: string;
  proposalDigest: string;
  observeOnly?: true;
}

type Materialized = { state: "applied" | "unchanged" | "not-applied" | "pending" | "unknown"; candidate: string; proposal: string };
const sha = /^sha256:[a-f0-9]{64}$/u;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const claimKind = "local-proposal-apply-claim", deferredKind = "local-proposal-apply-deferred";
const latestPhase = (store: Store, taskId: string, operation: string) =>
  store.latestEvents(taskId, [claimKind, deferredKind], 1, { "$.operation": operation })[0];

export function applyApprovedLocalProposal(enrollment: DesktopEnrollment, request: DesktopProposalApply,
    revalidateCheckout: () => DesktopEnrollment): Materialized {
  const { proposalOperation, proposalDigest, taskId, revision, session } = request, { context, database } = enrollment;
  const { worktree: workspace } = context;
  if (!uuid.test(taskId) || !uuid.test(proposalOperation) || !session.startsWith("desktop:") ||
      !uuid.test(session.slice(8)) || !sha.test(proposalDigest) || !Number.isSafeInteger(revision) || revision < 1)
    throw new Error("desktop-proposal-apply-invalid");
  const binding = { task_id: taskId, expected_version: revision, session };
  const scoped = <T>(fn: () => T) => withEnrolledWorkContext(context, database, fn);
  using closing = new DisposableStack();
  const store = closing.adopt(new Store(database), value => value.close());
  const originalTask = store.readTask(taskId, revision);
  if (!originalTask || originalTask.worktree !== workspace || originalTask.session !== session)
    throw new Error("cowork-task-binding-mismatch");
  const resources = closing.adopt(new ResourceRegistry(desktopRuntimeResources()), value => value.close());
  const controller = new DispatchController(store);
  const intentId = digest({ kind: "local-proposal-intent", operationId: proposalOperation });
  const dispatched = store.readEvent(intentId);
  const remote = remoteRepairProposalBinding(store, taskId, proposalOperation);
  const intent = remote?.intent ?? dispatched?.detail as { item: string; stage: string; planDigest: string; session: string; revision: number } | undefined;
  const result = store.readEvent(digest({ kind: "local-proposal-observed", operationId: proposalOperation }));
  const receipt = remote?.receipt ?? result?.detail as LocalProposalReceipt | undefined;
  const dispatch = controller.settledOperation(taskId, proposalOperation);
  const exactLocal = dispatched?.taskId === taskId && dispatched.kind === "local-proposal-intent" &&
    result?.taskId === taskId && result.kind === "local-proposal-observed";
  if ((!remote && !exactLocal) || intent?.session !== session || intent.revision !== revision ||
      receipt?.state !== "succeeded" || receipt.proposalDigest !== proposalDigest ||
      !dispatch || dispatch.grant !== (remote?.intent.grant ?? intentId) || dispatch.packetDigest !== receipt.packetDigest || dispatch.notStarted)
    throw new Error("desktop-proposal-receipt-unavailable");
  const owner = `task-proposal-apply:${taskId}`, operation = digest({ kind: "desktop-proposal-apply", taskId, proposalOperation });
  const outcomeId = desktopProposalAppliedId(operation);
  const release = () => {
    if (!resources.inspect().some(row => row.owner === owner && row.operation === operation && row.state === "held")) return;
    resources.release(resources.originalLeases(operation, owner), outcomeId);
  };
  const historical = store.readEvent(outcomeId);
  if (historical) {
    if (historical.kind !== "local-proposal-applied" || historical.taskId !== taskId) throw new Error("desktop-proposal-apply-conflict");
    release();
    return historical.detail as Materialized;
  }
  const pending = store.readEvent(operation);
  if (request.observeOnly && !pending) throw new Error("desktop-proposal-application-unavailable");
  if (!pending) assertManagedCheckout(store, revalidateCheckout());
  const mayWrite = !request.observeOnly && (!pending || latestPhase(store, taskId, operation)?.kind === deferredKind);
  const sealed = !mayWrite || remote ? null : settledLocalRepair(localProposalRunRoot(database), dispatch);
  const proposal = !mayWrite ? null : remote ? readRemoteRepairProposal(database, dispatch, remote) :
    sealed?.artifact === "sealed" ? sealed.proposal : null;
  if (mayWrite && (!proposal ||
      `sha256:${createHash("sha256").update(Buffer.from(proposal.source, "utf8")).digest("hex")}` !== proposalDigest))
    throw new Error("desktop-proposal-artifact-unavailable");
  const persisted = pending?.detail as { candidate: string; creator?: SynchronousEffectOwner } | undefined;
  const candidate = persisted?.candidate ?? proposal!.path;
  const identity = { taskId, revision, session, proposalOperation, proposalDigest, candidate, before: receipt.candidateDigest };
  if (pending && (pending.taskId !== taskId || pending.kind !== "local-proposal-apply-intent" ||
      !persisted?.creator || digest(pending.detail) !== digest({ ...identity, creator: persisted.creator })))
    throw new Error("desktop-proposal-apply-conflict");
  const verifyScope = (current: Store, assertPaths: (paths: string[]) => void) => {
    assertManagedCheckout(current, revalidateCheckout());
    if (remote?.intent.permission && !codingRepairAllowed(remote.intent.permission))
      throw new Error("desktop-remote-repair-permission-changed");
    const plan = approvedDesktopAssignment(current, taskId, workspace, intent);
    const task = current.readTask(taskId);
    const state = new DispatchController(current).read(taskId);
    if (task?.status !== "open" || task.version !== revision || !plan.worker || plan.worker.candidate !== candidate ||
        !state || state.control !== "runnable" ||
        state.deadline <= Date.now() || state.dispatch?.id !== proposalOperation || state.dispatch.state !== "settled")
      throw new Error("desktop-proposal-apply-unapproved");
    const declared = plan.worker.interfaces;
    assertPaths([candidate, ...declared.map(file => file.path)]);
    if (digest(declared.map(file => file.digest)) !== digest(receipt.interfaceDigests))
      throw new Error("desktop-proposal-interface-changed");
    const source = statSync(join(workspace, candidate));
    for (const file of declared) {
      const peer = statSync(join(workspace, file.path));
      if (peer.dev === source.dev && peer.ino === source.ino || coworkFileIdentity(workspace, file.path) !== file.digest)
        throw new Error("desktop-proposal-interface-changed");
    }
  };
  const scope = <T>(fn: Parameters<typeof withCoworkBinding<T>>[3]) =>
    scoped(() => withCoworkBinding(workspace, binding, true, fn));
  const finish = (current: Store, state: Exclude<Materialized["state"], "pending">, candidate: string): Materialized => {
    const final: Materialized = { state, candidate, proposal: proposalOperation };
    current.appendEvent(taskId, "local-proposal-applied", final, outcomeId);
    return final;
  };
  const claim = mayWrite ? workspaceClaim([workspace], "writer", `task:${taskId}`) : null;
  const created = claim && scope(({ store: current, assertPaths, recordWrites }) => current.atomic(() => {
    if (current.readEvent(outcomeId)) return null;
    const prior = current.readEvent(operation);
    if (prior) {
      const creator = (prior.detail as { creator?: SynchronousEffectOwner }).creator;
      if (prior.kind !== "local-proposal-apply-intent" || prior.taskId !== taskId || !creator ||
          digest(prior.detail) !== digest({ ...identity, creator }))
        throw new Error("desktop-proposal-apply-conflict");
      if (latestPhase(current, taskId, operation)?.kind !== deferredKind) return null;
    }
    verifyScope(current, assertPaths);
    if (coworkFileIdentity(workspace, candidate) !== receipt.candidateDigest)
      throw new Error("desktop-proposal-candidate-changed");
    // A known competing writer can clear without consuming this proposal.
    if (resources.inspect().some(row => row.state === "held" && row.operation !== operation &&
        workspaceClaimsConflict(claim, row.resource)))
      throw new Error("desktop-proposal-workspace-busy");
    const creator = synchronousEffectOwner();
    if (!creator) throw new Error("desktop-proposal-owner-unavailable");
    recordWrites([candidate]);
    return prior ? current.appendEvent(taskId, claimKind, { operation, creator }).eventId
      : current.appendEvent(taskId, "local-proposal-apply-intent", { ...identity, creator }, operation).eventId;
  }));
  const settled = store.readEvent(outcomeId);
  if (settled) { release(); return settled.detail as Materialized; }
  const phase = latestPhase(store, taskId, operation);
  if (!created && phase?.kind === deferredKind)
    return { state: "not-applied", candidate: receipt.candidateDigest, proposal: proposalOperation };
  const savedCreator = ((phase ?? store.readEvent(operation))?.detail as { creator?: SynchronousEffectOwner })?.creator;
  if (!created && (!savedCreator || !canObserveSynchronousEffect(savedCreator))) {
    return { state: "pending", candidate: receipt.candidateDigest, proposal: proposalOperation };
  }
  let leases: ReturnType<ResourceRegistry["originalLeases"]>;
  try { leases = created ? resources.acquire([claim], owner, operation) : resources.originalLeases(operation, owner, true); }
  catch (error) {
    if (!created || resources.originalLeases(operation, owner, true).length) throw error;
    // A retry is safe only once the resource owner confirms there was no acquisition.
    store.atomic(() => {
      if ((latestPhase(store, taskId, operation)?.eventId ?? operation) !== created)
        throw new Error("desktop-proposal-apply-conflict");
      store.appendEvent(taskId, deferredKind, { operation, claim: created });
    });
    if (error instanceof Error && error.message.startsWith("WORKSPACE_BUSY:"))
      throw new Error("desktop-proposal-workspace-busy");
    throw error;
  }
  const [lease] = leases;
  const readback = () => store.atomic(() => {
    const prior = store.readEvent(outcomeId);
    if (prior) return prior.detail as Materialized;
    let current: string;
    try {
      assertManagedCheckout(store, revalidateCheckout());
      current = coworkFileIdentity(workspace, candidate);
    } catch {
      return finish(store, lease ? "unknown" : "not-applied", "unknown");
    }
    if (!lease) return finish(store, "not-applied", current);
    const held = resources.inspect().some(row => row.resource === lease.resource && row.owner === owner &&
      row.operation === operation && row.generation === lease.generation && row.state === "held");
    if (held && current === proposalDigest) {
      try { syncCoworkFile(workspace, candidate); }
      catch { return finish(store, "unknown", current); }
      return finish(store, receipt.candidateDigest === proposalDigest ? "unchanged" : "applied", current);
    }
    // Both this observer and the only possible claimant hold the same task-store write transaction at effect.
    // Recording the original or foreign bytes here permanently fences any delayed exact claimant.
    return finish(store, current === receipt.candidateDigest ? "not-applied" : "unknown", current);
  });
  let observed;
  if (created && lease) try {
    observed = scope(({ store: current, assertPaths }) => current.atomic(() => {
      const prior = current.readEvent(outcomeId);
      if (prior) return prior.detail as Materialized;
      resources.assertHeld(lease);
      verifyScope(current, assertPaths);
      if (!proposal || coworkFileIdentity(workspace, candidate) !== receipt.candidateDigest) return null;
      if (receipt.candidateDigest === proposalDigest) return finish(current, "unchanged", proposalDigest);
      const written = coworkFileApply(workspace, [{ path: candidate, expected: receipt.candidateDigest, text: proposal.source }],
        () => resources.assertHeld(lease), true);
      if (!written.ok || coworkFileIdentity(workspace, candidate) !== proposalDigest) return null;
      return finish(current, "applied", proposalDigest);
    }));
  } catch { /* Observe the immutable intent against current bytes. */ }
  observed ??= readback();
  release();
  return observed;
}


/** The renderer can accept a specific preparation only in its managed task checkout. */
export function desktopProposalApplicationStatus(store: Store, enrollment: DesktopEnrollment, taskId: string) {
  try { assertManagedCheckout(store, enrollment); } catch { return null; }
  const task = store.readTask(taskId), control = new DispatchController(store).read(taskId), dispatch = control?.dispatch;
  const pending = store.pendingDesktopProposalApplication(taskId);
  if (pending) {
    const { proposalOperation, proposalDigest, revision } = pending.detail as Partial<DesktopProposalApply>;
    if (typeof proposalOperation === "string" && uuid.test(proposalOperation) &&
        typeof proposalDigest === "string" && sha.test(proposalDigest) && Number.isSafeInteger(revision))
      return { id: proposalOperation, revision: revision!, state: "pending", digest: proposalDigest };
  }
  if (!task || task.status !== "open" || !dispatch || dispatch.taskVersion !== task.version ||
      dispatch.state !== "settled") return null;
  const observed = store.readEvent(digest({ kind: "local-proposal-observed", operationId: dispatch.id }));
  const remote = remoteRepairProposalBinding(store, taskId, dispatch.id);
  const sealed = remote?.receipt ?? observed?.detail as LocalProposalReceipt | undefined;
  if ((!remote && (dispatch.routeId !== "local-proposal" || observed?.taskId !== taskId || observed.kind !== "local-proposal-observed")) ||
      sealed?.state !== "succeeded" || !sealed.proposalDigest) return null;
  const operation = digest({ kind: "desktop-proposal-apply", taskId, proposalOperation: dispatch.id });
  const final = store.readEvent(desktopProposalAppliedId(operation));
  const outcome = final?.detail as Materialized | undefined;
  return { id: dispatch.id, revision: dispatch.taskVersion, state: outcome?.state ?? "prepared",
    digest: sealed.proposalDigest, worker: remote ? "hosted" : "local" };
}
