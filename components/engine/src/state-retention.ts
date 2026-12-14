import { DatabaseSync } from "node:sqlite";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmdirSync, rmSync, unlinkSync, utimesSync, writeSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { processLiveFingerprint } from "./process-owner.ts";
import { resourceRegistryPath } from "./resources.ts";

/** Default retention window for expired local governance state. */
export const DEFAULT_STATE_RETENTION_DAYS = 3;
export const DEFAULT_STATE_RETENTION_MS = DEFAULT_STATE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
/** Throttle automatic background sweeps so normal commands hit a single stat check. */
export const DEFAULT_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

const DEFAULT_AUTO_BUDGET_MS = 500;
const LOCK_STALE_MS = 10 * 60 * 1000;
const MAX_METADATA_BYTES = 65_536;
const MAX_CONFIG_DAYS = 365;
const STAMP_NAME = "retention-last-sweep";
const LOCK_NAME = "retention-sweep.lock";
const UUID_DIR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const HEX64_DIR = /^[0-9a-f]{64}$/u;
const CONTEXT_HISTORY_DIRS = [
  "decisions",
  "prompt-packets",
  "routes",
  "context-observations",
  "episodes",
  "receipts",
  "evaluations",
] as const;

export interface StateRetentionResult {
  checkRunsRemoved: number;
  workflowsRemoved: number;
  contextFilesRemoved: number;
  providerJobsRemoved: number;
  budgetExceeded: boolean;
}

export interface PruneStateOptions {
  stateRoot?: string;
  resourceRegistry?: string;
  maxAgeMs?: number;
  nowMs?: number;
  budgetMs?: number;
}

export interface MaybePruneStateOptions {
  stateRoot?: string;
  resourceRegistry?: string;
  nowMs?: number;
  intervalMs?: number;
  budgetMs?: number;
}

/** Resolve the state root matching `checkRunRoot()` without creating a circular import. */
function defaultStateRoot(): string {
  const base = process.env["XDG_STATE_HOME"] ?? join(homedir(), ".local", "state");
  if (!isAbsolute(base)) throw new Error("XDG_STATE_HOME must be absolute");
  return join(base, "project-governance");
}

/** Parse optional retention-window override (`0` or `off` disables automatic pruning). */
export function configuredRetentionMs(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env["PROJECT_GOVERNANCE_STATE_RETENTION_DAYS"]?.trim().toLowerCase();
  if (!raw) return DEFAULT_STATE_RETENTION_MS;
  if (raw === "0" || raw === "off") return null;
  const days = Number(raw);
  if (!Number.isFinite(days) || days <= 0 || days > MAX_CONFIG_DAYS) return DEFAULT_STATE_RETENTION_MS;
  return Math.round(days * 24 * 60 * 60 * 1000);
}

function lstatSafe(path: string) {
  try { return lstatSync(path); }
  catch { return null; }
}

function readdirSafe(path: string): string[] {
  try { return readdirSync(path); }
  catch { return []; }
}

function readJsonObject(filePath: string): Record<string, unknown> | null {
  const stat = lstatSafe(filePath);
  if (!stat || !stat.isFile() || stat.size > MAX_METADATA_BYTES) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function hasLiveOwner(record: Record<string, unknown> | null): boolean {
  if (!record) return false;
  const pid = record["pid"], fingerprint = record["fingerprint"];
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0 || typeof fingerprint !== "string") return false;
  return processLiveFingerprint(pid) === fingerprint;
}

function isCheckRunLive(directory: string): boolean {
  if (existsSync(join(directory, "result.json")) || existsSync(join(directory, "failure.json"))) return false;
  const run = readJsonObject(join(directory, "run.json"));
  const owner = run?.["owner"];
  return owner !== null && typeof owner === "object" && !Array.isArray(owner)
    ? hasLiveOwner(owner as Record<string, unknown>)
    : false;
}

