import { amendDesktopTask, desktopTaskAmendOperation, DesktopAmendmentRefusal } from "./desktop-task-amendment.ts";
import { desktopFollowupCommand, desktopFollowupOperations, DesktopFollowupRefusal } from "./desktop-task-followup.ts";
import { acknowledgeDesktopLesson, decideDesktopLesson, draftDesktopLesson, readDesktopLessonReviewPage, readDesktopLessonUsage, type DesktopLessonDraft } from "./desktop-lessons.ts";
import { recordApprovedDesktopRepair, type DesktopRepairRecord, type DesktopTaskLessonScope } from "./desktop-repair-record.ts";
import { recordDesktopFailureDisposition, sweepDesktopRecurringFailures, type FailureDisposition } from "./desktop-recurring-failures.ts";
import { openDesktopRecallEvidence, recordDesktopRecallDisproof } from "./desktop-learning-recall.ts";
import { readDesktopLearningTelemetry } from "./desktop-learning-telemetry.ts";
import { desktopTaskLessonCommand, type DesktopTaskLessonCommand } from "./desktop-task-lesson.ts";
import { captureDesktopLessonReview } from "./desktop-lesson-review-evidence.ts";
import { desktopLessonReviewCommand, type DesktopLessonReviewCommand } from "./desktop-lesson-review.ts";
import { applyApprovedLocalProposal, desktopProposalApplicationStatus, type DesktopProposalApply } from "./desktop-local-proposal-application.ts";
import { recordManagedCheckout } from "./desktop-managed-checkout.ts";
import { desktopTaskControl, desktopTaskControlOperation, desktopTaskControlStatus, DesktopControlRefusal } from "./desktop-task-control.ts";
import { desktopRoutingCommand, desktopRoutingOperations, DesktopRoutingRefusal } from "./desktop-model-routing.ts";
import { acquireDesktopControllerReader } from "./runtime-reader.ts";
import { DesktopLocalProposalRefusal, desktopLocalProposalContext, driveApprovedLocalProposal, drivePreparedLocalProposal,
  prepareApprovedLocalProposal, type DesktopLocalProposal } from "./desktop-local-proposal.ts";
import { driveApprovedDesktopWorkflow, type DesktopWorkflowDispatch } from "./desktop-workflow-controller.ts";
import { desktopReleaseWorkflowCommand, type DesktopReleaseWorkflowCommand } from "./desktop-release-workflow.ts";
import { approveDesktopRehearsal, previewDesktopRehearsal, readDesktopRehearsal, runDesktopRehearsal, type DesktopRehearsalRequest } from "./desktop-release-rehearsal.ts";
import { driveDesktopFeatureReview, previewDesktopFeatureReview, resumeDesktopFeatureReview } from "./desktop-feature-review.ts";
import { desktopDesignAssignmentCommand, type DesktopDesignCommand } from "./desktop-design-assignment.ts";
import type { FeatureReviewRequest } from "./desktop-feature-review-packet.ts";
import { captureDesktopRepairHandoff, type DesktopRepairHandoffInput } from "./desktop-repair-handoff.ts";
export { desktopHostedRepairRoute } from "./desktop-remote-repair.ts";
import { approveDesktopRemoteRepair, driveApprovedDesktopRemoteRepair, type DesktopRemoteRepair } from "./desktop-remote-repair.ts";
import { DesktopLocalKnowledge } from "./desktop-local-knowledge.ts";
import type { MnemosOwnerArtifact } from "./mnemos-evidence-client.ts";
/** Versioned desktop operations reuse canonical task handlers with explicit project enrollment.
 * The consuming application owns lifecycle; this component owns task and store identity checks. */

import { authorizeDesktopWorkflow, type DesktopWorkflowApproval } from "./desktop-workflow-grant.ts";
import { desktopApplicationDatabase, desktopApplicationState } from "./desktop-application-state.ts";
import { desktopPlanOperations, DesktopPlanRefusal, desktopTaskPlan, desktopTaskPlanStatus } from "./desktop-task-plan.ts";
import { coworkCommit, coworkCommitStatus } from "./cowork-commit.ts";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { realpathSync, statSync, lstatSync, existsSync, mkdirSync } from "node:fs";
import { isAbsolute, join, dirname, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { defaultDbPath, withEnrolledWorkContext, type WorkContext } from "../../harness/src/store/location.ts";
import { coworkTaskStart, coworkTaskResume, assertRetiredDesktopTask, finishDesktopTask, forkReopenedDesktopTask,
  type DesktopWorktreeFinish, type RetiredDesktopTask } from "./cowork-tasks.ts";
import { withCoworkBinding, type CoworkBinding } from "./cowork-binding.ts";
import { coworkCheckpoint } from "./cowork-command.ts";
import { coworkCheckStart, coworkCheckObserve, desktopCheckCapture, desktopCheckQualify, desktopVerifyStage, DesktopCheckRefusal } from "./cowork-checks.ts";
import { contextRouteCommand } from "./context-route-command.ts";
import { desktopTaskTrace } from "./desktop-task-trace.ts";
import { readDesktopProjectTelemetry, type ProjectTelemetryReport, type ProjectTelemetryWindow } from "./desktop-project-telemetry.ts";
import type { DesktopCheckReservation } from "./check-worker.ts";
import { COWORK_INPUTS } from "./cowork-request.ts";
import { schemaErrors } from "./schema-validation.ts";
import { digest, object, text, fileDigest } from "./core.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { activeDesktopRuntime, withDesktopRuntime, desktopRuntimeFromReader, desktopRuntimeCheckSandbox, desktopRuntimeReader, desktopWorktreeIdentity } from "./desktop-runtime.ts";
import { assertDesktopGitConfiguration, assertDesktopGitEnvironment, assertDesktopGitIdentity, desktopGitEnvironment, DESKTOP_GIT_EXECUTABLE, DESKTOP_GIT_HOOKS_REFUSED, DESKTOP_GIT_REFUSALS } from "./desktop-git-configuration.ts";
import { DESKTOP_CHECK_POLICY_REQUIRED, desktopCheckPolicyDigest, validateDesktopCheckSandbox, requireDesktopCheckPolicy } from "./desktop-check-sandbox.ts";
import { hasLegacyDesktopEnrollment, inspectDesktopHooks, inspectLegacyCheckoutRepair, installDesktopHooks, registeredDesktopCheckPolicy, saveLegacyCheckoutIdentity } from "./desktop-hooks.ts";
import { fileURLToPath } from "node:url";
import { rollbackDesktopGeneration, upgradeDesktopGeneration, type DesktopUpgrade } from "./desktop-upgrade.ts";
import { Store } from "../../harness/src/store/store.ts";
import { planDesktopIntegration, type DesktopIntegrationTip } from "./desktop-integration.ts";
import { isDesktopInstructionOperation, parseProjectInstructionChange, projectInstructionOperations,
  ProjectInstructionRefusal, type ProjectInstructionSet } from "../../harness/src/model/project-instructions.ts";
import { desktopCheckRetentionOperation, desktopRetiredRetentionCapability, desktopRetentionOperations, isDesktopRetentionOperation } from "./desktop-check-retention.ts";
import { assertDesktopIdentityStorage, clearAbsentCheckoutIdentity, readDesktopRepositoryAlias } from "./desktop-checkout-identity.ts";
import { lockDesktopWorktreeReopening, type RetirementIntent } from "./desktop-worktree-retirement.ts";

export { applyProjectInstructionChange, parseProjectInstructionSet, projectInstructionSetDigest, ProjectInstructionRefusal } from "../../harness/src/model/project-instructions.ts";
export type { ProjectInstruction, ProjectInstructionChange, ProjectInstructionEntry, ProjectInstructionReference,
  ProjectInstructionSet } from "../../harness/src/model/project-instructions.ts";
export { startDesktopIntegrationCandidate, observeDesktopIntegrationCandidate, startDesktopIntegrationApply, observeDesktopIntegrationApply,
  prepareDesktopIntegrationRetirement, retireDesktopIntegrationCandidate } from "./desktop-integration-candidate.ts";
export type { DesktopIntegrationCandidateRequest, DesktopIntegrationReference } from "./desktop-integration-candidate.ts";
// These trusted host functions operate under its durable checkout reservation.
export { prepareDesktopWorktreeRetirement, stageDesktopWorktreeRetirement,
  restoreDesktopWorktreeRetirement, readDesktopWorktreeRetirementFile,
  removeDesktopWorktreeRetirement, reconcileDesktopWorktreeRemoval } from "./desktop-worktree-retirement.ts";

export const DESKTOP_PROTOCOL_VERSION = 1;
// Advertise only implemented operations. The complete G1 list is qualified incrementally.
export const DESKTOP_CAPABILITIES = ["project.bind", "task.start", "task.resume", "task.show", "task.checkpoint",
  "context.read", "check.start", "check.status", "check.output", "check.cancel", "commit.start", "commit.status",
  ...projectInstructionOperations, ...desktopRetentionOperations, desktopRetiredRetentionCapability] as const;

export const DESKTOP_APPLICATION_CHECK_CAPABILITIES = ["check.start", "check.status", "check.output", "check.cancel", "check.qualify", "check.recordDefect", "check.capture", "check.verifyStage"] as const;
// The host forwards task.plan.approve only from its operator UI, never model tools.
export const DESKTOP_APPLICATION_CAPABILITIES = ["project.bind", "task.start", "task.resume", "task.show", "task.checkpoint",
  "context.read",
  ...projectInstructionOperations, ...desktopPlanOperations, desktopTaskControlOperation, desktopTaskAmendOperation, ...desktopRoutingOperations,
  ...desktopFollowupOperations, "task.intake.attachments",
  "proposal.context", "proposal.prepare", "proposal.start", "proposal.apply"] as const;
const applicationOperations = new Set<string>([...DESKTOP_APPLICATION_CAPABILITIES, ...DESKTOP_APPLICATION_CHECK_CAPABILITIES]);

export interface DesktopEnrollment {
  projectId: string;
  worktreeId: string;
  context: WorkContext;
  commonDirectory: string;
  database: string;
  filesystemIdentity: string;
  commonFilesystemIdentity: string;
  linked: boolean;
  applicationRegistry?: string;
}

function git(root: string, args: string[]) {
  return execFileSync("/usr/bin/git", ["-C", root, ...args], { encoding: "utf8", timeout: 5000,
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim();
}
function identity(path: string) {
  const s = statSync(path, { bigint: true });
  return `${s.dev}:${s.ino}:${s.birthtimeNs}`;
}

function verifyStorePath(path: string, directory: boolean) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1))
    throw new Error("desktop-store-alias");
}

