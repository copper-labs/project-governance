/** Trusted desktop generation replacement reuses the installation registry and backup owner. */
import { closeSync, constants, existsSync, fsyncSync, lstatSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync, statfsSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { digest } from "./core.ts";
import { assertDesktopSuccessor, RuntimeGenerations } from "./runtime-generations.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { backupRuntimeState, type BackupInput } from "./runtime-backup.ts";
import { inspectRuntimeBackup } from "./runtime-backup-inspection.ts";
import { activateBackedRuntime } from "./runtime-activation.ts";
import { assertDesktopStorageSettled, desktopStoragePlan, DesktopStorageUpgradeWaiting, prepareDesktopStoreCopies,
  discardUnpublishedDesktopCopies, readDesktopStoreCopies, removeInterruptedDesktopScratch, verifyDesktopPredecessorStores,
  verifySelectedDesktopCopy } from "./desktop-storage-upgrade.ts";

export interface DesktopUpgrade {
  previousGeneration: string;
  operationId: string;
  backupDirectory: string;
}

function desktopUpgradeIdentity(generation: string, registryPath: string, request: DesktopUpgrade) {
  if (!request || Object.keys(request).some(key => !["previousGeneration", "operationId", "backupDirectory"].includes(key)) ||
      typeof request.previousGeneration !== "string" || typeof request.backupDirectory !== "string" ||
      !isAbsolute(request.previousGeneration) || normalize(request.previousGeneration) !== request.previousGeneration ||
      typeof request.operationId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(request.operationId)) throw new Error("desktop-upgrade-request-invalid");
  const candidate = inspectRuntimeGeneration(generation), previous = request.previousGeneration;
  const registry = realpathSync(registryPath);
  if (previous === candidate.directory) throw new Error("desktop-upgrade-successor-required");
  const owner = `desktop-upgrade:${digest({ registry, previous, candidate: candidate.directory, operation: request.operationId })}`;
  return { candidate, previous, registry, owner };
}

type DesktopUpgradeIdentity = ReturnType<typeof desktopUpgradeIdentity>;

function desktopBackup(upgrade: DesktopUpgradeIdentity, request: DesktopUpgrade) {
  const backup = inspectRuntimeBackup(request.backupDirectory);
  if (backup.generation !== upgrade.previous || backup.maintenance.token !== request.operationId || backup.maintenance.owner !== upgrade.owner)
    throw new Error("desktop-upgrade-backup-mismatch");
  return backup;
}

function desktopActivation(upgrade: DesktopUpgradeIdentity, request: DesktopUpgrade, backup: ReturnType<typeof desktopBackup>,
  inputs: BackupInput[], stores: ReturnType<typeof prepareDesktopStoreCopies>) {
  const { candidate, owner } = upgrade;
  const ordered = [...inputs].sort((a, b) => a.path.localeCompare(b.path));
  return digest({ backup: backup.receiptDigest, candidate: candidate.directory, lock: candidate.lockDigest,
    tree: candidate.installedTree, inputs: ordered, token: request.operationId, owner, ...(stores.length ? { stores } : {}) });
}

async function desktopBackupUnderMaintenance(registry: string, request: DesktopUpgrade, owner: string, inputs: BackupInput[]) {
  const directory = dirname(request.backupDirectory);
  const prefix = `.desktop-backup-${request.operationId}-`;
  removeInterruptedDesktopScratch(directory, prefix);
  const temporary = mkdtempSync(join(directory, prefix));
  const prepared = join(temporary, "verified");
  try {
    await backupRuntimeState(registry, request.operationId, owner, inputs, prepared);
    renameSync(prepared, request.backupDirectory);
    const descriptor = openSync(directory, "r");
    try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

/** The host singleton covers ordinary startup. An OS-released SQLite lock also excludes concurrent trusted retries. */
async function holdDesktopUpgrade(registry: string) {
  const path = join(dirname(registry), ".desktop-upgrade-lock.db");
  closeSync(openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600));
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o077))
    throw new Error("desktop-upgrade-lock-unavailable");
  const lock = new DatabaseSync(path);
  const started = performance.now();
  try {
    for (;;) {
      try { lock.exec("BEGIN IMMEDIATE"); return lock; }
      catch (error) {
        if ((error as { errcode?: number }).errcode !== 5) throw error;
        if (performance.now() - started >= 1_000) {
          throw Object.assign(new Error("A Governance update is already in progress. Try again when it finishes."),
            { code: "desktop-upgrade-in-progress" });
        }
        // Let the other operation finish its readback even when both callers share a process.
        await delay(25);
      }
    }
  }
  catch (error) { lock.close(); throw error; }
}

