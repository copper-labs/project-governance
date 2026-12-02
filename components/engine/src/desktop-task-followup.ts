/** Raw operator follow-ups stay in the local task ledger until the operator resolves their meaning. */
import { Store } from "../../harness/src/store/store.ts";
import { digest, object, text } from "./core.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";

export const desktopFollowupOperations = ["task.followup.capture", "task.followup.read", "task.followup.dismiss"] as const;
export class DesktopFollowupRefusal extends Error {}
const captureKind = "task-followup-captured", inboxKind = "task-followup-inbox", closeKind = "task-followup-closed";
const sha = /^sha256:[a-f0-9]{64}$/u;
const capacity = 16;
type Draft = { id: string; revision: number; text: string; attachmentReceipt?: string };

function inbox(store: Store, taskId: string): string[] {
  const row = store.latestEvent(taskId, inboxKind);
  if (!row) return [];
  const ids = (row.detail as { ids?: unknown })?.ids;
  if (!Array.isArray(ids) || ids.length > capacity || ids.some(value => typeof value !== "string" || !sha.test(value)) ||
      new Set(ids).size !== ids.length) throw new DesktopFollowupRefusal("desktop-followup-inbox-unavailable");
  return ids;
}

function originalDraft(store: Store, taskId: string, id: string) {
  const row = store.readEvent(id), saved = row?.detail as { draft?: Draft } | undefined;
  if (row?.kind !== captureKind || row.taskId !== taskId || saved?.draft?.id !== id)
    throw new DesktopFollowupRefusal("desktop-followup-unavailable");
  return saved.draft;
}

export function closeDesktopFollowup(store: Store, taskId: string, id: string) {
  const pending = inbox(store, taskId);
  if (!pending.includes(id)) throw new DesktopFollowupRefusal("desktop-followup-already-resolved");
  originalDraft(store, taskId, id);
  store.appendEvent(taskId, inboxKind, { ids: pending.filter(value => value !== id) });
}

export function reopenDesktopFollowup(store: Store, taskId: string, id: string) {
  const pending = inbox(store, taskId);
  originalDraft(store, taskId, id);
  if (pending.includes(id) || pending.length === capacity) throw new DesktopFollowupRefusal("desktop-followup-inbox-full");
  const ids = [...pending, id].sort((left, right) => store.readEvent(left)!.seq - store.readEvent(right)!.seq);
  store.appendEvent(taskId, inboxKind, { ids });
}

export function desktopFollowupCommand(enrollment: DesktopEnrollment, operation: string, input: Record<string, unknown>,
    requestId: string): Draft | { id: string } | { drafts: Draft[] } {
  const { session, ...fields } = object(input.params), { taskId, expectedRevision } = input;
  const { attachmentReceipt } = fields;
  const read = operation === "task.followup.read", capture = operation === "task.followup.capture";
  if (!enrollment.applicationRegistry || !desktopFollowupOperations.some(allowed => allowed === operation) ||
      typeof requestId !== "string" || !requestId.trim() || requestId.length > 160 ||
      typeof session !== "string" || !/^desktop:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(session) ||
      typeof taskId !== "string" || !taskId || (read ? expectedRevision !== undefined || Object.keys(fields).length > 0 :
        !Number.isSafeInteger(expectedRevision) || Number(expectedRevision) < 1 ||
        (capture ? typeof fields.text !== "string" || Object.keys(fields).some(key => key !== "text" && key !== "attachmentReceipt") ||
          (attachmentReceipt !== undefined && (typeof attachmentReceipt !== "string" || !sha.test(attachmentReceipt))) :
          Object.keys(fields).length !== 1 || typeof fields.id !== "string" || !sha.test(fields.id))))
    throw new DesktopFollowupRefusal("desktop-followup-invalid");
  const { context, database } = enrollment;
  const store = new Store(database, { readOnly: read });
  try {
    const boundTask = () => {
      const workspace = store.workspaceId(context.locator), task = store.readTask(taskId);
      const attempt = workspace && store.boundAttempt(session, workspace);
      if (!task || !attempt || attempt.taskId !== taskId || attempt.worktree !== context.worktree || task.worktree !== context.worktree)
        throw new DesktopFollowupRefusal("desktop-task-binding-changed");
      return { task, version: attempt.taskVersion };
    };
    if (read) {
      boundTask();
      return { drafts: inbox(store, taskId).map(id => originalDraft(store, taskId, id)) };
    }
    return store.atomic(() => {
      const kind = capture ? captureKind : closeKind, id = digest({ kind, requestId }), identity = digest(input);
      const old = store.readEvent(id);
      if (old) {
        const saved = old.detail as { identity: string; draft?: Draft };
        if (old.taskId !== taskId || old.kind !== kind || saved.identity !== identity)
          throw new DesktopFollowupRefusal("desktop-request-id-conflict");
        const historical = store.readTask(taskId, Number(expectedRevision));
        if (historical?.worktree !== context.worktree || historical.session !== session)
          throw new DesktopFollowupRefusal("desktop-task-binding-changed");
        return capture ? saved.draft! : { id: String(fields.id) };
      }
      const { task, version } = boundTask();
      if ((capture && task.status !== "open") || task.version !== expectedRevision || version !== task.version)
        throw new DesktopFollowupRefusal("desktop-task-revision-changed");
      if (!capture) {
        const target = String(fields.id);
        closeDesktopFollowup(store, taskId, target);
        store.appendEvent(taskId, kind, { identity, target, resolution: "dismissed" }, id);
        return { id: target };
      }
      const pending = inbox(store, taskId);
      if (pending.length === capacity) throw new DesktopFollowupRefusal("desktop-followup-inbox-full");
      let body: string;
      try { body = text(fields.text, "local follow-up", 4000); }
      catch { throw new DesktopFollowupRefusal("desktop-followup-invalid"); }
      const draft = { id, revision: task.version, text: body, ...(typeof attachmentReceipt === "string" ? { attachmentReceipt } : {}) };
      store.appendEvent(taskId, kind, { identity, draft }, id);
      store.appendEvent(taskId, inboxKind, { ids: [...pending, id] });
      return draft;
    });
  } finally { store.close(); }
}