export function enrollDesktopProject(projectId: string, root: string, registry: string | null | undefined = desktopRuntimeReader()?.registry) {
  const enrollment = identifyDesktopProject(projectId, root, registry);
  if (registry && existsSync(registry) && RuntimeGenerations.desktopProjectOwner(registry, enrollment.commonFilesystemIdentity))
    throw new Error("desktop-application-project-required");
  verifyDesktopStore(enrollment.database);
  return enrollment;
}

function verifyDesktopStore(database: string) {
  const storeDirectory = dirname(database);
  verifyStorePath(storeDirectory, true);
  verifyStorePath(join(storeDirectory, "desktop-requests"), true);
  for (const suffix of ["", "-wal", "-shm", "-journal"]) verifyStorePath(`${database}${suffix}`, false);
}

/** Trusted host enrollment, not a model operation. No runtime or database comes from request bytes. */
function identifyDesktopProject(projectId: string, root: string, registry: string | null | undefined): DesktopEnrollment {
  text(projectId, "project ID", 160);
  root = realpathSync(root);
  if (realpathSync(git(root, ["rev-parse", "--show-toplevel"])) !== root) throw new Error("desktop-project-root-required");
  const commonDirectory = realpathSync(git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  if (registry != null && process.platform === "darwin") assertDesktopIdentityStorage(registry, root, commonDirectory);
  const { gitDirectory: admin, locator, rootIdentity, commonIdentity } = desktopWorktreeIdentity(root, commonDirectory, registry);
  const branch = spawnSync("/usr/bin/git", ["-C", root, "symbolic-ref", "--short", "--quiet", "HEAD"], {
    encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  if (branch.error || ![0, 1].includes(branch.status ?? -1)) throw new Error("desktop-branch-unavailable");
  const context: WorkContext = { worktree: root, branch: branch.status === 0 ? branch.stdout.trim() : null, locator };
  const database = join(commonDirectory, "harness", "harness.db");
  const commonFilesystemIdentity = commonIdentity ?? (registry == null ? undefined : readDesktopRepositoryAlias(registry, commonDirectory)) ?? identity(commonDirectory);
  return { projectId, worktreeId: digest(context.locator), context, commonDirectory, database,
    filesystemIdentity: `${rootIdentity ?? identity(root)}:${commonFilesystemIdentity}`, commonFilesystemIdentity, linked: admin !== commonDirectory };
}

function applicationProjectBinding(projectId: string, workspace: string, registry: string): DesktopEnrollment {
  const binding = identifyDesktopProject(projectId, workspace, registry);
  const { context, commonDirectory, linked } = binding;
  const control = dirname(registry);
  if (!isAbsolute(registry) || resolve(registry) !== registry || realpathSync(control) !== control)
    throw new Error("desktop-application-state-unavailable");
  for (const root of [context.worktree, commonDirectory]) {
    const path = relative(root, control);
    if (path === "" || (path !== ".." && !path.startsWith("../") && !isAbsolute(path)))
      throw new Error("desktop-application-state-overlaps-project");
  }
  if (hasLegacyDesktopEnrollment(context.worktree, commonDirectory, linked)) throw new Error("existing-desktop-enrollment");
  const projects = join(control, "application-projects");
  const state = desktopApplicationState(registry, projectId, binding.commonFilesystemIdentity);
  for (const directory of [projects, state]) {
    const info = lstatSync(directory, { throwIfNoEntry: false });
    if (info && (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0))
      throw new Error("desktop-application-state-unsafe");
  }
  const database = desktopApplicationDatabase(registry, projectId, binding.commonFilesystemIdentity);
  verifyDesktopStore(database);
  verifyStorePath(join(state, "evidence"), true);
  return { ...binding, database, applicationRegistry: registry };
}

/** Reopen only a previously registered project under an already trusted runtime reader. */
export function openDesktopApplicationProject(projectId: string, workspace: string, registryPath: string): DesktopEnrollment {
  const binding = applicationProjectBinding(projectId, workspace, registryPath);
  const registry = new RuntimeGenerations(registryPath);
  try {
    const identity = registry.desktopProjectIdentity(projectId);
    if (!identity) throw new Error("desktop-application-project-unregistered");
    if (identity !== binding.commonFilesystemIdentity) throw new Error("desktop-project-identity-changed");
    if (!lstatSync(binding.database, { throwIfNoEntry: false })?.isFile())
      throw new Error("desktop-application-state-unavailable");
    return binding;
  } finally { registry.close(); }
}

function assertEnrollment(binding: DesktopEnrollment, registry?: string) {
  const current = binding.applicationRegistry
    ? openDesktopApplicationProject(binding.projectId, binding.context.worktree, binding.applicationRegistry)
    : enrollDesktopProject(binding.projectId, binding.context.worktree, registry);
  if (current.worktreeId !== binding.worktreeId || current.database !== binding.database ||
      current.commonDirectory !== binding.commonDirectory || current.filesystemIdentity !== binding.filesystemIdentity) {
    throw new Error("desktop-enrollment-changed");
  }
  return current.context;
}

const operations: Record<string, string> = {
  "task.start": "task-start", "task.resume": "task-resume", "task.show": "task-show", "task.checkpoint": "task-checkpoint",
  "context.read": "context", "check.start": "check-start", "check.status": "check-status",
  "check.output": "check-output", "check.cancel": "check-cancel", "check.qualify": "check-start", "check.recordDefect": "check-start", "check.capture": "check-start", "check.verifyStage": "check-start", "commit.start": "commit", "commit.status": "commit-status",
};

type DesktopResponseIdentity = { protocol: 1; requestId: string; projectId: string; worktreeId: string };
type DesktopSuccess<Payload> = DesktopResponseIdentity & { status: "succeeded"; result: Payload; error?: never };
type DesktopResponse<Payload> = DesktopSuccess<Payload> | (DesktopResponseIdentity &
  { status: "failed"; error: { code: string; revision?: number; remainingItems?: number; remainingBytes?: number; effect?: "not-started" }; result?: never });

function desktopInstructions(binding: DesktopEnrollment, input: Record<string, unknown>, operation: typeof projectInstructionOperations[number],
  requestId: string): DesktopResponse<ProjectInstructionSet | Omit<ProjectInstructionSet, "instructions">> {
  const response = { protocol: 1, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId } as const;
  const expected = input.expectedRevision;
  const read = operation === "instructions.read";
  try {
    if (input.taskId !== undefined) throw new ProjectInstructionRefusal("scope");
    if (read ? expected !== undefined : typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 0)
      throw new ProjectInstructionRefusal("invalid");
    const change = parseProjectInstructionChange(operation, input.params);
    const store = new Store(binding.database, { readOnly: read && (binding.applicationRegistry !== undefined || existsSync(binding.database)) });
    try {
      if (!change) return { ...response, status: "succeeded", result: store.readProjectInstructions() };
      const { instructions: _instructions, ...result } = store.changeProjectInstructions(expected as number, change);
      return { ...response, status: "succeeded", result };
    } finally { store.close(); }
  } catch (error) {
    if (error instanceof ProjectInstructionRefusal)
      return { ...response, status: "failed", error: { code: error.message, ...error.allowance } };
    if (read) return { ...response, status: "failed", error: { code: "desktop-instruction-store-unavailable" } };
    throw new Error("desktop-dispatch-unknown");
  }
}

function desktopPlanResponse(context: WorkContext, binding: DesktopEnrollment, operation: string,
    input: Record<string, unknown>, requestId: string): DesktopResponse<ReturnType<typeof desktopTaskPlan>> {
    const response = { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
    try { return { ...response, status: "succeeded" as const, result: desktopTaskPlan(context, binding.database, operation, input, binding.projectId) }; }
    catch (error) {
      if (error instanceof DesktopPlanRefusal) return { ...response, status: "failed" as const, error: { code: error.message } };
      throw error;
    }
  }

async function desktopProposalResponse(binding: DesktopEnrollment, input: Record<string, unknown>, operation: string,
    requestId: string): Promise<DesktopResponse<ReturnType<typeof desktopLocalProposalContext> | DesktopLocalProposal |
      Awaited<ReturnType<typeof driveApprovedLocalProposal>>>> {
  const response = { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
  const params = object(input.params);
  if (typeof input.taskId !== "string" || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 ||
      typeof params.session !== "string" || !/^desktop:[a-f0-9-]{36}$/u.test(params.session))
    return { ...response, status: "failed", error: { code: "desktop-local-proposal-invalid" } };
  if (operation === "proposal.prepare" || operation === "proposal.context") {
    try {
      const fields = ["item", "stage", "session", ...(operation === "proposal.prepare" ? ["operationId", "route", "lessonHint", "recovery", "allowance"] : [])];
      if (Object.keys(params).some(key => !fields.includes(key)))
        throw new Error("desktop-local-proposal-invalid");
      const request = { ...params, taskId: input.taskId, revision: input.expectedRevision } as Parameters<typeof prepareApprovedLocalProposal>[1];
      const result = operation === "proposal.prepare" ? prepareApprovedLocalProposal(binding, request) : desktopLocalProposalContext(binding, request);
      return { ...response, status: "succeeded", result };
    } catch (error) {
      if (error instanceof DesktopLocalProposalRefusal || error instanceof DesktopPlanRefusal ||
          (error instanceof Error && /^(?:desktop-(?:workflow-|local-proposal-|lesson-)|cowork-|local-worker-|local worker |invalid local )/u.test(error.message)))
        return { ...response, status: "failed", error: { code: error.message } };
      throw error;
    }
  }
  if (!params.assignment || typeof params.assignment !== "object" || Array.isArray(params.assignment))
    return { ...response, status: "failed", error: { code: "desktop-local-proposal-invalid" } };
  const planned = object(params.assignment);
  if (Object.keys(params).some(key => !["assignment", "session"].includes(key)) || planned.taskId !== input.taskId ||
      planned.revision !== input.expectedRevision || planned.session !== params.session || planned.operationId !== requestId)
    return { ...response, status: "failed", error: { code: "desktop-local-proposal-invalid" } };
  try {
    const result = await drivePreparedLocalProposal(binding, planned as unknown as DesktopLocalProposal);
    return { ...response, status: "succeeded", result };
  } catch (error) {
    if (error instanceof DesktopLocalProposalRefusal)
      return { ...response, status: "failed", error: { code: error.message,
        ...(["desktop-local-proposal-invalid", "desktop-local-proposal-preparation-required"].includes(error.message)
          ? {} : { effect: "not-started" as const }) } };
    throw error;
  }
}

function desktopProposalApplyResponse(binding: DesktopEnrollment, input: Record<string, unknown>, requestId: string):
    DesktopResponse<ReturnType<typeof applyApprovedLocalProposal>> {
  const response = { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
  const params = object(input.params), { session, operationId, proposalDigest, observeOnly } = params;
  if (Object.keys(params).some(key => !["session", "operationId", "proposalDigest", "observeOnly"].includes(key)) ||
      (observeOnly !== undefined && observeOnly !== true) ||
      typeof input.taskId !== "string" || typeof input.expectedRevision !== "number" || !Number.isSafeInteger(input.expectedRevision) ||
      typeof session !== "string" || typeof operationId !== "string" || typeof proposalDigest !== "string" || !binding.applicationRegistry)
    return { ...response, status: "failed", error: { code: "desktop-proposal-apply-invalid" } };
  const registry = binding.applicationRegistry;
  try {
    const result = applyApprovedLocalProposal(binding, { taskId: input.taskId, revision: input.expectedRevision,
      session, proposalOperation: operationId, proposalDigest, ...(observeOnly === true ? { observeOnly } : {}) },
    () => openDesktopApplicationProject(binding.projectId, binding.context.worktree, registry));
    return { ...response, status: "succeeded", result };
  } catch (error) {
    if (error instanceof Error && /^desktop-(?:proposal-|managed-checkout-)/u.test(error.message))
      return { ...response, status: "failed", error: { code: error.message } };
    throw error;
  }
}

/** Calls the same canonical task/evidence owners as existing adapters, under an honest desktop identity. */
/** Bridge the desktop request fields to the enrolled command's input schema. */
function validateDesktopParameters(binding: DesktopEnrollment, input: Record<string, unknown>, params: Record<string, unknown>,
  mapped: keyof typeof COWORK_INPUTS, operation: string, applicationCheck: boolean) {
  if (Object.keys(params).some(k => ["project_id", "task_id", "expected_version"].includes(k))) throw new Error("desktop-reserved-parameter");
  const { verificationItem, attachmentReceipt, ...accepted } = params;
  if (attachmentReceipt !== undefined && (!binding.applicationRegistry || operation !== "task.start" ||
      typeof attachmentReceipt !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(attachmentReceipt)))
    throw new Error("desktop-request-invalid");
  const planCheck = applicationCheck && ["check.start", "check.qualify", "check.recordDefect", "check.capture"].includes(operation);
  if (planCheck &&
      (typeof verificationItem !== "string" || !verificationItem || verificationItem.length > 100))
    throw new DesktopCheckRefusal("desktop-plan-check-unavailable");
  if (verificationItem !== undefined && !planCheck)
    throw new Error("desktop-request-invalid");
  const value: Record<string, unknown> = { ...accepted, project_id: binding.projectId,
    ...(input.taskId === undefined ? {} : { task_id: input.taskId }),
    ...(input.expectedRevision === undefined ? {} : { expected_version: input.expectedRevision }) };
  const schema = structuredClone(COWORK_INPUTS[mapped]!) as { properties: Record<string, unknown>; required: string[] };
  if (operation === "check.capture") {
    delete schema.properties.candidate;
    schema.required = schema.required.filter(field => field !== "candidate");
  }
  if (operation === "check.qualify" || operation === "check.recordDefect") {
    schema.properties.run_id = { type: "string", pattern: "^[a-f0-9-]{36}$" };
    schema.required.push("run_id");
  }
  if (operation === "check.verifyStage") {
    schema.properties.stage = { type: "string", pattern: "^[A-Za-z][A-Za-z0-9._-]{0,99}$" };
    schema.properties.evidence = { type: "array", minItems: 1, maxItems: 32, uniqueItems: true,
      items: { type: "string", pattern: "^sha256:[a-f0-9]{64}$" } };
    if (value.candidate === undefined && value.evidence === undefined) {
      schema.required = schema.required.filter(field => field !== "candidate");
    } else schema.required.push("evidence");
    schema.required.push("stage");
  }
  if (schema.properties.session) schema.properties.session = { type: "string", pattern: "^desktop:[a-f0-9-]{36}$" };
  if (operation === "context.read") {
    schema.properties.retrieval = { enum: ["none", "local"] };
    schema.properties.project_instructions = { type: "object", additionalProperties: false, required: ["repository_id", "revision", "digest", "maximum_optional_bytes"], properties: {
      repository_id: { type: "string", maxLength: 36 }, revision: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      digest: { type: "string", pattern: "^sha256:[a-f0-9]{64}$" }, maximum_optional_bytes: { type: "integer", minimum: 0, maximum: 256 * 1024 },
    } };
  }
  if (schemaErrors(schema, value).length) throw new Error("desktop-request-invalid");
  return { value, verificationItem, attachmentReceipt };
}

/** Run a mapped command against the enrolled worktree and its bound store. */
async function invokeDesktopCommand(context: WorkContext, binding: DesktopEnrollment, input: Record<string, unknown>,
  params: Record<string, unknown>, operation: string, requestId: string, applicationCheck: boolean, reservation?: DesktopCheckReservation) {
  if (defaultDbPath(context.worktree) !== binding.database) throw new Error("desktop-store-binding-mismatch");
  if (operation === "project.bind") {
    if (Object.keys(params).length) throw new Error("desktop-request-invalid");
    return { projectId: binding.projectId, worktreeId: binding.worktreeId, locator: context.locator };
  }
  const mapped = operations[operation];
  if (!mapped) throw new Error("desktop-operation-unsupported");
  const { value, verificationItem, attachmentReceipt } = validateDesktopParameters(binding, input, params, mapped, operation, applicationCheck);
  if (operation === "task.start") return coworkTaskStart(context.worktree, value as unknown as Parameters<typeof coworkTaskStart>[1], "desktop", attachmentReceipt as string | undefined);
  if (operation === "task.resume") return coworkTaskResume(context.worktree, value as unknown as Parameters<typeof coworkTaskResume>[1], "desktop", binding.applicationRegistry !== undefined);
  const taskBinding = value as unknown as CoworkBinding;
  if (operation === "task.checkpoint") return coworkCheckpoint(context.worktree, taskBinding, value);
  if (operation === "context.read") {
    const expected = value.project_instructions as { repository_id: string; revision: number; digest: string; maximum_optional_bytes: number } | undefined;
    const reference = withCoworkBinding(context.worktree, taskBinding, false, ({ store }) => {
      if (!expected) return undefined;
      const { repositoryId, revision, digest, instructions } = store.readProjectInstructions();
      if (repositoryId !== expected.repository_id || revision !== expected.revision || digest !== expected.digest)
        throw new Error("desktop-context-instructions-changed");
      return { repositoryId, revision, digest, items: instructions.map(({ id, revision }) => ({ id, revision })) };
    }, "current");
    return contextRouteCommand([`--task=${value.question as string}`, "--retrieval", value.retrieval as string,
      "--decision-task", taskBinding.task_id, "--revision", String(taskBinding.expected_version)],
      context.worktree, undefined, undefined, { session: taskBinding.session, allowUnbornWorkspace: true,
        ...(reference && expected ? { projectInstructions: reference, maximumOptionalBytes: expected.maximum_optional_bytes } : {}) });
  }
  if (operation === "commit.start") return coworkCommit(context.worktree, value as unknown as Parameters<typeof coworkCommit>[1]);
  if (operation === "commit.status") return coworkCommitStatus(context.worktree, value as unknown as Parameters<typeof coworkCommitStatus>[1]);
  if (operation === "check.capture") return desktopCheckCapture(context.worktree, taskBinding, verificationItem as string);
  if (operation === "check.qualify" || operation === "check.recordDefect") return desktopCheckQualify(context.worktree, value as unknown as Parameters<typeof desktopCheckQualify>[1],
    verificationItem as string, { requestId, requestDigest: digest(input) }, binding.projectId, operation === "check.recordDefect");
  if (operation === "check.verifyStage") return desktopVerifyStage(context.worktree,
    value as unknown as Parameters<typeof desktopVerifyStage>[1], { requestId, requestDigest: digest(input) }, binding.projectId);
  if (operation === "check.start") return coworkCheckStart(context.worktree, value as unknown as Parameters<typeof coworkCheckStart>[1], verificationItem as string | undefined, reservation);
  if (["check.status", "check.output", "check.cancel"].includes(operation)) {
    return coworkCheckObserve(context.worktree, value as unknown as Parameters<typeof coworkCheckObserve>[1], mapped);
  }
  return withCoworkBinding(context.worktree, taskBinding, false, ({ store }) => ({
    task: store.readTask(taskBinding.task_id), checkpoint: store.latestCheckpoint(taskBinding.task_id),
    usage: store.usageTotals(taskBinding.task_id), evidence: store.listEvidence(taskBinding.task_id),
    ...(binding.applicationRegistry ? {
      trace: desktopTaskTrace(store, taskBinding.task_id),
      control: desktopTaskControlStatus(store, taskBinding.task_id),
      proposal: desktopProposalApplicationStatus(store, binding, taskBinding.task_id),
      intakeAttachmentReceipt: (store.latestEvent(taskBinding.task_id, "desktop-task-intake-attachments")?.detail as
        { attachmentReceipt?: string } | undefined)?.attachmentReceipt,
      planStatus: desktopTaskPlanStatus(store, taskBinding.task_id, context.worktree),
    } : {}),
  }));
}

/** Check the Git and hook policy before a desktop operation can use it. */
function admitDesktopGitOperation(context: WorkContext, binding: DesktopEnrollment, operation: string) {
  const profile = desktopRuntimeCheckSandbox();
  const isolatedGit = profile !== undefined && ["context.read", "check.start", "check.qualify", "check.recordDefect", "check.capture", "check.verifyStage", "commit.start"].includes(operation);
  const startsCheck = operation === "commit.start" || operation === "check.start";
  const checkRuntime = startsCheck ? activeDesktopRuntime(context.worktree) : null;
  if (isolatedGit || startsCheck) {
    let checkingHooks = false;
    try {
      if (isolatedGit) {
        assertDesktopGitEnvironment();
        assertDesktopGitConfiguration(context.worktree);
        if (operation === "commit.start") assertDesktopGitIdentity(context.worktree);
      }
      if (checkRuntime && !binding.applicationRegistry) {
        checkingHooks = isolatedGit;
        const registration = inspectDesktopHooks(context.worktree, checkRuntime, isolatedGit);
        checkingHooks = false;
        requireDesktopCheckPolicy(registration.checkPolicyDigest, profile);
      } else if (startsCheck && !binding.applicationRegistry) requireDesktopCheckPolicy(registeredDesktopCheckPolicy(binding), undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const code = checkingHooks && message !== DESKTOP_CHECK_POLICY_REQUIRED ? DESKTOP_GIT_HOOKS_REFUSED : message;
      if (code !== DESKTOP_CHECK_POLICY_REQUIRED && !DESKTOP_GIT_REFUSALS.includes(code)) throw error;
      return code;
    }
  }
}

export async function desktopOperation(binding: DesktopEnrollment, raw: unknown, reservation?: DesktopCheckReservation) {
  const input = object(raw);
  if (Object.keys(input).some(k => !["protocol", "requestId", "projectId", "worktreeId", "operation", "taskId", "expectedRevision", "params"].includes(k)) ||
      input.protocol !== 1 || input.projectId !== binding.projectId || input.worktreeId !== binding.worktreeId) {
    throw new Error("desktop-request-binding-mismatch");
  }
  const requestId = text(input.requestId, "request ID", 160), operation = text(input.operation, "operation", 160);
  const context = assertEnrollment(binding);
  const applicationCheck = binding.applicationRegistry !== undefined &&
    DESKTOP_APPLICATION_CHECK_CAPABILITIES.some(name => name === operation);
  if ((binding.applicationRegistry && (!applicationOperations.has(operation) || (applicationCheck && !desktopRuntimeCheckSandbox()))) ||
      (!binding.applicationRegistry && ["check.qualify", "check.recordDefect", "check.capture", "check.verifyStage", desktopTaskControlOperation, desktopTaskAmendOperation,
        "proposal.context", "proposal.prepare", "proposal.start", "proposal.apply"].includes(operation))) {
    return { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId,
      status: "failed" as const, error: { code: "desktop-operation-unsupported" } };
  }
  if (binding.applicationRegistry && desktopPlanOperations.some(name => name === operation))
    return desktopPlanResponse(context, binding, operation, input, requestId);
  if (operation === "proposal.apply") return desktopProposalApplyResponse(binding, input, requestId);
  if (operation === "proposal.context" || operation === "proposal.prepare" || operation === "proposal.start")
    return desktopProposalResponse(binding, input, operation, requestId);
  if (desktopFollowupOperations.some(name => name === operation)) {
    const response = { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
    try {
      const result = desktopFollowupCommand(binding, operation, input, requestId);
      return { ...response, status: "succeeded", result } as DesktopResponse<typeof result>;
    } catch (error) {
      if (error instanceof DesktopFollowupRefusal) return { ...response, status: "failed" as const, error: { code: error.message } };
      throw error;
    }
  }
  if (desktopRoutingOperations.some(name => name === operation)) {
    const response = { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
    try {
      const result = desktopRoutingCommand(binding, operation, input, requestId);
      return { ...response, status: "succeeded", result } as DesktopResponse<typeof result>;
    } catch (error) {
      if (error instanceof DesktopRoutingRefusal || error instanceof Error && error.message === "cowork-task-version-conflict")
        return { ...response, status: "failed" as const, error: { code: error.message === "cowork-task-version-conflict"
          ? "desktop-task-revision-changed" : error.message } };
      throw error;
    }
  }
  if (operation === desktopTaskAmendOperation) {
    const response = { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
    try {
      const result = amendDesktopTask(context, binding.database, input, requestId);
      return { ...response, status: "succeeded", result } as DesktopResponse<typeof result>;
    } catch (error) {
      if (error instanceof DesktopAmendmentRefusal || error instanceof DesktopFollowupRefusal)
        return { ...response, status: "failed" as const, error: { code: error.message } };
      throw error;
    }
  }
  if (operation === desktopTaskControlOperation) {
    const response = { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
    try {
      const result = desktopTaskControl(context, binding.database, input, requestId);
      const success: DesktopResponse<typeof result> = { ...response, status: "succeeded", result };
      return success as DesktopResponse<typeof result>;
    }
    catch (error) {
      if (error instanceof DesktopControlRefusal) return { ...response, status: "failed" as const, error: { code: error.message } };
      throw error;
    }
  }
  if (isDesktopRetentionOperation(operation))
    return { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId,
      ...desktopCheckRetentionOperation(binding, input, operation) };
  const gitRefusal = admitDesktopGitOperation(context, binding, operation);
  if (gitRefusal !== undefined)
    return { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId,
      status: "failed" as const, error: { code: gitRefusal } };
  if (isDesktopInstructionOperation(operation)) return desktopInstructions(binding, input, operation, requestId);
  const params = object(input.params);
  const result = await withEnrolledWorkContext(context, binding.database,
    () => invokeDesktopCommand(context, binding, input, params, operation, requestId, applicationCheck, reservation)).catch((error: unknown) => {
    if (!(error instanceof DesktopCheckRefusal)) throw error;
    return error;
  });
  if (result instanceof DesktopCheckRefusal) return { protocol: 1 as const, requestId, projectId: binding.projectId,
    worktreeId: binding.worktreeId, status: "failed" as const, error: { code: result.message } };
  const response: DesktopSuccess<typeof result> = { protocol: 1, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId,
    status: "succeeded", result };
  return response;
}

export { installDesktopHooks, inspectDesktopHooks, observeDesktopHookLauncher } from "./desktop-hooks.ts";
export { withDesktopRuntime, desktopRuntimeFromReader } from "./desktop-runtime.ts";

/** Trusted application setup only. It cannot select a new generation over existing readers/state. */
function desktopSelection(generation: string, registryPath: string, maintenanceToken?: string, initialize = true) {
  const installed = inspectRuntimeGeneration(generation);
  const packageRoot = join(installed.directory, "node_modules/@organta/project-governance");
  if (realpathSync(fileURLToPath(import.meta.url)) !== join(packageRoot, "dist/engine/src/desktop-api-v1.js")) {
    throw new Error("desktop-setup-package-mismatch");
  }
  if (!initialize) assertCheckoutRepairRegistry(registryPath);
  const registry = new RuntimeGenerations(registryPath);
  try {
    const current = registry.state();
    if (initialize && current.directory === null && current.revision === 0)
      registry.activate(installed.directory, 0, undefined, digest({ desktopInitialize: installed.directory }));
    else if (current.directory !== installed.directory) throw new Error("desktop-generation-migration-required");
    if (registry.state().maintenance && registry.state().maintenance?.token !== maintenanceToken) throw new Error("desktop-runtime-maintenance");
    const entry = join(packageRoot, "dist/engine/src/desktop-stdio.js");
    return { protocol: DESKTOP_PROTOCOL_VERSION, generation: installed.directory, registry: realpathSync(registryPath),
      version: installed.runtimeVersion, artifactDigest: installed.archiveDigest, entry, entryDigest: fileDigest(entry),
      executable: realpathSync(process.execPath), nodeDigest: fileDigest(realpathSync(process.execPath)), capabilities: DESKTOP_CAPABILITIES,
      revision: registry.state().revision };
  } finally { registry.close(); }
}

export function initializeDesktopRuntime(generation: string, registryPath: string) {
  return desktopSelection(generation, registryPath);
}

/** Check a staged successor against the existing registry without initializing a replacement. */
export function openExistingDesktopRuntime(generation: string, registryPath: string) {
  return desktopSelection(generation, registryPath, undefined, false);
}

/** Explicit trusted-host upgrade only; no model operation can replace the central generation. */
export async function upgradeDesktopRuntime(generation: string, registryPath: string, request: DesktopUpgrade,
    verifyPrepared?: (selection: ReturnType<typeof desktopSelection>) => void) {
  const installed = inspectRuntimeGeneration(generation);
  if (realpathSync(fileURLToPath(import.meta.url)) !== join(installed.directory, "node_modules/@organta/project-governance/dist/engine/src/desktop-api-v1.js"))
    throw new Error("desktop-setup-package-mismatch");
  let selection: ReturnType<typeof desktopSelection> | undefined;
  await upgradeDesktopGeneration(installed.directory, registryPath, request, state => {
    try {
      selection = desktopSelection(installed.directory, registryPath, state.maintenance ? request.operationId : undefined);
      verifyPrepared?.(selection);
    } catch (cause) {
      if (!state.maintenance) throw cause;
      throw Object.assign(new Error(cause instanceof Error ? cause.message : "The activated runtime failed readback", { cause }),
        { code: "desktop-upgrade-readback-failed" });
    }
  });
  return selection!;
}

/** Trusted host recovery for a verified fault in this exact staged successor. */
export function rollbackDesktopRuntimeUpgrade(generation: string, registryPath: string, request: DesktopUpgrade,
    verifyPrevious: NonNullable<Parameters<typeof rollbackDesktopGeneration>[3]>) {
  const installed = inspectRuntimeGeneration(generation);
  if (realpathSync(fileURLToPath(import.meta.url)) !== join(installed.directory, "node_modules/@organta/project-governance/dist/engine/src/desktop-api-v1.js"))
    throw new Error("desktop-setup-package-mismatch");
  if (typeof verifyPrevious !== "function") throw new Error("desktop-rollback-compatibility-check-required");
  return rollbackDesktopGeneration(installed.directory, registryPath, request, verifyPrevious);
}

/** Trusted host preview for a legacy registration whose device number changed before enrollment recorded a volume. */
export function previewDesktopCheckoutRepair(generation: string, registryPath: string, projectId: string, workspace: string,
    hooksDirectory: string) {
  workspace = desktopSetupWorkspace(workspace);
  assertCheckoutRepairRegistry(registryPath);
  const registry = new RuntimeGenerations(registryPath);
  try {
    const reader = registry.acquire(`desktop-enrollment-preview:${projectId}`);
    try {
      if (realpathSync(generation) !== reader.directory) throw new Error("desktop-generation-migration-required");
      const runtime = desktopRuntimeFromReader(workspace, { kind: "desktop", registry: registryPath, ...reader });
      const { confirmation, projectIdentity, registration } = inspectLegacyCheckoutRepair(projectId, runtime, hooksDirectory, registry);
      return { confirmation, projectIdentity, commonDirectory: registration.enrollment.commonDirectory };
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

function assertCheckoutRepairRegistry(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1 || realpathSync(path) !== path)
    throw new Error("desktop-checkout-repair-unavailable");
  RuntimeGenerations.observeReaders(path);
}

function desktopSetupWorkspace(workspace: string) {
  workspace = realpathSync(workspace);
  if (existsSync(join(workspace, ".governance")) || existsSync(join(workspace, "config/governance/runtime.lock.yaml"))) {
    throw new Error("desktop-project-cutover-required");
  }
  return workspace;
}

/** Register a checkout in app data without writing to the checkout or its Git configuration. */
export function prepareDesktopApplicationProject(generation: string, registryPath: string, projectId: string, workspace: string) {
  if (!lstatSync(dirname(registryPath), { throwIfNoEntry: false })?.isDirectory())
    throw new Error("desktop-application-state-unavailable");
  const runtime = desktopSelection(generation, registryPath);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = registry.acquire(`desktop-application-enrollment:${projectId}`);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      const binding = applicationProjectBinding(projectId, workspace, runtime.registry);
      registry.bindDesktopProject(projectId, binding.commonFilesystemIdentity, reader, () => {
        if (hasLegacyDesktopEnrollment(binding.context.worktree, binding.commonDirectory, binding.linked))
          throw new Error("existing-desktop-enrollment");
        mkdirSync(join(dirname(binding.database), "evidence"), { recursive: true, mode: 0o700 });
        new Store(binding.database).close();
      });
      if (!lstatSync(binding.database, { throwIfNoEntry: false })?.isFile())
        throw new Error("desktop-application-state-unavailable");
      return { ...runtime, projectId, workspace: binding.context.worktree, worktreeId: binding.worktreeId,
        capabilities: DESKTOP_APPLICATION_CAPABILITIES,
        checkCapabilities: DESKTOP_APPLICATION_CHECK_CAPABILITIES,
        standaloneStorePresent: existsSync(join(binding.commonDirectory, "harness", "harness.db")),
        repository: { commonDirectory: binding.commonDirectory, filesystemIdentity: binding.commonFilesystemIdentity,
          storeDirectory: dirname(binding.database) } };
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

/** The trusted host provides the verified native artifact. No project file can select it. */
export function openDesktopKnowledge(generation: string, registryPath: string, artifact: MnemosOwnerArtifact) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const graph = new DesktopLocalKnowledge(artifact);
  const useProject = async <T>(projectId: string, workspace: string,
      use: (binding: DesktopEnrollment) => Promise<T>) => {
    const registry = new RuntimeGenerations(runtime.registry);
    try {
      const reader = acquireDesktopControllerReader(registry, projectId);
      try {
        if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
        const binding = openDesktopApplicationProject(projectId, workspace, runtime.registry);
        return await use(binding);
      } finally { registry.release(reader.token, reader.owner); }
    } finally { registry.close(); }
  };
  return {
    syncProject: (projectId: string, workspace: string, signal: AbortSignal) =>
      useProject(projectId, workspace, binding => graph.sync(binding.projectId, binding.database, signal)),
    rebuildProject: (projectId: string, workspace: string, operationId: string, signal: AbortSignal) =>
      useProject(projectId, workspace, binding => graph.rebuild(binding.projectId, binding.database, operationId, signal)),
    maintainProject: (projectId: string, workspace: string, signal: AbortSignal) =>
      useProject(projectId, workspace, binding => graph.maintain(binding.projectId, binding.database, signal)),
    auditProject: (projectId: string, workspace: string, signal: AbortSignal, includeRecurring = true) =>
      useProject(projectId, workspace, binding => graph.audit(binding.projectId, binding.database, signal, includeRecurring)),
    lessonUsage: (projectId: string, workspace: string, input: Parameters<typeof readDesktopLessonUsage>[1]) =>
      useProject(projectId, workspace, async binding => readDesktopLessonUsage(binding, input)),
    lessonReviewPage: (projectId: string, workspace: string, input: Parameters<typeof readDesktopLessonReviewPage>[1], signal?: AbortSignal) =>
      useProject(projectId, workspace, async binding => readDesktopLessonReviewPage(binding, input, signal)),
    retrieve: (projectId: string, workspace: string, query: Parameters<DesktopLocalKnowledge["retrieve"]>[2], signal: AbortSignal) =>
      useProject(projectId, workspace, binding => graph.retrieve(binding.projectId, binding.database, query, signal)),
    close: () => graph.close(),
  };
}

/** Only trusted desktop host code can issue executable workflow grants. */
export async function approveDesktopWorkflow(generation: string, registryPath: string, projectId: string, workspace: string,
    approval: DesktopWorkflowApproval) {
  const runtime = desktopSelection(generation, registryPath);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = acquireDesktopControllerReader(registry, projectId);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
        const binding = openDesktopApplicationProject(projectId, workspace, runtime.registry);
        registry.markWritten(reader.token, reader.owner);
        return authorizeDesktopWorkflow(binding, approval);
      });
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

/** Drive or observe the original approved workflow through the same task and workspace owners. */
export async function driveDesktopWorkflow(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopWorkflowDispatch) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = acquireDesktopControllerReader(registry, projectId);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
        const binding = openDesktopApplicationProject(projectId, workspace, runtime.registry);
        registry.markWritten(reader.token, reader.owner);
        return driveApprovedDesktopWorkflow(binding, request);
      });
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

/** Observes or starts an exact local-only proposal at the approved assignment boundary. */
export async function driveDesktopLocalProposal(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopLocalProposal) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = acquireDesktopControllerReader(registry, projectId);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
        const binding = openDesktopApplicationProject(projectId, workspace, runtime.registry);
        registry.markWritten(reader.token, reader.owner);
        return driveApprovedLocalProposal(binding, request);
      });
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

/** Private evidence preview for a configured hosted successor. Never offered as a model tool. */
export function previewDesktopRepairHandoff(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopRepairHandoffInput, checkProfile: string) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = acquireDesktopControllerReader(registry, projectId);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      return withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () =>
        captureDesktopRepairHandoff(openDesktopApplicationProject(projectId, workspace, runtime.registry), request), checkProfile);
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

export function confirmDesktopRemoteRepair(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopRemoteRepair, checkProfile: string) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    binding => approveDesktopRemoteRepair(binding, request), checkProfile);
}

export async function driveDesktopRemoteRepair(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopRemoteRepair, checkProfile: string) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = acquireDesktopControllerReader(registry, projectId);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
        const binding = openDesktopApplicationProject(projectId, workspace, runtime.registry);
        registry.markWritten(reader.token, reader.owner);
        return driveApprovedDesktopRemoteRepair(binding, request);
      }, checkProfile);
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

/** A trusted host can accept the exact sealed proposal into its managed task checkout. */
export function applyDesktopLocalProposal(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopProposalApply) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    binding => applyApprovedLocalProposal(binding, request, () => openDesktopApplicationProject(projectId, workspace, registryPath)));
}

/** Record an exact failed and passing pair around one governed proposal application. */
export function recordDesktopRepair(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopRepairRecord) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    binding => recordApprovedDesktopRepair(binding, request));
}

