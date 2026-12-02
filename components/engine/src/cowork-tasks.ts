/** Canonical host task creation and continuation preserve the existing harness history.
 * Cowork and desktop adapters select distinct session namespaces while sharing task semantics. */
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { workContext, defaultDbPath, type WorkContext } from "../../harness/src/store/location.ts";
import { resume } from "../../harness/src/ops/continuity.ts";
import { withinScope } from "../../harness/src/ops/authority.ts";
import type { TaskItem } from "../../harness/src/model/types.ts";
import { safeSubjectPath } from "./change-subject.ts";

export function coworkTaskStart(workspace: string, input: { outcome: string; scope: string[]; acceptance: string[]; constraints: string[] },
    host: "cowork" | "desktop" = "cowork", attachmentReceipt?: string) {
  const context = workContext(workspace), session = `${host}:${randomUUID()}`;
  const store = new Store(defaultDbPath(workspace));
  try {
    const scopes = input.scope.map(path => {
      if (path !== ".") safeSubjectPath(path);
      if (!withinScope(path, [context.worktree], context.worktree)) throw new Error("cowork-task-scope-invalid");
      return resolve(context.worktree, path);
    });
    if (!scopes.length) throw new Error("cowork-task-scope-required");
    const items: Omit<TaskItem, "seq" | "revoked">[] = [
      ...scopes.map(body => ({ kind: "scope" as const, body, provenance: "operator" as const })),
      ...input.acceptance.map(body => ({ kind: "acceptance" as const, body, provenance: "operator" as const })),
      ...input.constraints.map(body => ({ kind: "constraint" as const, body, provenance: "operator" as const })),
    ];
    return store.atomic(() => {
      const task = store.createTask(input.outcome, items, { ...context, session });
      const workspaceId = store.workspace(context.locator, context.worktree);
      const attempt = store.bind(task.taskId, session, workspaceId, context.worktree);
      if (attachmentReceipt) store.appendEvent(task.taskId, "desktop-task-intake-attachments", { attachmentReceipt });
      return { ok: true, session, task, attempt, provenance: "host-reported intent" };
    });
  } finally { store.close(); }
}

export function coworkTaskResume(workspace: string, input: { task_id: string; session?: string; after?: number; budget?: number },
  host: "cowork" | "desktop" = "cowork", allowRelocation = false) {
  const context = workContext(workspace), session = input.session ?? `${host}:${randomUUID()}`;
  if (!new RegExp(`^${host}:[a-f0-9-]{36}$`, "u").test(session)) throw new Error("cowork-session-invalid");
  const store = new Store(defaultDbPath(workspace));
  try {
    const { task, attempt } = store.atomic(() => {
      let task = store.readTask(input.task_id);
      if (task && task.worktree !== context.worktree && allowRelocation)
        task = store.relocateDesktopTask(task.taskId, context.locator, context.worktree, context.branch);
      if (!task || task.worktree !== context.worktree) throw new Error("cowork-task-workspace-mismatch");
      const workspaceId = store.workspace(context.locator, context.worktree);
      if (allowRelocation && task.session && task.session !== session && store.boundAttempt(task.session, workspaceId)?.worktree !== context.worktree)
        store.bind(task.taskId, task.session, workspaceId, context.worktree);
      return { task, attempt: store.bind(task.taskId, session, workspaceId, context.worktree) };
    });
    const packet = resume(store, task.taskId, input.after ?? 0, input.budget ?? 16_000, attempt, context.worktree);
    // A task scoped to one file still belongs to this worktree; file access remains scope-checked.
    const scopes = task.items.filter(item => !item.revoked && item.kind === "scope").map(item => item.body);
    const compatible = scopes.length > 0 && scopes.every(path => withinScope(path, [context.worktree], context.worktree));
    return { ...packet, session, workspace: { worktree: context.worktree, withinTaskScope: compatible,
      next: compatible ? null : "Revise task scope for this worktree before reading or checking." } };
  } finally { store.close(); }
}

export interface RetiredDesktopTask { taskId: string; session: string; version: number }
export interface DesktopWorktreeFinish extends RetiredDesktopTask { operation: string; decision: "accepted" | "cancelled" }
export interface DesktopWorktreeRetirementTask extends DesktopWorktreeFinish { locator: string }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

