/** Retire only an exact inventoried payload under the native check owner's exclusion. */
import { closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { digest, durableJson, object } from "./core.ts";
import { CHECK_PAYLOAD_AVAILABILITY, readCheckRecord } from "./check-status.ts";
import { assertCheckPayloadIdle, bindCheckPayloadInventory, checkPayloadDirectory, checkPayloadId, checkRetentionRegistryIdentity, claimCheckPayload,
  matchesOriginalCheckPayloadFile, observedCheckPayloadProcesses, observeCheckPayloadFile, type CheckPayloadDirectory, type CheckPayloadFile } from "./check-payload.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { desktopWorktreeIdentity } from "./desktop-runtime.ts";
import { observeRetiredEvidenceObjects, readRetiredCheckoutEvidence } from "./desktop-checkout-identity.ts";

export type RetiredRunScope = NonNullable<ReturnType<typeof readRetiredCheckoutEvidence>>;
interface RetirementRequest { root: string; workspace: string; runId: string; inventory: string; operationId: string; retired?: RetiredRunScope }
type Inventory = Extract<ReturnType<typeof bindCheckPayloadInventory>, { state: "bound" }>;
const desktopLocator = /^fs:-?[0-9]+:([0-9]+:[0-9]+(?:\.[0-9]+)?)$/u;

function requireInventory(options: RetirementRequest) {
  const inventory = bindCheckPayloadInventory(options.root, options.runId, options.workspace);
  if (inventory.state !== "bound" || inventory.identity !== options.inventory) throw new Error("Check payload preview identity changed or is unavailable");
  if (inventory.holds.length) throw new Error("Check payload has a retained hold");
  return inventory;
}

export function verifyDetachedReaderReleased(inventory: Inventory,
    checkout?: { root: string; readLocator(registry: string): string }) {
  const work = inventory.dispatch;
  if (!work) return "current";
  let scope: "current" | "historical" = "current";
  if (work.version !== 1 || work.id !== inventory.runId || work.root !== inventory.intent.root || work.runsRoot !== dirname(inventory.directory) ||
      digest(work.plan) !== digest(inventory.intent.plan) || digest(work.scope) !== digest(inventory.intent.scope))
    throw new Error("Detached check dispatch binding differs");
  if (work.generation === null) return scope;
  const reader = object(work.generation, "detached check reservation");
  const registry = reader.registry;
  if (reader.owner !== `check:${inventory.runId}` || typeof reader.token !== "string" || !checkPayloadId.test(reader.token) ||
      typeof registry !== "string" || !isAbsolute(registry) || !lstatSync(registry).isFile() || realpathSync(registry) !== registry)
    throw new Error("Detached check reservation binding differs");
  const verifyRegistry = () => {
    if (work.retention !== undefined && checkRetentionRegistryIdentity(registry) !== object(work.retention).registryIdentity)
      throw new Error("Detached check registry identity changed");
  };
  verifyRegistry();
  if (work.retention !== undefined) {
    const root = work.root;
    if (typeof root !== "string" || checkout && root !== checkout.root)
      throw new Error("Detached check worktree identity changed");
    const locator = checkout
      ? checkout.readLocator(registry)
      : desktopWorktreeIdentity(root, undefined, registry).locator;
    const retention = object(work.retention);
    if (locator !== retention.worktreeLocator) {
      const current = desktopLocator.exec(locator ?? ""), original = typeof retention.worktreeLocator === "string"
        ? desktopLocator.exec(retention.worktreeLocator) : null;
      // Only checkout removal can observe completed evidence for an older checkout at a reused path.
      // Device renumbering alone is not evidence that the Git directory changed.
      if (!checkout || reader.kind !== "desktop" || retention.owner !== "desktop-check" || !current || !original || current[1] === original[1])
        throw new Error("Detached check worktree identity changed");
      scope = "historical";
    }
  }
  const readers = RuntimeGenerations.observeReaders(registry);
  verifyRegistry();
  if (readers.some(row => row.token === reader.token || row.owner === reader.owner))
    throw new Error("Detached check still holds its runtime reservation");
  return scope;
}

type EvidenceObjects = ReturnType<typeof observeRetiredEvidenceObjects>;

function verifyRetiredRun(inventory: Inventory, expected: RetiredRunScope, observed?: EvidenceObjects) {
  const { registry, root, common, locator, evidenceState } = expected;
  const actual = readRetiredCheckoutEvidence({ registry, root, common, locator, evidenceState }, observed);
  const work = inventory.dispatch, reader = object(work?.generation), retention = object(work?.retention);
  if (!actual || actual.identity !== expected.identity || work?.root !== root || reader.registry !== registry ||
      reader.kind !== "desktop" || retention.owner !== "desktop-check" || retention.worktreeLocator !== locator ||
      retention.registryIdentity !== actual.registryIdentity)
    throw new Error("Retired check checkout identity changed");
  verifyDetachedReaderReleased(inventory, { root, readLocator: () => locator });
}

function observe(path: string, allocation: CheckPayloadDirectory, parentIdentity: string) {
  try {
    const observed = observeCheckPayloadFile(path, allocation);
    if (observed.parentIdentity !== parentIdentity) throw new Error("Check payload parent directory identity changed");
    return observed;
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      // Only an absent file in its intact parent can advance a pending operation.
      if (digest(checkPayloadDirectory(dirname(path))) !== parentIdentity) throw new Error("Check payload parent directory identity changed");
      return;
    }
    throw error;
  }
}