function isCommandDirLive(directory: string): boolean {
  return hasLiveOwner(readJsonObject(join(directory, "owner.json")))
    || hasLiveOwner(readJsonObject(join(directory, "guardian.json")));
}

function tableExists(db: DatabaseSync, name: string): boolean {
  const row = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
  return row !== undefined;
}

function collectColumn(db: DatabaseSync, sql: string, target: Set<string>): void {
  for (const row of db.prepare(sql).all()) {
    const value = Object.values(row)[0];
    if (typeof value === "string" && value.length > 0) target.add(value);
  }
}

/** Return null when an existing registry cannot be read so callers fail safe and skip workflows. */
function loadProtectedWorkflowIds(registryPath: string): Set<string> | null {
  if (!existsSync(registryPath)) return new Set<string>();
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(registryPath, { readOnly: true });
    const protectedIds = new Set<string>();
    if (tableExists(db, "resources")) {
      collectColumn(db, "SELECT DISTINCT operation FROM resources WHERE state = 'held'", protectedIds);
    }
    if (tableExists(db, "device_waiter")) {
      collectColumn(db, "SELECT DISTINCT operation FROM device_waiter", protectedIds);
    }
    if (tableExists(db, "engine_run")) {
      collectColumn(db, "SELECT DISTINCT id FROM engine_run WHERE state NOT IN ('succeeded', 'failed', 'cancelled')", protectedIds);
    }
    return protectedIds;
  } catch {
    return null;
  } finally {
    try { db?.close(); } catch { /* Close errors cannot change the read result. */ }
  }
}

function newestMtimeMs(directory: string): number {
  const rootStat = lstatSafe(directory);
  let newest = rootStat?.mtimeMs ?? 0;
  for (const name of readdirSafe(directory)) {
    const childStat = lstatSafe(join(directory, name));
    if (childStat && childStat.mtimeMs > newest) newest = childStat.mtimeMs;
  }
  return newest;
}

function removeDirBestEffort(path: string): boolean {
  try {
    rmSync(path, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function overBudget(deadline: number): boolean {
  return Date.now() >= deadline;
}

function pruneCheckRuns(stateRoot: string, cutoffMs: number, deadline: number): { removed: number; exceeded: boolean } {
  const root = join(stateRoot, "check-runs");
  const rootStat = lstatSafe(root);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return { removed: 0, exceeded: false };
  let removed = 0;
  for (const name of readdirSafe(root)) {
    if (overBudget(deadline)) return { removed, exceeded: true };
    if (!UUID_DIR.test(name)) continue;
    const entry = join(root, name);
    const stat = lstatSafe(entry);
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink() || stat.mtimeMs >= cutoffMs) continue;
    if (isCheckRunLive(entry)) continue;
    if (removeDirBestEffort(entry)) removed++;
  }
  return { removed, exceeded: false };
}

function pruneWorkflows(stateRoot: string, registryPath: string, cutoffMs: number, deadline: number): { removed: number; exceeded: boolean } {
  const root = join(stateRoot, "workflows");
  const rootStat = lstatSafe(root);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return { removed: 0, exceeded: false };
  const protectedIds = loadProtectedWorkflowIds(registryPath);
  if (protectedIds === null) return { removed: 0, exceeded: false };
  let removed = 0;
  for (const name of readdirSafe(root)) {
    if (overBudget(deadline)) return { removed, exceeded: true };
    if (!UUID_DIR.test(name) || protectedIds.has(name)) continue;
    const entry = join(root, name);
    const stat = lstatSafe(entry);
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink() || stat.mtimeMs >= cutoffMs) continue;
    if (isCommandDirLive(entry)) continue;
    if (removeDirBestEffort(entry)) removed++;
  }
  return { removed, exceeded: false };
}

function pruneFlatFiles(dir: string, cutoffMs: number, deadline: number): { removed: number; exceeded: boolean } {
  let removed = 0;
  for (const name of readdirSafe(dir)) {
    if (overBudget(deadline)) return { removed, exceeded: true };
    const entry = join(dir, name);
    const stat = lstatSafe(entry);
    if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.mtimeMs >= cutoffMs) continue;
    try { unlinkSync(entry); removed++; } catch { /* Best effort during maintenance sweep. */ }
  }
  return { removed, exceeded: false };
}

