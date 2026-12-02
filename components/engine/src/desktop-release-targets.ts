/** Bind a plan's device requirements to the original workflow and the staged release tree. */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import type { Store } from "../../harness/src/store/store.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { assertManagedCheckout } from "./desktop-managed-checkout.ts";
import { approvedDesktopPlan, desktopPlanSource } from "./desktop-task-plan.ts";
import { activeDesktopRuntime } from "./desktop-runtime.ts";
import { desktopStagedCandidate, desktopStagedGit, type StagedCandidate } from "./desktop-staged-candidate.ts";
import { readSubjectSource, resolveChangeScope } from "./change-subject.ts";
import { commandEnvironment } from "./process-owner.ts";
import { digest } from "./core.ts";
import type { ReleaseArtifactRequirement, ReleaseTarget } from "./implementation-plan.ts";
import type { RunBinding } from "./workflow-types.ts";
import type { WorkflowRun, WorkflowStore } from "./workflow-store.ts";
import { readSimulatorTestObservation } from "./simulator-test-evidence.ts";
import { readReleaseArtifact, type ReleaseArtifactFile } from "./release-artifact-file.ts";

const missing = "desktop-release-target-evidence-required";
const missingArtifact = "desktop-release-artifact-required";
const changed = "desktop-release-target-candidate-changed";
export class DesktopReleaseTargetInputsChanged extends Error {
  readonly reason = "release-target-inputs-changed" as const;
  constructor() { super(changed); }
}
const intentKind = "release-target-intent", evidenceKind = "release-target-evidence";
type Tree = StagedCandidate;
type ReleaseRequirement = ReleaseTarget | ReleaseArtifactRequirement;
export type TargetSnapshot = Tree & {
  project: string; worktree: string; plan: string; revision: number; runtime: string; targets: ReleaseRequirement[];
  toolchain?: string; reuse?: { documents: string[]; inputs: string };
};
export type ReleaseTargetReuse = { requirement: string; runId: string; originalTree: string };
type TargetIntent = Omit<TargetSnapshot, "targets" | "revision"> & { revision: string; requirement: string; operation: string; recipe: string };
const address = (kind: string, operation: string, requirement: string) => digest({ kind, operation, requirement });
export const desktopReleaseWorkflowSettledId = (operationId: string) => digest({ kind: "desktop-release-workflow-settled", operationId });

export function hasDesktopReleaseTargetEvidence(store: Store, snapshot: TargetSnapshot, operationId: string) {
  return snapshot.targets.some(target => store.readEvent(address(evidenceKind, operationId, target.id)));
}

function qualificationBlocked(store: Store, operationId: string) {
  return (store.readEvent(desktopReleaseWorkflowSettledId(operationId))?.detail as { state?: string } | undefined)?.state === "blocked";
}

function targetIntent(snapshot: TargetSnapshot, run: RunBinding, requirement: string): TargetIntent {
  const { targets: _targets, ...identity } = snapshot;
  return { ...identity, revision: String(identity.revision), requirement, operation: run.operationId, recipe: run.recipeDigest };
}

function captureTree(workspace: string): Tree {
  try { return desktopStagedCandidate(workspace); }
  catch (error) { throw new Error(changed, { cause: error }); }
}

/** Compare immutable Git objects, dropping only content edits to explicitly independent documents. */
export function desktopReleaseInputIdentity(workspace: string, tree: Tree, documents: readonly string[]) {
  const ignored = new Set(documents);
  const changes = desktopStagedGit(workspace, ["-c", "core.quotePath=true", "diff-tree", "-r", "--raw", "--no-commit-id",
    "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv", tree.head, tree.tree, "--"]).split("\n");
  return digest(changes.filter(line => {
    const [entry, path] = line.split("\t");
    return path === undefined || !ignored.has(path) || !/^:100644 100644 [a-f0-9]+ [a-f0-9]+ M$/u.test(entry!);
  }));
}