/** The application operator reviews the local advice before it can reach a worker. */
export function proposeDesktopLesson(generation: string, registryPath: string, projectId: string, workspace: string,
    request: DesktopLessonDraft) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace, binding => draftDesktopLesson(binding, request));
}

export function setDesktopLessonDisposition(generation: string, registryPath: string, projectId: string, workspace: string,
    request: Parameters<typeof decideDesktopLesson>[1]) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace, binding => decideDesktopLesson(binding, request));
}

export function acknowledgeDesktopLessonRevision(generation: string, registryPath: string, projectId: string, workspace: string,
    request: Parameters<typeof acknowledgeDesktopLesson>[1]) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace, binding => acknowledgeDesktopLesson(binding, request));
}

export function desktopTaskLesson(generation: string, registryPath: string, projectId: string, workspace: string, command: DesktopTaskLessonCommand) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    binding => desktopTaskLessonCommand(binding, command), undefined, command.action !== "read" && command.action !== "read-recall-evidence");
}

export function desktopGroundkeeperDisposition(generation: string, registryPath: string, projectId: string, workspace: string,
    input: FailureDisposition) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    enrollment => recordDesktopFailureDisposition(enrollment, input));
}

export function desktopGroundkeeperRecurring(generation: string, registryPath: string, projectId: string, workspace: string,
    signal?: AbortSignal) {
  signal?.throwIfAborted();
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace, enrollment => {
    const store = new Store(enrollment.database);
    try {
      const report = sweepDesktopRecurringFailures(store, enrollment.projectId, Date.now(), undefined, signal);
      const examples = report.episodes.filter(row => row.quiet || row.closed || row.accepted && row.repeated &&
        row.state !== "paused" && row.state !== "waived" && row.state !== "superseded")
        .sort((left, right) => left.lastProgress - right.lastProgress).slice(0, 16)
        .map(row => ({ task: row.task, criterion: row.criterion, opened: row.opened, area: row.area,
          lastProgress: row.lastProgress, attempts: row.failedAttempts,
          reason: row.quiet ? "quiet" as const : row.closed ? "closed-unverified" as const : "repeated-verified" as const }));
      signal?.throwIfAborted();
      return { start: report.start, cutoff: report.cutoff, partial: report.partial, scanning: report.scanning,
        openAreas: report.openAreas, areas: report.areas, examples,
        telemetry: readDesktopLearningTelemetry(store, enrollment.projectId, report.start, report.cutoff) };
    } finally { store.close(); }
  });
}