function pruneContextDumpDir(dumpDir: string, cutoffMs: number, deadline: number): { removed: number; exceeded: boolean } {
  const dumpStat = lstatSafe(dumpDir);
  if (!dumpStat || !dumpStat.isDirectory() || dumpStat.isSymbolicLink()) return { removed: 0, exceeded: false };
  let removed = 0;
  for (const name of readdirSafe(dumpDir)) {
    if (overBudget(deadline)) return { removed, exceeded: true };
    const entry = join(dumpDir, name);
    const stat = lstatSafe(entry);
    if (!stat || stat.isSymbolicLink()) continue;
    if (stat.isFile()) {
      if (stat.mtimeMs < cutoffMs) {
        try { unlinkSync(entry); removed++; } catch { /* Best effort. */ }
      }
      continue;
    }
    if (!stat.isDirectory()) continue;
    const nested = pruneFlatFiles(entry, cutoffMs, deadline);
    removed += nested.removed;
    if (nested.exceeded) return { removed, exceeded: true };
    try { rmdirSync(entry); } catch { /* Directory still contains retained files. */ }
  }
  return { removed, exceeded: false };
}

function pruneContextHistory(stateRoot: string, cutoffMs: number, deadline: number): { removed: number; exceeded: boolean } {
  const root = join(stateRoot, "context");
  const rootStat = lstatSafe(root);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return { removed: 0, exceeded: false };
  let removed = 0;
  for (const ws of readdirSafe(root)) {
    if (!HEX64_DIR.test(ws)) continue;
    const wsDir = join(root, ws);
    const wsStat = lstatSafe(wsDir);
    if (!wsStat || !wsStat.isDirectory() || wsStat.isSymbolicLink()) continue;
    for (const sub of CONTEXT_HISTORY_DIRS) {
      if (overBudget(deadline)) return { removed, exceeded: true };
      const res = pruneContextDumpDir(join(wsDir, sub), cutoffMs, deadline);
      removed += res.removed;
      if (res.exceeded) return { removed, exceeded: true };
    }
  }
  return { removed, exceeded: false };
}

function pruneProviderJobs(stateRoot: string, cutoffMs: number, deadline: number): { removed: number; exceeded: boolean } {
  const root = join(stateRoot, "provider-jobs");
  const rootStat = lstatSafe(root);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return { removed: 0, exceeded: false };
  let removed = 0;
  for (const ws of readdirSafe(root)) {
    if (!HEX64_DIR.test(ws)) continue;
    const wsDir = join(root, ws);
    const wsStat = lstatSafe(wsDir);
    if (!wsStat || !wsStat.isDirectory() || wsStat.isSymbolicLink()) continue;
    for (const job of readdirSafe(wsDir)) {
      if (overBudget(deadline)) return { removed, exceeded: true };
      if (!HEX64_DIR.test(job)) continue;
      const jobDir = join(wsDir, job);
      const jobStat = lstatSafe(jobDir);
      if (!jobStat || !jobStat.isDirectory() || jobStat.isSymbolicLink()) continue;
      if (newestMtimeMs(jobDir) >= cutoffMs || isCommandDirLive(jobDir)) continue;
      if (removeDirBestEffort(jobDir)) removed++;
    }
    if (wsStat.mtimeMs < cutoffMs) {
      try { rmdirSync(wsDir); } catch { /* Workspace still has retained or active jobs. */ }
    }
  }
  return { removed, exceeded: false };
}

