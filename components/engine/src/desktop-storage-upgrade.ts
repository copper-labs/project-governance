import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdtempSync, openSync, readdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATABLE_STORE_SCHEMAS, SCHEMA_VERSION } from "../../harness/src/store/schema.ts";
import { Store } from "../../harness/src/store/store.ts";
import { digest, durableJson, fileDigest, object } from "./core.ts";
import { desktopApplicationState } from "./desktop-application-state.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { releaseRehearsalResultKey } from "./release-rehearsal.ts";
import { featureReviewId, featureReviewIntent, featureReviewObserved, featureReviewUnavailable } from "./desktop-feature-review-evidence.ts";
import { lessonReviewEventId, lessonReviewIntent, lessonReviewObserved } from "./desktop-lesson-review.ts";
import { desktopProposalAppliedId } from "./desktop-local-proposal-application.ts";
import { desktopReleaseWorkflowApproved, desktopReleaseWorkflowSettledId } from "./desktop-release-workflow.ts";
import type { DesktopStoreSelection, RuntimeGenerations } from "./runtime-generations.ts";
import type { inspectRuntimeBackup } from "./runtime-backup-inspection.ts";

type StoreCopy = Pick<DesktopStoreSelection, "projectId" | "name"> & { source: string; schema: number };
type CopyReceipt = StoreCopy & DesktopStoreSelection;
type DelayReason = "active-writer" | "unknown-remote-outcome";

export class DesktopStorageUpgradeWaiting extends Error {
  readonly code = "desktop-upgrade-waiting";
  readonly reason: DelayReason;
  readonly tasks: readonly string[];
  constructor(reason: DelayReason, tasks: readonly string[]) {
    super(reason === "active-writer" ? "The Governance update is waiting for active work to settle." :
      "The Governance update is waiting for the original destination receipt.");
    this.reason = reason;
    this.tasks = tasks;
  }
}

function verifyPrivatePath(path: string, directory: boolean) {
  const stat = lstatSync(path);
  if ((directory ? !stat.isDirectory() || (stat.mode & 0o077) : !stat.isFile() || stat.nlink !== 1) ||
      stat.uid !== process.getuid?.() || realpathSync(path) !== path)
    throw new Error("desktop-store-upgrade-unsafe-path");
}

function readDatabase<T>(path: string, inspect: (database: DatabaseSync) => T) {
  verifyPrivatePath(path, false);
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const sidecar = path + suffix;
    if (lstatSync(sidecar, { throwIfNoEntry: false })) verifyPrivatePath(sidecar, false);
  }
  const database = new DatabaseSync(path, { readOnly: true, timeout: 3000 });
  try { database.exec("BEGIN"); return inspect(database); }
  finally { database.close(); }
}

const tableExists = (database: DatabaseSync, name: string) =>
  !!database.prepare("SELECT 1 FROM sqlite_master WHERE name=? AND type='table'").get(name);
const schemaVersion = (database: DatabaseSync) =>
  Number(database.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value);

/** Inventory the selected predecessor's app-owned stores through the canonical project registry. */
export function desktopStoragePlan(owner: RuntimeGenerations, registry: string, previous: string, operation: string): StoreCopy[] {
  const copies: StoreCopy[] = [];
  for (const { projectId, repositoryIdentity } of owner.desktopProjects()) {
    const root = desktopApplicationState(registry, projectId, repositoryIdentity);
    verifyPrivatePath(dirname(root), true);
    verifyPrivatePath(root, true);
    const source = join(root, owner.desktopStoreName(projectId, previous) ?? "harness.db");
    const schema = readDatabase(source, schemaVersion);
    if (schema === SCHEMA_VERSION) continue;
    if (!MIGRATABLE_STORE_SCHEMAS.includes(schema)) throw new Error("desktop-store-schema-unsupported");
    copies.push({ projectId, source, schema, name: `harness-upgrade-${operation}.db` });
  }
  return copies;
}