function hasUnresolvedWorkspaceActions(store: Store, worktree: string) {
  return store.listUnresolvedActions().some(action => {
    const scope = store.readTask(action.taskId, action.taskVersion);
    return !scope || scope.worktree === worktree;
  });
}

/** Only the trusted desktop caller can supply the operator's exact decision. */
export function finishDesktopTask(context: WorkContext, database: string, request: DesktopWorktreeFinish) {
  if (!uuid.test(request.taskId) || typeof request.session !== "string" || !request.session.startsWith("desktop:") ||
      !uuid.test(request.session.slice(8)) || !uuid.test(request.operation) || !Number.isSafeInteger(request.version) ||
      request.version < 1 || request.version >= Number.MAX_SAFE_INTEGER || !["accepted", "cancelled"].includes(request.decision) ||
      !context.branch?.startsWith("ply/") || !uuid.test(context.branch.slice(4)) || !statSync(database, { throwIfNoEntry: false })?.isFile())
    throw new Error("desktop-worktree-finish-invalid");
  const store = new Store(database);
  try {
    return store.atomic(() => {
      const refused = { state: "refused" as const, reason: "task-changed" as const };
      const task = store.readTask(request.taskId), workspace = store.workspaceId(context.locator);
      const attempt = workspace && store.boundAttempt(request.session, workspace);
      if (!task || !workspace || !attempt || attempt.taskId !== task.taskId || attempt.worktree !== context.worktree ||
          task.worktree !== context.worktree || task.branch !== context.branch) return refused;
      const authorityRef = `desktop-worktree-finish:${request.operation}`;
      const complete = { state: "finished" as const, taskId: task.taskId, version: request.version + 1, decision: request.decision, operation: request.operation };
      if (task.version >= complete.version) {
        const event = store.taskRevisionEvent(task.taskId, complete.version)?.detail as
          { authorityRef?: string; session?: string; status?: string } | undefined;
        return event?.authorityRef === authorityRef && event.session === request.session && event.status === request.decision ? complete : refused;
      }
      if (task.version !== request.version || (task.status !== "open" && task.status !== "needs-input")) return refused;
      if (hasUnresolvedWorkspaceActions(store, context.worktree) ||
          store.intents(workspace).some(intent => intent.session !== request.session || intent.task_id !== task.taskId))
        return { state: "refused" as const, reason: "workspace-busy" as const };
      store.reviseTask(task.taskId, [], { status: request.decision, expectedVersion: request.version, session: request.session, authorityRef });
      store.releaseIntents(request.session, workspace);
      return complete;
    });
  } finally { store.close(); }
}

/** Verify the host's completion receipt and look for later canonical work before deleting anything. */
export function assertDesktopWorktreeRetirementTask(database: string, worktree: string, sourceRef: string, request: DesktopWorktreeRetirementTask) {
  if (!statSync(database, { throwIfNoEntry: false })?.isFile()) throw new Error("desktop-retired-task-binding-invalid");
  const store = new Store(database, { readOnly: true });
  try {
    const { parent } = retiredDesktopParent(store, worktree, sourceRef, request);
    const workspace = store.workspaceId(request.locator);
    const attempt = workspace && store.boundAttempt(request.session, workspace);
    const event = store.taskRevisionEvent(parent.taskId, parent.version)?.detail as { authorityRef?: string; session?: string } | undefined;
    if (!uuid.test(request.operation) || parent.status !== request.decision || !workspace || !attempt || attempt.taskId !== parent.taskId ||
        attempt.worktree !== worktree || event?.authorityRef !== `desktop-worktree-finish:${request.operation}` || event.session !== request.session)
      throw new Error("desktop-retirement-task-decision-unconfirmed");
    if (store.sessionBindings(`desktop:${request.operation}`, 1).bindings.length)
      throw new Error("desktop-retirement-task-follow-up-started");
    if (store.intents(workspace).length || hasUnresolvedWorkspaceActions(store, worktree)) throw new Error("desktop-retirement-task-workspace-busy");
  } finally { store.close(); }
}

