import { createHash } from "node:crypto";
import { join } from "node:path";
import { bindCheckPayloadInventory, claimCheckPayload, matchesOriginalCheckPayloadFile, observeCheckPayloadFile } from "./check-payload.ts";
import { readCheckPayloadAvailability } from "./check-status.ts";
import { worktreeBytes, type ChangeScope } from "./change-subject.ts";
import { digest } from "./core.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import type { Packs } from "./pack-configuration.ts";
import { SOURCE_CAPTURE_MAX_BYTES } from "./source-capture-limits.ts";

type UnavailableReason = "evidence-unavailable" | "source-unavailable" | "source-changed";
export class RepairSnapshotUnavailable extends Error {
  readonly reason: UnavailableReason;
  constructor(reason: UnavailableReason, options?: ErrorOptions) {
    super(`desktop-repair-${reason}`, options);
    this.reason = reason;
  }
}

/** Keep the runner's original protected while the caller consumes its verified bytes. */
export function withRetainedRepairSnapshot<T>(runs: string, workspace: string, path: string, check: QualifiedCheck,
    subject: string, outcome: "failed" | "passed",
    use: (snapshot: { run: string; result: string; subject: string; outcome: "failed" | "passed"; sourceDigest: string; bytes: Buffer; packs: Packs }) => T,
    limit = SOURCE_CAPTURE_MAX_BYTES): T {
  const { run_id: run, result_digest: result } = check.proof;
  let inventory;
  try { inventory = bindCheckPayloadInventory(runs, run, workspace); }
  catch (cause) { throw new RepairSnapshotUnavailable("evidence-unavailable", { cause }); }
  if (inventory.state !== "bound" || !inventory.workspaceAvailable || inventory.resultDigest !== result || inventory.result.status !== outcome ||
      inventory.intent.root !== workspace || check.proof.subject_digest !== subject ||
      inventory.result.check_policy_digest !== check.verification.policyDigest ||
      inventory.result.archiveDigest !== check.verification.archiveDigest ||
      !inventory.dispatch?.desktopVerification || digest(inventory.dispatch.desktopVerification) !== digest(check.verification) ||
      !inventory.dispatch.packs || digest(inventory.dispatch.packs) !== inventory.intent.packs_digest)
    throw new RepairSnapshotUnavailable("evidence-unavailable");
  const scope = inventory.intent.scope as unknown as ChangeScope;
  if (scope.subject_digest !== subject) throw new RepairSnapshotUnavailable("evidence-unavailable");
  const index = scope.records.findIndex(row => row.path === path);
  const sourcePath = `packet/${index}-after.source`;
  const captured = inventory.files.find(file => file.path === sourcePath);
  const sourceDigest = check.candidate.find(file => file.path === path)?.expected;
  if (index < 0 || scope.records[index]?.after?.file_type !== "regular" ||
      captured?.kind !== "captured-input" || !sourceDigest || captured.bytes > limit)
    throw new RepairSnapshotUnavailable("source-unavailable");
  const claim = () => {
    try { return claimCheckPayload(inventory.directory, "reader"); }
    catch (cause) { throw new RepairSnapshotUnavailable("source-unavailable", { cause }); }
  };
  using reader = claim();
  let bytes;
  try {
    if (readCheckPayloadAvailability(inventory.directory, inventory.result))
      throw new RepairSnapshotUnavailable("source-unavailable");
    const observed = observeCheckPayloadFile(join(inventory.directory, sourcePath), inventory.allocation);
    if (!matchesOriginalCheckPayloadFile(observed, captured))
      throw new RepairSnapshotUnavailable("source-changed");
    const original = worktreeBytes(inventory.directory, sourcePath, limit);
    if (original.type !== "regular" || `sha256:${createHash("sha256").update(original.bytes).digest("hex")}` !== sourceDigest)
      throw new RepairSnapshotUnavailable("source-changed");
    bytes = original.bytes;
  } catch (cause) {
    if (cause instanceof RepairSnapshotUnavailable) throw cause;
    throw new RepairSnapshotUnavailable("source-unavailable", { cause });
  }
  return use({ run, result, subject, outcome, sourceDigest, bytes, packs: inventory.dispatch.packs as Packs });
}
