/** Groundkeeper reads the small scoped receipts left by delivery and verification. */
import type { Store } from "../../harness/src/store/store.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import type { DesktopLessonWitness } from "./desktop-lessons.ts";
import { digest } from "./core.ts";
import { desktopGraphScope } from "./desktop-graph-outbox.ts";
import { lessonUsage, type LessonReceipt } from "./groundkeeper.ts";

const owner = "project-governance";
const kind = "lesson-usage-receipt";
type Fact = Extract<LessonReceipt, { kind: "delivery" | "check" | "use" }>;
type FactBody = Omit<Extract<Fact, { kind: "delivery" }>, keyof Clock> | Omit<Extract<Fact, { kind: "check" }>, keyof Clock> |
  Omit<Extract<Fact, { kind: "use" }>, keyof Clock>;
type Clock = Omit<Extract<Fact, { kind: "delivery" }>, "kind" | "lesson" | "task" | "attempt" | "workerClass">;
type Lesson = { id: string; revision: string };
const stream = (project: string, lesson: Lesson) => `lesson-usage:${digest({ project, lesson })}`;
const deliveryId = (attempt: string) => digest({ kind: "lesson-delivered", operationId: attempt });
const usageId = (item: string, source: string) => digest({ kind, item, source });

function append(store: Store, project: string, lesson: Lesson, source: string, occurredAt: number, payload: FactBody) {
  const item = stream(project, lesson), id = usageId(item, source);
  const detail = { source, occurredAt, payload };
  const prior = store.readEvent(id);
  if (!Number.isSafeInteger(occurredAt) || (prior && (prior.taskId !== item || prior.kind !== kind || digest(prior.detail) !== digest(detail)))) {
    const finding = digest({ kind: "lesson-usage-source-incomplete", item, source });
    if (!store.readEvent(finding)) store.appendEvent(item, "lesson-usage-source-incomplete", { source }, finding);
    return;
  }
  if (!prior) store.appendEvent(item, kind, detail, id);
}

export function retainDesktopLessonDelivery(store: Store, project: string, task: string, attempt: string,
    lesson: Lesson, workerClass: string, acceptedAt: string) {
  append(store, project, lesson, deliveryId(attempt), Date.parse(acceptedAt), { kind: "delivery", lesson, task, attempt, workerClass });
}