/** Remove expired, inactive local governance artifacts older than `maxAgeMs` (default 3 days). */
export function pruneExpiredState(options: PruneStateOptions = {}): StateRetentionResult {
  const stateRoot = options.stateRoot ?? defaultStateRoot();
  const registryPath = options.resourceRegistry ?? resourceRegistryPath();
  const nowMs = options.nowMs ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_STATE_RETENTION_MS;
  const budgetMs = options.budgetMs ?? Number.POSITIVE_INFINITY;
  const cutoffMs = nowMs - maxAgeMs;
  const deadline = Number.isFinite(budgetMs) ? Date.now() + budgetMs : Number.POSITIVE_INFINITY;

  const result: StateRetentionResult = {
    checkRunsRemoved: 0,
    workflowsRemoved: 0,
    contextFilesRemoved: 0,
    providerJobsRemoved: 0,
    budgetExceeded: false,
  };
  const checkRuns = pruneCheckRuns(stateRoot, cutoffMs, deadline);
  result.checkRunsRemoved = checkRuns.removed;
  if (checkRuns.exceeded) { result.budgetExceeded = true; return result; }

  const workflows = pruneWorkflows(stateRoot, registryPath, cutoffMs, deadline);
  result.workflowsRemoved = workflows.removed;
  if (workflows.exceeded) { result.budgetExceeded = true; return result; }

  const context = pruneContextHistory(stateRoot, cutoffMs, deadline);
  result.contextFilesRemoved = context.removed;
  if (context.exceeded) { result.budgetExceeded = true; return result; }

  const jobs = pruneProviderJobs(stateRoot, cutoffMs, deadline);
  result.providerJobsRemoved = jobs.removed;
  result.budgetExceeded = jobs.exceeded;
  return result;
}

function tryAcquireLock(lockPath: string, nowMs: number): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      try { writeSync(fd, String(process.pid)); } finally { closeSync(fd); }
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return false;
      const stat = lstatSafe(lockPath);
      if (!stat || nowMs - stat.mtimeMs < LOCK_STALE_MS) return false;
      try { unlinkSync(lockPath); } catch { return false; }
    }
  }
  return false;
}

function touchStamp(stampPath: string, nowMs: number): void {
  const seconds = nowMs / 1000;
  try {
    const fd = openSync(stampPath, "w", 0o600);
    closeSync(fd);
    utimesSync(stampPath, seconds, seconds);
  } catch { /* Non-fatal; next invocation will retry pruning. */ }
}

/** Run a throttled, bounded, fail-safe retention sweep; never throws into caller commands. */
export function maybePruneExpiredState(options: MaybePruneStateOptions = {}): StateRetentionResult | null {
  try {
    const maxAgeMs = configuredRetentionMs();
    if (maxAgeMs === null) return null;
    const stateRoot = options.stateRoot ?? defaultStateRoot();
    const nowMs = options.nowMs ?? Date.now();
    const intervalMs = options.intervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
    const stampPath = join(stateRoot, STAMP_NAME);
    const stampStat = lstatSafe(stampPath);
    if (stampStat && nowMs - stampStat.mtimeMs < intervalMs) return null;
    if (!existsSync(stateRoot)) mkdirSync(stateRoot, { recursive: true, mode: 0o700 });
    const lockPath = join(stateRoot, LOCK_NAME);
    if (!tryAcquireLock(lockPath, nowMs)) return null;
    try {
      const result = pruneExpiredState({
        stateRoot,
        ...(options.resourceRegistry !== undefined ? { resourceRegistry: options.resourceRegistry } : {}),
        maxAgeMs,
        nowMs,
        budgetMs: options.budgetMs ?? DEFAULT_AUTO_BUDGET_MS,
      });
      if (!result.budgetExceeded) touchStamp(stampPath, nowMs);
      return result;
    } finally {
      try { unlinkSync(lockPath); } catch { /* Already cleared. */ }
    }
  } catch {
    return null;
  }
}