export function desktopRecallEvidence(generation: string, registryPath: string, projectId: string, workspace: string,
    scope: DesktopTaskLessonScope, operation: string) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    enrollment => openDesktopRecallEvidence(enrollment, scope, operation), undefined, false);
}

export function desktopRecallDisproof(generation: string, registryPath: string, projectId: string, workspace: string,
    scope: DesktopTaskLessonScope, operation: string, command: string) {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    enrollment => recordDesktopRecallDisproof(enrollment, scope, operation, command));
}

export async function desktopLessonReviewEvidence(generation: string, registryPath: string, projectId: string, workspace: string,
    scope: DesktopTaskLessonScope, repair: string) {
  // Load runner-owned evidence under the same generation that accepted the plan and receipts.
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  using held = new DisposableStack();
  const registry = held.adopt(new RuntimeGenerations(runtime.registry), value => value.close());
  const reader = acquireDesktopControllerReader(registry, projectId);
  held.defer(() => registry.release(reader.token, reader.owner));
  if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
  return captureDesktopLessonReview(openDesktopApplicationProject(projectId, workspace, runtime.registry), scope, repair);
}

export async function desktopLessonReview(generation: string, registryPath: string, projectId: string, workspace: string,
    command: DesktopLessonReviewCommand, checkProfile: string) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  using held = new DisposableStack();
  const registry = held.adopt(new RuntimeGenerations(runtime.registry), value => value.close());
  const reader = acquireDesktopControllerReader(registry, projectId);
  held.defer(() => registry.release(reader.token, reader.owner));
  if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
  const enrollment = openDesktopApplicationProject(projectId, workspace, runtime.registry);
  if (command.action === "approve" || command.action === "resume") registry.markWritten(reader.token, reader.owner);
  return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader },
    () => desktopLessonReviewCommand(enrollment, command), checkProfile);
}

