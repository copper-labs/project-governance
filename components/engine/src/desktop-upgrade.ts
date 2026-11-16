/** Trusted desktop generation replacement reuses the installation registry and backup owner.
 * It never edits task stores, clears readers or treats an old generation as a second dispatcher. */
import { existsSync, realpathSync } from "node:fs";
import { digest } from "./core.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { backupRuntimeState } from "./runtime-backup.ts";
import { inspectRuntimeBackup } from "./runtime-backup-inspection.ts";
import { activateBackedRuntime } from "./runtime-activation.ts";

export interface DesktopUpgrade {
  previousGeneration: string;
  operationId: string;
  backupDirectory: string;
}

export async function upgradeDesktopGeneration(generation: string, registryPath: string, request: DesktopUpgrade,
  readback: (state: ReturnType<RuntimeGenerations['state']>) => void = () => { inspectRuntimeGeneration(generation); }) {
  if (!request || Object.keys(request).some(key => !["previousGeneration", "operationId", "backupDirectory"].includes(key)) ||
      typeof request.previousGeneration !== "string" || typeof request.backupDirectory !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(request.operationId)) throw new Error("desktop-upgrade-request-invalid");
  const candidate = inspectRuntimeGeneration(generation), previous = realpathSync(request.previousGeneration);
  const registry = realpathSync(registryPath), inputs = [{ path: registry, kind: "sqlite" as const }];
  if (previous === candidate.directory) throw new Error("desktop-upgrade-successor-required");
  const owner = `desktop-upgrade:${digest({ registry, previous, candidate: candidate.directory, operation: request.operationId })}`;
  const generations = new RuntimeGenerations(registry);
  try {
    const state = generations.state();
    if (state.directory !== previous && state.directory !== candidate.directory) throw new Error("desktop-upgrade-generation-changed");
    if (state.directory === previous) {
      // An ordinary in-use refusal leaves the old generation available. Never clear stale readers.
      if (state.readers.length) throw new Error("desktop-upgrade-readers-not-drained");
      if (existsSync(request.backupDirectory) && !state.maintenance) throw new Error("desktop-upgrade-backup-directory-exists");
      generations.beginMaintenance(owner, state.revision, request.operationId);
      if (generations.state().readers.length) throw new Error("desktop-upgrade-readers-not-drained");
      if (!existsSync(request.backupDirectory)) await backupRuntimeState(registry, request.operationId, owner, inputs, request.backupDirectory);
    }
    const backup = inspectRuntimeBackup(request.backupDirectory);
    if (backup.generation !== previous || backup.maintenance.token !== request.operationId || backup.maintenance.owner !== owner)
      throw new Error("desktop-upgrade-backup-mismatch");
    const now = generations.state();
    if (now.directory === candidate.directory && !now.maintenance) {
      const operation = digest({ backup: backup.receiptDigest, candidate: candidate.directory, lock: candidate.lockDigest,
        tree: candidate.installedTree, inputs, token: request.operationId, owner });
      const committed = generations.activation(operation);
      if (!committed || committed.directory !== now.directory || committed.revision !== now.revision) throw new Error("desktop-upgrade-completion-mismatch");
      readback(now);
      return now;
    }
    activateBackedRuntime(registry, candidate.directory, request.backupDirectory, inputs, request.operationId, owner);
    readback(generations.state());
    generations.endMaintenance(request.operationId, owner);
    return generations.state();
  } catch (error) {
    const state = generations.state();
    if (state.directory === previous && (!state.maintenance || state.maintenance.token === request.operationId && state.maintenance.owner === owner)) {
      if (state.maintenance) generations.endMaintenance(request.operationId, owner);
      throw Object.assign(new Error(error instanceof Error ? error.message : "desktop-upgrade-refused", { cause: error }), { code: "desktop-upgrade-not-activated" });
    }
    throw error;
  } finally { generations.close(); }
}
