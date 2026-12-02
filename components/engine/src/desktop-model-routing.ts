/** Operator preferences are recorded independently of the current dispatch and its allowance. */
import type { Store } from "../../harness/src/store/store.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { digest, object } from "./core.ts";

export const desktopRoutingOperations = ["task.routing.read", "task.routing.set"] as const;
export class DesktopRoutingRefusal extends Error {}
type Mode = "auto" | "pin-next" | "pin-task";
type Choice = { mode: Mode; modelDigest: string | null; revision: number };
const kind = "desktop-routing-choice";
const sha = /^sha256:[a-f0-9]{64}$/u;

export function desktopRoutingChoice(store: Store, taskId: string): Choice {
  const row = store.latestEvent(taskId, kind);
  return (row?.detail as { choice: Choice } | undefined)?.choice ?? { mode: "auto", modelDigest: null, revision: 0 };
}

export function consumeDesktopNextPin(store: Store, taskId: string, choice: Choice, operation: string) {
  if (choice.mode !== "pin-next") return;
  const consumed = { choice: { mode: "auto", modelDigest: null, revision: choice.revision + 1 }, operation };
  store.appendEvent(taskId, kind, consumed, digest({ kind, operation }));
}

export function desktopRoutingCommand(enrollment: DesktopEnrollment, operation: string, input: Record<string, unknown>, requestId: string) {
  const { session, mode, modelDigest, routingRevision, ...extra } = object(input.params);
  const { taskId, expectedRevision } = input;
  const read = operation === "task.routing.read";
  if (!enrollment.applicationRegistry || typeof taskId !== "string" || !taskId || typeof session !== "string" ||
      !/^desktop:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(session) || Object.keys(extra).length)
    throw new DesktopRoutingRefusal("desktop-routing-request-invalid");
  if (read ? [mode, modelDigest, routingRevision, expectedRevision].some(value => value !== undefined) :
      !Number.isSafeInteger(routingRevision) || Number(routingRevision) < 0 || !Number.isSafeInteger(expectedRevision) ||
      Number(expectedRevision) < 1 || (mode !== "auto" && mode !== "pin-next" && mode !== "pin-task") ||
      (mode === "auto" ? modelDigest !== null : typeof modelDigest !== "string" || !sha.test(modelDigest)))
    throw new DesktopRoutingRefusal("desktop-routing-request-invalid");
  const { context, database } = enrollment;
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(context.worktree, {
    task_id: taskId, session, ...(read ? {} : { expected_version: Number(expectedRevision) }),
  }, !read, ({ store }) => {
    if (read) return desktopRoutingChoice(store, taskId);
    const id = digest({ kind, requestId }), identity = digest(input);
    return store.atomic(() => {
      const original = store.readEvent(id);
      if (original) {
        const detail = original.detail as { choice: Choice; identity?: string };
        if (original.kind !== kind || original.taskId !== taskId || detail.identity !== identity)
          throw new DesktopRoutingRefusal("desktop-request-id-conflict");
        return detail.choice;
      }
      const task = store.readTask(taskId), previous = desktopRoutingChoice(store, taskId);
      if (task?.status !== "open" || task.version !== expectedRevision)
        throw new DesktopRoutingRefusal("desktop-task-revision-changed");
      if (previous.revision !== routingRevision) throw new DesktopRoutingRefusal("desktop-routing-choice-changed");
      const choice = { mode: mode as Mode, modelDigest: modelDigest as string | null, revision: previous.revision + 1 };
      store.appendEvent(taskId, kind, { choice, identity }, id);
      return choice;
    });
  }));
}