/** Trusted desktop entry for design assignments and operator-approved documents. */
export async function desktopDesignAssignment(generation: string, registryPath: string, projectId: string, workspace: string,
    command: DesktopDesignCommand, checkProfile: string) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  using held = new DisposableStack();
  const registry = held.adopt(new RuntimeGenerations(runtime.registry), value => value.close());
  const reader = acquireDesktopControllerReader(registry, projectId);
  held.defer(() => registry.release(reader.token, reader.owner));
  if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
  const enrollment = openDesktopApplicationProject(projectId, workspace, runtime.registry);
  if (command.action === "approve" || command.action === "resume" || command.action === "apply-document" ||
      command.action === "recover-document" || command.action === "renew-allowance")
    registry.markWritten(reader.token, reader.owner);
  return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader },
    () => desktopDesignAssignmentCommand(enrollment, command), checkProfile);
}

export async function desktopFeatureReview(generation: string, registryPath: string, projectId: string, workspace: string,
    command: { action: "preview"; request: FeatureReviewRequest } |
      { action: "drive"; request: FeatureReviewRequest & { expected: string } } |
      { action: "read" | "resume"; request: Omit<FeatureReviewRequest, "operationId"> }, checkProfile: string) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  using held = new DisposableStack();
  const registry = held.adopt(new RuntimeGenerations(runtime.registry), value => value.close());
  const reader = acquireDesktopControllerReader(registry, projectId);
  held.defer(() => registry.release(reader.token, reader.owner));
  if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
  return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
    const enrollment = openDesktopApplicationProject(projectId, workspace, runtime.registry);
    if (command.action === "preview") return previewDesktopFeatureReview(enrollment, command.request);
    if (command.action === "read") return resumeDesktopFeatureReview(enrollment, command.request, false);
    if (command.action === "resume") {
      registry.markWritten(reader.token, reader.owner);
      return resumeDesktopFeatureReview(enrollment, command.request, true);
    }
    if (command.action !== "drive") throw new Error("desktop-feature-review-request-invalid");
    registry.markWritten(reader.token, reader.owner);
    return driveDesktopFeatureReview(enrollment, command.request);
  }, checkProfile);
}

