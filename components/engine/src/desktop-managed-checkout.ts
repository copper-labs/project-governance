/** App-owned checkout identity survives restart and is checked before a generated edit can write. */
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { digest } from "./core.ts";
import { Store } from "../../harness/src/store/store.ts";

const kind = "desktop-managed-checkout";

function identity(enrollment: DesktopEnrollment) {
  return { project: enrollment.projectId, worktreeId: enrollment.worktreeId,
    filesystem: enrollment.filesystemIdentity, branch: enrollment.context.branch };
}

export function recordManagedCheckout(enrollment: DesktopEnrollment, operation: string, base: string) {
  if (!enrollment.applicationRegistry || !enrollment.linked || enrollment.context.branch !== `ply/${operation}`)
    throw new Error("desktop-managed-checkout-identity");
  const scope = identity(enrollment), id = digest({ kind, scope });
  const detail = { ...scope, operation, base };
  const store = new Store(enrollment.database);
  try {
    store.atomic(() => {
      const prior = store.readEvent(id);
      if (prior && (prior.kind !== kind || digest(prior.detail) !== digest(detail)))
        throw new Error("desktop-managed-checkout-conflict");
      if (!prior) store.appendEvent(`worktree:${enrollment.worktreeId}`, kind, detail, id);
    });
  } finally { store.close(); }
}

export function assertManagedCheckout(store: Store, enrollment: DesktopEnrollment) {
  const scope = identity(enrollment), event = store.readEvent(digest({ kind, scope }));
  if (!enrollment.applicationRegistry || !enrollment.linked || !event || event.kind !== kind ||
      event.taskId !== `worktree:${enrollment.worktreeId}`)
    throw new Error("desktop-managed-checkout-required");
  const original = event.detail as typeof scope & { operation: string; base: string };
  if (original.project !== scope.project || original.worktreeId !== scope.worktreeId ||
      original.filesystem !== scope.filesystem || original.branch !== scope.branch)
    throw new Error("desktop-managed-checkout-changed");
  return original;
}
