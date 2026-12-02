/** The local owner keeps approved advice and its applicability. The graph indexes eligible revisions. */
import { Store } from "../../harness/src/store/store.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import type { LocalProposalReceipt } from "./desktop-local-proposal.ts";
import { inspectLessonEvidence, type VerifiedRepair } from "./desktop-repair-record.ts";
import { remoteRepairProposalBinding } from "./desktop-remote-repair.ts";
import { digest, text } from "./core.ts";
import { desktopGraphScope, enqueueDesktopLesson, enqueueDesktopLessonWithdrawal, latestDesktopGraphBatchSequence,
  nextDesktopGraphBatch } from "./desktop-graph-outbox.ts";
import { desktopLessonUsageReport } from "./desktop-lesson-usage.ts";
import type { TransferCue } from "./learning-recall.ts";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const sha = /^sha256:[a-f0-9]{64}$/u;
const label = /^[a-z][a-z0-9-]{0,79}$/u;
const draftEvent = (stream: string, lesson: string) => digest({ kind: "lesson-draft", stream, lesson });

export interface DesktopLessonDraft {
  id: string;
  repair: string;
  consumer: string;
  capabilities: string[];
  diagnostic: string;
  action: string;
  exclusions: string;
  verification: string;
  /** The approving operator identifies a qualified check that observes the distinctive action. */
  witnessCheck?: string;
}

export interface DesktopLessonWitness {
  source: string; item: string; declaration: string; comparison: string;
}

export interface LessonRevision extends DesktopLessonDraft {
  revision: string;
  contentDigest: string;
  project: string;
  triggers: string[][];
  witness?: DesktopLessonWitness;
  previousDigest?: string;
}

export interface LessonDecision {
  lesson: string;
  lessonRevision: string;
  sequence: number;
  state: "active" | "withdrawn" | "dismissed";
  command: string;
}

function lessonScope(enrollment: DesktopEnrollment, id: string) {
  if (!enrollment.applicationRegistry || !uuid.test(id)) throw new Error("desktop-lesson-invalid");
  return `lesson:${digest({ project: enrollment.projectId, id })}`;
}

function readDraftRecord(store: Store, stream: string, id: string, revision?: string, at?: number) {
  const [entry] = store.latestEvents(stream, ["lesson-draft"], 1, revision === undefined ? {} : { "$.revision": revision }, at);
  const draft = entry?.detail as LessonRevision | undefined;
  if (entry?.kind !== "lesson-draft" || entry.taskId !== stream || draft?.id !== id)
    throw new Error("desktop-lesson-unavailable");
  return { draft, createdAt: entry.createdAt };
}
const readDraft = (store: Store, stream: string, id: string) => readDraftRecord(store, stream, id).draft;

function readLessonActivation(store: Store, stream: string, id: string, at?: number) {
  const [ack] = store.latestEvents(stream, ["lesson-acknowledged"], 1, {}, at);
  if (!ack) return null;
  const { decision, digest: contentDigest } = ack.detail as { decision: number; digest: string };
  const [approval] = store.latestEvents(stream, ["lesson-decision"], 1, { "$.state": "active" }, ack.seq - 1);
  const accepted = approval?.detail as LessonDecision | undefined;
  if (!approval || accepted?.sequence !== decision || accepted.lesson !== id)
    throw new Error("desktop-lesson-activation-inconsistent");
  const { draft } = readDraftRecord(store, stream, id, accepted.lessonRevision, approval.seq);
  if (draft.contentDigest !== contentDigest) throw new Error("desktop-lesson-activation-inconsistent");
  const withdrawn = store.latestEvents(stream, ["lesson-decision"], 1, { "$.state": "withdrawn" }, at)[0];
  return { draft, approval: approval.eventId, withdrawn: Boolean(withdrawn && withdrawn.seq > ack.seq) };
}

