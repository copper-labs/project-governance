/** Versioned desktop operations reuse canonical task handlers with explicit project enrollment.
 * The consuming application owns lifecycle; this component owns task and store identity checks. */

import { coworkCommit, coworkCommitStatus } from "./cowork-commit.ts";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { realpathSync, statSync, lstatSync, existsSync } from "node:fs";
import { isAbsolute, join, dirname, relative } from "node:path";
import { promisify } from "node:util";
import { defaultDbPath, withEnrolledWorkContext, type WorkContext } from "../../harness/src/store/location.ts";
import { coworkTaskStart, coworkTaskResume, assertRetiredDesktopTask, finishDesktopTask, forkReopenedDesktopTask,
  type DesktopWorktreeFinish, type RetiredDesktopTask } from "./cowork-tasks.ts";
import { withCoworkBinding, type CoworkBinding } from "./cowork-binding.ts";
import { coworkCheckpoint } from "./cowork-command.ts";
import { coworkCheckStart, coworkCheckObserve } from "./cowork-checks.ts";
import { contextRouteCommand } from "./context-route-command.ts";
import { COWORK_INPUTS } from "./cowork-request.ts";
import { schemaErrors } from "./schema-validation.ts";
import { digest, object, text, fileDigest } from "./core.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { activeDesktopRuntime, withDesktopRuntime, desktopRuntimeFromReader, desktopRuntimeCheckSandbox, desktopRuntimeReader, desktopWorktreeIdentity } from "./desktop-runtime.ts";
import { assertDesktopGitConfiguration, assertDesktopGitEnvironment, assertDesktopGitIdentity, desktopGitEnvironment, DESKTOP_GIT_EXECUTABLE, DESKTOP_GIT_HOOKS_REFUSED, DESKTOP_GIT_REFUSALS } from "./desktop-git-configuration.ts";
import { DESKTOP_CHECK_POLICY_REQUIRED, requireDesktopCheckPolicy } from "./desktop-check-sandbox.ts";
import { inspectDesktopHooks, inspectLegacyCheckoutRepair, installDesktopHooks, registeredDesktopCheckPolicy, saveLegacyCheckoutIdentity } from "./desktop-hooks.ts";
import { fileURLToPath } from "node:url";
import { upgradeDesktopGeneration, type DesktopUpgrade } from "./desktop-upgrade.ts";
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

