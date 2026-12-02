/** Project-owner evidence for Groundkeeper, independent of the graph adapter's availability. */
import type { LedgerEvent } from "../../harness/src/model/types.ts";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import type { DesktopTaskLessonScope } from "./desktop-repair-record.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import { recurringFailures, type FailureEvidence } from "./recurring-failures.ts";

const day = 86_400_000;
const assignmentKind = "local-proposal-prepared";
const activity = [assignmentKind, "task-revision", "check-defect"];
const evidence = [...activity, "check-qualified", "stage-checks-verified", "dispatch-control", "recurring-failure-disposition"];
const scopeEvent = "groundkeeper-recurring-scan";
const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const named = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z][\w.-]{0,99}$/u.test(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value);

function checkEvidence(event: LedgerEvent, observed: LedgerEvent, type: "failed" | "verified"): FailureEvidence | null {
  const detail = observed.detail as QualifiedCheck | null;
  if (!detail || !named(detail.verification?.item) || !hash(detail.verification.planDigest) ||
      !hash(detail.verification.policyDigest) || !named(detail.proof?.stage) ||
      !hash(detail.proof?.subject_digest) || !hash(detail.proof.declaration_digest) ||
      !hash(detail.comparisonDigest) || !Array.isArray(detail.candidate) || !detail.candidate.length ||
      detail.candidate.some(row => typeof row?.path !== "string" || !hash(row.expected))) return null;
  return { task: event.taskId, type, event: type === "verified" ? digest({ stage: event.eventId, pass: observed.eventId }) : event.eventId,
    sequence: event.seq, time: Date.parse(event.createdAt), criterion: detail.verification.item,
    checker: digest({ definition: detail.proof.declaration_digest, comparison: detail.comparisonDigest,
      policy: detail.verification.policyDigest, plan: detail.verification.planDigest }),
    subject: digest({ task: event.taskId, item: detail.verification.item, stage: detail.proof.stage }),
    candidate: detail.proof.subject_digest,
    attempt: detail.proof.subject_digest };
}

function readRecurringEvents(tasks: ReturnType<Store["projectEventWindow"]>["tasks"], project: string) {
  const rows: FailureEvidence[] = [];
  for (const task of tasks) {
    const assignments = task.events.filter(row => row.kind === assignmentKind);
    const projects = new Set(assignments.map(row => object(row.detail).project)
      .filter((value): value is string => typeof value === "string" && Boolean(value)));
    if (projects.size && !projects.has(project)) continue;
    if (task.partial || projects.size > 1) {
      for (const event of assignments) {
        const detail = object(event.detail), assignment = object(detail.assignment);
        if (detail.project === project && named(assignment.item) && named(assignment.stage))
          rows.push({ task: task.taskId, event: event.eventId, sequence: event.seq, time: Date.parse(event.createdAt),
            type: "assigned", area: `${assignment.stage}/${assignment.item}` });
      }
      rows.push({ type: "unknown", task: task.taskId, event: digest({ task: task.taskId, kind: "partial-event-window" }),
        sequence: task.events.at(-1)?.seq ?? 0, time: 0 });
      continue;
    }
    const indexed = new Map(task.events.map(event => [event.eventId, event]));
    for (const event of task.events) {
      const detail = object(event.detail), base = { task: task.taskId, event: event.eventId,
        sequence: event.seq, time: Date.parse(event.createdAt) };
      const unknown = () => rows.push({ ...base, type: "unknown",
        event: digest({ kind: "unqualified-recurring-evidence", event: event.eventId }) });
      if (event.kind === assignmentKind && detail.project === project) {
        const assignment = object(detail.assignment);
        if (named(assignment.item) && named(assignment.stage)) rows.push({ ...base, type: "assigned",
          area: `${assignment.stage}/${assignment.item}` });
      } else if (event.kind === "task-revision") {
        const state = detail.status === "open" ? "open" : detail.status === "needs-input" ? "paused" :
          detail.status === "accepted" || detail.status === "cancelled" ? "closed" : undefined;
        if (state) rows.push({ ...base, type: "disposition", state });
      } else if (event.kind === "dispatch-control") {
        const state = detail.control === "paused" ? "paused" : detail.control === "runnable" ? "open" :
          detail.control === "stopped" ? "closed" : undefined;
        if (state) rows.push({ ...base, type: "disposition", state });
      } else if (event.kind === "recurring-failure-disposition") {
        if (detail.project === project && typeof detail.opened === "string" &&
            (detail.state === "waived" || detail.state === "superseded" || detail.state === "open"))
          rows.push({ ...base, type: "owner-disposition", state: detail.state, opened: detail.opened });
      } else if (event.kind === "check-defect") {
        const qualified = checkEvidence(event, event, "failed");
        if (qualified) rows.push(qualified); else unknown();
      } else if (event.kind === "stage-checks-verified") {
        if (!Array.isArray(detail.obligations)) { unknown(); continue; }
        for (const obligation of detail.obligations) {
          const ref = object(obligation).event;
          const source = typeof ref === "string" ? indexed.get(ref) : undefined;
          const candidate = source?.detail as QualifiedCheck | undefined;
          const accepted = source?.kind === "check-qualified" && source.seq < event.seq &&
            candidate?.proof?.subject_digest === detail.candidate && hash(detail.candidate) &&
            candidate?.verification?.planDigest === detail.planDigest && candidate?.proof?.task_revision === String(detail.revision);
          const qualified = accepted && source ? checkEvidence(event, source, "verified") : null;
          if (qualified) rows.push(qualified); else unknown();
        }
      }
    }
  }
  return rows;
}

