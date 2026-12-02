import { desktopRuntimeResources } from "./desktop-runtime.ts";
/** Trusted desktop workflows reuse the canonical task controller and detached workflow owner. */
import { dirname, join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { digest } from "./core.ts";
import { approvedDesktopAssignment } from "./desktop-task-plan.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { ResourceRegistry } from "./resources.ts";
import { workspaceClaim } from "./workspace-claims.ts";
import { WorkflowStore } from "./workflow-store.ts";
import { validateWorkflowGrantUse } from "./workflow-grant.ts";
import { continueDispatch, UnsentDispatchRefusal } from "./controller-execution.ts";
import { assertWorkflowDispatchClaims, workflowDispatchWorker } from "./workflow-dispatch-adapter.ts";
import { assertCurrentDesktopTarget, prepareDesktopTarget, qualifyDesktopTargets, retainDesktopTargetIntent, type TargetSnapshot } from "./desktop-release-targets.ts";
import { parseRecipe, recipeDigest, type RunBinding } from "./workflow-types.ts";

export interface DesktopWorkflowDispatch {
  run: RunBinding;
  session: string;
  planDigest: string;
  item: string;
  stage: string;
  dispatchLimit: number;
  deadline: number;
}

export async function driveApprovedDesktopWorkflow(enrollment: DesktopEnrollment, input: DesktopWorkflowDispatch,
    approval?: { target: TargetSnapshot; assertLive: (store: Store) => void; beforeSend?: () => void }) {
  const { database, context } = enrollment, workspace = context.worktree;
  if (!enrollment.applicationRegistry ||
      !/^[a-f0-9-]{36}$/u.test(input.run.operationId) || !/^desktop:[a-f0-9-]{36}$/u.test(input.session))
    throw new Error("desktop-workflow-dispatch-invalid");
  const access = (run: Parameters<typeof withCoworkBinding<void>>[3]) =>
    withEnrolledWorkContext(context, database, () => withCoworkBinding(workspace,
      { task_id: input.run.taskId, session: input.session }, false, run));
  access(() => {});
  using closing = new DisposableStack();
  const store = closing.adopt(new Store(database), value => value.close());
  const workflows = closing.adopt(new WorkflowStore(database), value => value.close());
  const resources = closing.adopt(new ResourceRegistry(desktopRuntimeResources()), value => value.close());
  const controller = new DispatchController(store), previous = controller.read(input.run.taskId),
    previousRun = workflows.readByOperation(input.run.operationId);
  const admitted = previous?.dispatch?.id === input.run.operationId;
  // Observation of an existing operation does not re-open mutable input files.
  const recipe = admitted || previousRun ? input.run.recipe : parseRecipe(input.run.recipe);
  const run = { ...input.run, recipe };
  assertWorkflowDispatchClaims(recipe.resources);
  if (recipe.workspace !== workspace || run.recipeDigest !== recipeDigest(recipe) ||
      !run.authorityRef.startsWith("workspace-workflow:"))
    throw new Error("desktop-workflow-dispatch-invalid");
  if (previousRun && digest(previousRun.binding) !== digest(run)) throw new Error("desktop-workflow-run-identity-changed");
  const grantId = run.authorityRef.slice("workspace-workflow:".length);
  const intentId = digest({ kind: "desktop-workflow-dispatch", operation: run.operationId });
  const priorIntent = store.readEvent(intentId), priorTarget = (priorIntent?.detail as { target?: TargetSnapshot } | undefined)?.target;
  const target = priorIntent ? priorTarget : prepareDesktopTarget(enrollment, store, run, input.item, input.planDigest, approval?.target.reuse?.documents);
  if (approval && (!target || digest(target) !== digest(approval.target))) throw new Error("desktop-release-workflow-candidate-changed");
  if (recipe.simulatorTestStage && !target) throw new Error("desktop-release-target-evidence-required");
  if (recipe.releaseArtifact && !target?.targets.some(requirement => requirement.kind === "build-file"))
    throw new Error("desktop-release-artifact-required");
  const intent = { item: input.item, stage: input.stage, operation: run.operationId, planDigest: input.planDigest,
    revision: run.taskVersion, dispatchLimit: input.dispatchLimit, deadline: input.deadline, session: input.session, ...(target ? { target } : {}) };
  const matchesIntent = () => {
    const original = store.readEvent(intentId);
    return original?.taskId === run.taskId && original.kind === "workflow-intent" && digest(original.detail) === digest(intent);
  };
  if (previousRun && !admitted) {
    if (!matchesIntent()) throw new Error("desktop-workflow-dispatch-conflict");
    if (target) qualifyDesktopTargets(enrollment, store, workflows, previousRun, target);
    return { dispatch: null, run: previousRun };
  }
  if (!admitted && store.readEvent(intentId)) {
    if (!matchesIntent()) throw new Error("desktop-workflow-dispatch-conflict");
    throw new Error("desktop-workflow-operation-is-historical");
  }
  const validate = () => {
    access(({ assertPaths }) => assertPaths([workspace, ...recipe.inputs.map(entry => entry.path),
      ...Object.values(recipe.operations).map(entry => entry.cwd)]));
    if (recipeDigest(parseRecipe(recipe)) !== run.recipeDigest) throw new Error("desktop-workflow-recipe-changed");
    const task = store.readTask(run.taskId), grant = workflows.readWorkflowGrant(grantId);
    if (task?.status !== "open" || task.version !== run.taskVersion || task.session !== input.session ||
        !grant || grant.issuedByTaskId !== task.taskId || grant.issuedByTaskVersion !== task.version)
      throw new Error("desktop-workflow-grant-changed");
    if (digest(grant.grant.assignment ?? null) !== digest({ item: input.item, stage: input.stage,
      planDigest: input.planDigest, recipeDigest: run.recipeDigest }))
      throw new Error("desktop-workflow-assignment-unapproved");
    const reference = approvedDesktopAssignment(store, task.taskId, workspace, input);
    if (!recipe.inputs.some(entry => entry.path === reference.path)) throw new Error("desktop-workflow-plan-changed");
    const expires = Date.parse(grant.grant.expiresAt);
    if (!Number.isSafeInteger(input.deadline) || !Number.isFinite(expires) || input.deadline > expires)
      throw new Error("desktop-workflow-deadline-invalid");
    validateWorkflowGrantUse(grant, recipe, input.session);
    if (target) assertCurrentDesktopTarget(workspace, run, target);
    return grant.grantDigest;
  };
  if (!admitted) {
    const evidence = validate();
    workflows.authorizeWorkflow(run);
    store.atomic(() => {
      approval?.assertLive(store);
      controller.initialize(run.taskId, input.dispatchLimit, input.deadline);
      controller.prepare({
        id: run.operationId, taskId: run.taskId, taskVersion: run.taskVersion, planDigest: input.planDigest,
        packetDigest: digest(run), grant: run.authorityRef, resource: workspaceClaim([workspace], "writer", `task:${run.taskId}`),
        routes: [{ id: "approved-native-workflow", model: null, access: "local", session: input.session, evidence,
          available: true, contextLimit: 1, maximumCharge: 0, capabilities: ["execute-approved-workflow"] }],
        order: { tooling: ["approved-native-workflow"] },
        assignment: { id: input.item, workClass: "tooling", authorizedRoutes: ["approved-native-workflow"], permittedAccess: ["local"],
          requiredCapabilities: ["execute-approved-workflow"], authorSessions: [], contextUnits: 0, chargeRemaining: 0, requiresExactModel: false },
      });
      if (target) retainDesktopTargetIntent(store, target, run);
      if (!store.readEvent(intentId)) store.appendEvent(run.taskId, "workflow-intent", intent, intentId);
      else if (!matchesIntent()) throw new Error("desktop-workflow-dispatch-conflict");
    });
  } else if (previous?.deadline !== input.deadline || previous.limit !== input.dispatchLimit ||
      previous.dispatch?.packetDigest !== digest(run) || previous.dispatch.planDigest !== input.planDigest ||
      !matchesIntent())
    throw new Error("desktop-workflow-dispatch-conflict");
  const state = await continueDispatch({ controller, resources, taskId: run.taskId, operationId: run.operationId,
    assertGrant: (_original, phase) => {
      try {
        if (phase === "send") approval?.beforeSend?.();
        validate();
      }
      catch (error) {
        if (!(error instanceof Error)) throw error;
        throw new UnsentDispatchRefusal(error.message);
      }
    }, worker: () => workflowDispatchWorker({ database, workersDirectory: join(dirname(database), "workflow-runs"),
      resourceRegistry: resources.path, binding: run, execution: { absoluteDeadline: input.deadline, outputLimit: 256 * 1024 } }) });
  const observed = workflows.readByOperation(run.operationId);
  if (observed) {
    const status = { operation: intent.operation, item: intent.item, stage: intent.stage, revision: intent.revision,
      planDigest: intent.planDigest, runId: observed.id, state: observed.state, sessionStarted: observed.createdAt,
      sessionEnded: state.dispatch?.state === "settled" ? observed.updatedAt : null, cleanupConfirmed: state.dispatch?.state === "settled" };
    const event = digest({ kind: "workflow-observed", ...status });
    store.atomic(() => {
      if (!store.readEvent(event)) store.appendEvent(run.taskId, "workflow-observed", status, event);
    });
    if (target && state.dispatch?.state === "settled") qualifyDesktopTargets(enrollment, store, workflows, observed, target);
  }
  return { dispatch: state.dispatch, run: observed };
}