/** No conversion can make an unapplied intent or an unknown external effect safe to drop. */
export function assertDesktopStorageSettled(copies: readonly StoreCopy[], readersActive: boolean) {
  const active = new Set<string>(), unknown = new Set<string>();
  for (const { source } of copies) readDatabase(source, database => {
    const executing = tableExists(database, "execution") ? " OR (status='authorized' AND action_id IN (SELECT action_id FROM execution))" : "";
    const actions = database.prepare(`SELECT task_id,status FROM action WHERE status IN ('prepared','in-progress','outcome-unknown')${executing}`);
    for (const row of actions.iterate()) (row.status === "outcome-unknown" ? unknown : active).add(String(row.task_id));
    if (tableExists(database, "engine_run")) {
      const runs = database.prepare("SELECT binding,state FROM engine_run WHERE state IN ('queued','running','reconciling','unknown')");
      for (const row of runs.iterate()) {
        const { taskId } = object(JSON.parse(String(row.binding)));
        if (typeof taskId !== "string" || !taskId) throw new Error("desktop-workflow-outcome-unavailable");
        (row.state === "reconciling" || row.state === "unknown" ? unknown : active).add(taskId);
      }
    }
    if (!tableExists(database, "ledger")) return;
    const dispatches = database.prepare(`SELECT task_id,detail FROM ledger
      WHERE seq IN (SELECT max(seq) FROM ledger WHERE kind='dispatch-control' GROUP BY task_id)`);
    for (const row of dispatches.iterate()) {
      const { dispatch } = object(JSON.parse(String(row.detail)));
      if (dispatch == null) continue;
      const state = object(dispatch).state;
      if (state !== "settled" && state !== "withdrawn")
        (state === "unknown" ? unknown : active).add(String(row.task_id));
    }
    const intents = database.prepare("SELECT task_id,detail FROM ledger WHERE kind='release-rehearsal-intent'");
    const results = database.prepare("SELECT task_id,kind,detail FROM ledger WHERE event_id=?");
    for (const row of intents.iterate()) {
      const { requestDigest, destination } = object(JSON.parse(String(row.detail)));
      if (typeof requestDigest !== "string" || typeof destination !== "string") throw new Error("desktop-release-outcome-unavailable");
      const result = results.get(releaseRehearsalResultKey(requestDigest, destination));
      if (result && result.task_id === row.task_id && result.kind === "release-rehearsal-result") {
        const detail = object(JSON.parse(String(result.detail)));
        if (detail.requestDigest === requestDigest && ["published", "rejected"].includes(String(detail.state))) continue;
      }
      unknown.add(String(row.task_id));
    }
    const effects = database.prepare("SELECT event_id,task_id,kind,detail FROM ledger WHERE kind IN (?,?,?,?)");
    const proposalPhase = database.prepare(`SELECT kind FROM ledger WHERE task_id=?
      AND kind IN ('local-proposal-apply-claim','local-proposal-apply-deferred')
      AND json_extract(detail,'$.operation')=? ORDER BY seq DESC LIMIT 1`);
    for (const row of effects.iterate(featureReviewIntent, lessonReviewIntent, "local-proposal-apply-intent", desktopReleaseWorkflowApproved)) {
      const matches = (kind: string, id: string) => {
        const result = results.get(id);
        return result?.task_id === row.task_id && result?.kind === kind;
      };
      const task = String(row.task_id);
      if (row.kind === "local-proposal-apply-intent") {
        if (!matches("local-proposal-applied", desktopProposalAppliedId(String(row.event_id))) &&
            proposalPhase.get(task, String(row.event_id))?.kind !== "local-proposal-apply-deferred") active.add(task);
      } else if (row.kind === desktopReleaseWorkflowApproved) {
        const { operationId } = object(object(JSON.parse(String(row.detail))).request);
        if (typeof operationId !== "string" || !matches("desktop-release-workflow-settled", desktopReleaseWorkflowSettledId(operationId)))
          active.add(task);
      } else if (row.kind === featureReviewIntent) {
        const { operation } = object(JSON.parse(String(row.detail)));
        if (typeof operation !== "string" || ![featureReviewObserved, featureReviewUnavailable].some(kind =>
          matches(kind, featureReviewId(kind, operation)))) unknown.add(task);
      } else {
        const { operationId } = object(object(JSON.parse(String(row.detail))).approval);
        if (typeof operationId !== "string" || !matches(lessonReviewObserved, lessonReviewEventId(lessonReviewObserved, operationId)))
          unknown.add(task);
      }
    }
  });
  if (readersActive || active.size) throw new DesktopStorageUpgradeWaiting("active-writer", [...active].sort());
  if (unknown.size) throw new DesktopStorageUpgradeWaiting("unknown-remote-outcome", [...unknown].sort());
}

