/** The trusted desktop host runs versioned release recipes through the original workflow owner. */
import { Store } from "../../harness/src/store/store.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { authorizeAction, proposeAction } from "../../harness/src/ops/actions.ts";
import { defaultPolicy } from "../../harness/src/ops/authority.ts";
import { digest, object } from "./core.ts";
import { safeSubjectPath, worktreeBytes, resolveChangeScope } from "./change-subject.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { assertManagedCheckout } from "./desktop-managed-checkout.ts";
import { authorizeDesktopWorkflow } from "./desktop-workflow-grant.ts";
import { driveApprovedDesktopWorkflow } from "./desktop-workflow-controller.ts";
import { approvedDesktopPlan, desktopPlanSource, releaseWorkflowChoices } from "./desktop-task-plan.ts";
import { desktopStagedCandidate, desktopStagedGit } from "./desktop-staged-candidate.ts";
import { DesktopReleaseTargetInputsChanged, desktopReleaseWorkflowSettledId as settled, hasDesktopReleaseTargetEvidence,
  prepareDesktopTarget, type TargetSnapshot } from "./desktop-release-targets.ts";
import { OPERATION_CATALOG, resolveWorkflowRecipe } from "./workflow-catalog.ts";
import { recipeDigest, type RunBinding } from "./workflow-types.ts";
import { WorkflowStore } from "./workflow-store.ts";
import { assertWorkflowDispatchClaims } from "./workflow-dispatch-adapter.ts";
import { planBytesDigest } from "./implementation-plan.ts";
import { readSimulatorInventoryTarget, SimulatorTestRejection, type SimulatorTestRejectionReason } from "./simulator-test-evidence.ts";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const identifier = /^[A-Za-z][A-Za-z0-9._-]{0,99}$/u;
const kind = "desktop-release-workflow-approved";
const address = (event: string, operationId: string) => digest({ kind: event, operationId });
export { kind as desktopReleaseWorkflowApproved, settled as desktopReleaseWorkflowSettledId };
const intentId = (operation: string) => digest({ kind: "desktop-workflow-dispatch", operation });
type Scope = { taskId: string; revision: number; session: string };
type Selection = Scope & { operationId: string; item: string; workflow: string; simulator?: string };
type Approval = Selection & { expected: string };
export type DesktopReleaseWorkflowCommand =
  | { action: "preview"; request: Selection }
  | { action: "approve"; request: Approval }
  | { action: "read"; request: Scope }
  | { action: "resume"; request: Scope & { operationId: string } };
type ApprovedRun = { identity: string; request: Approval; run: RunBinding; planDigest: string; tree: string;
  stage: string; deadline: number; dispatchLimit: number; target: TargetSnapshot };
type Settlement = { state: string; reason?: SimulatorTestRejectionReason | DesktopReleaseTargetInputsChanged["reason"] };

function assertSimulatorTarget(recipe: RunBinding["recipe"], simulator: string, expected: { os_version: string; os_build: string }) {
  const stage = recipe.stages.find(row => row.id === recipe.simulatorTestStage);
  if (!stage) throw new Error("desktop-release-workflow-definition-invalid");
  readSimulatorInventoryTarget(simulator, expected, recipe.operations[stage.operation]!.env);
}

function access<T>(enrollment: DesktopEnrollment, request: Scope, write: boolean,
    body: Parameters<typeof withCoworkBinding<T>>[3]): T {
  if (!uuid.test(request.taskId) || !Number.isSafeInteger(request.revision) || request.revision < 1 ||
      !/^desktop:[a-f0-9-]{36}$/u.test(request.session)) throw new Error("desktop-release-workflow-request-invalid");
  return withEnrolledWorkContext(enrollment.context, enrollment.database, () =>
    withCoworkBinding(enrollment.context.worktree,
      { session: request.session, task_id: request.taskId, expected_version: request.revision }, write, body));
}