export async function desktopReleaseRehearsal(generation: string, registryPath: string, projectId: string, workspace: string,
    command: { action: "preview"; request: Omit<DesktopRehearsalRequest, "candidateCommit" | "expectedEvidence"> } |
      { action: "approve"; request: DesktopRehearsalRequest } | { action: "run" | "observe"; taskId: string; operationId: string } |
      { action: "read"; taskId: string; operationId?: string },
    checkProfile: string) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = acquireDesktopControllerReader(registry, projectId);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
        const binding = openDesktopApplicationProject(projectId, workspace, runtime.registry);
        if (command.action === "read") return readDesktopRehearsal(binding, command.taskId, command.operationId);
        registry.markWritten(reader.token, reader.owner);
        if (command.action === "preview") return previewDesktopRehearsal(binding, command.request);
        if (command.action === "approve") return approveDesktopRehearsal(binding, command.request);
        if (command.action === "run" || command.action === "observe")
          return runDesktopRehearsal(binding, command.taskId, command.operationId, command.action === "observe");
        throw new Error("desktop-release-rehearsal-invalid");
      }, checkProfile);
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

/** Release workflows use trusted operator confirmation and the same runtime reader as checks. */
export async function desktopReleaseWorkflow(generation: string, registryPath: string, projectId: string, workspace: string,
    command: DesktopReleaseWorkflowCommand, checkProfile: string) {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  using held = new DisposableStack();
  const registry = held.adopt(new RuntimeGenerations(runtime.registry), value => value.close());
  const reader = acquireDesktopControllerReader(registry, projectId);
  held.defer(() => registry.release(reader.token, reader.owner));
  if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
  return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
    const enrollment = openDesktopApplicationProject(projectId, workspace, runtime.registry);
    if (command.action === "approve" || command.action === "resume") registry.markWritten(reader.token, reader.owner);
    return desktopReleaseWorkflowCommand(enrollment, command);
  }, checkProfile);
}