function xcodeToolchain(run: RunBinding) {
  const recipe = run.recipe, stage = recipe.stages.find(row => row.id === recipe.simulatorTestStage);
  if (!stage) throw new Error(missing);
  return digest(execFileSync("/usr/bin/xcodebuild", ["-version"], {
    cwd: recipe.workspace, env: commandEnvironment(recipe.operations[stage.operation]!.env),
    encoding: "utf8", timeout: 8000, maxBuffer: 16384,
  }).trim());
}

export function prepareDesktopTarget(enrollment: DesktopEnrollment, store: Store, run: RunBinding, item: string, plan: string,
    reuseDocuments?: string[]): TargetSnapshot | undefined {
  const workspace = enrollment.context.worktree, reference = approvedDesktopPlan(store, run.taskId);
  if (reference.definition_digest !== plan) throw new Error(changed);
  const batch = desktopPlanSource(workspace, reference).declaration.batches.find(row => row.id === reference.batch);
  const matching = (target: ReleaseRequirement) => target.item === item && target.workflow === run.recipe.id;
  const devices = (batch?.release_targets ?? []).filter(matching), artifacts = (batch?.release_artifacts ?? []).filter(matching);
  const targets = [...devices, ...artifacts];
  if (!targets.length) return undefined;
  if (devices.some(target => target.stage !== run.recipe.simulatorTestStage)) throw new Error(missing);
  if (artifacts.some(target => target.stage !== run.recipe.releaseArtifact?.stage || target.name !== run.recipe.releaseArtifact?.name))
    throw new Error(missingArtifact);
  assertManagedCheckout(store, enrollment);
  const runtime = activeDesktopRuntime(workspace);
  if (!runtime) throw new Error(missing);
  const candidate = captureTree(workspace);
  if (reuseDocuments && digest(reuseDocuments) !== digest(batch?.release_reuse_docs ?? [])) throw new Error(changed);
  const guards = new Map(run.recipe.inputs.map(entry => [entry.path, entry.digest]));
  for (const row of resolveChangeScope(workspace, { staged: true, baseRef: candidate.head }).records) {
    if (row.after && (row.after.file_type !== "regular" || guards.get(row.path) !==
        `sha256:${createHash("sha256").update(readSubjectSource(workspace, row.after)).digest("hex")}`))
      throw new Error("desktop-release-target-inputs-incomplete");
  }
  return { ...candidate, project: enrollment.projectId, worktree: enrollment.worktreeId, plan,
    revision: run.taskVersion, runtime: runtime.lockDigest, targets, ...(devices.length ? { toolchain: xcodeToolchain(run) } : {}),
    ...(reuseDocuments?.length ? { reuse: { documents: reuseDocuments,
      inputs: desktopReleaseInputIdentity(workspace, candidate, reuseDocuments) } } : {}) };
}

export function assertCurrentDesktopTarget(workspace: string, run: RunBinding, snapshot: TargetSnapshot) {
  const current = captureTree(workspace);
  if (current.head !== snapshot.head || current.tree !== snapshot.tree ||
      activeDesktopRuntime(workspace)?.lockDigest !== snapshot.runtime || (snapshot.toolchain !== undefined && xcodeToolchain(run) !== snapshot.toolchain))
    throw new DesktopReleaseTargetInputsChanged();
}

export function retainDesktopTargetIntent(store: Store, snapshot: TargetSnapshot, run: RunBinding) {
  for (const target of snapshot.targets) {
    const key = address(intentKind, run.operationId, target.id);
    const intent = targetIntent(snapshot, run, target.id);
    const previous = store.readEvent(key);
    if (previous && (previous.taskId !== run.taskId || previous.kind !== intentKind || digest(previous.detail) !== digest(intent)))
      throw new Error(changed);
    if (!previous) store.appendEvent(run.taskId, intentKind, intent, key);
  }
}