function observeEntry(inventory: Inventory, quarantine: string, quarantineDigest: string, file: CheckPayloadFile, index: number) {
  const original = join(inventory.directory, file.path), moved = join(quarantine, String(index));
  const source = observe(original, inventory.allocation, file.parentIdentity), staged = observe(moved, inventory.allocation, quarantineDigest);
  if (source && !matchesOriginalCheckPayloadFile(source, file) ||
      staged && (staged.moveIdentity !== file.moveIdentity || staged.bytes !== file.bytes) || source && staged)
    throw new Error("Check payload or quarantined file identity changed");
  return { original, moved, source, staged };
}

function syncDirectory(directory: string) {
  const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function discardEmptyQuarantine(path: string, expected: unknown) {
  try {
    if (digest(checkPayloadDirectory(path)) === digest(expected)) rmdirSync(path);
  } catch { /* Preserve anything in an unknown or nonempty directory after retirement. */ }
}

function retirementJournal(inventory: Inventory, options: RetirementRequest) {
  const { operationId, runId } = options;
  if (!checkPayloadId.test(operationId)) throw new Error("Invalid check payload retirement operation ID");
  const { directory } = inventory;
  const marker = join(directory, CHECK_PAYLOAD_AVAILABILITY), quarantine = join(directory, `.payload-retirement-${operationId}`);
  const previous = readCheckRecord(marker, 4096);
  const record = { kind: "project-governance-check-retirement", version: 1, run_id: runId, result_digest: inventory.resultDigest,
    inventory_digest: inventory.identity, operation_id: operationId };
  if (previous && (Object.entries(record).some(([field, value]) => previous[field] !== value) ||
      (previous.state !== "retirement-pending" && previous.state !== "expired"))) throw new Error("Existing payload retirement binding differs");
  return { marker, quarantine, previous, record };
}

function verifyFreshRetirement(inventory: Inventory, quarantine: string, observeProcesses: () => ReadonlySet<number>,
    retired?: RetiredRunScope, observed?: EvidenceObjects) {
  if (!retired && !inventory.workspaceAvailable) throw new Error("Check payload workspace is unavailable");
  const owner = object(inventory.intent.owner, "check runner owner");
  if (typeof owner.fingerprint !== "string" || !owner.fingerprint || typeof owner.pid !== "number" || !Number.isSafeInteger(owner.pid) || owner.pid < 2)
    throw new Error("Check runner ownership is unconfirmed");
  if (observeProcesses().has(owner.pid)) throw new Error("Original check runner PID remains present");
  if (retired) verifyRetiredRun(inventory, retired, observed);
  else verifyDetachedReaderReleased(inventory);
  if (lstatSync(quarantine, { throwIfNoEntry: false })) throw new Error("Unexpected payload quarantine");
  for (const file of inventory.files) {
    const observed = observeCheckPayloadFile(join(inventory.directory, file.path), inventory.allocation);
    if (!matchesOriginalCheckPayloadFile(observed, file))
      throw new Error("Check payload changed after preview");
  }
}

function verifyQuarantine(inventory: Inventory, quarantine: string, quarantineIdentity: unknown) {
  const quarantineDirectory = checkPayloadDirectory(quarantine);
  const quarantineDigest = digest(quarantineIdentity);
  if (quarantineDirectory.device !== inventory.allocation.device || digest(quarantineDirectory) !== quarantineDigest)
    throw new Error("Payload quarantine identity changed");
  if (readdirSync(quarantine).some(name => !/^(0|[1-9][0-9]*)$/u.test(name) || Number(name) >= inventory.files.length))
    throw new Error("Payload quarantine contains unrecognized files");
  return quarantineDigest;
}

/** Read-only preflight. A blocked run must not fill the next batch indefinitely. */
export function inspectCheckPayloadRetirement(options: RetirementRequest, processes: ReadonlySet<number>, observed?: EvidenceObjects) {
  const inventory = requireInventory(options);
  assertCheckPayloadIdle(inventory.directory, processes);
  const { quarantine, previous } = retirementJournal(inventory, options);
  if (!previous) return verifyFreshRetirement(inventory, quarantine, () => processes, options.retired, observed);
  if (options.retired) verifyRetiredRun(inventory, options.retired, observed);
  if (previous.state === "expired") throw new Error("Check payload already retired");
  if (previous.quarantine === undefined) {
    if (lstatSync(quarantine, { throwIfNoEntry: false }) &&
        (checkPayloadDirectory(quarantine).device !== inventory.allocation.device || readdirSync(quarantine).length))
      throw new Error("Unbound payload quarantine");
    // An unbound quarantine can only be empty. Still prove original parents and any remaining files.
    for (const file of inventory.files) {
      const source = observe(join(inventory.directory, file.path), inventory.allocation, file.parentIdentity);
      if (source && !matchesOriginalCheckPayloadFile(source, file)) throw new Error("Check payload file identity changed");
    }
    return;
  }
  const identity = verifyQuarantine(inventory, quarantine, previous.quarantine);
  for (const [index, file] of inventory.files.entries()) observeEntry(inventory, quarantine, identity, file, index);
}

/** Internal entry for an authorized exact preview. Replaying the same ID resumes a pending removal. */
export function retireCheckPayload(options: RetirementRequest) {
  const { operationId, runId } = options;
  if (!checkPayloadId.test(operationId)) throw new Error("Invalid check payload retirement operation ID");
  const initial = requireInventory(options);
  using writer = claimCheckPayload(initial.directory, "writer");
  const inventory = requireInventory(options), { directory, allocation, files } = inventory;
  if (directory !== initial.directory || digest(inventory.intent) !== digest(initial.intent)) throw new Error("Check runner binding changed");
  const { marker, quarantine, previous, record } = retirementJournal(inventory, options);
  if (previous && options.retired) verifyRetiredRun(inventory, options.retired);
  if (previous?.state === "expired") {
    discardEmptyQuarantine(quarantine, previous.quarantine);
    return { state: "expired" as const, runId, operationId, replayed: true, removedBytes: 0 };
  }

  if (!previous) {
    verifyFreshRetirement(inventory, quarantine, () => observedCheckPayloadProcesses(directory), options.retired);
    durableJson(marker, { ...record, state: "retirement-pending" });
  }
  let quarantineIdentity = previous?.quarantine;
  if (quarantineIdentity === undefined) {
    if (!lstatSync(quarantine, { throwIfNoEntry: false })) mkdirSync(quarantine, { mode: 0o700 });
    const observed = checkPayloadDirectory(quarantine);
    if (observed.device !== allocation.device || readdirSync(quarantine).length) throw new Error("Unbound payload quarantine");
    durableJson(marker, { ...record, state: "retirement-pending", quarantine: observed });
    quarantineIdentity = observed;
  }
  const quarantineDigest = verifyQuarantine(inventory, quarantine, quarantineIdentity);

  const parents = new Map<string, string>([[quarantine, quarantineDigest]]);
  for (const [index, file] of files.entries()) {
    const entry = observeEntry(inventory, quarantine, quarantineDigest, file, index);
    parents.set(dirname(entry.original), file.parentIdentity);
  }
  let removedBytes = 0, alreadyAbsent = 0;
  for (const [index, file] of files.entries()) {
    if (digest(checkPayloadDirectory(directory)) !== digest(allocation))
      throw new Error("Check payload allocation changed during retirement");
    const entry = observeEntry(inventory, quarantine, quarantineDigest, file, index);
    if (!entry.source && !entry.staged) { alreadyAbsent++; continue; }
    if (entry.source) renameSync(entry.original, entry.moved);
    const moved = observeCheckPayloadFile(entry.moved, allocation);
    // Any substitution between inspection and rename is quarantined, with no unlink of the original path.
    if (moved.parentIdentity !== quarantineDigest || moved.moveIdentity !== file.moveIdentity || moved.bytes !== file.bytes)
      throw new Error("Moved verification file does not match the inventory");
    unlinkSync(entry.moved);
    removedBytes += moved.bytes;
  }
  for (const [parent, identity] of parents) {
    if (digest(checkPayloadDirectory(parent)) !== identity) throw new Error("Check payload parent directory identity changed");
    syncDirectory(parent);
  }
  durableJson(marker, { ...record, state: "expired", quarantine: quarantineIdentity, removed_bytes_this_attempt: removedBytes, previously_absent_files: alreadyAbsent });
  discardEmptyQuarantine(quarantine, quarantineIdentity);
  return { state: "expired" as const, runId, operationId, replayed: false, removedBytes };
}
