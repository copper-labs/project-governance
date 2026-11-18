/** Publish required original holds before plan progress and reconcile exact interrupted transitions. */
import { closeSync, constants, fsyncSync, lstatSync, mkdirSync, opendirSync, openSync, realpathSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { bindCheckPayloadInventory, checkPayloadDirectory, checkPayloadId, setCheckPayloadHold } from "./check-payload.ts";
import { checkRunRoot } from "./check-run.ts";
import { readCheckRecord } from "./check-status.ts";
import { digest, durableJson, object } from "./core.ts";
import { desktopWorktreeIdentity } from "./desktop-runtime.ts";
import { observeFilesystemObject, type FilesystemObjectIdentity } from "./filesystem-object.ts";
import { planBytesDigest, type ParsedImplementationPlan } from "./implementation-plan.ts";
import { worktreeBytes } from "./change-subject.ts";
import { planCheckDeclarationDigest } from "./plan-proof.ts";

interface Original { runId: string; resultDigest: string; declaration: string; itemId: string }
export interface PendingRelease { run_id: string; result_digest: string; hold: { kind: "acceptance"; id: string }; item_id: string }
const proofDigest = (value: unknown): value is string => typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value);
const localHoldKey = (original: Original) => `${original.runId}/${original.declaration}`;

function parseOriginal(value: unknown): Original {
  const { runId, resultDigest, declaration, itemId } = object(value, "plan original");
  if (typeof runId !== "string" || !checkPayloadId.test(runId) || !proofDigest(resultDigest) ||
      !proofDigest(declaration) || typeof itemId !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,99}$/u.test(itemId))
    throw new Error("Required original verification binding is unavailable");
  return { runId, resultDigest, declaration, itemId };
}

function requiredOriginals(plan: ParsedImplementationPlan, strict: boolean) {
  const required = new Map<string, Original>(), slots = [...plan.slots.values()];
  if (slots.some(slot => slot.item.kind === "closeout") && slots.every(slot => slot.completed)) return required;
  for (const slot of slots) {
    if (!slot.completed || !slot.item.check?.retain_original) continue;
    try {
      const proof = object(slot.evidence.at(-1), "required original verification");
      if (proof.kind !== "native-check" || (strict && proof.declaration_digest !== planCheckDeclarationDigest(plan, slot.item)))
        throw new Error(`Required original proof declaration differs for ${slot.item.id}`);
      const row = parseOriginal({ runId: proof.run_id, resultDigest: proof.result_digest,
        declaration: proof.declaration_digest, itemId: slot.item.id });
      required.set(localHoldKey(row), row);
    } catch (error) { if (strict) throw error; }
  }
  return required;
}