const initialPolicy = { quietMs: day, repeatFailures: 2, windowMs: 30 * day };
const progressKind = "groundkeeper-recurring-progress";
const maxRows = 16_384;

interface SweepProgress {
  policy: typeof initialPolicy;
  cutoff: number;
  position: number;
  afterTask: string;
  page: FailureEvidence[];
  retained: number;
  previous: string | null;
  partial: boolean;
}

export function sweepDesktopRecurringFailures(store: Store, project: string, now: number, policy = initialPolicy, signal?: AbortSignal) {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(policy.quietMs) || policy.quietMs < 1 ||
      !Number.isSafeInteger(policy.repeatFailures) || policy.repeatFailures < 2 ||
      !Number.isSafeInteger(policy.windowMs) || policy.windowMs < policy.quietMs)
    throw new Error("groundkeeper-invalid-window");

  signal?.throwIfAborted();
  const stream = `groundkeeper-recurring:${digest(project)}`;
  const before = store.latestEvent(stream, progressKind);
  const checkpoint = before?.detail as SweepProgress | null | undefined;
  const resume = checkpoint && digest(checkpoint.policy) === digest(policy) ? checkpoint : null;
  const cutoff = resume?.cutoff ?? now;
  const start = cutoff - policy.windowMs;
  const iso = (time: number) => new Date(time).toISOString();
  const prior = store.latestEvent(stream, scopeEvent);
  const previous = object(prior?.detail);
  const rotateAfter = typeof previous.rotateAfter === "string" ? previous.rotateAfter : undefined;
  const pageAfter = resume?.afterTask ?? rotateAfter;
  const snapshot = store.projectEventWindow({ start: iso(start), end: iso(cutoff), asOf: iso(cutoff) }, activity, evidence,
    { includeOlderOpen: true, priorityKind: assignmentKind, ...(resume ? { position: resume.position } : {}),
      ...(pageAfter ? { afterTask: pageAfter } : {}) });
  signal?.throwIfAborted();
  const page = readRecurringEvents(snapshot.tasks, project);
  const total = (resume?.retained ?? 0) + page.length;
  const tooLarge = total > maxRows;
  let incompleteCohort = resume?.partial === true || tooLarge || Boolean(rotateAfter);
  const priorAreas = Array.isArray(previous.openAreas) ? previous.openAreas.filter((value): value is string => typeof value === "string") : [];
  const nextTask = snapshot.nextTask;
  const stillCurrent = () => !signal?.aborted && store.latestEvent(stream, progressKind)?.eventId === before?.eventId &&
    store.latestEvent(stream, scopeEvent)?.eventId === prior?.eventId;
  if (nextTask && !tooLarge) {
    store.atomic(() => {
      if (!stillCurrent()) return;
      store.appendEvent(stream, progressKind, { policy, cutoff, position: snapshot.position, afterTask: nextTask,
        page, retained: total, previous: resume ? before!.eventId : null, partial: incompleteCohort } satisfies SweepProgress);
    });
    return { cutoff, start, position: snapshot.position, partial: true, scanning: true, openAreas: priorAreas,
      episodes: [], areas: [], unknownArea: null, unknownTasks: [], unknownAreas: [], unassignedUnknownTasks: [] };
  }

  const available = maxRows - (resume?.retained ?? 0);
  const nextUnretained = page[available];
  const admitted = nextUnretained ? page.slice(0, page.findIndex(row => row.task === nextUnretained.task)) : page;
  const rows = [...admitted];
  // Each checkpoint holds just its own page. Rehydrate the bounded chain once when publishing.
  let cursor = resume;
  let remaining = Math.max(0, maxRows - rows.length);
  while (cursor && remaining > 0) {
    signal?.throwIfAborted();
    if (!Array.isArray(cursor.page)) { incompleteCohort = true; break; }
    if (cursor.page.length > remaining) { incompleteCohort = true; break; }
    rows.push(...cursor.page);
    remaining = Math.max(0, remaining - cursor.page.length);
    const earlier = cursor.previous ? store.readEvent(cursor.previous) : null;
    if (cursor.previous && (earlier?.taskId !== stream || earlier.kind !== progressKind)) { incompleteCohort = true; break; }
    cursor = earlier?.detail as SweepProgress | null | undefined ?? null;
  }

  const report = recurringFailures(rows, { start, cutoff, position: snapshot.position,
    quietMs: policy.quietMs, repeatFailures: policy.repeatFailures });
  const rotation = tooLarge ? admitted.at(-1)?.task ?? resume?.afterTask ?? snapshot.tasks[0]?.taskId ?? null : null;
  const partial = incompleteCohort || report.unknownTasks.length > 0;
  const active = report.areas.flatMap(area => area.affected > 0 ? [area.area] : []);
  const unknownAreas = new Set(report.unknownAreas);
  const beforeUnknown = incompleteCohort || report.unassignedUnknownTasks.length
    ? priorAreas : priorAreas.filter(area => unknownAreas.has(area));
  const retained = [...new Set([...active, ...beforeUnknown])].sort();
  const identity = digest({ partial, report, policy, rotation, openAreas: retained });
  store.atomic(() => {
    if (!stillCurrent()) return;
    if (previous.identity !== identity) store.appendEvent(stream, scopeEvent, { project, identity, cutoff,
      start, position: snapshot.position, partial, policy, openAreas: retained, report, rotateAfter: rotation });
    if (before?.detail) store.appendEvent(stream, progressKind, null);
  });
  return { cutoff, start, position: snapshot.position, partial, scanning: false, openAreas: retained, ...report };
}