export async function upgradeDesktopGeneration(generation: string, registryPath: string, request: DesktopUpgrade,
  readback: (state: ReturnType<RuntimeGenerations['state']>) => void = () => { inspectRuntimeGeneration(generation); }) {
  const upgrade = desktopUpgradeIdentity(generation, registryPath, request);
  const { candidate, previous, registry, owner } = upgrade;
  const generations = new RuntimeGenerations(registry);
  let lock: DatabaseSync | undefined, unpublished: ReturnType<typeof desktopStoragePlan> | undefined;
  try {
    lock = await holdDesktopUpgrade(registry);
    const state = generations.state();
    if (state.directory !== previous && state.directory !== candidate.directory) throw new Error("desktop-upgrade-generation-changed");
    const copies = desktopStoragePlan(generations, registry, previous, request.operationId);
    const inputs: BackupInput[] = [{ path: registry, kind: "sqlite" }, ...copies.map(({ source }) => ({ path: source, kind: "sqlite" as const }))];
    if (state.directory === previous) {
      if (state.maintenance?.token === request.operationId && state.maintenance.owner === owner) unpublished = copies;
      if (realpathSync(previous) !== previous) throw new Error("desktop-upgrade-generation-changed");
      // An ordinary in-use refusal leaves the old generation available. Never clear stale readers.
      if (state.readers.length) assertDesktopStorageSettled(copies, true);
      if (existsSync(request.backupDirectory) && !state.maintenance) throw new Error("desktop-upgrade-backup-directory-exists");
      if (generations.desktopArchiveSuperseded(candidate.archiveDigest))
        throw new Error("desktop-upgrade-superseded-archive");
      assertDesktopSuccessor(candidate, inspectRuntimeGeneration(previous));
      if (!existsSync(request.backupDirectory)) {
        const space = statfsSync(dirname(request.backupDirectory), { bigint: true });
        const registryBytes = lstatSync(registry, { bigint: true }).size;
        const walBytes = lstatSync(registry + "-wal", { bigint: true, throwIfNoEntry: false })?.size ?? 0n;
        const storeBytes = copies.reduce((total, { source }) => total + lstatSync(source, { bigint: true }).size +
          (lstatSync(source + "-wal", { bigint: true, throwIfNoEntry: false })?.size ?? 0n), 0n);
        // Leave room for the consistent SQLite image, its metadata and temporary journal pages.
        if (space.bavail * space.bsize < 2n * (registryBytes + walBytes) + 4n * storeBytes + 16n * space.bsize)
          throw new Error("Not enough disk space to back up the Governance registry");
      }
      generations.beginMaintenance(owner, state.revision, request.operationId);
      unpublished = copies;
      const drained = generations.state();
      if (drained.readers.length) assertDesktopStorageSettled(copies, true);
      const bound = desktopStoragePlan(generations, registry, previous, request.operationId);
      if (digest(bound) !== digest(copies)) throw new Error("desktop-store-upgrade-scope-changed");
      assertDesktopStorageSettled(copies, false);
      if (!existsSync(request.backupDirectory)) {
        if (copies.length) await desktopBackupUnderMaintenance(registry, request, owner, inputs);
        else await backupRuntimeState(registry, request.operationId, owner, inputs, request.backupDirectory);
      }
    }
    const backup = desktopBackup(upgrade, request);
    const now = generations.state();
    const stores = now.directory === previous ? prepareDesktopStoreCopies(copies, backup) : readDesktopStoreCopies(backup, copies, !!now.maintenance);
    const verifyReadback = (current: ReturnType<RuntimeGenerations["state"]>) => {
      try {
        for (const store of stores) {
          if (generations.desktopStoreName(store.projectId, candidate.directory) !== store.name)
            throw new Error("desktop-store-selection-changed");
          if (current.maintenance) verifySelectedDesktopCopy(store);
        }
        readback(current);
      } catch (cause) {
        if (!current.maintenance) throw cause;
        throw Object.assign(new Error(cause instanceof Error ? cause.message : "Desktop upgrade readback failed", { cause }),
          { code: "desktop-upgrade-readback-failed" });
      }
    };
    if (now.directory === candidate.directory && !now.maintenance) {
      const committed = generations.activation(desktopActivation(upgrade, request, backup, inputs, stores));
      if (!committed || committed.directory !== now.directory || committed.revision !== now.revision) throw new Error("desktop-upgrade-completion-mismatch");
      verifyReadback(now);
      return now;
    }
    activateBackedRuntime(registry, candidate.directory, request.backupDirectory, inputs, request.operationId, owner, true, stores);
    verifyReadback(generations.state());
    generations.endMaintenance(request.operationId, owner);
    return generations.state();
  } catch (error) {
    if (!lock) throw error;
    const state = generations.state();
    if (state.directory === previous && (!state.maintenance || state.maintenance.token === request.operationId && state.maintenance.owner === owner)) {
      if (state.maintenance) {
        // Keep the exact operation recoverable if the original scope cannot be inventoried.
        if (!unpublished) throw error;
        if (unpublished.length) {
          const backup = existsSync(request.backupDirectory) ? desktopBackup(upgrade, request) : undefined;
          // An interrupted rollback also leaves the predecessor selected. Keep its receipts and copies.
          if (backup && backup.revision !== state.revision) throw error;
          discardUnpublishedDesktopCopies(unpublished);
          if (backup) rmSync(request.backupDirectory, { recursive: true });
        }
        generations.endMaintenance(request.operationId, owner);
      }
      if (error instanceof DesktopStorageUpgradeWaiting) throw error;
      throw Object.assign(new Error(error instanceof Error ? error.message : "desktop-upgrade-refused", { cause: error }), { code: "desktop-upgrade-not-activated" });
    }
    throw error;
  } finally { lock?.close(); generations.close(); }
}

