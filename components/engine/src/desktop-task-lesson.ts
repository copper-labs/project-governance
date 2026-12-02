import { Store } from "../../harness/src/store/store.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { digest } from "./core.ts";
import { approvedDesktopAssignment } from "./desktop-task-plan.ts";
import { openDesktopRecallEvidence, readDesktopRecallHistory, recordDesktopRecallDisproof } from "./desktop-learning-recall.ts";
import { acknowledgeDesktopLesson, decideDesktopLesson, draftDesktopLesson, readTaskLesson, readDesktopTransferCue, setDesktopTransferCue, type DesktopLessonDraft, type TransferCueRequest } from "./desktop-lessons.ts";
import { assertDesktopLessonTask, inspectDesktopRepair, recordApprovedDesktopRepair, verifyRepairPair,
  type DesktopTaskLessonScope, type VerifiedRepair } from "./desktop-repair-record.ts";

type Wording = Pick<DesktopLessonDraft, "diagnostic" | "action" | "exclusions" | "verification">;
export type DesktopTaskLessonCommand =
  | { action: "read"; scope: DesktopTaskLessonScope }
  | { action: "read-recall-evidence"; scope: DesktopTaskLessonScope; operation: string }
  | { action: "disprove-recall"; scope: DesktopTaskLessonScope; operation: string; command: string }
  | { action: "set-transfer-cue"; scope: DesktopTaskLessonScope; change: TransferCueRequest }
  | { action: "save"; scope: DesktopTaskLessonScope; repair: string; id: string; command: string;
      expected: string | null; wording: Wording; useWitness: boolean }
  | { action: "activate" | "dismiss" | "withdraw"; scope: DesktopTaskLessonScope; id: string;
      expected: string; sequence: number; command: string }
  | { action: "finish-activation"; scope: DesktopTaskLessonScope; id: string; expected: string; sequence: number };

function checkScope(store: Store, enrollment: DesktopEnrollment, scope: DesktopTaskLessonScope) {
  const task = assertDesktopLessonTask(store, scope);
  if (!enrollment.applicationRegistry || task.worktree !== enrollment.context.worktree)
    throw new Error("desktop-lesson-task-changed");
}

function verifySource(store: Store, scope: DesktopTaskLessonScope, id: string, alreadyApproved = false) {
  const row = store.readEvent(id);
  const repair = row?.detail as VerifiedRepair | undefined;
  if (row?.taskId !== scope.taskId || row.kind !== "repair-verified" || !repair || repair.revision > scope.revision ||
      (!alreadyApproved && repair.revision !== scope.revision))
    throw new Error("desktop-lesson-repair-changed");
  return verifyRepairPair(store, { ...scope, revision: repair.revision, proposalOperation: repair.attempt, failedCheck: repair.failure, passingCheck: repair.pass });
}

function taskOwnsLesson(store: Store, taskId: string, id: string) {
  return store.latestEvents(taskId, ["task-lesson-drafted"], 1, { "$.lesson": id }).length === 1;
}

function sourceTransferFacts(store: Store, enrollment: DesktopEnrollment, taskId: string, repairId: string) {
  const row = store.readEvent(repairId);
  const repair = row?.detail as VerifiedRepair | undefined;
  if (row?.kind !== "repair-verified" || row.taskId !== taskId || !repair) return [];
  const check = store.readEvent(repair.failure);
  const failure = check?.detail as QualifiedCheck & { proof?: { findings?: string[] } } | undefined;
  if (!failure || check?.kind !== "check-defect" || check.taskId !== taskId || !failure.verification || !failure.proof) return [];
  const facts = (failure.proof.findings ?? []).slice(0, 8).flatMap((finding, index) =>
    /^sha256:[a-f0-9]{64}$/u.test(finding) ? [{ id: `check:${finding}`,
      label: `Check ${failure.verification.item} · finding ${index + 1}` }] : []);
  const intent = store.readEvent(digest({ kind: "local-proposal-intent", operationId: repair.attempt }));
  const dispatch = intent?.detail as { item?: string; stage?: string } | undefined;
  if (intent?.kind === "local-proposal-intent" && intent.taskId === taskId && dispatch?.item && dispatch.stage) {
    try {
      const assignment = approvedDesktopAssignment(store, taskId, enrollment.context.worktree,
        { planDigest: repair.planDigest, item: dispatch.item, stage: dispatch.stage });
      facts.push(...assignment.criteria.map(criterion => ({
        id: `criterion:${criterion.path}#${criterion.id}`, label: `Approved requirement ${criterion.id} · ${criterion.path}`,
      })));
    } catch { /* Current plan bytes may differ. Retained independent checks still supply retry facts. */ }
  }
  return facts;
}

