/** Trusted desktop callers grant a bounded recipe against an exact registered plan and runtime. */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fileDigest } from "./core.ts";
import { desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { activeDesktopRuntime } from "./desktop-runtime.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { assertWorkflowDispatchClaims } from "./workflow-dispatch-adapter.ts";
import { WorkflowStore } from "./workflow-store.ts";
import { parseRecipe, recipeDigest } from "./workflow-types.ts";
import { approvedDesktopAssignment, approvedDesktopPlan, desktopPlanSource } from "./desktop-task-plan.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";

export interface DesktopWorkflowApproval {
  taskId: string;
  expectedRevision: number;
  session: string;
  enrollmentId: string;
  expiresAt: string;
  planDigest: string;
  assignment?: { item: string; stage: string };
  recipe: unknown;
}

export function authorizeDesktopWorkflow(binding: DesktopEnrollment, approval: DesktopWorkflowApproval) {
  const { database, context, applicationRegistry } = binding;
  const workspace = context.worktree, runtime = activeDesktopRuntime(workspace);
  if (!applicationRegistry || !runtime || runtime.registry !== applicationRegistry || !context.branch)
    throw new Error("Desktop workflow requires a current application project runtime");
  const recipe = parseRecipe(approval.recipe);
  if (approval.assignment) assertWorkflowDispatchClaims(recipe.resources);
  if (recipe.workspace !== workspace || !recipe.inputs.length ||
      Object.values(recipe.operations).some(operation => operation.credentialEnv?.length))
    throw new Error("Desktop workflow recipe exceeds its project");
  const { branch } = context;
  return withEnrolledWorkContext(context, database, () => {
    const plan = withCoworkBinding(workspace, { task_id: approval.taskId,
      expected_version: approval.expectedRevision, session: approval.session }, true, ({ store, assertPaths }) => {
      assertPaths(recipe.inputs.map(input => input.path));
      assertPaths(Object.values(recipe.operations).map(operation => operation.cwd));
      if (approval.assignment) return approvedDesktopAssignment(store, approval.taskId, workspace, {
        ...approval.assignment, planDigest: approval.planDigest,
      });
      const reference = approvedDesktopPlan(store, approval.taskId);
      if (reference.definition_digest !== approval.planDigest)
        throw new Error("Desktop workflow plan approval changed");
      return reference;
    });
    const sourceDigests = new Map<string, string>();
    desktopPlanSource(workspace, plan, sourceDigests);
    const guards = new Map(recipe.inputs.map(input => [input.path, input.digest]));
    if ([...sourceDigests].some(([path, sha]) => guards.get(path) !== sha))
      throw new Error("Workflow recipe must guard the exact approved plan and specification bytes");
    const selected = inspectRuntimeGeneration(runtime.directory);
    const packagePath = join(selected.directory, "node_modules/@organta/project-governance");
    const publicEntry = join(dirname(fileURLToPath(import.meta.url)), "host-api-v1.js");
    const gitDirectory = execFileSync("/usr/bin/git", ["-C", workspace, "rev-parse", "--absolute-git-dir"], {
      encoding: "utf8", env: desktopGitEnvironment({}), timeout: 5000,
    }).trim();
    const grants = new WorkflowStore(database);
    try {
      return grants.authorizeWorkflowGrant({
        enrollmentId: approval.enrollmentId, sessionId: approval.session, workspace, database,
        ...(approval.assignment ? { assignment: { ...approval.assignment, planDigest: approval.planDigest,
          recipeDigest: recipeDigest(recipe) } } : {}),
        identity: {
          gitDirectory, branch, package: packagePath, version: selected.runtimeVersion, lockDigest: selected.lockDigest,
          exportDigest: fileDigest(publicEntry), packageDigest: fileDigest(join(packagePath, "package.json")),
          launcherDigest: fileDigest(join(dirname(publicEntry), "desktop-stdio.js")),
          desktop: { registry: applicationRegistry, generation: selected.directory, projectId: binding.projectId,
            repositoryIdentity: binding.commonFilesystemIdentity, artifactDigest: selected.archiveDigest },
        },
        policyRevision: recipe.policyRevision, operations: recipe.operations, resources: recipe.resources,
        inputRoots: [workspace], immutableInputs: recipe.inputs,
        requiredResources: Object.fromEntries(Object.keys(recipe.operations).map(id => [id, recipe.resources])),
        expiresAt: approval.expiresAt, maxRunMs: recipe.deadlineMs, maxStageMs: Math.max(...recipe.stages.map(stage => stage.deadlineMs)),
        receiptPath: join(dirname(database), "workflow-grants"),
      }, { taskId: approval.taskId, taskVersion: approval.expectedRevision });
    } finally { grants.close(); }
  });
}
