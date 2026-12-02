/** Approved application task controls share the canonical controller and its operation revisions. */
import { Store } from "../../harness/src/store/store.ts";
import { withEnrolledWorkContext, type WorkContext } from "../../harness/src/store/location.ts";
import { DispatchController, type ControlState } from "../../harness/src/controller/dispatch.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { object } from "./core.ts";

export const desktopTaskControlOperation = "task.control.apply";
export class DesktopControlRefusal extends Error {}

function summary(current: { revision: number; state: ControlState }) {
  const { state } = current;
  return { controlRevision: current.revision, state: state.control, used: state.used, limit: state.limit,
    active: state.dispatch && !["withdrawn", "settled"].includes(state.dispatch.state) ? state.dispatch.state : null };
}

export function desktopTaskControlStatus(store: Store, taskId: string) {
  const snapshot = new DispatchController(store).controlSnapshot(taskId);
  return snapshot ? summary(snapshot) : null;
}

export function desktopTaskControl(context: WorkContext, database: string, input: Record<string, unknown>,
    requestId: string) {
  const params = object(input.params), { command, controlRevision, session } = params;
  const taskId = input.taskId, revision = input.expectedRevision;
  if (Object.keys(params).some(key => !["command", "controlRevision", "session"].includes(key)) ||
      typeof taskId !== "string" || !taskId || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1 ||
      typeof session !== "string" || !/^desktop:[a-f0-9-]{36}$/u.test(session) ||
      typeof controlRevision !== "number" || !Number.isSafeInteger(controlRevision) || controlRevision < 0 ||
      (command !== "pause" && command !== "resume" && command !== "stop"))
    throw new DesktopControlRefusal("desktop-control-request-invalid");
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(context.worktree,
    { task_id: taskId, session }, false, () => {
      const store = new Store(database);
      try {
        const controller = new DispatchController(store);
        const applied = controller.applyControl({ taskId, taskVersion: revision, expectedControlRevision: controlRevision,
          commandId: requestId, command, authority: session }, () => {
          const workspaceId = store.workspaceId(context.locator);
          if (!workspaceId || store.boundAttempt(session, workspaceId)?.taskVersion !== revision)
            throw new DesktopControlRefusal("desktop-control-task-changed");
        });
        return summary(applied);
      } catch (error) {
        if (error instanceof Error && [
          "controller-command-id-conflict", "controller-command-task-changed", "controller-command-intent-changed",
          "controller-command-invalid", "controller-stopped",
        ].includes(error.message)) throw new DesktopControlRefusal(error.message);
        throw error;
      } finally { store.close(); }
    }));
}
