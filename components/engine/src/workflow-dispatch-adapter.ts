/** Adapt one existing, host-authorized workflow without introducing another worker owner. */
import { join } from "node:path";
import type { DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import type { BoundedWorker, WorkerReadback } from "./controller-execution.ts";
import { digest } from "./core.ts";
import { WorkflowStore, type WorkflowRun } from "./workflow-store.ts";
import { dispatchWorkflow, observeWorkflow } from "./workflow-worker.ts";
import { workflowNativeResourceEvidence } from "./workflow-resource-evidence.ts";
import { ResourceRegistry, type Lease } from "./resources.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import type { RunBinding } from "./workflow-types.ts";

/** A task writer lease is separate from the named simulator and Metro leases owned by a workflow. */
export function assertWorkflowDispatchClaims(resources: readonly string[]) {
  if (!resources.length) return;
  const simulator = resources.filter(resource => /^ios-simulator:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(resource));
  const ports = resources.filter(resource => /^tcp:127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(resource) && Number(resource.split(":").at(-1)) <= 65535);
  if (simulator.length !== 1 || ports.length > 1 || simulator.length + ports.length !== resources.length)
    throw new Error("controller-workflow-lease-must-have-one-owner");
}

export function workflowDispatchWorker(options: {
  database: string; workersDirectory: string; resourceRegistry: string; binding: RunBinding;
  execution?: Parameters<typeof dispatchWorkflow>[4];
}): BoundedWorker {
  const { binding, database, workersDirectory, resourceRegistry } = options;
  assertWorkflowDispatchClaims(binding.recipe.resources);

  const assertBinding = (intent: DispatchIntent) => {
    if (intent.id !== binding.operationId || intent.taskId !== binding.taskId ||
        intent.taskVersion !== binding.taskVersion || intent.grant !== binding.authorityRef || intent.packetDigest !== digest(binding))
      throw new Error("controller-workflow-binding-changed");
  };
  const checkOriginal = (run: WorkflowRun, intent: DispatchIntent) => {
    if (digest(run.binding) !== intent.packetDigest || (intent.handle && intent.handle !== run.id))
      throw new Error("controller-original-workflow-changed");
  };
  return {
    async send(intent) {
      assertBinding(intent);
      const store = new WorkflowStore(database);
      try {
        // The workflow store validates the existing action grant before recording a new run.
        const run = store.submit(binding);
        checkOriginal(run, intent);
        if (run.state === "queued") dispatchWorkflow(database, run.id, workersDirectory, resourceRegistry, options.execution);
        return { state: "pending", handle: run.id };
      } finally { store.close(); }
    },
    async observe(intent): Promise<WorkerReadback> {
      assertBinding(intent);
      const store = new WorkflowStore(database);
      try {
        const run = store.readByOperation(intent.id);
        if (!run) return { state: "unknown" };
        checkOriginal(run, intent);
        const directory = join(workersDirectory, run.id);
        const original = observeWorkflow(directory);
        checkOriginal(original.run, intent);
        if (original.run.id !== run.id) throw new Error("controller-original-workflow-changed");
        const observedRun = original.run;
        if (original.worker === "stopped" || observedRun.state === "unknown") return { state: "unknown" };
        if (original.worker !== "terminal") return { state: "pending", handle: run.id };
        const stages = store.stages(run.id);
        const outcomeReceipt = digest({ run: original.run, stages });
        try {
          const native = workflowNativeResourceEvidence(directory, observedRun, stages, true, true);
          native.assertCurrent();
          let ownerRelease: string | null = null;
          if (binding.recipe.resources.length) {
            const registry = new ResourceRegistry(resourceRegistry);
            try {
              const allocated = observedRun.owner ? registry.originalLeases(observedRun.id, observedRun.owner, observedRun.state === "blocked") : [];
              if (allocated.length) {
                const receipt = JSON.parse(narrativeFile(directory, "resource-cleanup.json")) as { runId: string; bindingDigest: string; leases: Lease[] };
                ownerRelease = digest(receipt);
                if (receipt.runId !== run.id || receipt.bindingDigest !== digest(observedRun.binding) ||
                    digest(receipt.leases) !== digest(allocated) || !registry.hasRelease(allocated, ownerRelease))
                  throw new Error("Original simulator release differs from the workflow");
              } else if (observedRun.state !== "blocked") throw new Error("Original simulator lease unavailable");
            } finally { registry.close(); }
          }
          return { state: "terminal", outcomeReceipt,
            cleanupReceipt: digest({ runId: run.id, commands: native.commands, ...(ownerRelease ? { ownerRelease } : {}) }) };
        } catch {
          // Keep the original outcome. Only the owning runner can supply closure of a possible write.
          return { state: "terminal", outcomeReceipt, cleanupReceipt: null };
        }
      } finally { store.close(); }
    },
  };
}