export function readDesktopLessonUsage(enrollment: DesktopEnrollment, input: {
  lesson: string; revision: string; start: number; end: number; cutoff: number; position?: number;
}) {
  const key = lessonScope(enrollment, input.lesson), store = new Store(enrollment.database, { readOnly: true });
  try {
    const { draft, createdAt } = readDraftRecord(store, key, input.lesson, input.revision);
    if (draft.project !== enrollment.projectId)
      throw new Error("desktop-lesson-unavailable");
    const lesson = { id: draft.id, revision: draft.revision };
    return { ...desktopLessonUsageReport(store, enrollment.projectId, lesson, input), lesson, createdAt };
  } finally { store.close(); }
}

export function readTaskLesson(store: Store, enrollment: DesktopEnrollment, id: string) {
  const stream = lessonScope(enrollment, id), event = store.latestEvent(stream, "lesson-draft");
  if (!event) return null;
  const draft = readDraft(store, stream, id);
  const decision = store.latestEvent(stream, "lesson-decision")?.detail as LessonDecision | undefined;
  const acknowledged = readLessonActivation(store, stream, id);
  const active = acknowledged && !acknowledged.withdrawn ? acknowledged.draft : null;
  const state = decision?.state === "withdrawn" ? "withdrawn" :
    active?.revision === draft.revision ? "active" :
    decision?.lessonRevision !== draft.revision ? "draft" :
    decision.state === "active" ? "activating" : "dismissed";
  return { draft, decision, state, active } as const;
}

/** Enumerate lessons from the existing owner assertions, even when the graph backend is offline. */
export function readDesktopLessonReviewPage(enrollment: DesktopEnrollment, input: {
  start: number; end: number; cutoff: number; after?: number; sourcePosition?: number; ledgerPosition?: number;
}, signal?: AbortSignal) {
  if (!enrollment.applicationRegistry || ![input.start, input.end, input.cutoff].every(Number.isSafeInteger) ||
      input.start >= input.end || input.end > input.cutoff) throw new Error("groundkeeper-invalid-window");
  const store = new Store(enrollment.database, { readOnly: true });
  try {
    const scope = desktopGraphScope(store, enrollment.projectId);
    const currentLedger = store.ledgerPosition(), ledgerPosition = input.ledgerPosition ?? currentLedger;
    if (!Number.isSafeInteger(ledgerPosition) || ledgerPosition < 0 || ledgerPosition > currentLedger)
      throw new Error("groundkeeper-review-position-unavailable");
    const latest = latestDesktopGraphBatchSequence(store, scope, ledgerPosition), sourcePosition = input.sourcePosition ?? latest;
    let after = input.after ?? 0;
    if (![after, sourcePosition].every(Number.isSafeInteger) || after < 0 || after > sourcePosition || sourcePosition > latest)
      throw new Error("groundkeeper-review-position-unavailable");
    const rows = [];
    let partial = false;
    let examined = 0;
    for (let count = 0; count < 8 && examined < 2 && after < sourcePosition; count++) {
      signal?.throwIfAborted();
      const next = nextDesktopGraphBatch(store, scope, "owner", after);
      if (!next || next.ledgerSequence > sourcePosition) throw new Error("groundkeeper-review-position-unavailable");
      after = next.ledgerSequence;
      const lessonEvents = next.batch.events.filter(event => event.operation === "node-assert" && event.value.kind === "Lesson");
      if (lessonEvents.length > 1) { partial = true; continue; }
      const event = lessonEvents[0];
      if (!event || event.operation !== "node-assert") continue;
      examined++;
      const { id, revision, contentDigest } = event.value;
      if (!uuid.test(id)) { partial = true; continue; }
      const stream = lessonScope(enrollment, id);
      const [row] = store.latestEvents(stream, ["lesson-draft"], 1, { "$.revision": revision }, ledgerPosition);
      const draft = row?.detail as LessonRevision | undefined;
      const activation = readLessonActivation(store, stream, id, ledgerPosition);
      if (row?.taskId !== stream || row.kind !== "lesson-draft" || draft?.project !== scope.project || draft.id !== id ||
          draft.revision !== revision || draft.contentDigest !== contentDigest || !activation) { partial = true; continue; }
      const disposition = activation.draft.revision !== revision ? "superseded" as const : activation.withdrawn ? "withdrawn" as const : "active" as const;
      const { delivered, observedUse, lastUse, share, coverage, outcomes, partial: incomplete, position } =
        desktopLessonUsageReport(store, scope.project, { id, revision }, { start: input.start, end: input.end, cutoff: input.cutoff, ledgerPosition });
      partial ||= incomplete;
      const deliveryGap = delivered - observedUse;
      const evidenceIssue = disposition === "active" ? inspectLessonEvidence(store, draft.repair, ledgerPosition) : undefined;
      if (deliveryGap > 0 || incomplete || evidenceIssue) rows.push({ id, revision, createdAt: row.createdAt, disposition,
        deliveryGap, delivered, observedUse, lastUse, share, coverage, outcomes, partial: incomplete, position, ...(evidenceIssue ? { evidenceIssue } : {}) });
    }
    return { rows, partial, sourcePosition, ledgerPosition, nextAfter: after < sourcePosition ? after : null };
  } finally { store.close(); }
}

