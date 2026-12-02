/** An exact failed-and-passing pair records what changed. Advice and current acceptance have their own owners. */
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { dirname, join } from "node:path";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { comparableDesktopCheck, type QualifiedCheck } from "./cowork-checks.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { enqueueDesktopRepair } from "./desktop-graph-outbox.ts";
import { remoteRepairProposalBinding } from "./desktop-remote-repair.ts";
import { digest } from "./core.ts";
import { checkRunRoot } from "./check-run.ts";
import { withRetainedRepairSnapshot } from "./desktop-repair-snapshot.ts";

export interface DesktopRepairRecord {
  taskId: string;
  revision: number;
  session: string;
  proposalOperation: string;
  failedCheck: string;
  passingCheck: string;
}

const sha = /^sha256:[a-f0-9]{64}$/u;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
export interface VerifiedRepair {
  id: string; identity: string; taskId: string; revision: number; attempt: string; planDigest: string;
  before: string; after: string; failure: string; pass: string; comparisonDigest: string;
}

const repairId = (taskId: string, proposalOperation: string) => digest({ kind: "repair-verified", taskId, proposalOperation });
const applyIntentId = (taskId: string, proposalOperation: string) => digest({ kind: "desktop-proposal-apply", taskId, proposalOperation });

export type LessonEvidenceIssue =
  | { state: "contradicted"; originalCheck: string; opposingCheck: string }
  | { state: "unavailable" };

class RepairContradiction extends Error {
  readonly repair: VerifiedRepair;
  readonly originalCheck: string;
  readonly opposingCheck: string;
  constructor(repair: VerifiedRepair, originalCheck: string, opposingCheck: string) {
    super("desktop-repair-contradictory");
    this.repair = repair;
    this.originalCheck = originalCheck;
    this.opposingCheck = opposingCheck;
  }
}

function repairIdentity(input: DesktopRepairRecord) {
  const { taskId, revision, session, proposalOperation, failedCheck, passingCheck } = input;
  return { id: repairId(taskId, proposalOperation),
    identity: digest({ taskId, revision, session, proposalOperation, failedCheck, passingCheck }) };
}

export function verifyRepairPair(store: Store, input: DesktopRepairRecord, at?: number): VerifiedRepair {
  const { taskId, revision, session, proposalOperation, failedCheck, passingCheck } = input;
  const { id, identity } = repairIdentity(input);
  const read = (key: string) => {
    const event = store.readEvent(key);
    return event && (at === undefined || event.seq <= at) ? event : undefined;
  };
  const failure = read(failedCheck), success = read(passingCheck);
  const operation = applyIntentId(taskId, proposalOperation);
  const intent = read(operation);
  const dispatched = read(digest({ kind: "local-proposal-intent", operationId: proposalOperation }));
  const remote = remoteRepairProposalBinding(store, taskId, proposalOperation, at);
  const assignment = remote?.intent ?? dispatched?.detail as { planDigest?: string; session?: string } | undefined;
  const applied = read(digest({ kind: "local-proposal-applied", operation }));
  if (failure?.taskId !== taskId || failure.kind !== "check-defect" || success?.taskId !== taskId ||
      success.kind !== "check-qualified" || intent?.taskId !== taskId || intent.kind !== "local-proposal-apply-intent" ||
      applied?.taskId !== taskId || applied.kind !== "local-proposal-applied" ||
      failure.seq >= intent.seq || intent.seq >= applied.seq || applied.seq >= success.seq)
    throw new Error("desktop-repair-evidence-order-unavailable");
  const before = failure.detail as QualifiedCheck, after = success.detail as QualifiedCheck;
  const patch = intent.detail as { candidate: string; before: string; proposalDigest: string; session: string; revision: number };
  const effect = applied.detail as { state: string; candidate: string; proposal: string };
  if (!before.comparisonDigest || before.comparisonDigest !== after.comparisonDigest ||
      digest(before.verification) !== digest(after.verification) ||
      before.proof.declaration_digest !== after.proof.declaration_digest ||
      before.proof.task_revision !== String(revision) || after.proof.task_revision !== String(revision) ||
      (!remote && (dispatched?.kind !== "local-proposal-intent" || dispatched.taskId !== taskId)) ||
      assignment?.planDigest !== before.verification.planDigest || assignment.session !== session ||
      patch.revision !== revision || patch.session !== session || effect.state !== "applied" ||
      effect.proposal !== proposalOperation || effect.candidate !== patch.proposalDigest ||
      !sha.test(before.proof.subject_digest ?? "") || !sha.test(after.proof.subject_digest ?? "") ||
      before.proof.subject_digest === after.proof.subject_digest)
    throw new Error("desktop-repair-not-comparable");
  const withoutChange = (rows: QualifiedCheck["candidate"]) => rows.filter(row => row.path !== patch.candidate);
  if (digest(withoutChange(before.candidate)) !== digest(withoutChange(after.candidate)) ||
      before.candidate.find(row => row.path === patch.candidate)?.expected !== patch.before ||
      after.candidate.find(row => row.path === patch.candidate)?.expected !== patch.proposalDigest)
    throw new Error("desktop-repair-other-inputs-changed");
  const oldCheck = comparableDesktopCheck(before.verification, before.proof, before.comparisonDigest);
  const newCheck = comparableDesktopCheck(after.verification, after.proof, after.comparisonDigest);
  if (!oldCheck || !newCheck) throw new Error("desktop-repair-not-comparable");
  const repair = { id, identity, taskId, revision, attempt: proposalOperation,
    planDigest: before.verification.planDigest, before: before.proof.subject_digest!, after: after.proof.subject_digest!,
    failure: failedCheck, pass: passingCheck, comparisonDigest: before.comparisonDigest };
  const oppositeBefore = store.latestEvents(taskId, ["check-qualified"], 1, oldCheck, at)[0];
  const oppositeAfter = store.latestEvents(taskId, ["check-defect"], 1, newCheck, at)[0];
  if (oppositeBefore) throw new RepairContradiction(repair, failedCheck, oppositeBefore.eventId);
  if (oppositeAfter) throw new RepairContradiction(repair, passingCheck, oppositeAfter.eventId);
  return repair;
}