function retiredDesktopParent(store: Store, worktree: string, sourceRef: string, previous: RetiredDesktopTask, newLocator?: string) {
  if (!previous || !uuid.test(previous.taskId) || !previous.session?.startsWith("desktop:") ||
      !uuid.test(previous.session.slice("desktop:".length)) || !Number.isSafeInteger(previous.version) || previous.version < 1 ||
      !sourceRef.startsWith("refs/heads/ply/") || !uuid.test(sourceRef.slice("refs/heads/ply/".length)))
    throw new Error("desktop-retired-task-binding-invalid");
  const parent = store.readTask(previous.taskId);
  if (!parent || parent.version !== previous.version || (parent.status !== "accepted" && parent.status !== "cancelled") ||
      parent.worktree !== worktree || `refs/heads/${parent.branch}` !== sourceRef) throw new Error("desktop-retired-task-binding-changed");
  const original = store.sessionBindings(previous.session);
  const attempts = original.bindings.filter(item => item.taskId === previous.taskId && item.worktree === worktree && item.locator !== newLocator)
    .map(item => store.readAttempt(item.attemptId)).filter(item => item !== null)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.attemptId.localeCompare(left.attemptId));
  if (original.truncated || !attempts[0]) throw new Error("desktop-retired-task-binding-changed");
  return { parent, attempt: attempts[0] };
}

/** Check task authority before creating the replacement checkout. */
export function assertRetiredDesktopTask(database: string, worktree: string, sourceRef: string, operation: string, previous: RetiredDesktopTask) {
  if (!statSync(database, { throwIfNoEntry: false })?.isFile()) throw new Error("desktop-retired-task-binding-invalid");
  const store = new Store(database, { readOnly: true });
  try {
    retiredDesktopParent(store, worktree, sourceRef, previous);
    if (store.sessionBindings(`desktop:${operation}`, 1).bindings.length) throw new Error("desktop-reopened-task-binding-changed");
  } finally { store.close(); }
}

/** A new execution task inherits the original constraints while the terminal task and its evidence stay intact. */
export function forkReopenedDesktopTask(context: WorkContext, database: string, sourceRef: string, operation: string,
    previous: RetiredDesktopTask, continuing?: DesktopWorktreeFinish["decision"]): RetiredDesktopTask {
  const expected = continuing ? sourceRef.slice("refs/heads/".length) : `ply/${operation}`;
  if (!uuid.test(operation) || context.branch !== expected || !statSync(database, { throwIfNoEntry: false })?.isFile())
    throw new Error("desktop-retired-task-binding-invalid");
  const session = `desktop:${operation}`;
  const store = new Store(database);
  try {
    return store.atomic(() => {
      const { parent, attempt } = retiredDesktopParent(store, context.worktree, sourceRef, previous, continuing ? undefined : context.locator);
      const workspaceId = store.workspace(context.locator, context.worktree);
      const parentAttempt = continuing ? store.boundAttempt(previous.session, workspaceId) : attempt;
      if (continuing) {
        const event = store.taskRevisionEvent(parent.taskId, parent.version)?.detail as { authorityRef?: string; session?: string } | undefined;
        if (parent.status !== continuing || event?.authorityRef !== `desktop-worktree-finish:${operation}` || event.session !== previous.session ||
            !parentAttempt || parentAttempt.taskId !== parent.taskId || parentAttempt.worktree !== context.worktree)
          throw new Error("desktop-retirement-task-decision-unconfirmed");
        if (store.intents(workspaceId).length || hasUnresolvedWorkspaceActions(store, context.worktree))
          throw new Error("desktop-retirement-task-workspace-busy");
      }
      const existing = store.sessionBindings(session, 1);
      if (existing.truncated) throw new Error("desktop-reopened-task-binding-changed");
      const prior = existing.bindings[0];
      if (prior) {
        const task = store.readTask(prior.taskId);
        const attempt = store.boundAttempt(session, workspaceId);
        if (!task || task.parentTask !== parent.taskId || task.parentVersion !== parent.version || task.version !== 1 || task.status !== "open" ||
            task.worktree !== context.worktree || task.branch !== context.branch || prior.locator !== context.locator ||
            !attempt || attempt.taskId !== task.taskId || attempt.taskVersion !== task.version || attempt.parentAttempt !== parentAttempt?.attemptId)
          throw new Error("desktop-reopened-task-binding-changed");
        return { taskId: task.taskId, session, version: task.version };
      }
      const task = store.forkTask(parent.taskId, { ...context, session });
      store.bind(task.taskId, session, workspaceId, context.worktree, parentAttempt!.attemptId);
      return { taskId: task.taskId, session, version: task.version };
    });
  } finally { store.close(); }
}