function observeTarget(database: string, store: Store, workflows: WorkflowStore, run: WorkflowRun, target: ReleaseRequirement) {
  const { binding } = run, recipe = binding.recipe;
  const operation = new DispatchController(store).settledOperation(binding.taskId, binding.operationId);
  const stages = workflows.stages(run.id), stage = stages.find(row => row.id === target.stage);
  if (run.state !== "succeeded" || recipe.id !== target.workflow ||
      stage?.result?.state !== "succeeded" || stage.result.cleanup !== "confirmed" ||
      stage.result.exitCode !== 0 || stage.result.inputValidity !== "valid" || !operation?.cleanupReceipt || operation.notStarted ||
      operation.assignmentId !== target.item || operation.handle !== run.id ||
      operation.packetDigest !== digest(binding) || operation.receipt !== digest({ run, stages }))
    throw new Error(missing);
  const index = recipe.stages.findIndex(row => row.id === target.stage);
  const directory = join(dirname(database), "workflow-runs", run.id, "commands", `${run.id}-${index}-artifacts`);
  const original = { run: run.id, receipt: operation.receipt, cleanup: operation.cleanupReceipt };
  if (target.kind === "build-file") {
    if (recipe.releaseArtifact?.stage !== target.stage || recipe.releaseArtifact.name !== target.name || !stage.result.releaseArtifact)
      throw new Error(missingArtifact);
    const path = join(directory, target.name);
    const artifact = readReleaseArtifact(path, target.name, { startedAt: stage.result.startedAt,
      endedAt: stage.result.endedAt, deadline: Date.now() + 15000 });
    if (digest(artifact) !== digest(stage.result.releaseArtifact)) throw new Error(missingArtifact);
    return { proof: { ...original, artifact }, file: { artifact, path } };
  }
  const simulators = recipe.resources.filter(resource => resource.toLowerCase().startsWith("ios-simulator:"));
  const device = simulators.length === 1 ? simulators[0]!.slice(14) : undefined;
  if (!device || recipe.simulatorTestStage !== target.stage) throw new Error(missing);
  const tool = recipe.operations[recipe.stages[index]!.operation]!;
  const bundle = join(directory, "result.xcresult"), stat = lstatSync(bundle);
  if (!stat.isDirectory() || realpathSync(bundle) !== bundle ||
      stat.birthtimeMs < Date.parse(stage.result.startedAt) - 1000 ||
      stat.birthtimeMs > Date.parse(stage.result.endedAt) + 1000) throw new Error(missing);
  const { bundleDigest, ...observed } = readSimulatorTestObservation(directory, bundle,
    { device, osVersion: target.os_version, osBuild: target.os_build, testId: target.test }, tool.env);
  return { proof: { ...original, bundleDigest, observed } };
}

export function qualifyDesktopTargets(enrollment: DesktopEnrollment, store: Store, workflows: WorkflowStore,
    run: WorkflowRun, snapshot: TargetSnapshot) {
  const { operationId, taskId } = run.binding;
  const targets = snapshot.targets.filter(target => !store.readEvent(address(evidenceKind, operationId, target.id)));
  if (!targets.length || run.state !== "succeeded" || qualificationBlocked(store, operationId)) return;
  const task = store.readTask(taskId);
  if (task?.status !== "open" || task.version !== snapshot.revision) return;
  assertCurrentDesktopTarget(enrollment.context.worktree, run.binding, snapshot);
  const accepted = targets.map(target => {
    const intent = store.readEvent(address(intentKind, operationId, target.id));
    if (intent?.taskId !== taskId || intent.kind !== intentKind ||
        digest(intent.detail) !== digest(targetIntent(snapshot, run.binding, target.id))) throw new Error(missing);
    return { target, intent: intent.eventId, ...observeTarget(enrollment.database, store, workflows, run, target).proof };
  });
  assertCurrentDesktopTarget(enrollment.context.worktree, run.binding, snapshot);
  store.atomic(() => {
    if (qualificationBlocked(store, operationId)) return;
    const current = store.readTask(taskId);
    if (current?.status !== "open" || current.version !== snapshot.revision) throw new DesktopReleaseTargetInputsChanged();
    for (const { target, ...proof } of accepted) {
      const id = address(evidenceKind, operationId, target.id), previous = store.readEvent(id);
      if (previous && (previous.taskId !== taskId || previous.kind !== evidenceKind || digest(previous.detail) !== digest(proof)))
        throw new Error(changed);
      if (!previous) store.appendEvent(taskId, evidenceKind, proof, id);
    }
  });
}