export function desktopTaskLessonCommand(enrollment: DesktopEnrollment, command: DesktopTaskLessonCommand) {
  const { scope } = command;
  const guard = (store: Store) => checkScope(store, enrollment, scope);
  const read = <T>(use: (store: Store) => T) => {
    const store = new Store(enrollment.database, { readOnly: true });
    try { guard(store); return use(store); } finally { store.close(); }
  };
  const saved = () => read(store => {
    // Retain access to older active lessons so the operator can still withdraw them.
    const drafts = [];
    let after = 0;
    for (;;) {
      const page = store.events(scope.taskId, after, 100);
      for (const event of page) if (event.kind === "task-lesson-drafted")
        drafts.push(readTaskLesson(store, enrollment, (event.detail as { lesson: string }).lesson));
      if (page.length < 100) break;
      after = page.at(-1)!.seq;
    }
    return drafts.reverse()
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .map(({ draft, decision, state, active }) => ({ id: draft.id, repair: draft.repair, revision: draft.revision,
        contentDigest: draft.contentDigest, diagnostic: draft.diagnostic, action: draft.action, exclusions: draft.exclusions,
        verification: draft.verification, useWitness: Boolean(draft.witness), state, sequence: decision?.sequence ?? 0,
        ...(active && active.revision !== draft.revision ? { activeRevision: active.revision } : {}),
        transferCue: readDesktopTransferCue(store, enrollment, draft.id),
        ...(state === "active" ? { transferFacts: sourceTransferFacts(store, enrollment, scope.taskId, draft.repair) } : {}) }));
  });
  const view = () => {
    const repair = inspectDesktopRepair(enrollment, scope);
    return { repair: repair && { id: repair.repair.id, candidate: repair.candidate, item: repair.item,
      failedRun: repair.failedRun, passedRun: repair.passedRun, before: repair.repair.before, after: repair.repair.after,
      witness: repair.witness }, lessons: saved(), recall: read(store => readDesktopRecallHistory(store, enrollment, scope)) };
  };
  if (command.action === "read") return view();
  if (command.action === "read-recall-evidence") {
    read(guard);
    return { ...view(), recallEvidence: { operation: command.operation,
      history: openDesktopRecallEvidence(enrollment, scope, command.operation) } };
  }
  if (command.action === "disprove-recall") {
    read(guard);
    recordDesktopRecallDisproof(enrollment, scope, command.operation, command.command);
    return view();
  }
  if (command.action === "set-transfer-cue") {
    const store = new Store(enrollment.database);
    try {
      store.atomic(() => {
        guard(store);
        if (!command.change || !taskOwnsLesson(store, scope.taskId, command.change.id))
          throw new Error("desktop-lesson-unavailable");
        const lesson = readTaskLesson(store, enrollment, command.change.id);
        if (!lesson?.active) throw new Error("desktop-lesson-not-eligible");
        verifySource(store, scope, lesson.active.repair, true);
        setDesktopTransferCue(store, enrollment, command.change);
      });
    } finally { store.close(); }
    return view();
  }
  if (command.action === "save") {
    const repair = command.expected === null ? inspectDesktopRepair(enrollment, scope) : null;
    if (command.expected === null) {
      read(guard);
      if (!repair || repair.repair.id !== command.repair) throw new Error("desktop-lesson-repair-changed");
      if (command.useWitness && !repair.witness) throw new Error("desktop-lesson-witness-unqualified");
      recordApprovedDesktopRepair(enrollment, repair.input);
    }
    const passingCheck = read(store => {
      if (command.expected !== null && !taskOwnsLesson(store, scope.taskId, command.id))
        throw new Error("desktop-lesson-unavailable");
      const original = verifySource(store, scope, command.repair, command.expected !== null);
      const checked = store.readEvent(original.pass)?.detail as QualifiedCheck | undefined;
      if (command.useWitness && checked?.verification.lessonWitness !== true) throw new Error("desktop-lesson-witness-unqualified");
      return original.pass;
    });
    const { diagnostic, action, exclusions, verification } = command.wording;
    draftDesktopLesson(enrollment, { diagnostic, action, exclusions, verification, id: command.id, repair: command.repair, consumer: "local-coding",
      capabilities: ["direct-proposal"], ...(command.useWitness ? { witnessCheck: passingCheck } : {}) },
    { command: command.command, expected: command.expected, taskId: scope.taskId, guard(store) {
      guard(store);
      verifySource(store, scope, command.repair, command.expected !== null);
      const matches = store.latestEvents(scope.taskId, ["task-lesson-drafted"], 1, { "$.repair": command.repair });
      if (matches.length && (matches[0]!.detail as { lesson: string }).lesson !== command.id)
        throw new Error("desktop-lesson-draft-stale");
    } });
    return view();
  }
  const verifyDecision = (store: Store) => {
    guard(store);
    const lesson = readTaskLesson(store, enrollment, command.id);
    if (!taskOwnsLesson(store, scope.taskId, command.id) || !lesson || lesson.draft.contentDigest !== command.expected)
      throw new Error("desktop-lesson-draft-stale");
    if (command.action === "activate" || command.action === "finish-activation")
      verifySource(store, scope, lesson.draft.repair, true);
  };
  // Check ownership even when the underlying operation returns a historical receipt.
  read(store => {
    if (!taskOwnsLesson(store, scope.taskId, command.id))
      throw new Error("desktop-lesson-unavailable");
  });
  const { id, expected: contentDigest } = command;
  if (command.action === "finish-activation")
    acknowledgeDesktopLesson(enrollment, { id, sequence: command.sequence, contentDigest }, verifyDecision);
  else {
    const state = command.action === "activate" ? "active" : command.action === "dismiss" ? "dismissed" : "withdrawn";
    const decision = decideDesktopLesson(enrollment, { id, sequence: command.sequence, contentDigest, state, command: command.command }, verifyDecision);
    if (state === "active") acknowledgeDesktopLesson(enrollment, { id, sequence: decision.sequence, contentDigest }, verifyDecision);
  }
  return view();
}
