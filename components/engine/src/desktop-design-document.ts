import { createHash } from "node:crypto";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { coworkFileApply, coworkFileIdentity, coworkFilePath, syncCoworkFile } from "./cowork-files.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { assertManagedCheckout } from "./desktop-managed-checkout.ts";
import { desktopRuntimeResources } from "./desktop-runtime.ts";
import { canObserveSynchronousEffect, synchronousEffectOwner, type SynchronousEffectOwner } from "./process-owner.ts";
import { ResourceRegistry } from "./resources.ts";
import { workspaceClaim } from "./workspace-claims.ts";

export type DesignDocumentRequest = {
  taskId: string; session: string; operationId: string; revision: number; path: string; evidence: string;
};
export type DesignDocumentApply = DesignDocumentRequest & { requestId: string; expected: string };
export type DesignDocumentPreview = {
  path: string; expected: string; before: string; content: string; replacesApprovedPlan: boolean;
};
type DocumentOutcome = "applied" | "unchanged" | "not-applied" | "unknown";
export type DesignDocumentResult = { path: string; candidate: string; state: DocumentOutcome | "pending" };
type Original = { identity: string; before: string; candidate: string; request: DesignDocumentApply; creator: SynchronousEffectOwner };
const sha = /^sha256:[a-f0-9]{64}$/u;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const kind = "desktop-design-document";
const contentIdentity = (source: string) => `sha256:${createHash("sha256").update(source, "utf8").digest("hex")}`;
const applicationId = (requestId: string) => digest({ kind, request: requestId });
const outcomeId = (operation: string) => digest({ kind, operation });

export function currentDesignDocument(store: Store, taskId: string, designOperation: string) {
  const intent = store.latestEvents(taskId, ["design-document-intent"], 1, { "$.request.operationId": designOperation })[0];
  if (!intent) return null;
  const { request, identity } = intent.detail as Original;
  if (intent.eventId !== applicationId(request.requestId) || digest(request) !== identity || request.taskId !== taskId)
    throw new Error("desktop-design-document-request-conflict");
  const final = store.readEvent(outcomeId(intent.eventId));
  if (!final) return { request, view: { path: request.path, requestId: request.requestId, state: "pending" as const } };
  const result = final.detail as DesignDocumentResult & { identity: string };
  if (final.taskId !== taskId || final.kind !== "design-document-applied" || result.identity !== identity || result.path !== request.path)
    throw new Error("desktop-design-document-request-conflict");
  return { request, view: { path: result.path, requestId: request.requestId, state: result.state, candidate: result.candidate } };
}

function authorize(input: DesignDocumentRequest) {
  if (!Number.isSafeInteger(input.revision) || input.revision < 1 || !sha.test(input.evidence) ||
      !/^docs\/.+\.md$/u.test(input.path) || input.path.length > 1024)
    throw new Error("desktop-design-document-invalid");
  return coworkFilePath(input.path);
}

function assertCurrent(store: Store, enrollment: DesktopEnrollment, { taskId, session, revision }: DesignDocumentRequest) {
  assertManagedCheckout(store, enrollment);
  const task = store.readTask(taskId), workspaceId = store.workspaceId(enrollment.context.locator);
  const attempt = workspaceId ? store.boundAttempt(session, workspaceId) : null;
  if (task?.status !== "open" || task.version !== revision || task.worktree !== enrollment.context.worktree ||
      attempt?.taskId !== taskId || attempt.taskVersion !== revision || attempt.worktree !== task.worktree)
    throw new Error("cowork-task-version-conflict");
  if (new DispatchController(store).controlSnapshot(taskId)?.state.control !== "runnable")
    throw new Error("desktop-design-document-task-not-runnable");
}

function preview(enrollment: DesktopEnrollment, store: Store, input: DesignDocumentRequest, source: string): DesignDocumentPreview {
  const { taskId, session, operationId, revision, evidence, path } = input;
  const before = coworkFileIdentity(enrollment.context.worktree, path), content = contentIdentity(source);
  const approval = store.latestEvent(taskId, "plan-approved")?.detail as { plan?: { path?: string } } | undefined;
  const replacesApprovedPlan = before !== content && approval?.plan?.path === path;
  return { path, before, content, replacesApprovedPlan, expected: digest({ project: enrollment.projectId, worktree: enrollment.worktreeId,
    taskId, operationId, session, revision, evidence, path, before, content, replacesApprovedPlan }) };
}

export function previewDesignDocument(enrollment: DesktopEnrollment, input: DesignDocumentRequest,
    readDraft: (store: Store) => string): DesignDocumentPreview {
  const path = authorize(input), { context, database } = enrollment, workspace = context.worktree;
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(workspace,
    { task_id: input.taskId, session: input.session, expected_version: input.revision }, false, ({ store, assertPaths }) => {
      assertCurrent(store, enrollment, input);
      assertPaths([path]);
      return preview(enrollment, store, input, readDraft(store));
    }, "current"));
}