export function desktopReleaseTargetEvidence(enrollment: DesktopEnrollment, store: Store, workflows: WorkflowStore,
    targets: ReleaseRequirement[], binding: Tree & { task: string; revision: number; plan: string; runtime: string },
    reuseDocuments?: string[]) {
  const { task, ...identity } = binding;
  const inputs = reuseDocuments?.length ? desktopReleaseInputIdentity(enrollment.context.worktree, identity, reuseDocuments) : undefined;
  // Admit or refuse the latest intent, even when its run has not settled.
  const latestIntent = (owner: Store, requirement: string) => {
    const common = {
      "$.requirement": requirement, "$.head": identity.head,
      "$.plan": identity.plan, "$.revision": String(identity.revision), "$.runtime": identity.runtime,
      "$.project": enrollment.projectId, "$.worktree": enrollment.worktreeId,
    };
    if (!inputs) return owner.latestEvents(task, [intentKind], 1, { ...common, "$.tree": identity.tree })[0];
    return owner.latestEvents(task, [intentKind], 64, common).find(entry => {
      const intent = entry.detail as TargetIntent;
      if (intent.tree === identity.tree) return true;
      if (intent.reuse) return intent.reuse.inputs === inputs;
      // A newer attempt through the exact-tree owner can still supersede an older reusable run.
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(intent.tree)) throw new Error(changed);
      return desktopReleaseInputIdentity(enrollment.context.worktree, intent, reuseDocuments!) === inputs;
    });
  };
  const accepted = targets.map(target => {
    const unavailable = target.kind === "build-file" ? missingArtifact : missing;
    try {
      const latest = latestIntent(store, target.id);
      const intent = latest?.detail as TargetIntent | undefined;
      if (!intent || latest?.eventId !== address(intentKind, intent.operation, target.id) || qualificationBlocked(store, intent.operation))
        throw new Error(unavailable);
      const reused = intent.tree !== identity.tree;
      if (reused && (!inputs || intent.reuse?.inputs !== inputs || digest(intent.reuse.documents) !== digest(reuseDocuments) ||
          desktopReleaseInputIdentity(enrollment.context.worktree, intent, intent.reuse.documents) !== inputs))
        throw new Error(unavailable);
      const key = address(evidenceKind, intent.operation, target.id), proof = store.readEvent(key);
      const run = workflows.readByOperation(intent.operation);
      if (proof?.taskId !== task || proof.kind !== evidenceKind || !run || run.binding.taskId !== task ||
          run.binding.taskVersion !== identity.revision || run.binding.recipeDigest !== intent.recipe ||
          (target.kind === "ios-simulator-xctest" && xcodeToolchain(run.binding) !== intent.toolchain))
        throw new Error(unavailable);
      const observed = observeTarget(enrollment.database, store, workflows, run, target);
      if (digest(proof.detail) !== digest({ intent: latest.eventId, ...observed.proof })) throw new Error(unavailable);
      return { requirement: target.id, intent: latest.eventId, receipt: digest({ receipt: key, proof: proof.detail }), file: observed.file,
        ...(reused ? { reuse: { requirement: target.id, runId: run.id, originalTree: intent.tree } } : {}) };
    } catch (error) { throw new Error(unavailable, { cause: error }); }
  });
  return { receipts: accepted.map(row => row.receipt), files: accepted.flatMap(row => row.file ? [row.file] : []),
    reused: accepted.flatMap(row => row.reuse ? [row.reuse] : []),
    stillCurrent: (owner: Store) => {
      try { return accepted.every(row => latestIntent(owner, row.requirement)?.eventId === row.intent); }
      catch { return false; }
    } };
}