function withDesktopApplicationWrite<T>(generation: string, registryPath: string, projectId: string, workspace: string,
    operation: (binding: DesktopEnrollment) => T, checkProfile?: string, writes = true): T {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const registry = new RuntimeGenerations(runtime.registry);
  try {
    const reader = acquireDesktopControllerReader(registry, projectId);
    try {
      if (reader.directory !== runtime.generation) throw new Error("desktop-generation-migration-required");
      return withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, () => {
        const binding = openDesktopApplicationProject(projectId, workspace, runtime.registry);
        if (writes) registry.markWritten(reader.token, reader.owner);
        return operation(binding);
      }, checkProfile);
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}

/** The desktop only reads the currently enrolled project's canonical store. */
export function desktopProjectTelemetry(generation: string, registryPath: string, projectId: string, workspace: string,
    window: ProjectTelemetryWindow): ProjectTelemetryReport {
  return withDesktopApplicationWrite(generation, registryPath, projectId, workspace,
    enrollment => readDesktopProjectTelemetry(enrollment.database, enrollment.projectId, window), undefined, false);
}

/** Existing project-local owners require a deliberate consuming-host cutover. */
export async function prepareDesktopProject(generation: string, registryPath: string, projectId: string, workspace: string, hooksDirectory: string,
  checkPolicyDigest?: string, repairConfirmation?: string) {
  workspace = desktopSetupWorkspace(workspace);
  const runtime = desktopSelection(generation, registryPath, undefined, repairConfirmation === undefined);
  const registry = new RuntimeGenerations(runtime.registry), reader = registry.acquire(`desktop-enrollment:${projectId}`);
  try {
    return await withDesktopRuntime(workspace, { kind: "desktop", registry: runtime.registry, ...reader }, async () => {
      const active = desktopRuntimeFromReader(workspace, { kind: "desktop", registry: runtime.registry, ...reader });
      const policy = repairConfirmation === undefined ? checkPolicyDigest
        : saveLegacyCheckoutIdentity(projectId, active, hooksDirectory, registry, repairConfirmation, checkPolicyDigest);
      const binding = enrollDesktopProject(projectId, workspace);
      registry.bindLegacyDesktopReader(binding.commonFilesystemIdentity, reader);
      const installedHooks = installDesktopHooks(binding, active, hooksDirectory, policy);
      // Initialize the common store before independent controllers contend for their first task.
      if (installedHooks.checkPolicyDigest !== undefined && !existsSync(binding.database)) new Store(binding.database).close();
      return { ...runtime, projectId, workspace, worktreeId: binding.worktreeId, hooksDirectory: installedHooks.directory,
        ...(installedHooks.checkPolicyDigest === undefined ? {} : { checkPolicyDigest: installedHooks.checkPolicyDigest }),
        repository: { commonDirectory: binding.commonDirectory, filesystemIdentity: binding.commonFilesystemIdentity,
          storeDirectory: dirname(binding.database) } };
    });
  } finally { try { registry.release(reader.token, reader.owner); } finally { registry.close(); } }
}

/** Trusted operator action on the already enrolled worktree. */
export function finishDesktopWorktreeTask(generation: string, registryPath: string, projectId: string, workspace: string,
    worktreeId: string, expectedPolicy: string, request: DesktopWorktreeFinish) {
  return withDesktopWorktreeTask(generation, registryPath, projectId, workspace, worktreeId, expectedPolicy,
    enrollment => finishDesktopTask(enrollment.context, enrollment.database, request));
}

/** Continue a completed chat whose existing checkout is still enrolled. */
export function continueDesktopWorktreeTask(generation: string, registryPath: string, projectId: string, workspace: string,
    worktreeId: string, expectedPolicy: string, request: DesktopWorktreeFinish) {
  if (request.decision !== "accepted" && request.decision !== "cancelled") throw new Error("desktop-worktree-finish-invalid");
  return withDesktopWorktreeTask(generation, registryPath, projectId, workspace, worktreeId, expectedPolicy, enrollment =>
    forkReopenedDesktopTask(enrollment.context, enrollment.database, `refs/heads/${enrollment.context.branch}`,
      request.operation, request, request.decision));
}

function withDesktopWorktreeTask<T>(generation: string, registryPath: string, projectId: string, workspace: string,
    worktreeId: string, expectedPolicy: string, run: (enrollment: DesktopEnrollment) => T): T {
  const runtime = desktopSelection(generation, registryPath, undefined, false);
  const registry = new RuntimeGenerations(runtime.registry), reader = registry.acquire(`desktop-task-finish:${projectId}`);
  try {
    const enrollment = enrollDesktopProject(projectId, workspace, runtime.registry);
    if (!enrollment.linked || enrollment.worktreeId !== worktreeId || enrollment.context.worktree !== workspace)
      throw new Error("desktop-worktree-finish-enrollment-changed");
    assertDesktopGitConfiguration(workspace);
    const active = desktopRuntimeFromReader(workspace, { kind: "desktop", registry: runtime.registry, ...reader });
    const hooks = inspectDesktopHooks(workspace, active, true);
    if (!hooks.checkPolicyDigest || hooks.checkPolicyDigest !== expectedPolicy) throw new Error(DESKTOP_CHECK_POLICY_REQUIRED);
    return run(enrollment);
  } finally { try { registry.release(reader.token, reader.owner); } finally { registry.close(); } }
}

function assertDesktopWorktreeReady(binding: DesktopEnrollment, destination: string, branch: string, base: string, registry: string) {
  const checkout = binding.applicationRegistry ? openDesktopApplicationProject(binding.projectId, destination, registry)
    : enrollDesktopProject(binding.projectId, destination, registry);
  if (!checkout.linked || checkout.commonDirectory !== binding.commonDirectory || checkout.database !== binding.database ||
      checkout.commonFilesystemIdentity !== binding.commonFilesystemIdentity)
    throw new Error("desktop-worktree-not-ready");
  assertDesktopGitConfiguration(destination);
  const git = (args: string[]) => execFileSync(DESKTOP_GIT_EXECUTABLE, args, { cwd: destination, encoding: "utf8", timeout: 15000,
    env: { ...desktopGitEnvironment({}), GIT_OPTIONAL_LOCKS: "0" } }).trim();
  const admin = git(["rev-parse", "--absolute-git-dir"]);
  if (lstatSync(join(admin, "locked"), { throwIfNoEntry: false }) || !lstatSync(join(admin, "index"), { throwIfNoEntry: false })?.isFile() ||
      git(["symbolic-ref", "HEAD"]) !== `refs/heads/${branch}` || git(["rev-parse", "HEAD^{commit}"]) !== base ||
      git(["status", "--porcelain=v1", "--untracked-files=all"])) throw new Error("desktop-worktree-not-ready");
  return checkout;
}

/** Trusted host only. Git owns creation of the checkout and its new branch. */
export async function createDesktopWorktree(generation: string, registryPath: string, projectId: string, workspace: string,
  destination: string, operation: string, base: string, expectedPolicy: string) {
  await provisionDesktopWorktree(generation, registryPath, projectId, workspace, destination, operation, base, expectedPolicy);
}

/** The trusted host creates a managed checkout without installing a repository launcher or hooks. */
export async function createDesktopApplicationWorktree(generation: string, registryPath: string, projectId: string, workspace: string,
  destination: string, operation: string, base: string, expectedPolicy: string, checkProfile: string) {
  const profile = validateDesktopCheckSandbox(checkProfile);
  if (!profile || desktopCheckPolicyDigest(profile) !== expectedPolicy) throw new Error(DESKTOP_CHECK_POLICY_REQUIRED);
  await provisionDesktopWorktree(generation, registryPath, projectId, workspace, destination, operation, base, expectedPolicy, undefined, true);
}

/** Opening from a saved commit is distinct from forking the primary checkout's current HEAD. */
export async function reopenDesktopWorktree(generation: string, registryPath: string, projectId: string, workspace: string,
    retired: RetirementIntent, expectedPolicy: string, previous: RetiredDesktopTask) {
  const binding = await provisionDesktopWorktree(generation, registryPath, projectId, workspace, retired.source.root, retired.operation,
    retired.source.commit, expectedPolicy, { intent: retired, task: previous });
  if (!binding) throw new Error("desktop-reopened-task-binding-changed");
  return binding;
}

async function provisionDesktopWorktree(generation: string, registryPath: string, projectId: string, workspace: string,
  destination: string, operation: string, base: string, expectedPolicy: string,
    retired?: { intent: RetirementIntent; task: RetiredDesktopTask }, application = false) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(operation) ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(base) || !isAbsolute(destination) || /[\x00-\x1f]/u.test(destination))
    throw new Error("desktop-worktree-input-invalid");
  const runtime = initializeDesktopRuntime(generation, registryPath);
  const registry = new RuntimeGenerations(runtime.registry), reader = acquireDesktopControllerReader(registry, projectId);
  try {
    const binding = application ? openDesktopApplicationProject(projectId, workspace, runtime.registry)
      : enrollDesktopProject(projectId, workspace, runtime.registry);
    const root = binding.context.worktree;
    using lease = retired && lockDesktopWorktreeReopening(retired.intent, root, destination, operation, base);
    const fromRoot = relative(root, destination), toRoot = relative(destination, root);
    const outside = (path: string) => path === ".." || path.startsWith("../") || isAbsolute(path);
    const existing = lstatSync(destination, { throwIfNoEntry: false });
    if (!outside(fromRoot) || !outside(toRoot) || !outside(relative(binding.commonDirectory, destination)) ||
        destination !== join(realpathSync(dirname(destination)), "checkout") || existing && !existing.isDirectory())
      throw new Error("desktop-worktree-destination-unavailable");
    assertDesktopGitConfiguration(root);
    const active = desktopRuntimeFromReader(root, { kind: "desktop", registry: runtime.registry, ...reader });
    if (!application) {
      const hooks = inspectDesktopHooks(root, active, true);
      if (!hooks.checkPolicyDigest || hooks.checkPolicyDigest !== expectedPolicy) throw new Error(DESKTOP_CHECK_POLICY_REQUIRED);
    }
    const env = desktopGitEnvironment({});
    const branch = `ply/${operation}`;
    if (existing) {
      let checkout: DesktopEnrollment;
      try { checkout = assertDesktopWorktreeReady(binding, destination, branch, base, runtime.registry); }
      catch (cause) {
        throw new Error(retired ? "The saved checkout is incomplete or changed and needs reconciliation. Its files were left in place." :
          "desktop-worktree-not-ready", { cause });
      }
      if (application) recordManagedCheckout(checkout, operation, base);
      if (!retired) return;
      return forkReopenedDesktopTask(checkout.context, checkout.database, retired.intent.source.ref, operation, retired.task);
    }
    const gitOptions = { cwd: root, env, encoding: "utf8" as const, timeout: 5000 };
    const previous = spawnSync(DESKTOP_GIT_EXECUTABLE, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], gitOptions);
    if (previous.error || ![0, 1].includes(previous.status ?? -1)) throw new Error("desktop-worktree-branch-unavailable");
    const retry = previous.status === 0;
    if (retry && previous.stdout.trim() !== base) throw new Error("desktop-worktree-reserved-branch-changed");
    if (!retry && !retired && execFileSync(DESKTOP_GIT_EXECUTABLE, ["rev-parse", "--verify", "HEAD^{commit}"], gitOptions).trim() !== base)
      throw new Error("desktop-worktree-base-changed");
    if (retired) assertRetiredDesktopTask(binding.database, destination, retired.intent.source.ref, operation, retired.task);
    if (retry || retired) clearAbsentCheckoutIdentity(runtime.registry, destination, binding.commonDirectory);
    // The verified generated hooks have no checkout hook, and managed Git permits no external filters.
    const checkout = retry ? ["--", destination, branch] : ["-b", branch, "--", destination, base];
    const args = [...(application ? ["-c", "core.hooksPath=/dev/null"] : []), "worktree", "add", "--quiet", ...checkout];
    const launch = { cwd: root, env, timeout: 60000, maxBuffer: 64 * 1024 };
    if (lease) await new Promise<void>((resolve, reject) => {
      const child = spawn(DESKTOP_GIT_EXECUTABLE, args, {
        cwd: root, env, timeout: launch.timeout, killSignal: "SIGKILL", stdio: ["ignore", "ignore", "ignore", lease.fd],
      });
      let failure: Error | undefined;
      child.once("error", error => { failure = error; });
      child.once("close", code => {
        if (code === 0 && !failure) resolve();
        else reject(new Error("Git could not reopen the saved checkout. Any partial files were left in place.", { cause: failure }));
      });
    });
    else await promisify(execFile)(DESKTOP_GIT_EXECUTABLE, args, launch);
    const opened = assertDesktopWorktreeReady(binding, destination, branch, base, runtime.registry);
    if (application) recordManagedCheckout(opened, operation, base);
    if (retired) return forkReopenedDesktopTask(opened.context, opened.database, retired.intent.source.ref, operation, retired.task);
  } finally { try { registry.release(reader.token, reader.owner); } finally { registry.close(); } }
}