type LessonTaskGuard = (store: Store) => void;

export function draftDesktopLesson(enrollment: DesktopEnrollment, input: DesktopLessonDraft,
    edit?: { command: string; expected: string | null; guard: LessonTaskGuard; taskId: string }) {
  const stream = lessonScope(enrollment, input.id), project = enrollment.projectId;
  if (!sha.test(input.repair) || !label.test(input.consumer) || !Array.isArray(input.capabilities) ||
      (input.witnessCheck !== undefined && (typeof input.witnessCheck !== "string" || !sha.test(input.witnessCheck))) ||
      !input.capabilities.includes("direct-proposal") || input.capabilities.length > 8 || input.capabilities.some(capability => !label.test(capability)))
    throw new Error("desktop-lesson-draft-invalid");
  if (edit && (!uuid.test(edit.command) || edit.expected !== null && !sha.test(edit.expected)))
    throw new Error("desktop-lesson-draft-invalid");
  const id = edit ? digest({ kind: "lesson-draft-edit", stream, command: edit.command }) : draftEvent(stream, input.id);
  using store = new DisposableStack();
  const ledger = store.adopt(new Store(enrollment.database), value => value.close());
  return ledger.atomic(() => {
    edit?.guard(ledger);
    const existing = ledger.readEvent(id);
    const predecessor = edit && ledger.latestEvent(stream, "lesson-draft");
    const previous = predecessor?.detail as LessonRevision | undefined;
    if (edit && !existing) {
      const lifecycle = readTaskLesson(ledger, enrollment, input.id);
      if (lifecycle?.state === "withdrawn" || lifecycle?.state === "activating" ||
          lifecycle?.state === "dismissed" && !lifecycle.active ||
          edit.expected !== (previous?.contentDigest ?? null) || previous && previous.repair !== input.repair)
        throw new Error("desktop-lesson-draft-stale");
    }
    const owner = ledger.readEvent(input.repair);
    if (owner?.kind !== "repair-verified") throw new Error("desktop-lesson-repair-required");
    const repair = owner.detail as VerifiedRepair;
    const failed = ledger.readEvent(repair.failure), proposal = ledger.readEvent(digest({ kind: "local-proposal-observed", operationId: repair.attempt }));
    const observed = failed?.detail as QualifiedCheck & { proof?: { findings?: string[] } } | undefined;
    const remote = remoteRepairProposalBinding(ledger, owner.taskId, repair.attempt);
    const packet = remote?.receipt ?? proposal?.detail as LocalProposalReceipt | undefined;
    const defects = observed?.proof?.findings;
    if (failed?.kind !== "check-defect" || failed.taskId !== owner.taskId || (!remote && (proposal?.kind !== "local-proposal-observed" || proposal.taskId !== owner.taskId)) || !defects?.length || defects.length > 8 || defects.some(value => !sha.test(value)) ||
        packet?.state !== "succeeded" || !packet.proposalDigest ||
        !packet.interfaceDigests?.length || packet.interfaceDigests.some(value => !sha.test(value)))
      throw new Error("desktop-lesson-trigger-unavailable");
    let witness: DesktopLessonWitness | undefined;
    if (input.witnessCheck !== undefined) {
      const evidence = ledger.readEvent(input.witnessCheck), checked = evidence?.detail as QualifiedCheck | undefined;
      if (evidence?.kind !== "check-qualified" || evidence.taskId !== owner.taskId ||
          checked?.proof?.subject_digest !== repair.after || checked.proof.task_revision !== String(repair.revision) ||
          checked.verification?.planDigest !== repair.planDigest || checked.verification.lessonWitness !== true ||
          observed?.verification.lessonWitness !== true || observed.verification.item !== checked.verification.item ||
          observed.proof.declaration_digest !== checked.proof.declaration_digest || observed.comparisonDigest !== checked.comparisonDigest ||
          !sha.test(checked.proof.declaration_digest) || !checked.comparisonDigest || !sha.test(checked.comparisonDigest))
        throw new Error("desktop-lesson-witness-unqualified");
      witness = { source: input.witnessCheck, item: checked.verification.item,
        declaration: checked.proof.declaration_digest, comparison: checked.comparisonDigest };
    }
    const revision = existing ? (existing.detail as LessonRevision).revision : previous ? String(Number(previous.revision) + 1) : "1";
    const facts = { id: input.id, repair: input.repair, consumer: input.consumer, capabilities: [...new Set(input.capabilities)].sort(),
      diagnostic: text(input.diagnostic, "lesson diagnostic", 700), action: text(input.action, "lesson action", 900),
      exclusions: text(input.exclusions, "lesson exclusions", 700), verification: text(input.verification, "lesson verification", 700),
      triggers: defects.map(finding => [`check:${finding}`, ...new Set(packet.interfaceDigests.map(value => `interface:${value}`))]),
      project, revision, ...(edit?.expected ? { previousDigest: edit.expected } : {}), ...(witness ? { witness } : {}) };
    const lesson: LessonRevision = { ...facts, contentDigest: digest(facts) };
    if (existing) {
      if (existing.kind !== "lesson-draft" || existing.taskId !== stream || digest(existing.detail) !== digest(lesson))
        throw new Error("desktop-lesson-draft-conflict");
      return existing.detail as LessonRevision;
    }
    if (!edit && ledger.latestEvent(stream, "lesson-draft")) throw new Error("desktop-lesson-draft-conflict");
    ledger.appendEvent(stream, "lesson-draft", lesson, id);
    if (edit && !previous) ledger.appendEvent(edit.taskId, "task-lesson-drafted", { lesson: lesson.id, repair: lesson.repair },
      digest({ kind: "task-lesson-drafted", stream }));
    return lesson;
  });
}