/** Recheck an active lesson's original receipts at the same ledger position as its usage. */
export function inspectLessonEvidence(store: Store, id: string, at: number): LessonEvidenceIssue | undefined {
  const row = store.readEvent(id), repair = row?.detail as VerifiedRepair | undefined;
  if (row?.kind !== "repair-verified" || row.seq > at || !repair || repair.id !== id || repair.taskId !== row.taskId ||
      !uuid.test(repair.attempt) || !sha.test(repair.failure) || !sha.test(repair.pass) ||
      !Number.isSafeInteger(repair.revision) || repair.revision < 1) return { state: "unavailable" };
  const intent = store.readEvent(applyIntentId(row.taskId, repair.attempt));
  const session = (intent?.detail as { session?: unknown } | undefined)?.session;
  if (intent?.kind !== "local-proposal-apply-intent" || intent.taskId !== row.taskId || intent.seq > at || typeof session !== "string")
    return { state: "unavailable" };
  try {
    const observed = verifyRepairPair(store, { taskId: row.taskId, revision: repair.revision, session,
      proposalOperation: repair.attempt, failedCheck: repair.failure, passingCheck: repair.pass }, at);
    return digest(observed) === digest(repair) ? undefined : { state: "unavailable" };
  } catch (error) {
    if (error instanceof RepairContradiction && digest(error.repair) === digest(repair) && sha.test(error.opposingCheck))
      return { state: "contradicted", originalCheck: error.originalCheck, opposingCheck: error.opposingCheck };
    return { state: "unavailable" };
  }
}

export type DesktopTaskLessonScope = Pick<DesktopRepairRecord, "taskId" | "revision" | "session">;

export function assertDesktopLessonTask(store: Store, scope: DesktopTaskLessonScope) {
  const task = store.readTask(scope.taskId);
  if (!task || task.version !== scope.revision || task.status !== "open" || task.session !== scope.session)
    throw new Error("desktop-lesson-task-changed");
  return task;
}