export interface FailureDisposition {
  scope: DesktopTaskLessonScope;
  opened: string;
  command: string;
  state: "open" | "waived" | "superseded";
}

export function recordDesktopFailureDisposition(enrollment: DesktopEnrollment, input: FailureDisposition) {
  if (!enrollment.applicationRegistry || !hash(input.opened) ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(input.command) ||
      !["open", "waived", "superseded"].includes(input.state)) throw new Error("groundkeeper-disposition-invalid");
  const store = new Store(enrollment.database);
  try {
    return store.atomic(() => {
      const task = store.readTask(input.scope.taskId);
      if (task?.version !== input.scope.revision || task.session !== input.scope.session ||
          task.worktree !== enrollment.context.worktree) throw new Error("groundkeeper-disposition-task-changed");
      const evidence = store.readEvent(input.opened);
      if (evidence?.taskId !== task.taskId || evidence.kind !== "check-defect" || !checkEvidence(evidence, evidence, "failed"))
        throw new Error("groundkeeper-disposition-evidence-unavailable");
      const kind = "recurring-failure-disposition";
      const eventId = digest({ kind, project: enrollment.projectId, command: input.command });
      const payload = { project: enrollment.projectId, revision: task.version, opened: input.opened, state: input.state };
      const existing = store.readEvent(eventId);
      if (existing) {
        if (existing.taskId !== task.taskId || existing.kind !== kind || digest(existing.detail) !== digest(payload))
          throw new Error("groundkeeper-disposition-conflict");
        return existing;
      }
      return store.appendEvent(task.taskId, kind, payload, eventId);
    });
  } finally { store.close(); }
}