function capture(enrollment: DesktopEnrollment, request: Selection) {
  if (!uuid.test(request.operationId) || !identifier.test(request.item) || !identifier.test(request.workflow))
    throw new Error("desktop-release-workflow-request-invalid");
  const workspace = enrollment.context.worktree;
  return access(enrollment, request, false, ({ store, taskVersion, assertPaths }) => {
    const task = store.readTask(request.taskId);
    if (task?.version !== request.revision || taskVersion !== request.revision || task.status !== "open")
      throw new Error("desktop-release-workflow-task-changed");
    const managed = assertManagedCheckout(store, enrollment);
    const candidate = desktopStagedCandidate(workspace), plan = approvedDesktopPlan(store, task.taskId);
    const inputs = new Map<string, string>();
    const declaration = desktopPlanSource(workspace, plan, inputs).declaration;
    const batch = declaration.batches.find(row => row.id === plan.batch);
    const choice = batch && releaseWorkflowChoices(batch).find(row => row.item === request.item && row.workflow === request.workflow);
    if (!choice) throw new Error("desktop-release-workflow-not-declared");
    const native = batch?.release_targets?.find(row => row.item === request.item && row.workflow === request.workflow);
    const simulator = request.simulator;
    if (native ? !simulator || !uuid.test(simulator) : simulator !== undefined)
      throw new Error("desktop-release-workflow-simulator-required");
    const path = `config/governance/workflows/${request.workflow}.json`;
    assertPaths([workspace, path, OPERATION_CATALOG]);
    for (const policy of [path, OPERATION_CATALOG]) {
      const gitObject = (revision: string) => desktopStagedGit(workspace, ["rev-parse", "--verify", `${revision}:${policy}`]).trim();
      try {
        if (gitObject(managed.base) !== gitObject(candidate.tree)) throw new Error("Unapproved execution policy");
      } catch (error) { throw new Error("desktop-release-workflow-policy-not-in-base", { cause: error }); }
    }
    const read = (file: string) => {
      if (safeSubjectPath(file) !== file || file === OPERATION_CATALOG) throw new Error("desktop-release-workflow-input-invalid");
      const source = worktreeBytes(workspace, file);
      if (source.type !== "regular") throw new Error("desktop-release-workflow-input-invalid");
      inputs.set(file, planBytesDigest(source.bytes));
      return source.bytes;
    };
    const data = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(read(path))), "release workflow");
    if (Object.keys(data).some(key => !["version", "inputs", "stages", "resources", "deadlineMs", "claims", "simulatorTestStage", "releaseArtifact"].includes(key)) ||
        !Array.isArray(data.inputs) || data.inputs.length > 512 || !Array.isArray(data.resources))
      throw new Error("desktop-release-workflow-definition-invalid");
    for (const file of data.inputs) {
      if (typeof file !== "string") throw new Error("desktop-release-workflow-input-invalid");
      read(file);
    }
    const reuseDocuments = batch?.release_reuse_docs;
    const explicitInputs = new Set([...inputs.keys()].map(file => file.toLowerCase()));
    const independentDocs = reuseDocuments?.every(file => !explicitInputs.has(file.toLowerCase())) ? reuseDocuments : undefined;
    const changes = resolveChangeScope(workspace, { staged: true, baseRef: candidate.head }).records;
    for (const row of changes) if (row.after) read(row.path);
    const resources = data.resources.map(resource => resource === "ios-simulator:$SIMULATOR" ? simulator && `ios-simulator:${simulator}` : resource);
    if (resources.some(resource => typeof resource !== "string" || (resource.startsWith("ios-simulator:") && resource !== `ios-simulator:${simulator}`)))
      throw new Error("desktop-release-workflow-resource-invalid");
    const recipe = resolveWorkflowRecipe({ ...data, workspace, id: choice.workflow, policyRevision: defaultPolicy().revision, resources,
      inputs: [...inputs].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([path, digest]) => ({ path, digest })) }, undefined, simulator ?? null);
    const product = batch?.release_artifacts?.find(row => row.item === request.item && row.workflow === request.workflow);
    if (Boolean(native) !== Boolean(recipe.simulatorTestStage) || Boolean(product) !== Boolean(recipe.releaseArtifact))
      throw new Error("desktop-release-workflow-definition-invalid");
    if (native && !recipe.stages.some(stage => stage.cleanup && recipe.operations[stage.operation]?.effect === "local"))
      throw new Error("desktop-release-workflow-simulator-cleanup-required");
    if (native && simulator) assertSimulatorTarget(recipe, simulator, native);
    assertWorkflowDispatchClaims(recipe.resources);
    assertPaths([...recipe.inputs.map(row => row.path), ...Object.values(recipe.operations).map(row => row.cwd)]);
    const recipeHash = recipeDigest(recipe), run = { taskId: task.taskId, taskVersion: task.version, actionId: "", authorityRef: "",
      operationId: request.operationId, recipe, recipeDigest: recipeHash };
    const target = prepareDesktopTarget(enrollment, store, run, choice.item, plan.definition_digest, independentDocs);
    if (!target || target.tree !== candidate.tree || target.head !== candidate.head) throw new Error("desktop-release-workflow-candidate-changed");
    const view = { operationId: request.operationId, revision: request.revision, candidateTree: candidate.tree, workflow: choice.workflow,
      identity: digest({ task: task.taskId, session: request.session, operation: request.operationId, recipeHash, target }),
      ...(simulator ? { simulator } : {}), changedPaths: changes.map(row => row.path), deadlineMs: recipe.deadlineMs,
      stages: recipe.stages.map(row => ({ id: row.id, argv: recipe.operations[row.operation]!.argv,
        cwd: recipe.operations[row.operation]!.cwd, cleanup: row.cleanup })) };
    return { view, run, target, stage: choice.stage, planDigest: plan.definition_digest, workflowCount: releaseWorkflowChoices(batch!).length,
      independentReview: batch?.independent_review === true };
  });
}

