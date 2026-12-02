/** Operator decisions revise the task in commit order and keep prior criteria available as history. */
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { Store } from "../../harness/src/store/store.ts";
import type { WorkContext } from "../../harness/src/store/location.ts";
import { digest, object, text } from "./core.ts";
import { closeDesktopFollowup, reopenDesktopFollowup } from "./desktop-task-followup.ts";

export const desktopTaskAmendOperation = "task.amend";
export class DesktopAmendmentRefusal extends Error {}
const desktopSession = /^desktop:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

type Amendment =
  | { kind: "add"; text: string }
  | { kind: "replace"; criterion: number; text: string }
  | { kind: "remove"; criterion: number }
  | { kind: "undo"; amendment: string };

function amend(raw: unknown): Amendment {
  const input = object(raw), kind = input.kind;
  if (kind === "undo" && Object.keys(input).length === 2 && typeof input.amendment === "string" &&
      /^sha256:[a-f0-9]{64}$/u.test(input.amendment)) return { kind, amendment: input.amendment };
  if ((kind === "replace" || kind === "remove") && typeof input.criterion === "number" &&
      Number.isSafeInteger(input.criterion) && input.criterion >= 0) {
    if (kind === "remove" && Object.keys(input).length === 2) return { kind, criterion: input.criterion };
    if (kind === "replace" && Object.keys(input).length === 3)
      return { kind, criterion: input.criterion, text: text(input.text, "criterion", 4000) };
  }
  if (kind === "add" && Object.keys(input).length === 2) return { kind, text: text(input.text, "criterion", 4000) };
  throw new DesktopAmendmentRefusal("desktop-amendment-invalid");
}

export function amendDesktopTask(context: WorkContext, database: string, input: Record<string, unknown>, requestId: string) {
  const params = object(input.params), { session, followup } = params, { taskId, expectedRevision } = input;
  if (Object.keys(params).some(field => !["session", "change", "followup"].includes(field)) ||
      (followup !== undefined && (typeof followup !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(followup))) ||
      typeof taskId !== "string" || !taskId || typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 1 || typeof session !== "string" || !desktopSession.test(session))
    throw new DesktopAmendmentRefusal("desktop-amendment-invalid");
  let change: Amendment;
  try { change = amend(params.change); }
  catch { throw new DesktopAmendmentRefusal("desktop-amendment-invalid"); }
  if (followup !== undefined && change.kind === "undo")
    throw new DesktopAmendmentRefusal("desktop-amendment-invalid");
  const id = digest({ kind: "desktop-task-amendment", requestId }), identity = digest(input);
  const store = new Store(database);
  try {
    return store.atomic(() => {
      const previous = store.readEvent(id);
      if (previous) {
        const result = previous.detail as { identity: string; revision: number; criterion: number | null };
        if (previous.taskId !== taskId || previous.kind !== "task-amended" || result.identity !== identity)
          throw new DesktopAmendmentRefusal("desktop-request-id-conflict");
        const historical = store.readTask(taskId, result.revision);
        if (historical?.worktree !== context.worktree || historical.session !== session)
          throw new DesktopAmendmentRefusal("desktop-task-binding-changed");
        return { id, revision: result.revision, criterion: result.criterion };
      }
      const current = store.readTask(taskId), workspace = store.workspaceId(context.locator);
      const bound = workspace && store.boundAttempt(session, workspace);
      if (!current || !workspace || !bound || bound.taskId !== taskId ||
          bound.worktree !== context.worktree || current.worktree !== context.worktree)
        throw new DesktopAmendmentRefusal("desktop-task-binding-changed");
      if (current.status !== "open" || current.version !== expectedRevision || bound.taskVersion !== expectedRevision)
        throw new DesktopAmendmentRefusal("desktop-task-revision-changed");
      const activeCriteria = current.items.filter(item => item.kind === "acceptance" && !item.revoked);
      let oldText: string | undefined, newText: string | undefined, target: number | undefined, reopen: string | undefined;
      if (change.kind === "undo") {
        const original = store.latestEvent(taskId, "task-amended");
        const detail = original?.detail as { revision: number; criterion: number | null; oldText?: string; kind: string; followup?: string } | undefined;
        if (original?.eventId !== change.amendment || detail?.revision !== current.version || detail.kind === "undo")
          throw new DesktopAmendmentRefusal("desktop-amendment-target-changed");
        newText = detail.oldText;
        target = detail.criterion ?? undefined;
        reopen = detail.followup;
        if (newText === undefined && target === undefined) throw new DesktopAmendmentRefusal("desktop-amendment-target-changed");
      } else {
        newText = "text" in change ? change.text : undefined;
        target = "criterion" in change ? change.criterion : undefined;
      }
      const priorCriterion = target === undefined ? undefined : activeCriteria.find(item => item.seq === target);
      if (target !== undefined && !priorCriterion) throw new DesktopAmendmentRefusal("desktop-amendment-target-changed");
      oldText = priorCriterion?.body;
      if (newText !== undefined && (newText === oldText || activeCriteria.some(item => item.seq !== target && item.body === newText)))
        throw new DesktopAmendmentRefusal("desktop-amendment-duplicate");
      if (followup !== undefined) closeDesktopFollowup(store, taskId, followup);
      if (reopen !== undefined) reopenDesktopFollowup(store, taskId, reopen);
      const controller = new DispatchController(store);
      if (controller.read(taskId)?.control === "runnable") controller.setControl(taskId, "pause");
      const next = store.reviseTask(taskId, newText === undefined ? [] : [{ kind: "acceptance", provenance: "operator", body: newText }],
        { expectedVersion: expectedRevision, revoke: target === undefined ? [] : [target], session, authorityRef: `desktop-amendment:${id}` });
      store.bind(taskId, session, workspace, context.worktree);
      const criterion = newText === undefined ? null : next.items.at(-1)!.seq;
      store.appendEvent(taskId, "task-amended", { identity, revision: next.version, criterion, kind: change.kind,
        ...(oldText === undefined ? {} : { oldText }), ...(followup === undefined ? {} : { followup }),
        ...(reopen === undefined ? {} : { reopenedFollowup: reopen }) }, id);
      return { id, revision: next.version, criterion };
    });
  } finally { store.close(); }
}