/** Trusted host only. The result describes an exact comparison and grants no Git write authority. */
export function previewDesktopIntegration(generation: string, registryPath: string, projectId: string,
  target: DesktopIntegrationTip, source: DesktopIntegrationTip, expectedPolicy: string) {
  const selection = initializeDesktopRuntime(generation, registryPath);
  const registry = new RuntimeGenerations(selection.registry);
  try {
    const reader = registry.acquire(`desktop-integration:${projectId}`);
    try {
      const enrollments = [target, source].map(({ root }) => {
        assertDesktopGitConfiguration(root);
        const enrolled = enrollDesktopProject(projectId, root, selection.registry);
        const runtime = desktopRuntimeFromReader(root, { kind: "desktop", registry: selection.registry, ...reader });
        const hooks = inspectDesktopHooks(root, runtime, true);
        if (hooks.enrollment.projectId !== projectId || !hooks.checkPolicyDigest || hooks.checkPolicyDigest !== expectedPolicy)
          throw new Error(DESKTOP_CHECK_POLICY_REQUIRED);
        return enrolled;
      });
      const [destination, origin] = enrollments;
      if (!origin?.linked || origin.commonFilesystemIdentity !== destination?.commonFilesystemIdentity)
        throw new Error("desktop-integration-repository-mismatch");
      const preview = planDesktopIntegration(target, source);
      for (const enrolled of enrollments) assertEnrollment(enrolled, selection.registry);
      return preview;
    } finally { registry.release(reader.token, reader.owner); }
  } finally { registry.close(); }
}