function recordFor(store: Store, scope: Scope, operationId?: string) {
  const original = operationId ? store.readEvent(address(kind, operationId)) : store.latestEvent(scope.taskId, kind);
  if (!original) return null;
  const saved = original.detail as ApprovedRun;
  if (original.taskId !== scope.taskId || original.kind !== kind || saved.request.session !== scope.session ||
      original.eventId !== address(kind, saved.request.operationId)) throw new Error("desktop-release-workflow-approval-conflict");
  return saved;
}

function history(database: string, store: Store, approval: ApprovedRun) {
  const { request, tree } = approval;
  const controller = new DispatchController(store);
  const complete = store.readEvent(settled(request.operationId))?.detail as Settlement | undefined;
  const view = { operationId: request.operationId, revision: request.revision, candidateTree: tree, workflow: request.workflow,
    ...(request.simulator ? { simulator: request.simulator } : {}) };
  const intent = store.readEvent(intentId(request.operationId));
  if (!intent) return { ...view, state: complete?.state ?? "approved", finished: Boolean(complete), stages: [] };
  const dispatch = controller.read(request.taskId)?.dispatch;
  const workflows = new WorkflowStore(database);
  try {
    const run = workflows.readByOperation(request.operationId);
    return { ...view, state: complete?.state ?? run?.state ?? (dispatch?.id === request.operationId ? dispatch.state : "unknown"), finished: Boolean(complete),
      ...(complete?.reason ? { reason: complete.reason } : {}),
      stages: run ? workflows.stages(run.id).map(row => ({ id: row.id, state: row.state })) : [] };
  } finally { workflows.close(); }
}

function approve(enrollment: DesktopEnrollment, request: Approval) {
  if (!uuid.test(request.operationId) || !/^sha256:[a-f0-9]{64}$/u.test(request.expected))
    throw new Error("desktop-release-workflow-request-invalid");
  const identity = digest(request);
  const acceptOriginal = (original: ApprovedRun) => {
    if (original.identity !== identity) throw new Error("desktop-release-workflow-approval-conflict");
    return original;
  };
  const original = access(enrollment, request, false, ({ store }) => recordFor(store, request, request.operationId));
  if (original) return acceptOriginal(original);
  const captured = capture(enrollment, request);
  if (captured.view.identity !== request.expected) throw new Error("desktop-release-workflow-candidate-changed");
  return access(enrollment, request, true, ({ store }) => store.atomic(() => {
    const original = recordFor(store, request, request.operationId);
    if (original) return acceptOriginal(original);
    const latest = recordFor(store, request);
    if (latest && !store.readEvent(settled(latest.request.operationId)))
      throw new Error("desktop-release-workflow-reconcile-first");
    const current = new DispatchController(store).read(request.taskId);
    if (current && (current.control !== "runnable" || current.used >= current.limit ||
        current.dispatch && !["settled", "withdrawn"].includes(current.dispatch.state)))
      throw new Error("desktop-release-workflow-task-busy");
    const deadline = current?.deadline ?? Date.now() + 10 * 60 * 1000;
    if (deadline <= Date.now()) throw new Error("desktop-release-workflow-deadline-expired");
    const policy = defaultPolicy();
    const authority = { operation: "check" as const, destination: null, scope: [captured.run.recipe.workspace],
      policyRevision: policy.revision, targets: captured.run.recipe.inputs.map(row => row.path) };
    const action = authorizeAction(store, proposeAction(store, request.taskId, authority), authority, policy, captured.run.recipe.workspace);
    if (action.status !== "authorized") throw new Error("desktop-release-workflow-not-authorized");
    const saved: ApprovedRun = { identity, request, run: { ...captured.run, actionId: action.actionId }, tree: captured.view.candidateTree,
      target: captured.target,
      planDigest: captured.planDigest, stage: captured.stage, deadline,
      dispatchLimit: current?.limit ?? 3 + Number(captured.independentReview) + captured.workflowCount };
    store.appendEvent(request.taskId, kind, saved, address(kind, request.operationId));
    return saved;
  }));
}

