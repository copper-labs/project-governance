import { releaseRecoveredWorkflowReader } from "./workflow-reader-recovery.ts";
import { reconcileReleasedWorkflow, type WorkflowCleanupReceipt } from "./workflow-resource-recovery.ts";
import { parseArgs } from "node:util";
import { join } from "node:path";
import { statSync } from "node:fs";
import { narrativeFile } from "./narrative-inputs.ts";
import { recipeDigest, type RunState } from "./workflow-types.ts";
import { resolveWorkflowRecipe } from "./workflow-catalog.ts";
import { WorkflowStore, type WorkflowRun, type WorkflowStage } from "./workflow-store.ts";
import { assertBuildCleanupAdmission } from "./workflow-cleanup-observation.ts";
import { dispatchWorkflow, rearmDeviceWaiters } from "./workflow-worker.ts";
import { ResourceRegistry, resourceRegistryPath } from "./resources.ts";
import { checkRunRoot } from "./check-run.ts";
import { maybePruneExpiredState } from "./state-retention.ts";

/** Host authorization already lives in the task ledger; this entry point cannot create an authorized action. */
export function workflowCommand(command: string, args: string[]): {run:WorkflowRun;stages?:WorkflowStage[];workerDirectory?:string;cleanupBlocker?:unknown;deviceWait?:unknown} {
  const submitting = command === "workflow-submit";
  if (!["workflow-submit", "workflow-status", "workflow-cancel", "workflow-reconcile-cleanup"].includes(command)) throw new Error("Unknown workflow command");
  const names = submitting
    ? ["database", "task", "task-version", "action", "recipe", "authority", "operation-id"]
    : ["database", "run", ...(command === "workflow-cancel" ? ["authority"] : command === "workflow-reconcile-cleanup" ? ["revision", "receipt", "registry", "worker-directory"] : [])];
  const options: Record<string, { type: "string" }> = Object.fromEntries(names.map(name => [name, { type: "string" }]));
  const { values } = parseArgs({ args, strict: true, allowPositionals: false, options });
  if (!values.database || !statSync(values.database).isFile()) throw new Error("Existing task ledger required");
  const store = new WorkflowStore(values.database);
  try {
    if (!submitting) {
      if (!values.run) throw new Error("Workflow run ID required");
      if (command === "workflow-reconcile-cleanup") {
        const revision = Number(values.revision);
        if (!values.revision || !/^\d+$/u.test(values.revision) || !Number.isSafeInteger(revision) || !values.receipt)
          throw new Error("Current workflow revision and cleanup receipt required");
        const path = values.registry ?? resourceRegistryPath();
        if (!statSync(path).isFile()) throw new Error("Existing resource registry required");
        const receipt = JSON.parse(narrativeFile(process.cwd(), values.receipt)) as WorkflowCleanupReceipt;
        const registry = new ResourceRegistry(path);
        try { reconcileReleasedWorkflow(store, registry, values.run, revision, receipt); }
        finally { registry.close(); }
        if (values["worker-directory"]) releaseRecoveredWorkflowReader(values["worker-directory"],values.database,store.read(values.run));
      }
      if (command === "workflow-cancel") {
        if (!values.authority) throw new Error("Cancellation authority required");
        store.cancel(values.run, values.authority);
        if (store.read(values.run).state==="queued" || store.read(values.run).state==="running") {
          try { rearmDeviceWaiters(resourceRegistryPath(),join(checkRunRoot(),"..","workflows"),undefined,values.run); }
          catch { /* The durable cancel flag still prevents admission. */ }
        }
      }
      const run = store.read(values.run);
      const cleanupBlocker=store.cleanupBlocker(run.id);
      const wait = run.state === "queued" ? store.deviceWait(run.id) : null;
      return { run, stages: store.stages(run.id), ...(wait ? {deviceWait:wait} : {}), ...(cleanupBlocker?{cleanupBlocker}:{}) };
    }
    const version = Number(values["task-version"]);
    if (!values.task || !Number.isSafeInteger(version) || version < 1 || !values.action || !values.recipe || !values.authority || !values["operation-id"]) throw new Error("Complete workflow binding required");
    const recipe = resolveWorkflowRecipe(JSON.parse(narrativeFile(process.cwd(), values.recipe)));
    assertBuildCleanupAdmission(recipe);
    const run = store.submit({ taskId: values.task, taskVersion: version, actionId: values.action, authorityRef: values.authority,
      recipe, recipeDigest: recipeDigest(recipe), operationId: values["operation-id"] });
    const workerDirectory = dispatchWorkflow(values.database, run.id, join(checkRunRoot(), "..", "workflows"), resourceRegistryPath(),undefined,true);
    maybePruneExpiredState();
    return { run, workerDirectory };
  } finally { store.close(); }
}

/** Pending work must not be mistaken for successful verification by shell callers. */
export function workflowExitCode(state: RunState): number {
  if (state === "succeeded") return 0;
  return ["queued", "running", "reconciling"].includes(state) ? 2 : 1;
}
