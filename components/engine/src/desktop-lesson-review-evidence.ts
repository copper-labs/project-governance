import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { checkRunRoot } from "./check-run.ts";
import { worktreeBytes } from "./change-subject.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import { digest } from "./core.ts";
import { assertDesktopLessonTask, inspectDesktopRepair, type DesktopTaskLessonScope } from "./desktop-repair-record.ts";
import { RepairSnapshotUnavailable, withRetainedRepairSnapshot } from "./desktop-repair-snapshot.ts";
import { approvedDesktopPlan, desktopPlanSource } from "./desktop-task-plan.ts";
import { planCheckDeclarationDigest } from "./plan-proof.ts";
import { parseSpecificationDeclaration } from "./specification-contract.ts";
import { localContextPath } from "./context-path-policy.ts";
import { reviewCheckText } from "./desktop-feature-review-packet.ts";
import { scanSecretChunks } from "./checkers/secrets.ts";

const shaBytes = (value: string | Uint8Array) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const sourceLimit = 12 * 1024;
const packetLimit = 32 * 1024;

function retainedSide(runs: string, workspace: string, path: string, check: QualifiedCheck, subject: string, outcome: "failed" | "passed") {
  try {
    return withRetainedRepairSnapshot(runs, workspace, path, check, subject, outcome, ({ bytes, ...captured }) => {
      let source;
      try { source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
      catch (cause) { throw new RepairSnapshotUnavailable("source-unavailable", { cause }); }
      if (source.includes("\0")) throw new RepairSnapshotUnavailable("source-unavailable");
      return { ...captured, source };
    }, sourceLimit);
  } catch (cause) {
    if (cause instanceof RepairSnapshotUnavailable) throw new Error(`desktop-lesson-review-${cause.reason}`, { cause });
    throw cause;
  }
}

/** Capture only original runner-owned bytes. The task's transcript and checker prose are outside this boundary. */
export function readDesktopLessonReview(enrollment: DesktopEnrollment, scope: DesktopTaskLessonScope, repair: string) {
  const retained = inspectDesktopRepair(enrollment, scope);
  if (!retained || retained.repair.id !== repair || !localContextPath(retained.candidate))
    throw new Error("desktop-lesson-review-repair-changed");
  const { context, database } = enrollment, workspace = context.worktree;
  const binding = { task_id: scope.taskId, expected_version: scope.revision, session: scope.session };
  const captured = withEnrolledWorkContext(context, database, () => withCoworkBinding(workspace, binding, false, ({ store, assertPaths }) => {
    const task = assertDesktopLessonTask(store, scope), path = retained.candidate;
    assertPaths([path]);
    const reference = approvedDesktopPlan(store, scope.taskId);
    if (reference.definition_digest !== retained.repair.planDigest) throw new Error("desktop-lesson-review-repair-changed");
    const sourceDigests = new Map<string, string>();
    const plan = desktopPlanSource(workspace, reference, sourceDigests);
    const batch = plan.declaration.batches.find(row => row.id === reference.batch);
    const item = batch?.items.find(row => row.id === retained.item);
    if (!batch || !item?.check) throw new Error("desktop-lesson-review-evidence-unavailable");
    const { failure, pass, before, after, comparisonDigest } = retained.repair;
    const failedEvent = store.readEvent(failure), passedEvent = store.readEvent(pass);
    if (failedEvent?.taskId !== scope.taskId || failedEvent.kind !== "check-defect" ||
        passedEvent?.taskId !== scope.taskId || passedEvent.kind !== "check-qualified")
      throw new Error("desktop-lesson-review-evidence-unavailable");
    const failed = failedEvent.detail as QualifiedCheck, passed = passedEvent.detail as QualifiedCheck;
    const definition = planCheckDeclarationDigest(plan, item);
    if (failed.proof.declaration_digest !== definition || passed.proof.declaration_digest !== definition ||
        failed.verification.item !== item.id || passed.verification.item !== item.id)
      throw new Error("desktop-lesson-review-evidence-unavailable");
    const runs = checkRunRoot(join(dirname(database), "evidence"));
    const { packs, ...baseline } = retainedSide(runs, workspace, path, failed, before, "failed");
    const { packs: passingPacks, ...fixed } = retainedSide(runs, workspace, path, passed, after, "passed");
    if (digest(packs) !== digest(passingPacks)) throw new Error("desktop-lesson-review-evidence-unavailable");
    const check = { item: retained.item, stage: item.check.stage, definition, environment: comparisonDigest,
      packs: item.check.packs.map(id => {
        if (packs[id]?.id !== id) throw new Error("desktop-lesson-review-evidence-unavailable");
        const coverage = packs[id].decision_context;
        return { id, ...(coverage ? { purpose: reviewCheckText(coverage.purpose),
          covers: coverage.covers.map(reviewCheckText), limits: coverage.limits.map(reviewCheckText) } : {}) };
      }) };
    const requirements = new Set(task.items.filter(row => row.kind === "acceptance" && !row.revoked && row.provenance === "operator")
      .map(row => reviewCheckText(row.body)));
    const parsed = new Map<string, ReturnType<typeof parseSpecificationDeclaration>>();
    for (const implementation of batch.items.filter(row => item.requires.includes(row.id))) {
      for (const criterion of implementation.criteria ?? []) {
        if (!parsed.has(criterion.path)) {
          assertPaths([criterion.path]);
          const source = worktreeBytes(workspace, criterion.path);
          if (source.type !== "regular" || shaBytes(source.bytes) !== sourceDigests.get(criterion.path))
            throw new Error("desktop-lesson-review-repair-changed");
          parsed.set(criterion.path, parseSpecificationDeclaration(source.bytes));
        }
        const record = parsed.get(criterion.path)?.criteria.find(row => row.id === criterion.id);
        if (!record) throw new Error("desktop-lesson-review-evidence-unavailable");
        requirements.add(reviewCheckText(record.claim));
      }
    }
    return { version: 1 as const, path, plan: reference.definition_digest, repair, requirements: [...requirements], check, baseline, fixed };
  }));
  const bytes = Buffer.from(JSON.stringify(captured));
  if (bytes.length > packetLimit) throw new Error("desktop-lesson-review-context-limit");
  return { ...captured, identity: digest(captured) };
}

export async function captureDesktopLessonReview(enrollment: DesktopEnrollment, scope: DesktopTaskLessonScope, repair: string) {
  const captured = readDesktopLessonReview(enrollment, scope, repair);
  // A file can be valid repair evidence while being ineligible for a model-facing packet.
  const rawText = [captured.path, captured.check.item, captured.check.stage, captured.baseline.source, captured.fixed.source, ...captured.requirements,
    ...captured.check.packs.flatMap(pack => [pack.id, pack.purpose ?? "", ...(pack.covers ?? []), ...(pack.limits ?? [])])];
  for (const source of rawText)
    if ((await scanSecretChunks([Buffer.from(source)])).detectorIds.length) throw new Error("desktop-lesson-review-sensitive-content");
  if (readDesktopLessonReview(enrollment, scope, repair).identity !== captured.identity)
    throw new Error("desktop-lesson-review-repair-changed");
  return captured;
}