const observedTables = ["task", "task_item", "action", "artifact", "evidence", "attempt", "binding", "ledger",
  "engine_run", "engine_stage", "engine_workflow_grant"];

function originalShape(database: DatabaseSync) {
  return observedTables.filter(table => tableExists(database, table)).map(table => ({
    table, columns: database.prepare(`PRAGMA table_info(${table})`).all().map(row => {
      if (typeof row.name !== "string" || !/^[a-z_][a-z_0-9]*$/u.test(row.name)) throw new Error("desktop-store-column-invalid");
      return `"${row.name}"`;
    }),
  }));
}

function storeObservation(database: DatabaseSync, shape: ReturnType<typeof originalShape>, hasIdentity: boolean) {
  const history = shape.map(({ table, columns }) => {
    const select = `SELECT ${columns.join(",")} FROM ${table}`;
    return { table, count: database.prepare(`SELECT count(*) AS total FROM ${table}`).get()?.total,
      first: database.prepare(`${select} ORDER BY rowid LIMIT 32`).all(),
      last: database.prepare(`${select} ORDER BY rowid DESC LIMIT 32`).all() };
  });
  const repository = hasIdentity ? database.prepare("SELECT value FROM meta WHERE key='repository_id'").get()?.value : null;
  const projection = tableExists(database, "ledger") ? database.prepare(
    "SELECT event_id,detail FROM ledger WHERE kind='knowledge-graph-ack' ORDER BY seq DESC LIMIT 1").get() ?? null : null;
  return digest({ history, repository, projection });
}