export function decideDesktopLesson(enrollment: DesktopEnrollment, input: {
  id: string; sequence: number; command: string; contentDigest: string; state: LessonDecision["state"];
}, guard?: LessonTaskGuard) {
  const stream = lessonScope(enrollment, input.id);
  if (!uuid.test(input.command) || !Number.isSafeInteger(input.sequence) || input.sequence < 0 ||
      !["active", "withdrawn", "dismissed"].includes(input.state)) throw new Error("desktop-lesson-decision-invalid");
  const id = digest({ kind: "lesson-decision", stream, command: input.command }), request = digest(input);
  using store = new DisposableStack();
  const ledger = store.adopt(new Store(enrollment.database), value => value.close());
  return ledger.atomic(() => {
    const original = ledger.readEvent(id);
    if (original) {
      const previous = original.detail as LessonDecision & { request: string };
      if (original.taskId !== stream || original.kind !== "lesson-decision" || previous.request !== request)
        throw new Error("desktop-lesson-decision-conflict");
      return previous;
    }
    guard?.(ledger);
    const current = readTaskLesson(ledger, enrollment, input.id);
    if (!current || input.contentDigest !== current.draft.contentDigest || input.sequence !== (current.decision?.sequence ?? 0) ||
        (input.state === "withdrawn" ? !current.active && current.state !== "activating" : current.state !== "draft"))
      throw new Error("desktop-lesson-decision-stale");
    const { draft: lesson, active } = current;
    const decision = { lesson: input.id, lessonRevision: lesson.revision, sequence: input.sequence + 1, state: input.state,
      command: input.command, request };
    ledger.appendEvent(stream, "lesson-decision", decision, id);
    if (input.state === "withdrawn" && active)
      enqueueDesktopLessonWithdrawal(ledger, enrollment.projectId, id, active.id, active.revision);
    return decision;
  });
}