/** Revert the exact backed activation while its successor still has no writes or readers. */
export async function rollbackDesktopGeneration(generation: string, registryPath: string, request: DesktopUpgrade,
  verifyPrevious: (identity: { generation: string; revision: number; artifactDigest: string; version: string }) => Promise<void> = async () => {}) {
  const upgrade = desktopUpgradeIdentity(generation, registryPath, request);
  const { candidate, previous, registry, owner } = upgrade, token = request.operationId;
  const backup = desktopBackup(upgrade, request);
  const predecessor = inspectRuntimeGeneration(previous);
  const generations = new RuntimeGenerations(registry);
  let lock: DatabaseSync | undefined;
  try {
    lock = await holdDesktopUpgrade(registry);
    const current = generations.state();
    if (current.directory === candidate.directory && (current.written || current.readers.length))
      throw new Error("Rollback unavailable; drain and forward-repair after writes");
    const copies = desktopStoragePlan(generations, registry, previous, request.operationId);
    const inputs: BackupInput[] = [{ path: registry, kind: "sqlite" }, ...copies.map(({ source }) => ({ path: source, kind: "sqlite" as const }))];
    const stores = readDesktopStoreCopies(backup, copies, false);
    const activation = desktopActivation(upgrade, request, backup, inputs, stores);
    const operation = digest({ desktopRollback: activation, previous });
    const activated = generations.activation(activation);
    if (activated?.directory !== candidate.directory || activated.revision !== backup.revision + 1)
      throw new Error("desktop-rollback-activation-mismatch");
    const restored = { operation, generation: predecessor.directory, revision: activated.revision + 1,
      artifactDigest: predecessor.archiveDigest, version: predecessor.runtimeVersion };
    const recordedRestoration = () => {
      const receipt = generations.activation(operation);
      if (!receipt) return false;
      const state = generations.state();
      if (receipt.directory !== previous || receipt.revision !== restored.revision ||
          state.directory !== previous || state.revision !== receipt.revision) throw new Error("desktop-rollback-completion-mismatch");
      return true;
    };
    if (current.maintenance && (current.maintenance.token !== token || current.maintenance.owner !== owner))
      throw new Error("desktop-rollback-maintenance-owned");
    if (recordedRestoration()) {
      await verifyPrevious(restored);
    } else {
      if (current.directory !== candidate.directory || current.previous !== previous || current.revision !== activated.revision)
        throw new Error("desktop-rollback-generation-changed");
      if (current.written || current.readers.length)
        throw new Error("Rollback unavailable; drain and forward-repair after writes");
      if (!current.maintenance) throw new Error("desktop-rollback-requires-held-admission");
      verifyDesktopPredecessorStores(copies, backup);
      await verifyPrevious(restored);
      try {
        generations.rollback(current.revision, token, operation, false, owner);
      }
      catch (error) {
        if (!recordedRestoration()) throw error;
      }
    }
    const maintenance = generations.state().maintenance;
    if (maintenance?.token === token && maintenance.owner === owner) {
      try { generations.endMaintenance(token, owner); }
      catch (error) { if (generations.state().maintenance?.token === token) throw error; }
    }
    return restored;
  } finally { lock?.close(); generations.close(); }
}