function syncPath(path: string) {
  const descriptor = openSync(path, "r");
  try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

export function removeInterruptedDesktopScratch(directory: string, prefix: string) {
  for (const name of readdirSync(directory)) {
    if (!name.startsWith(prefix) || !/^[a-zA-Z0-9]{6}$/u.test(name.slice(prefix.length))) continue;
    const path = join(directory, name);
    verifyPrivatePath(path, true);
    rmSync(path, { recursive: true });
  }
}

function copyPrefix(copy: StoreCopy) { return "." + copy.name + "-"; }

function migrateCopy(snapshot: string, copy: StoreCopy) {
  const directory = dirname(copy.source), target = join(directory, copy.name), prefix = copyPrefix(copy);
  removeInterruptedDesktopScratch(directory, prefix);
  const temporary = mkdtempSync(join(directory, prefix));
  const path = join(temporary, "candidate.db");
  try {
    copyFileSync(snapshot, path);
    chmodSync(path, 0o600);
    const { shape, evidence, hasIdentity } = readDatabase(path, database => {
      if (schemaVersion(database) !== copy.schema) throw new Error("desktop-store-snapshot-schema-changed");
      const shape = originalShape(database);
      const hasIdentity = !!database.prepare("SELECT 1 FROM meta WHERE key='repository_id'").get();
      return { shape, hasIdentity, evidence: storeObservation(database, shape, hasIdentity) };
    });
    new Store(path, { upgradeSchema: true }).close();
    const checkpoint = new DatabaseSync(path);
    try {
      if (checkpoint.prepare("PRAGMA journal_mode=DELETE").get()?.journal_mode !== "delete")
        throw new Error("desktop-store-copy-checkpoint-unavailable");
    } finally { checkpoint.close(); }
    readDatabase(path, database => {
      if (schemaVersion(database) !== SCHEMA_VERSION || database.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
          database.prepare("PRAGMA foreign_key_check").get() || storeObservation(database, shape, hasIdentity) !== evidence)
        throw new Error("desktop-store-copy-verification-failed");
    });
    syncPath(path);
    renameSync(path, target);
    syncPath(directory);
    return fileDigest(target);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

const copiesReceipt = "desktop-storage-copies.json";

export function prepareDesktopStoreCopies(copies: readonly StoreCopy[], backup: ReturnType<typeof inspectRuntimeBackup>): CopyReceipt[] {
  if (!copies.length) return [];
  if (existsSync(join(backup.directory, copiesReceipt))) return readDesktopStoreCopies(backup, copies, true);
  const prepared = copies.map(copy => {
    const record = backup.records.find(row => row.source === copy.source);
    if (record?.kind !== "sqlite" || typeof record.file !== "string" || typeof record.digest !== "string")
      throw new Error("desktop-store-copy-backup-missing");
    const hash = migrateCopy(join(backup.directory, record.file), copy);
    return { ...copy, digest: hash, sourceDigest: record.digest, backupDigest: backup.receiptDigest };
  });
  durableJson(join(backup.directory, copiesReceipt), { version: 1, backup: backup.receiptDigest, stores: prepared });
  return prepared;
}

export function readDesktopStoreCopies(backup: ReturnType<typeof inspectRuntimeBackup>,
  copies: readonly StoreCopy[], verifyBytes: boolean): CopyReceipt[] {
  if (!copies.length) return [];
  const receipt = object(JSON.parse(narrativeFile(backup.directory, copiesReceipt)));
  if (receipt.version !== 1 || receipt.backup !== backup.receiptDigest || !Array.isArray(receipt.stores) ||
      receipt.stores.length !== copies.length) throw new Error("desktop-store-copy-receipt-changed");
  const records = receipt.stores;
  return copies.map((copy, index) => {
    const { digest: hash, sourceDigest, backupDigest, ...entry } = object(records[index]);
    const original = backup.records.find(row => row.source === copy.source);
    if (digest(entry) !== digest(copy) || typeof hash !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(hash))
      throw new Error("desktop-store-copy-receipt-changed");
    if (typeof sourceDigest !== "string" || sourceDigest !== original?.digest || backupDigest !== backup.receiptDigest)
      throw new Error("desktop-store-copy-provenance-changed");
    if (verifyBytes) {
      const path = join(dirname(copy.source), copy.name);
      verifyPrivatePath(path, false);
      if (fileDigest(path) !== hash) throw new Error("desktop-store-copy-bytes-changed");
    }
    return { ...copy, digest: hash, sourceDigest, backupDigest };
  });
}

export function verifySelectedDesktopCopy(copy: CopyReceipt) {
  const path = join(dirname(copy.source), copy.name);
  readDatabase(path, database => {
    if (schemaVersion(database) !== SCHEMA_VERSION || database.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
        fileDigest(path) !== copy.digest)
      throw new Error("desktop-store-copy-readback-failed");
  });
}

export function verifyDesktopPredecessorStores(copies: readonly StoreCopy[], backup: ReturnType<typeof inspectRuntimeBackup>) {
  for (const copy of copies) {
    const record = backup.records.find(row => row.source === copy.source);
    if (record?.kind !== "sqlite" || typeof record.file !== "string") throw new Error("desktop-store-copy-backup-missing");
    const snapshot = join(backup.directory, record.file);
    const { shape, hasIdentity, evidence } = readDatabase(snapshot, database => {
      const shape = originalShape(database), hasIdentity = !!database.prepare("SELECT 1 FROM meta WHERE key='repository_id'").get();
      return { shape, hasIdentity, evidence: storeObservation(database, shape, hasIdentity) };
    });
    readDatabase(copy.source, database => {
      if (schemaVersion(database) !== copy.schema || database.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
          storeObservation(database, shape, hasIdentity) !== evidence)
        throw new Error("desktop-store-predecessor-changed");
    });
  }
}

/** Used only while the predecessor remains selected and this migration holds maintenance. */
export function discardUnpublishedDesktopCopies(copies: readonly StoreCopy[]) {
  for (const copy of copies) {
    const directory = dirname(copy.source);
    removeInterruptedDesktopScratch(directory, copyPrefix(copy));
    rmSync(join(directory, copy.name), { force: true });
  }
}