/** Acknowledgement follows the owner decision. Withdrawal wins before another delivery can be prepared. */
export function acknowledgeDesktopLesson(enrollment: DesktopEnrollment, input: { id: string; sequence: number; contentDigest: string }, guard?: LessonTaskGuard) {
  const stream = lessonScope(enrollment, input.id);
  const event = digest({ kind: "lesson-acknowledged", stream, sequence: input.sequence });
  using store = new DisposableStack();
  const ledger = store.adopt(new Store(enrollment.database), value => value.close());
  return ledger.atomic(() => {
    const previous = ledger.readEvent(event);
    if (previous?.taskId === stream && previous.kind === "lesson-acknowledged") {
      if ((previous.detail as { digest: string }).digest !== input.contentDigest) throw new Error("desktop-lesson-acknowledgement-conflict");
      return { event };
    }
    const lesson = readDraft(ledger, stream, input.id);
    if (lesson.contentDigest !== input.contentDigest) throw new Error("desktop-lesson-acknowledgement-conflict");
    guard?.(ledger);
    const decision = ledger.latestEvent(stream, "lesson-decision")?.detail as LessonDecision | undefined;
    if (decision?.state !== "active" || decision.sequence !== input.sequence || decision.lessonRevision !== lesson.revision)
      throw new Error("desktop-lesson-activation-unavailable");
    const repair = ledger.readEvent(lesson.repair);
    if (repair?.kind !== "repair-verified") throw new Error("desktop-lesson-repair-required");
    const replaces = readLessonActivation(ledger, stream, input.id)?.draft.revision;
    ledger.appendEvent(stream, "lesson-acknowledged", { decision: decision.sequence, digest: lesson.contentDigest,
      ...(replaces ? { replaces } : {}) }, event);
    enqueueDesktopLesson(ledger, enrollment.projectId, event, lesson, repair.detail as VerifiedRepair, replaces);
    return { event };
  });
}

export interface DesktopLessonSelection { id: string; contentDigest: string; failedCheck: string }
export interface DesktopLessonHint { id: string; revision: string; failedCheck: string }

export function resolveDesktopLessonHint(store: Store, enrollment: DesktopEnrollment, hint: DesktopLessonHint): DesktopLessonSelection {
  if (!hint || typeof hint.id !== "string" || typeof hint.revision !== "string" || typeof hint.failedCheck !== "string" ||
      !sha.test(hint.failedCheck) || Object.keys(hint).length !== 3)
    throw new Error("desktop-lesson-selection-invalid");
  const active = readLessonActivation(store, lessonScope(enrollment, hint.id), hint.id);
  if (!active || active.withdrawn || active.draft.revision !== hint.revision) throw new Error("desktop-lesson-not-eligible");
  const revision = active.draft;
  return { id: revision.id, contentDigest: revision.contentDigest, failedCheck: hint.failedCheck };
}