export interface DesktopEnrollment {
  projectId: string;
  worktreeId: string;
  context: WorkContext;
  commonDirectory: string;
  database: string;
  filesystemIdentity: string;
  commonFilesystemIdentity: string;
  linked: boolean;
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

/** Trusted host enrollment, not a model operation. No runtime or database comes from request bytes. */
export function enrollDesktopProject(projectId: string, root: string, registry: string | null | undefined = desktopRuntimeReader()?.registry): DesktopEnrollment {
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
  const storeDirectory = join(commonDirectory, "harness"), database = join(storeDirectory, "harness.db");
  verifyStorePath(storeDirectory, true);
  verifyStorePath(join(storeDirectory, "desktop-requests"), true);
  for (const suffix of ["", "-wal", "-shm", "-journal"]) verifyStorePath(`${database}${suffix}`, false);
  const commonFilesystemIdentity = commonIdentity ?? (registry == null ? undefined : readDesktopRepositoryAlias(registry, commonDirectory)) ?? identity(commonDirectory);
  return { projectId, worktreeId: digest(context.locator), context, commonDirectory, database,
    filesystemIdentity: `${rootIdentity ?? identity(root)}:${commonFilesystemIdentity}`, commonFilesystemIdentity, linked: admin !== commonDirectory };
}

function assertEnrollment(binding: DesktopEnrollment, registry?: string) {
  const current = enrollDesktopProject(binding.projectId, binding.context.worktree, registry);
  if (current.worktreeId !== binding.worktreeId || current.database !== binding.database ||
      current.commonDirectory !== binding.commonDirectory || current.filesystemIdentity !== binding.filesystemIdentity) {
    throw new Error("desktop-enrollment-changed");
  }
  return current.context;
}

const operations: Record<string, string> = {
  "task.start": "task-start", "task.resume": "task-resume", "task.show": "task-show", "task.checkpoint": "task-checkpoint",
  "context.read": "context", "check.start": "check-start", "check.status": "check-status",
  "check.output": "check-output", "check.cancel": "check-cancel", "commit.start": "commit", "commit.status": "commit-status",
};

type DesktopResponseIdentity = { protocol: 1; requestId: string; projectId: string; worktreeId: string };
type DesktopSuccess<Payload> = DesktopResponseIdentity & { status: "succeeded"; result: Payload; error?: never };
type DesktopResponse<Payload> = DesktopSuccess<Payload> | (DesktopResponseIdentity &
  { status: "failed"; error: { code: string; revision?: number; remainingItems?: number; remainingBytes?: number }; result?: never });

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
    const store = new Store(binding.database, { readOnly: read && existsSync(binding.database) });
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

/** Calls the same canonical task/evidence owners as existing adapters, under an honest desktop identity. */
export async function desktopOperation(binding: DesktopEnrollment, raw: unknown) {
  const input = object(raw);
  if (Object.keys(input).some(k => !["protocol", "requestId", "projectId", "worktreeId", "operation", "taskId", "expectedRevision", "params"].includes(k)) ||
      input.protocol !== 1 || input.projectId !== binding.projectId || input.worktreeId !== binding.worktreeId) {
    throw new Error("desktop-request-binding-mismatch");
  }
  const requestId = text(input.requestId, "request ID", 160), operation = text(input.operation, "operation", 160);
  const context = assertEnrollment(binding);
  if (isDesktopRetentionOperation(operation))
    return { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId,
      ...desktopCheckRetentionOperation(binding, input, operation) };
  const profile = desktopRuntimeCheckSandbox();
  const isolatedGit = profile !== undefined && ["context.read", "check.start", "commit.start"].includes(operation);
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
      if (checkRuntime) {
        checkingHooks = isolatedGit;
        const registration = inspectDesktopHooks(context.worktree, checkRuntime, isolatedGit);
        checkingHooks = false;
        requireDesktopCheckPolicy(registration.checkPolicyDigest, profile);
      } else if (startsCheck) requireDesktopCheckPolicy(registeredDesktopCheckPolicy(binding), undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const code = checkingHooks && message !== DESKTOP_CHECK_POLICY_REQUIRED ? DESKTOP_GIT_HOOKS_REFUSED : message;
      if (code !== DESKTOP_CHECK_POLICY_REQUIRED && !DESKTOP_GIT_REFUSALS.includes(code)) throw error;
      return { protocol: 1 as const, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId,
        status: "failed" as const, error: { code } };
    }
  }
  if (isDesktopInstructionOperation(operation)) return desktopInstructions(binding, input, operation, requestId);
  const params = object(input.params);
  const result = await withEnrolledWorkContext(context, binding.database, async () => {
    if (defaultDbPath(context.worktree) !== binding.database) throw new Error("desktop-store-binding-mismatch");
    if (operation === "project.bind") {
      if (Object.keys(params).length) throw new Error("desktop-request-invalid");
      return { projectId: binding.projectId, worktreeId: binding.worktreeId, locator: context.locator };
    }
    const mapped = operations[operation];
    if (!mapped) throw new Error("desktop-operation-unsupported");
    if (Object.keys(params).some(k => ["project_id", "task_id", "expected_version"].includes(k))) throw new Error("desktop-reserved-parameter");
    const value: Record<string, unknown> = { ...params, project_id: binding.projectId,
      ...(input.taskId === undefined ? {} : { task_id: input.taskId }),
      ...(input.expectedRevision === undefined ? {} : { expected_version: input.expectedRevision }) };
    const schema = structuredClone(COWORK_INPUTS[mapped]!) as { properties: Record<string, unknown> };
    if (schema.properties.session) schema.properties.session = { type: "string", pattern: "^desktop:[a-f0-9-]{36}$" };
    if (operation === "context.read") {
      schema.properties.retrieval = { enum: ["none", "local"] };
      schema.properties.project_instructions = { type: "object", additionalProperties: false, required: ["repository_id", "revision", "digest", "maximum_optional_bytes"], properties: {
        repository_id: { type: "string", maxLength: 36 }, revision: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        digest: { type: "string", pattern: "^sha256:[a-f0-9]{64}$" }, maximum_optional_bytes: { type: "integer", minimum: 0, maximum: 256 * 1024 },
      } };
    }
    if (schemaErrors(schema, value).length) throw new Error("desktop-request-invalid");
    if (operation === "task.start") return coworkTaskStart(context.worktree, value as unknown as Parameters<typeof coworkTaskStart>[1], "desktop");
    if (operation === "task.resume") return coworkTaskResume(context.worktree, value as unknown as Parameters<typeof coworkTaskResume>[1], "desktop");
    const taskBinding = value as unknown as CoworkBinding;
    if (operation === "task.checkpoint") return coworkCheckpoint(context.worktree, taskBinding, value);
    if (operation === "context.read") {
      const expected = value.project_instructions as { repository_id: string; revision: number; digest: string; maximum_optional_bytes: number } | undefined;
      const reference = withCoworkBinding(context.worktree, taskBinding, true, ({ store }) => {
        if (!expected) return undefined;
        const { repositoryId, revision, digest, instructions } = store.readProjectInstructions();
        if (repositoryId !== expected.repository_id || revision !== expected.revision || digest !== expected.digest)
          throw new Error("desktop-context-instructions-changed");
        return { repositoryId, revision, digest, items: instructions.map(({ id, revision }) => ({ id, revision })) };
      });
      return contextRouteCommand([`--task=${value.question as string}`, "--retrieval", value.retrieval as string,
        "--decision-task", taskBinding.task_id, "--revision", String(taskBinding.expected_version)],
        context.worktree, undefined, undefined, { session: taskBinding.session, allowUnbornWorkspace: true,
          ...(reference && expected ? { projectInstructions: reference, maximumOptionalBytes: expected.maximum_optional_bytes } : {}) });
    }
    if (operation === "commit.start") return coworkCommit(context.worktree, value as unknown as Parameters<typeof coworkCommit>[1]);
    if (operation === "commit.status") return coworkCommitStatus(context.worktree, value as unknown as Parameters<typeof coworkCommitStatus>[1]);
    if (operation === "check.start") return coworkCheckStart(context.worktree, value as unknown as Parameters<typeof coworkCheckStart>[1]);
    if (["check.status", "check.output", "check.cancel"].includes(operation)) {
      return coworkCheckObserve(context.worktree, value as unknown as Parameters<typeof coworkCheckObserve>[1], mapped);
    }
    return withCoworkBinding(context.worktree, taskBinding, false, ({ store }) => ({
      task: store.readTask(taskBinding.task_id), checkpoint: store.latestCheckpoint(taskBinding.task_id),
      usage: store.usageTotals(taskBinding.task_id), evidence: store.listEvidence(taskBinding.task_id),
    }));
  });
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

/** Explicit trusted-host upgrade only; no model operation can replace the central generation. */
export async function upgradeDesktopRuntime(generation: string, registryPath: string, request: DesktopUpgrade) {
  const installed = inspectRuntimeGeneration(generation);
  if (realpathSync(fileURLToPath(import.meta.url)) !== join(installed.directory, "node_modules/@organta/project-governance/dist/engine/src/desktop-api-v1.js"))
    throw new Error("desktop-setup-package-mismatch");
  let selection: ReturnType<typeof desktopSelection> | undefined;
  await upgradeDesktopGeneration(installed.directory, registryPath, request, state => {
    selection = desktopSelection(installed.directory, registryPath, state.maintenance ? request.operationId : undefined);
  });
  return selection!;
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
  const checkout = enrollDesktopProject(binding.projectId, destination, registry);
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

/** Opening from a saved commit is distinct from forking the primary checkout's current HEAD. */
export async function reopenDesktopWorktree(generation: string, registryPath: string, projectId: string, workspace: string,
    retired: RetirementIntent, expectedPolicy: string, previous: RetiredDesktopTask) {
  const binding = await provisionDesktopWorktree(generation, registryPath, projectId, workspace, retired.source.root, retired.operation,
    retired.source.commit, expectedPolicy, { intent: retired, task: previous });
  if (!binding) throw new Error("desktop-reopened-task-binding-changed");
  return binding;
}

async function provisionDesktopWorktree(generation: string, registryPath: string, projectId: string, workspace: string,
  destination: string, operation: string, base: string, expectedPolicy: string, retired?: { intent: RetirementIntent; task: RetiredDesktopTask }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(operation) ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(base) || !isAbsolute(destination) || /[\x00-\x1f]/u.test(destination))
    throw new Error("desktop-worktree-input-invalid");
  const runtime = initializeDesktopRuntime(generation, registryPath);
  const registry = new RuntimeGenerations(runtime.registry), reader = registry.acquire(`desktop-worktree:${projectId}`);
  try {
    const binding = enrollDesktopProject(projectId, workspace, runtime.registry);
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
    const hooks = inspectDesktopHooks(root, active, true);
    if (!hooks.checkPolicyDigest || hooks.checkPolicyDigest !== expectedPolicy) throw new Error(DESKTOP_CHECK_POLICY_REQUIRED);
    const env = desktopGitEnvironment({});
    const branch = `ply/${operation}`;
    if (existing) {
      let checkout: DesktopEnrollment;
      try { checkout = assertDesktopWorktreeReady(binding, destination, branch, base, runtime.registry); }
      catch (cause) {
        throw new Error(retired ? "The saved checkout is incomplete or changed and needs reconciliation. Its files were left in place." :
          "desktop-worktree-not-ready", { cause });
      }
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
    const args = ["worktree", "add", "--quiet", ...checkout];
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
