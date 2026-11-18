/** Select managed verification payloads. The check owner still decides whether it can remove them. */
import { opendirSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { digest, object } from "./core.ts";
import { assertCheckPayloadFilesIntact, bindCheckPayloadInventory, checkPayloadDirectory, checkPayloadId, checkRetentionRegistryIdentity, claimCheckPayload, inspectCheckPayload } from "./check-payload.ts";
import { inspectCheckPayloadRetirement, retireCheckPayload, type RetiredRunScope } from "./check-payload-retirement.ts";
import { CHECK_PAYLOAD_AVAILABILITY, readCheckPayloadAvailability, readCheckRecord } from "./check-status.ts";
import { desktopWorktreeIdentity } from "./desktop-runtime.ts";
import { desktopCheckPolicyDigest } from "./desktop-check-sandbox.ts";
import { commandProcesses } from "./command-owner-recovery.ts";
import { observeRetiredEvidenceObjects, readRetiredCheckoutEvidence } from "./desktop-checkout-identity.ts";

export const desktopCheckRetention = Object.freeze({ ageDays: 30, pressureMinDays: 1, maxRuns: 50, maxBytes: 512 * 1024 ** 2, batchRuns: 16 });
const dayMs = 86_400_000;
interface Scope { root: string; workspace: string; registry: string; archived?: { common: string; evidenceState: string } }
interface Cohort { workspace: string; rows: PolicyRow[]; retired?: RetiredRunScope }
export class CheckRetentionPreviewChanged extends Error {
  constructor() { super("Check retention preview changed"); }
}
interface Payload { runId: string; inventory: string; endedAt: number; bytes: number }
type Reason = "age" | "count" | "bytes" | "resume";
type Protection = "newest-pass" | "hold" | "unavailable" | "future-clock";
export interface CheckRetentionCandidate extends Payload { operationId: string; reason: Reason }
interface PolicyRow extends Omit<CheckRetentionCandidate, "reason"> { protection?: Protection; resume: boolean; passed: boolean }

function operationId(runId: string, inventory: string) {
  const key = digest({ owner: "desktop-check-retention-v1", runId, inventory }).slice(7);
  return [key.slice(0, 8), key.slice(8, 12), key.slice(12, 16), key.slice(16, 20), key.slice(20, 32)].join("-");
}

function presentPath(path: string) {
  if (!isAbsolute(path) || resolve(path) !== path) throw new Error("Invalid retention scope path");
  try { return realpathSync(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

function classify(scope: Scope & { registryIdentity: string | null; worktreeLocator: string | null; retired?: RetiredRunScope },
  work: Record<string, unknown>, runId: string, now: number): PolicyRow | undefined {
  const directory = join(scope.root, runId);
  if (work.retention === undefined || work.stage !== "pre-commit" || typeof work.checkSandbox !== "string") return;
  const retention = object(work.retention);
  if (retention.owner !== "desktop-check") return;
  if (typeof retention.worktreeLocator !== "string") throw new Error("Managed check enrollment unavailable");
  const generation = object(work.generation);
  if (generation.kind !== "desktop") return;
  const observed = bindCheckPayloadInventory(scope.root, runId, scope.workspace);
  if (observed.state !== "bound") {
    if (readCheckRecord(join(directory, "result.json"))?.termination_reason === "completed")
      throw new Error("Managed check inventory is unavailable");
    return;
  }
  if (digest(work) !== digest(observed.dispatch) || work.id !== runId || work.runsRoot !== scope.root ||
      observed.result.check_policy_digest !== desktopCheckPolicyDigest(work.checkSandbox) ||
      object(observed.intent.plan).stage !== "pre-commit")
    throw new Error("Retention scope changed");
  const availability = readCheckPayloadAvailability(directory, observed.result);
  if (availability?.state === "expired") return;
  const endedAt = Date.parse(String(observed.result.ended_at));
  if (!Number.isFinite(endedAt) || new Date(endedAt).toISOString() !== observed.result.ended_at ||
      !["passed", "warning", "failed"].includes(String(observed.result.status))) throw new Error("Unverified retention outcome");
  const payload = { runId, inventory: observed.identity, endedAt, bytes: observed.manifest.bytes };
  const id = operationId(runId, observed.identity);
  const marker = availability?.state === "retirement-pending" ? readCheckRecord(join(directory, CHECK_PAYLOAD_AVAILABILITY), 4096) : null;
  const resume = generation.registry === scope.registry && marker?.kind === "project-governance-check-retirement" && marker.version === 1 &&
    marker.state === "retirement-pending" && marker.run_id === runId && marker.operation_id === id &&
    marker.result_digest === observed.resultDigest && marker.inventory_digest === observed.identity;
  if (scope.worktreeLocator !== null && retention.worktreeLocator !== scope.worktreeLocator && !resume) return;
  const qualified = (observed.workspaceAvailable || scope.retired) && scope.worktreeLocator !== null && scope.registryIdentity !== null &&
    generation.registry === scope.registry && retention.registryIdentity === scope.registryIdentity;
  const protection: Protection | undefined = observed.holds.length ? "hold" :
    (availability || !qualified) && !resume ? "unavailable" : endedAt > now && !resume ? "future-clock" : undefined;
  return { ...payload, operationId: id, ...(protection ? { protection } : {}), resume, passed: !availability && observed.result.status === "passed" };
}

function passingOriginal(root: string, cohort: Cohort, row: Pick<PolicyRow, "runId" | "inventory">) {
  if (!cohort.retired) {
    const payload = inspectCheckPayload(root, row.runId, cohort.workspace);
    if (payload.state !== "observed" || payload.identity !== row.inventory) throw new Error("Passing payload changed");
    return;
  }
  const payload = bindCheckPayloadInventory(root, row.runId, cohort.workspace);
  if (payload.state !== "bound" || payload.identity !== row.inventory || readCheckPayloadAvailability(payload.directory, payload.result))
    throw new Error("Passing payload changed");
  assertCheckPayloadFilesIntact(payload);
}

function retentionSnapshot(input: Scope, now: number) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error("Invalid check retention clock");
  const registry = presentPath(input.registry), workspace = presentPath(input.workspace);
  let worktreeLocator: string | null = null;
  if (workspace) {
    try { worktreeLocator = desktopWorktreeIdentity(workspace, undefined, registry).locator; }
    catch (error) {
      if (error instanceof Error && error.message.startsWith("desktop-checkout-")) throw error;
      // An unavailable Git directory permits only recovery of an already admitted operation.
    }
  }
  const scope = { root: realpathSync(input.root), workspace: workspace ?? input.workspace, registry: registry ?? input.registry,
    registryIdentity: registry ? checkRetentionRegistryIdentity(registry) : null, worktreeLocator };
  checkPayloadDirectory(scope.root);
  const active: Cohort = { workspace: scope.workspace, rows: [] };
  const retired = new Map<string, Cohort | null>();
  let objects: ReturnType<typeof observeRetiredEvidenceObjects> | undefined;
  function retiredCohort(workspace: string, locator: string) {
    if (!input.archived || !registry || !worktreeLocator) return;
    const key = digest({ workspace, locator });
    if (!retired.has(key)) {
      objects ??= observeRetiredEvidenceObjects({ ...input.archived, registry });
      const proof = readRetiredCheckoutEvidence({ ...input.archived, registry, root: workspace, locator }, objects);
      retired.set(key, proof ? { workspace, rows: [], retired: proof } : null);
    }
    return retired.get(key) ?? undefined;
  }
  let unverifiedRuns = 0, unscopedRuns = 0;
  using directory = opendirSync(scope.root);
  for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
    if (!entry.isDirectory() || !checkPayloadId.test(entry.name)) continue;
    let work: Record<string, unknown> | null;
    try {
      const path = join(scope.root, entry.name);
      checkPayloadDirectory(path);
      work = readCheckRecord(join(path, "dispatch.json"));
    } catch { unscopedRuns++; continue; }
    if (!work) continue;
    try {
      let cohort = work.root === scope.workspace ? active : undefined;
      if (input.archived && work.retention && typeof work.root === "string") {
        const retention = object(work.retention);
        if (retention.owner === "desktop-check" && typeof retention.worktreeLocator === "string" &&
            (!cohort || retention.worktreeLocator !== worktreeLocator))
          cohort = retiredCohort(work.root, retention.worktreeLocator) ?? cohort;
      }
      if (!cohort) continue;
      const proof = cohort.retired;
      const row = classify(proof ? { ...scope, workspace: cohort.workspace, retired: proof,
        registryIdentity: proof.registryIdentity, worktreeLocator: proof.locator } : scope, work, entry.name, now);
      if (row) cohort.rows.push(row);
    } catch { unverifiedRuns++; }
  }
  const totals = selectCheckPayloadRetention([], now), batch: Array<{ candidate: CheckRetentionCandidate; cohort: Cohort; newest: PolicyRow | undefined }> = [];
  let newestPass: string | null = null;
  let processes: Set<number> | undefined;
  for (const cohort of [active, ...retired.values()]) {
    if (!cohort) continue;
    let newest: PolicyRow | undefined;
    for (const row of cohort.rows.toSorted((a, b) => b.endedAt - a.endedAt || a.runId.localeCompare(b.runId))) {
      if (!row.passed || (row.protection !== undefined && row.protection !== "hold")) continue;
      try {
        passingOriginal(scope.root, cohort, row);
        newest = row;
        row.protection ??= "newest-pass";
        break;
      } catch { row.protection ??= "unavailable"; }
    }
    if (cohort === active) newestPass = newest?.runId ?? null;
    const selected = selectCheckPayloadRetention(cohort.rows, now, row => {
      try {
        processes ??= new Set(commandProcesses().map(process => process.pid));
        inspectCheckPayloadRetirement({ root: scope.root, workspace: cohort.workspace, ...(cohort.retired && { retired: cohort.retired }), ...row }, processes, objects);
        return true;
      } catch { return false; }
    });
    for (const key of ["inventoriedRuns", "apparentBytes", "dueRuns"] as const) totals[key] += selected[key];
    for (const key of ["runs", "bytes"] as const) totals.overageAfterPolicy[key] += selected.overageAfterPolicy[key];
    for (const key of ["newest-pass", "hold", "unavailable", "future-clock"] as const) totals.protectedRuns[key] += selected.protectedRuns[key];
    for (const candidate of selected.candidates) batch.push({ candidate, cohort, newest });
  }
  if (!Number.isSafeInteger(totals.apparentBytes)) throw new Error("Unverified retention byte count");
  const selected = batch.sort((a, b) => Number(b.candidate.reason === "resume") - Number(a.candidate.reason === "resume") ||
    a.candidate.endedAt - b.candidate.endedAt || a.candidate.runId.localeCompare(b.candidate.runId)).slice(0, desktopCheckRetention.batchRuns);
  const preview = { ...totals, candidates: selected.map(row => row.candidate), newestPass, unverifiedRuns,
    worktreeAvailable: worktreeLocator !== null, ...(input.archived && { includesRetired: true as const }) };
  const bindings = selected.map(row => [row.candidate.runId, row.cohort.retired?.identity ?? null, row.newest?.inventory ?? null]);
  return { preview: { ...preview, unscopedRuns, identity: digest({ scope, preview, bindings, archived: input.archived ?? null }) }, selected };
}

export function previewCheckPayloadRetention(input: Scope, now = Date.now()) {
  return retentionSnapshot(input, now).preview;
}

/** The caller supplies fully inventoried rows and protects the newest passing original first. */
export function selectCheckPayloadRetention(rows: readonly PolicyRow[], now: number, eligible: (row: PolicyRow) => boolean = () => true) {
  const apparentBytes = rows.reduce((sum, row) => sum + row.bytes, 0);
  if (!Number.isSafeInteger(apparentBytes)) throw new Error("Unverified retention byte count");
  let remainingRuns = rows.length, remainingBytes = apparentBytes, dueRuns = 0;
  const candidates: CheckRetentionCandidate[] = [];
  const protectedRuns = { "newest-pass": 0, hold: 0, unavailable: 0, "future-clock": 0 };
  const record = (row: (typeof rows)[number], reason: Reason) => {
    if (!eligible(row)) { protectedRuns.unavailable++; return; }
    if (candidates.length < desktopCheckRetention.batchRuns)
      candidates.push({ runId: row.runId, inventory: row.inventory, endedAt: row.endedAt, bytes: row.bytes, operationId: row.operationId, reason });
    dueRuns++;
    remainingRuns--;
    remainingBytes -= row.bytes;
  };
  // Complete this owner's pending operations first. They already passed writer admission.
  const oldestFirst = rows.toSorted((a, b) => a.endedAt - b.endedAt || a.runId.localeCompare(b.runId));
  for (const row of oldestFirst) if (row.resume && !row.protection) record(row, "resume");
  for (const row of oldestFirst) {
    if (row.protection) { protectedRuns[row.protection]++; continue; }
    if (row.resume) continue;
    if (row.endedAt <= now - desktopCheckRetention.ageDays * dayMs) record(row, "age");
    else if (row.endedAt <= now - desktopCheckRetention.pressureMinDays * dayMs) {
      if (remainingRuns > desktopCheckRetention.maxRuns) record(row, "count");
      else if (remainingBytes > desktopCheckRetention.maxBytes) record(row, "bytes");
    }
  }
  return { limits: desktopCheckRetention, inventoriedRuns: rows.length, apparentBytes,
    protectedRuns, dueRuns, overageAfterPolicy: { runs: Math.max(0, remainingRuns - desktopCheckRetention.maxRuns),
      bytes: Math.max(0, remainingBytes - desktopCheckRetention.maxBytes) }, candidates };
}

/** Trusted host entry. Files only move after the current policy still agrees with the exact preview. */
export function applyCheckPayloadRetention(input: Scope & { preview: string }, now = Date.now()) {
  const current = retentionSnapshot(input, now);
  if (current.preview.identity !== input.preview) throw new CheckRetentionPreviewChanged();
  const root = realpathSync(input.root);
  const protectedRuns = new Set<string>();
  const blocked = new Set<Cohort>();
  using readers = new DisposableStack();
  for (const { candidate, cohort, newest } of current.selected) {
    if (candidate.reason === "resume" || !newest || protectedRuns.has(newest.runId) || blocked.has(cohort)) continue;
    try {
      const claim = readers.use(claimCheckPayload(join(root, newest.runId), "reader"));
      if (!claim) throw new CheckRetentionPreviewChanged();
      passingOriginal(root, cohort, newest);
      protectedRuns.add(newest.runId);
    } catch { blocked.add(cohort); }
  }
  if (blocked.size && current.selected.every(({ candidate, cohort }) => candidate.reason !== "resume" && blocked.has(cohort)))
    throw new CheckRetentionPreviewChanged();
  const results = current.selected.map(({ candidate, cohort }) => {
    if (candidate.reason !== "resume" && blocked.has(cohort)) return { state: "deferred" as const, runId: candidate.runId, reason: "Passing payload changed" };
    try { return retireCheckPayload({ root, workspace: cohort.workspace, ...(cohort.retired && { retired: cohort.retired }), ...candidate }); }
    catch (error) {
      return { state: "deferred" as const, runId: candidate.runId,
        reason: error instanceof Error ? error.message : "Check payload retirement could not be confirmed" };
    }
  });
  return { results, removedBytes: results.reduce((sum, result) => sum + ("removedBytes" in result ? result.removedBytes : 0), 0) };
}