/** A graph hit is a locator. The live owner checks evidence, contract and eligibility again. */
export function applicableDesktopLesson(store: Store, enrollment: DesktopEnrollment, input: {
  selection: DesktopLessonSelection; taskId: string; revision: number; stage: string; consumer?: string;
  candidate: { path: string; digest: string }; interfaceDigests: string[]; planDigest: string; verificationItems: readonly string[];
}) {
  const { selection } = input, stream = lessonScope(enrollment, selection.id);
  if (!sha.test(selection.contentDigest) || !sha.test(selection.failedCheck)) throw new Error("desktop-lesson-selection-invalid");
  const active = readLessonActivation(store, stream, selection.id);
  if (!active || active.withdrawn || active.draft.contentDigest !== selection.contentDigest) throw new Error("desktop-lesson-not-eligible");
  const lesson = active.draft;
  const event = store.readEvent(selection.failedCheck);
  const failure = event?.detail as QualifiedCheck & { proof?: { findings?: string[] } } | undefined;
  const current = event?.kind === "check-defect" && event.taskId === input.taskId &&
    failure?.proof?.task_revision === String(input.revision) && failure.proof.stage === input.stage &&
    failure.verification?.planDigest === input.planDigest && input.verificationItems.includes(failure.verification.item) &&
    failure.candidate?.some(row => row.path === input.candidate.path && row.expected === input.candidate.digest);
  if (lesson.consumer !== input.consumer || !Array.isArray(lesson.capabilities) || !lesson.capabilities.includes("direct-proposal") ||
      lesson.capabilities.some(capability => capability !== "direct-proposal") || !current ||
      !failure!.proof.findings?.length || !failure!.comparisonDigest || !failure!.proof.subject_digest)
    throw new Error("desktop-lesson-not-eligible");
  if (store.latestEvents(input.taskId, ["check-qualified"], 1, { "$.verification.item": failure!.verification.item,
      "$.proof.task_revision": String(input.revision), "$.proof.subject_digest": failure!.proof.subject_digest,
      "$.proof.declaration_digest": failure!.proof.declaration_digest, "$.comparisonDigest": failure!.comparisonDigest }).length)
    throw new Error("desktop-lesson-not-eligible");
  const observed = new Set([...failure!.proof.findings.map(value => `check:${value}`),
    ...input.interfaceDigests.map(value => `interface:${value}`)]);
  if (!Array.isArray(lesson.triggers) || !lesson.triggers.some(trigger => Array.isArray(trigger) &&
      trigger.some(key => typeof key === "string" && key.startsWith("check:")) &&
      trigger.some(key => typeof key === "string" && key.startsWith("interface:")) &&
      trigger.every(key => observed.has(key)))) throw new Error("desktop-lesson-trigger-mismatch");
  return { id: lesson.id, revision: lesson.revision, digest: lesson.contentDigest, decision: active.approval, failedCheck: selection.failedCheck,
    diagnostic: lesson.diagnostic, action: lesson.action, exclusions: lesson.exclusions, verification: lesson.verification,
    ...(lesson.witness ? { witness: lesson.witness } : {}) };
}

const transferKind = "lesson-transfer-cue";
const maxCueObjects = 128;

export type TransferCueContent = Pick<TransferCue, "requires" | "excludes" | "diagnostic" | "disproof" | "summary" | "cost">;
export type TransferCueRequest = {
  id: string; command: string; parentDigest: string; expected: string | null;
} & ({ state: "active"; content: TransferCueContent } | { state: "paused" });

type TransferCueRecord = { id: string; project: string; parentDigest: string; state: "active" | "paused";
  consumer: string; revision: string; cue?: TransferCue; commandDigest: string };

function transferFacts(value: readonly string[]) {
  if (!Array.isArray(value) || value.length > 8 || value.some(key =>
    typeof key !== "string" || key.length > 512 || !/^(criterion|interface|check):[^\r\n]+$/u.test(key)))
    throw new Error("desktop-lesson-cue-invalid");
  return [...new Set(value)].sort();
}

export function readDesktopTransferCue(store: Store, enrollment: DesktopEnrollment, lesson: string) {
  const stream = lessonScope(enrollment, lesson);
  const record = store.latestEvent(stream, transferKind)?.detail as TransferCueRecord | undefined;
  return record?.project === enrollment.projectId ? record : undefined;
}