async function drive(enrollment: DesktopEnrollment, approval: ApprovedRun) {
  const { request, planDigest, stage, deadline, dispatchLimit, target, run } = approval;
  const intent = access(enrollment, request, false, ({ store }) => {
    const original = store.readEvent(intentId(request.operationId));
    if (!original && recordFor(store, request)?.request.operationId !== request.operationId)
      throw new Error("desktop-release-workflow-approval-superseded");
    return original;
  });
  const grantId = digest({ workspace: run.recipe.workspace, enrollmentId: request.operationId });
  if (!intent) {
    if (deadline <= Date.now()) throw new Error("desktop-release-workflow-deadline-expired");
    if (capture(enrollment, request).view.identity !== request.expected)
      throw new Error("desktop-release-workflow-candidate-changed");
    const grant = authorizeDesktopWorkflow(enrollment, {
      taskId: request.taskId, expectedRevision: request.revision, session: request.session,
      enrollmentId: request.operationId, expiresAt: new Date(deadline + 60000).toISOString(),
      planDigest, assignment: { item: request.item, stage }, recipe: run.recipe,
    });
    if (grant.id !== grantId) throw new Error("desktop-release-workflow-grant-changed");
  }
  const device = target.targets.find(row => row.kind === "ios-simulator-xctest"), simulator = request.simulator;
  return await driveApprovedDesktopWorkflow(enrollment, {
    run: { ...run, authorityRef: `workspace-workflow:${grantId}` }, session: request.session, planDigest, item: request.item,
    stage, deadline, dispatchLimit,
  }, { target, assertLive(store) {
    if (store.readEvent(settled(request.operationId)) || recordFor(store, request)?.request.operationId !== request.operationId)
      throw new Error("desktop-release-workflow-approval-superseded");
  }, ...(device && simulator ? { beforeSend: () => assertSimulatorTarget(run.recipe, simulator, device) } : {}) });
}

export async function desktopReleaseWorkflowCommand(enrollment: DesktopEnrollment, command: DesktopReleaseWorkflowCommand) {
  const { request } = command;
  if (command.action === "preview") return capture(enrollment, command.request).view;
  if (command.action === "resume" && !uuid.test(command.request.operationId))
    throw new Error("desktop-release-workflow-request-invalid");
  const approved = command.action === "approve" ? approve(enrollment, command.request) :
    access(enrollment, request, false, ({ store }) => recordFor(store, request,
      command.action === "resume" ? command.request.operationId : undefined));
  if (!approved && command.action === "resume") throw new Error("desktop-release-workflow-operation-unavailable");
  if (!approved) return null;
  const observe = () => access(enrollment, request, false, ({ store }) => history(enrollment.database, store, approved));
  const before = observe();
  if (command.action === "read" || before.finished) return before;
  using held = new DisposableStack();
  const store = held.adopt(new Store(enrollment.database), value => value.close());
  const complete = (settlement: Settlement, beforeIntent = false) => store.atomic(() => {
    if (beforeIntent && store.readEvent(intentId(approved.request.operationId))) return false;
    const key = settled(approved.request.operationId);
    if (store.readEvent(key)) return true;
    if (settlement.reason && hasDesktopReleaseTargetEvidence(store, approved.target, approved.request.operationId)) return false;
    store.appendEvent(request.taskId, "desktop-release-workflow-settled", settlement, key);
    return true;
  });
  let result;
  try { result = await drive(enrollment, approved); }
  catch (error) {
    if ((error instanceof SimulatorTestRejection || error instanceof DesktopReleaseTargetInputsChanged) &&
        new DispatchController(store).settledOperation(request.taskId, approved.request.operationId)?.cleanupReceipt &&
        complete({ state: "blocked", reason: error.reason })) {
      return observe();
    }
    // The controller commits its intent before any send. Retiring this reserve and checking that
    // intent are one transaction, shared with the pre-dispatch approval fence.
    if (complete({ state: "not-started" }, true)) {
      const workflows = held.adopt(new WorkflowStore(enrollment.database), value => value.close());
      const grant = digest({ workspace: approved.run.recipe.workspace, enrollmentId: approved.request.operationId });
      if (workflows.readWorkflowGrant(grant)) workflows.revokeWorkflowGrant(grant, settled(approved.request.operationId));
    }
    throw error;
  }
  if (result.dispatch?.state === "settled" || result.dispatch?.state === "withdrawn" ||
      new DispatchController(store).settledOperation(request.taskId, approved.request.operationId)) {
    const state = result.run?.state ?? "not-started";
    const task = store.readTask(request.taskId);
    if (state === "succeeded" && (task?.status !== "open" || task.version !== approved.target.revision) &&
        !hasDesktopReleaseTargetEvidence(store, approved.target, approved.request.operationId))
      complete({ state: "blocked", reason: "release-target-inputs-changed" });
    else complete({ state });
  }
  return observe();
}