/** Associate the check with the actually applied proposal. Passing alone never asserts observed use. */
export function retainDesktopLessonCheck(store: Store, project: string, task: string, checkId: string) {
  const observed = store.readEvent(checkId);
  if (observed?.taskId !== task || (observed.kind !== "check-qualified" && observed.kind !== "check-defect")) return;
  const check = observed.detail as QualifiedCheck, outcome = observed.kind === "check-qualified" ? "pass" : "fail";
  const result = store.latestEvents(task, ["local-proposal-applied"], 1, { "$.state": "applied" })[0];
  const applied = result?.detail as { proposal?: string; candidate?: string } | undefined;
  if (!result || typeof applied?.proposal !== "string" || typeof applied.candidate !== "string" || !check.proof.subject_digest) return;
  const attempt = applied.proposal;
  const delivery = store.readEvent(deliveryId(attempt));
  const admitted = store.readEvent(digest({ kind: "local-proposal-intent", operationId: attempt }));
  const operation = digest({ kind: "desktop-proposal-apply", taskId: task, proposalOperation: attempt });
  const intent = store.readEvent(operation);
  const appliedIntent = intent?.detail as { candidate?: string; before?: string } | undefined;
  const path = appliedIntent?.candidate;
  const delivered = delivery?.detail as { lesson: string; revision: string; operationId: string; failedCheck?: string; witness?: DesktopLessonWitness } | undefined;
  const assignment = admitted?.detail as { planDigest?: string; stage?: string; operationId?: string; revision?: number } | undefined;
  if (delivery?.taskId !== task || delivery.kind !== "lesson-delivered" || delivered?.operationId !== attempt ||
      typeof delivered.lesson !== "string" || typeof delivered.revision !== "string" ||
      admitted?.taskId !== task || admitted.kind !== "local-proposal-intent" || assignment?.operationId !== attempt ||
      String(assignment.revision) !== check.proof.task_revision || assignment.planDigest !== check.verification.planDigest ||
      assignment.stage !== check.proof.stage || intent?.taskId !== task || intent.kind !== "local-proposal-apply-intent" ||
      typeof path !== "string" || check.candidate.find(entry => entry.path === path)?.expected !== applied.candidate ||
      result.eventId !== digest({ kind: "local-proposal-applied", operation }) ||
      result.seq >= observed.seq || intent.seq >= result.seq || delivery.seq >= intent.seq) return;
  const baseline = delivered.failedCheck ? store.readEvent(delivered.failedCheck) : null;
  const before = baseline?.detail as QualifiedCheck | undefined;
  if (baseline?.taskId !== task || baseline.kind !== "check-defect" || baseline.seq >= delivery.seq ||
      before?.proof.task_revision !== check.proof.task_revision || before.verification.planDigest !== check.verification.planDigest ||
      before.proof.stage !== check.proof.stage || before.candidate.find(row => row.path === path)?.expected !== appliedIntent?.before ||
      digest(before.candidate.filter(row => row.path !== path)) !== digest(check.candidate.filter(row => row.path !== path))) return;
  const lesson = { id: delivered.lesson, revision: delivered.revision }, item = stream(project, lesson);
  const retained = store.readEvent(usageId(item, delivery.eventId));
  if (retained?.taskId !== item || retained.kind !== kind) return;
  append(store, project, lesson, checkId, Date.parse(observed.createdAt),
    { kind: "check", delivery: { owner, id: delivery.eventId }, attempt,
      candidate: check.proof.subject_digest, independent: true, outcome });
  const witness = delivered.witness;
  if (outcome === "pass" && witness && check.verification.lessonWitness === true && check.verification.item === witness.item &&
      check.proof.declaration_digest === witness.declaration && check.comparisonDigest === witness.comparison &&
      before.verification.item === witness.item && before.proof.declaration_digest === witness.declaration &&
      before.comparisonDigest === witness.comparison &&
      store.readEvent(witness.source)?.kind === "check-qualified" &&
      !store.latestEvents(task, ["check-qualified"], 1, { "$.verification.item": witness.item,
        "$.proof.subject_digest": before.proof.subject_digest ?? "", "$.proof.task_revision": before.proof.task_revision ?? "",
        "$.proof.declaration_digest": witness.declaration, "$.comparisonDigest": witness.comparison }).length) {
    const source = digest({ kind: "lesson-use-witness", delivery: delivery.eventId, witness: witness.source });
    if (store.readEvent(usageId(item, source))) return;
    append(store, project, lesson, source, Date.parse(observed.createdAt), {
      kind: "use", delivery: { owner, id: delivery.eventId }, attempt, candidate: check.proof.subject_digest, witness: "targeted-test",
    });
  }
}

export function desktopLessonUsageReport(store: Store, project: string, lesson: Lesson,
    window: { start: number; end: number; cutoff: number; position?: number; ledgerPosition?: number }) {
  const scope = desktopGraphScope(store, project), key = stream(project, lesson);
  const latest = store.latestEvents(key, [kind, "lesson-usage-source-incomplete"], 1, {}, window.ledgerPosition)[0]?.seq ?? 0;
  const position = window.position ?? latest;
  if (!Number.isSafeInteger(position) || position < 0 || position > latest) throw new Error("groundkeeper-usage-position-unavailable");
  const receipts: LessonReceipt[] = [];
  let before = position, scanned = 0;
  let incomplete = false;
  const limit = 4096;
  while (before > 0 && scanned < limit) {
    const page = store.eventsAtOrBefore(key, before, Math.min(100, limit - scanned));
    if (!page.length) break;
    for (const row of page) {
      scanned++;
      const detail = row.detail as { source: string; occurredAt: number; payload: FactBody };
      if (row.kind !== kind || typeof detail.source !== "string" || !Number.isSafeInteger(detail.occurredAt)) {
        incomplete = true;
        continue;
      }
      receipts.push({ ...detail.payload, ...scope, visibility: "project", sharingClass: "local-only", owner,
        position: row.seq, id: detail.source, occurredAt: detail.occurredAt } as LessonReceipt);
    }
    before = page.at(-1)!.seq - 1;
  }
  const view = lessonUsage({ scope, profile: "local", issuer: owner, principal: "desktop-operator",
    actions: ["read"], visibility: ["project"], sharing: ["local-only"] },
  { start: window.start, end: window.end, cutoff: window.cutoff, lesson, positions: { [owner]: position } }, receipts);
  const truncated = scanned >= limit && store.eventsAtOrBefore(key, before, 1).length > 0;
  return { ...view, partial: view.partial || incomplete || truncated, asOf: window.cutoff, position };
}