/** The operator may approve or pause an adjacent cue independently of the exact instruction. */
export function setDesktopTransferCue(store: Store, enrollment: DesktopEnrollment, input: TransferCueRequest) {
  const { id, command, parentDigest, expected, state } = input;
  if (!uuid.test(command) || !sha.test(parentDigest) || expected !== null && !sha.test(expected) ||
      state !== "active" && state !== "paused") throw new Error("desktop-lesson-cue-invalid");
  const project = enrollment.projectId;
  const stream = lessonScope(enrollment, id);
  const eventId = digest({ kind: transferKind, project, command });
  const commandDigest = digest(input);
  const previous = store.readEvent(eventId);
  if (previous) {
    const record = previous.detail as TransferCueRecord;
    if (previous.kind !== transferKind || previous.taskId !== stream || record.commandDigest !== commandDigest)
      throw new Error("desktop-lesson-cue-conflict");
    return record;
  }
  const current = readDesktopTransferCue(store, enrollment, id);
  if ((current?.revision ?? null) !== expected) throw new Error("desktop-lesson-cue-stale");
  const parent = readLessonActivation(store, stream, id);
  if (!parent || parent.draft.project !== project || parent.withdrawn || parent.draft.contentDigest !== parentDigest)
    throw new Error("desktop-lesson-not-eligible");
  if (state === "paused" && current?.state !== "active") throw new Error("desktop-lesson-cue-stale");
  let cue: TransferCue | undefined;
  if (state === "active") {
    const content = input.content;
    if (!content || ![1, 2, 3].includes(content.cost)) throw new Error("desktop-lesson-cue-invalid");
    const requires = transferFacts(content.requires), excludes = transferFacts(content.excludes);
    if (!requires.some(key => key.startsWith("criterion:") || key.startsWith("check:")) ||
        requires.some(key => excludes.includes(key))) throw new Error("desktop-lesson-cue-invalid");
    const verified = store.readEvent(parent.draft.repair)?.detail as VerifiedRepair | undefined;
    const failure = verified && store.readEvent(verified.failure);
    const source = failure?.detail as QualifiedCheck | undefined;
    if (failure?.kind !== "check-defect" || !source?.verification?.item) throw new Error("desktop-lesson-repair-changed");
    const diagnostic = text(content.diagnostic, "transfer diagnostic", 400);
    const disproof = text(content.disproof, "transfer disproof", 250);
    const summary = text(content.summary, "transfer summary", 500);
    // Editing the wording of this lesson does not create another attempt identity.
    const diagnosticId = digest({ lesson: id, kind: "adjacent-diagnostic" });
    cue = { id, lesson: id, lessonRevision: parent.draft.revision, revision: eventId, diagnosticId,
      check: source.verification.item, sourceRun: failure.eventId,
      ...(sha.test(source.proof.declaration_digest) ? { checkDeclaration: source.proof.declaration_digest } : {}),
      diagnostic, disproof, summary, requires, excludes, cost: content.cost };
  }
  const record: TransferCueRecord = { id, project, parentDigest, state, consumer: parent.draft.consumer, revision: eventId, commandDigest,
    ...(cue ? { cue } : {}) };
  store.appendEvent(stream, transferKind, record, eventId);
  return record;
}

export function desktopScopedTransferCues(store: Store, enrollment: DesktopEnrollment, consumer: string) {
  const rows = store.latestProjectObjectEvents(enrollment.projectId, transferKind, maxCueObjects, {
    "$.state": "active", "$.consumer": consumer,
  });
  if (rows.length > maxCueObjects) return null;
  return rows.flatMap(row => {
    const saved = row.detail as TransferCueRecord;
    if (saved.state !== "active" || !saved.cue || lessonScope(enrollment, saved.id) !== row.taskId) return [];
    const parent = readLessonActivation(store, row.taskId, saved.id);
    return parent && !parent.withdrawn && parent.draft.project === enrollment.projectId &&
      parent.draft.contentDigest === saved.parentDigest && parent.draft.consumer === consumer &&
      parent.draft.capabilities.includes("direct-proposal") ? [saved.cue] : [];
  });
}

export function desktopTransferEvidence(store: Store, enrollment: DesktopEnrollment, selected: {
  cue: string; revision: string; lessonRevision: string;
}) {
  const match = desktopScopedTransferCues(store, enrollment, "local-coding")?.find(cue =>
    cue.id === selected.cue && cue.revision === selected.revision && cue.lessonRevision === selected.lessonRevision);
  if (!match) return null;
  const parent = readLessonActivation(store, lessonScope(enrollment, match.lesson), match.lesson);
  if (!parent || parent.withdrawn || inspectLessonEvidence(store, parent.draft.repair, store.ledgerPosition())) return null;
  const event = store.readEvent(parent.draft.repair);
  const proof = event?.detail as VerifiedRepair | undefined;
  return event?.kind === "repair-verified" && proof?.id === event.eventId && proof.taskId === event.taskId ? {
    lesson: match.lesson, lessonRevision: match.lessonRevision, cueRevision: match.revision, sourceTask: proof.taskId,
    fail: { check: proof.failure, candidate: proof.before }, pass: { check: proof.pass, candidate: proof.after },
  } : null;
}