export function applyDesignDocument(enrollment: DesktopEnrollment, input: DesignDocumentApply, store: Store,
    readDraft: (store: Store) => string): DesignDocumentResult {
  const path = authorize(input), { context, database } = enrollment, workspace = context.worktree;
  if (!uuid.test(input.requestId) || !sha.test(input.expected)) throw new Error("desktop-design-document-invalid");
  const { taskId, session, revision } = input;
  const identity = digest(input), operation = applicationId(input.requestId), finalId = outcomeId(operation);
  const owner = `task-design-document:${taskId}`;
  const original = (current = store) => {
    const row = current.readEvent(operation), prior = row?.detail as Original | undefined;
    if (row && (row.taskId !== taskId || row.kind !== "design-document-intent" || prior?.identity !== identity))
      throw new Error("desktop-design-document-request-conflict");
    return prior;
  };
  const final = (current = store) => {
    const row = current.readEvent(finalId), outcome = row?.detail as (DesignDocumentResult & { identity: string }) | undefined;
    if (!row) return null;
    if (row.taskId !== taskId || row.kind !== "design-document-applied" || outcome?.identity !== identity)
      throw new Error("desktop-design-document-request-conflict");
    const { state, candidate } = outcome;
    return { path, state, candidate };
  };
  const resources = new ResourceRegistry(desktopRuntimeResources());
  try {
    const release = () => {
      if (resources.inspect().some(row => row.owner === owner && row.operation === operation && row.state === "held"))
        resources.release(resources.originalLeases(operation, owner), finalId);
    };
    const completed = final();
    if (completed) { release(); return completed; }
    assertManagedCheckout(store, enrollment);
    if (!original() && previewDesignDocument(enrollment, input, readDraft).expected !== input.expected)
      throw new Error("desktop-design-document-preview-changed");
    const scoped = <T>(apply: Parameters<typeof withCoworkBinding<T>>[3]) => withEnrolledWorkContext(context, database, () =>
      withCoworkBinding(workspace, { task_id: taskId, session, expected_version: revision }, true, apply));
    const finish = (current: Store, state: DocumentOutcome, candidate: string) => {
      const result = { path, state, candidate };
      current.appendEvent(taskId, "design-document-applied", { ...result, identity }, finalId);
      return result;
    };
    let draft: string | undefined;
    if (!original()) scoped(({ assertPaths, store: current, recordWrites }) => current.atomic(() => {
      if (original(current)) return;
      assertCurrent(current, enrollment, input);
      assertPaths([path]);
      if (currentDesignDocument(current, taskId, input.operationId)?.view.state === "pending")
        throw new Error("desktop-design-document-save-pending");
      const source = readDraft(current), confirmed = preview(enrollment, current, input, source);
      if (confirmed.expected !== input.expected)
        throw new Error("desktop-design-document-preview-changed");
      const creator = synchronousEffectOwner();
      if (!creator) throw new Error("desktop-design-document-owner-unavailable");
      recordWrites([path]);
      const intent: Original = { identity, before: confirmed.before, candidate: confirmed.content, request: input, creator };
      current.appendEvent(taskId, "design-document-intent", intent, operation);
      draft = source;
    }));
    const intent = original()!;
    if (draft === undefined && !canObserveSynchronousEffect(intent.creator)) {
      const settled = final();
      if (settled) { release(); return settled; }
      return { path, candidate: intent.before, state: "pending" };
    }
    let leases: ReturnType<ResourceRegistry["originalLeases"]>;
    try {
      leases = draft !== undefined
        ? resources.acquire([workspaceClaim([workspace], "writer", `task:${taskId}`)], owner, operation)
        : resources.originalLeases(operation, owner, true);
    } catch (error) {
      if (draft === undefined || !(error instanceof Error) || !error.message.startsWith("WORKSPACE_BUSY:") ||
          resources.originalLeases(operation, owner, true).length) throw error;
      leases = [];
    }
    const [lease] = leases;
    if (!lease) return store.atomic(() => {
      const prior = final();
      if (prior) return prior;
      let candidate = "unknown";
      try { candidate = coworkFileIdentity(workspace, path); } catch { /* There was no original writer to reconcile. */ }
      return finish(store, "not-applied", candidate);
    });
    if (draft !== undefined) try {
      scoped(({ store: current, assertPaths }) => current.atomic(() => {
        if (final(current)) return;
        resources.assertHeld(lease);
        assertCurrent(current, enrollment, input);
        assertPaths([path]);
        const intent = original(current)!;
        if (intent.before !== intent.candidate)
          coworkFileApply(workspace, [{ path, expected: intent.before, text: draft! }], () => resources.assertHeld(lease), true);
        // Keep the ledger write fence until the original file effect and receipt agree.
        return observe(current);
      }));
    } catch { /* Recover against the original intent and retained file bytes. */ }
    const applied = store.atomic(() => observe(store));
    release();
    return applied;

    function observe(current: Store) {
      const prior = final(current);
      if (prior) return prior;
      assertManagedCheckout(current, enrollment);
      const intent = original(current)!, candidate = coworkFileIdentity(workspace, path);
      if (!resources.inspect().some(row => row.resource === lease!.resource && row.owner === owner && row.operation === operation &&
          row.state === "held" && row.generation === lease!.generation))
        return finish(current, candidate === intent.before ? "not-applied" : "unknown", candidate);
      if (candidate === intent.candidate) {
        syncCoworkFile(workspace, path);
        return finish(current, candidate === intent.before ? "unchanged" : "applied", candidate);
      }
      return finish(current, candidate === intent.before ? "not-applied" : "unknown", candidate);
    }
  } finally { resources.close(); }
}