function syncPath(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function originalBinding(root: string, workspace: string, original: Original) {
  const directory = join(root, original.runId);
  if (!lstatSync(directory, { throwIfNoEntry: false })) return;
  checkPayloadDirectory(directory);
  const intent = readCheckRecord(join(directory, "run.json"));
  // A plan may carry historical proof from another checkout. Its hold belongs to that checkout.
  if (intent?.id === original.runId && typeof intent.root === "string" && intent.root !== workspace) return;
  const inventory = bindCheckPayloadInventory(root, original.runId, workspace);
  if (inventory.state === "bound" && inventory.resultDigest === original.resultDigest) return inventory;
}

function readTransition(path: string, scope: string, gitDirectory?: FilesystemObjectIdentity): Original[] | null {
  const record = readCheckRecord(path);
  if (!record) return null;
  if (record.version !== 1 || record.scope !== scope || !Array.isArray(record.holds))
    throw new Error("Original verification hold journal is invalid");
  if (record.gitDirectory !== undefined && (!gitDirectory || digest(record.gitDirectory) !== digest(gitDirectory)))
    throw new Error("Original verification hold journal's Git directory could not be confirmed");
  return record.holds.map(parseOriginal);
}

/** A pending plan can still acquire a hold that the check's current inventory cannot show. */
export function assertPlanOriginalHoldsSettled(root: string, gitDirectory: FilesystemObjectIdentity, countEntry: () => void) {
  const directory = join(root, "plan-original-holds");
  if (!lstatSync(directory, { throwIfNoEntry: false })) return;
  checkPayloadDirectory(directory);
  using entries = opendirSync(directory);
  for (let entry = entries.readSync(); entry; entry = entries.readSync()) {
    countEntry();
    if (!/^[a-f0-9]{64}\.json$/u.test(entry.name)) continue;
    const record = readCheckRecord(join(directory, entry.name), 64 * 1024);
    if (!record || record.version !== 1 || record.scope !== `sha256:${entry.name.slice(0, -5)}` || !Array.isArray(record.holds))
      throw new Error("desktop-worktree-retirement-evidence-unconfirmed");
    const holds = record.holds.map(parseOriginal);
    if (!holds.length) continue;
    const binding = record.gitDirectory === undefined ? undefined : object(record.gitDirectory);
    if (!binding || Object.keys(binding).length !== 3 || typeof binding.volume !== "string" ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(binding.volume) ||
        typeof binding.inode !== "string" || !/^[1-9][0-9]*$/u.test(binding.inode) ||
        typeof binding.birth !== "string" || !/^[1-9][0-9]*$/u.test(binding.birth))
      throw new Error("desktop-worktree-retirement-evidence-unconfirmed");
    if (digest(binding) === digest(gitDirectory)) throw new Error("desktop-worktree-retirement-evidence-held");
  }
}

/** Called under the plan writer lock. The live plan determines which journaled holds still matter. */
export function preparePlanOriginalHolds(workspace: string, prior: ParsedImplementationPlan, next: ParsedImplementationPlan, runsRoot?: string) {
  const before = requiredOriginals(prior, false), after = requiredOriginals(next, true);
  const adds = [...after].filter(([key]) => !before.has(key)).map(([, original]) => original);
  const removes = [...before].filter(([key]) => !after.has(key)).map(([, original]) => original);
  let root: string;
  try { root = runsRoot ?? checkRunRoot(); }
  catch (error) { if (before.size || after.size) throw error; return; }
  if (!lstatSync(root, { throwIfNoEntry: false }) && !after.size) return;
  if (!(before.size || after.size || lstatSync(join(root, "plan-original-holds"), { throwIfNoEntry: false }))) return;
  root = realpathSync(root);
  const directory = join(root, "plan-original-holds");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  checkPayloadDirectory(directory);
  const worktree = desktopWorktreeIdentity(workspace);
  const stableGitDirectory = observeFilesystemObject(worktree.gitDirectory);
  const scope = digest({ workspace, path: prior.path, worktree: worktree.locator });
  const journal = join(directory, `${scope.slice(7)}.json`);
  const previous = readTransition(journal, scope, stableGitDirectory) ?? [];
  const holdFor = (original: Original) => ({ kind: "acceptance" as const,
    id: `plan:${digest({ scope, declaration: original.declaration })}` });
  const save = (rows: Original[]) => durableJson(journal, { version: 1, scope, holds: rows,
    ...(stableGitDirectory && { gitDirectory: stableGitDirectory }) });
  const assertPublishedPlan = () => {
    const live = worktreeBytes(workspace, prior.path);
    if (live.type !== "regular" || planBytesDigest(live.bytes) !== next.digest)
      throw new Error("Plan changed during original verification hold reconciliation");
  };
  const settle = (rows: Original[]) => {
    const unresolved: Original[] = [];
    const planPath = join(workspace, prior.path);
    // Even a no-op retry can observe a plan that an editor wrote in place.
    syncPath(planPath);
    syncPath(dirname(planPath));
    for (const original of rows) {
      try {
        assertPublishedPlan();
        const inventory = originalBinding(root, workspace, original);
        if (inventory) setCheckPayloadHold({ root, workspace, runId: original.runId, inventory: inventory.identity,
          hold: holdFor(original), retain: false });
      } catch { unresolved.push(original); }
    }
    assertPublishedPlan();
    if (unresolved.length) save(unresolved);
    else { unlinkSync(journal); syncPath(directory); }
    return unresolved.map((original): PendingRelease => ({ run_id: original.runId, result_digest: original.resultDigest,
      hold: holdFor(original), item_id: original.itemId }));
  };
  // Refuse an unqualified proof before recording a transition that could never acquire its hold.
  const proposed = [...after.values()].map(original => {
    const inventory = originalBinding(root, workspace, original);
    if (!inventory) throw new Error(`Required original verification for ${original.itemId} is unavailable in this checkout. Invalidate the item and run verification again.`);
    return { original, inventory: inventory.identity };
  });
  const journaled = new Map([...previous, ...adds, ...removes].map(original => [localHoldKey(original), original]));
  if (adds.length || removes.length) {
    syncPath(root);
    save([...journaled.values()]);
  }
  for (const { original, inventory } of proposed) {
    try { setCheckPayloadHold({ root, workspace, runId: original.runId, inventory, hold: holdFor(original), retain: true }); }
    catch (error) { throw new Error(`Cannot hold required original verification for ${original.itemId}: ${error instanceof Error ? error.message : "unavailable"}`, { cause: error }); }
  }
  // Keep any hold the replacement plan needs throughout publication, including during recovery.
  const releases = [...journaled].filter(([key]) => !after.has(key)).map(([, original]) => original);
  return journaled.size ? () => settle(releases) : undefined;
}