/** Select the current repair from settled proposal applications and the original check ledger. */
export function inspectDesktopRepair(enrollment: DesktopEnrollment, scope: DesktopTaskLessonScope) {
  const { taskId, revision, session } = scope;
  const { context, database } = enrollment;
  const binding = { task_id: taskId, expected_version: revision, session };
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(context.worktree, binding, false, ({ store }) => {
    assertDesktopLessonTask(store, scope);
    const applications = store.latestEvents(taskId, ["local-proposal-apply-intent"], 8, { "$.session": session });
    const current = applications.find(row => {
      const applied = store.readEvent(digest({ kind: "local-proposal-applied", operation: row.eventId }));
      return applied?.kind === "local-proposal-applied" && applied.taskId === taskId &&
        (applied.detail as { state?: string }).state === "applied" &&
        (row.detail as DesktopRepairRecord).revision === revision;
    });
    if (!current) return null;
    const { proposalOperation, candidate, before, proposalDigest } = current.detail as DesktopRepairRecord &
      { candidate: string; before: string; proposalDigest: string };
    const repair = store.readEvent(repairId(taskId, proposalOperation))?.detail as VerifiedRepair | undefined;
    const matching = { "$.proof.task_revision": String(revision) };
    const checks = (kind: "check-qualified" | "check-defect", saved: string | undefined, expected: string) =>
      (saved ? [store.readEvent(saved)] : store.latestEvents(taskId, [kind], 24, matching)).filter(row => row?.kind === kind &&
        (row.detail as QualifiedCheck).candidate.some(file => file.path === candidate && file.expected === expected));
    const passes = checks("check-qualified", repair?.pass, proposalDigest);
    const failures = checks("check-defect", repair?.failure, before);
    for (const pass of passes) for (const fail of failures) {
      if (!pass || !fail) continue;
      const input = { ...scope, proposalOperation, failedCheck: fail.eventId, passingCheck: pass.eventId };
      let verified: VerifiedRepair;
      try { verified = verifyRepairPair(store, input); }
      catch (error) {
        if (error instanceof Error && /^desktop-repair-(?:evidence-order-unavailable|not-comparable|other-inputs-changed|contradictory)$/u.test(error.message))
          continue;
        throw error;
      }
      const failed = fail.detail as QualifiedCheck, passed = pass.detail as QualifiedCheck;
      if (!("findings" in failed.proof) || !Array.isArray(failed.proof.findings) || !failed.proof.findings.length) continue;
      return { input, repair: verified, candidate, item: passed.verification.item,
        failedRun: failed.proof.run_id, passedRun: passed.proof.run_id, witness: passed.verification.lessonWitness === true };
    }
    return null;
  }));
}

export function recordApprovedDesktopRepair(enrollment: DesktopEnrollment, input: DesktopRepairRecord): VerifiedRepair {
  const { taskId, revision, session, proposalOperation, failedCheck, passingCheck } = input;
  const { context, database, projectId } = enrollment;
  if (!enrollment.applicationRegistry || !uuid.test(taskId) || !uuid.test(proposalOperation) || !sha.test(failedCheck) ||
      !sha.test(passingCheck) || !Number.isSafeInteger(revision) || revision < 1 ||
      !session.startsWith("desktop:") || !uuid.test(session.slice(8)))
    throw new Error("desktop-repair-record-invalid");
  const { id, identity } = repairIdentity(input);
  const binding = { task_id: taskId, expected_version: revision, session };
  return withEnrolledWorkContext(context, database, () => {
    const prior = withCoworkBinding(context.worktree, binding, false, ({ store }) => store.readEvent(id));
    if (prior) {
      const original = prior.detail as { identity: string };
      if (prior.taskId !== taskId || prior.kind !== "repair-verified" || original.identity !== identity)
        throw new Error("desktop-repair-record-conflict");
      return prior.detail as VerifiedRepair;
    }
    return withCoworkBinding(context.worktree, binding, true, ({ store }) => store.atomic(() => {
      const prior = store.readEvent(id);
      if (prior) {
        if (prior.taskId !== taskId || prior.kind !== "repair-verified" || (prior.detail as { identity: string }).identity !== identity)
          throw new Error("desktop-repair-record-conflict");
        return prior.detail as VerifiedRepair;
      }
      assertDesktopLessonTask(store, input);
      const detail = verifyRepairPair(store, input);
      const patch = store.readEvent(digest({ kind: "desktop-proposal-apply", taskId, proposalOperation }))!.detail as { candidate: string };
      const before = store.readEvent(failedCheck)!.detail as QualifiedCheck, after = store.readEvent(passingCheck)!.detail as QualifiedCheck;
      const runs = checkRunRoot(join(dirname(database), "evidence")), workspace = context.worktree;
      return withRetainedRepairSnapshot(runs, workspace, patch.candidate, before, detail.before, "failed", () =>
        withRetainedRepairSnapshot(runs, workspace, patch.candidate, after, detail.after, "passed", () => {
          store.appendEvent(taskId, "repair-verified", detail, id);
          enqueueDesktopRepair(store, projectId, id, detail);
          return detail;
        }));
    }));
  });
}
