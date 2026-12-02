/** A reporting view of committed plan work. The report never qualifies a check or starts work. */
import type { LedgerEvent } from "../../harness/src/model/types.ts";
import { parsePlanReference, type PlanReference } from "../../harness/src/model/plan-reference.ts";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import { projectActivityKinds, projectCodingOutcome, projectTaskActivity, summarizeProjectActivity,
  type CodingOutcome } from "./desktop-project-activity.ts";

export interface ProjectTelemetryWindow { start: string; end: string; asOf: string }
type Outcome = "verified" | "open" | "cancelled" | "closed-unverified" | "unknown";
type Policy = "auto" | "pin" | "escalation" | "unknown";
type Basis = "first-verification" | "repaired" | "criteria-changed" | "other";
const outcomeCounts = (): Record<Outcome, number> => ({ verified: 0, open: 0, cancelled: 0, "closed-unverified": 0, unknown: 0 });
interface ItemDefinition { id: string; kind: "implementation" | "verification" | "closeout"; requires: string[]; stage: string | null }
interface Approval { event: LedgerEvent; revision: number; plan: PlanReference; runtime: string | null; items: Map<string, ItemDefinition> | null }
type StartBasis = "dispatch" | "check" | "dependent-check";
interface StartedItem { item: string; approval: Approval; at: string; sequence: number; policy: Policy; stage: string | null; basis: StartBasis }
interface CheckDecision { event: LedgerEvent; item: string; stage: string; subject: string; run: string }
interface ItemReport {
  id: string; task: string; stage: string; policy: Policy; approvalRuntime: string | null; taskClass: "unclassified";
  outcome: Outcome; verifiedBy: Basis | null; verifiedAt: string | null; startedAt: string;
  ageMs: number | null; verifiedMs: number | null; startBasis: StartBasis; coding: CodingOutcome | null;
  waiting: "approval" | "verification" | "defect" | "paused" | "stopped" | "operator" | "evidence-unavailable" | null;
}
interface WorkGroup {
  stage: string; policy: Policy; approvalRuntime: string | null; started: number; totals: Record<Outcome, number>;
}
export interface ProjectTelemetryReport extends ReturnType<typeof summarizeProjectActivity> {
  version: 1; project: string; window: ProjectTelemetryWindow; position: number; partial: boolean; incompleteTasks: number;
  started: number; totals: Record<Outcome, number>; verifiedShare: number | null;
  coding: Record<CodingOutcome, number>;
  medianVerifiedMs: number | null; timedVerified: number; groups: WorkGroup[]; items: ItemReport[];
}

const activity = ["dispatch-control", "check-submitted"];
const evidence = [...activity, "task-revision", "plan-approved", "check-not-started", "check-qualified",
  "check-defect", "stage-checks-verified", "task-amended", "repair-verified", "workflow-intent", ...projectActivityKinds];
const field = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const named = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z][\w.-]{0,99}$/u.test(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(value);
const stages = new Set(["batch", "feature-review", "pre-commit", "pre-push", "post-merge", "pre-release"]);
const displayStage = (value: unknown) => typeof value === "string" && stages.has(value) ? value : "unclassified";
const revision = (value: unknown): number | null => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
const policy = (value: unknown): Policy => value === "auto" ? "auto" : value === "next-pin" || value === "task-pin" ? "pin" :
  value === "escalate-once" ? "escalation" : "unknown";
const tenure = (start: string, finish: string) => {
  const duration = Date.parse(finish) - Date.parse(start);
  return Number.isSafeInteger(duration) && duration >= 0 ? duration : null;
};

function readApproval(event: LedgerEvent): Approval | null {
  const row = field(event.detail), version = revision(row.version), report = field(row.report);
  if (version === null) return null;
  let plan: PlanReference;
  try { plan = parsePlanReference(row.plan); } catch { return null; }
  const items = new Map<string, ItemDefinition>();
  if (report.version === 1 && Array.isArray(report.items)) for (const value of report.items) {
    const { id, kind, stage, requires } = field(value);
    if (!named(id) || items.has(id) || (kind !== "implementation" && kind !== "verification" && kind !== "closeout") ||
        (stage !== undefined && !named(stage)) || !Array.isArray(requires) || !requires.every(named)) return null;
    items.set(id, { id, kind, stage: stage ?? null, requires });
  }
  const runtime = typeof row.runtimeVersion === "string" && /^\d+\.\d+\.\d+(?:-[a-z0-9.-]{1,40})?$/u.test(row.runtimeVersion) ? row.runtimeVersion : null;
  return { event, revision: version, plan, runtime, items: report.version === 1 && Array.isArray(report.items) ? items : null };
}

const approvalKey = (revision: unknown, definition: unknown) => JSON.stringify([revision, definition]);
const itemKey = (approval: Approval, item: string) => JSON.stringify([approval.plan.path, approval.plan.batch, item]);
const samePlan = (left: Approval, right: Approval) => left.plan.path === right.plan.path && left.plan.batch === right.plan.batch;

function startedItems(events: LedgerEvent[], approvals: Map<string, Approval>) {
  const absent = new Set<unknown>(), workflowStages = new Map<string, string>();
  for (const event of events) {
    const detail = field(event.detail), dispatch = field(detail.dispatch);
    if (event.kind === "check-not-started") absent.add(detail.runId);
    if (event.kind === "dispatch-control" && dispatch.notStarted === true) absent.add(dispatch.id);
    if (event.kind === "workflow-intent" && typeof detail.operation === "string" && named(detail.stage))
      workflowStages.set(detail.operation, detail.stage);
  }
  const items = new Map<string, StartedItem>();
  let partial = false;
  const add = (event: LedgerEvent, item: unknown, version: unknown, plan: unknown, selected: Policy, stage: unknown, basis: StartBasis) => {
    if (!named(item) || !hash(plan) || revision(version) === null) { partial = true; return; }
    const approval = approvals.get(approvalKey(version, plan));
    if (!approval || approval.event.seq >= event.seq || (approval.items && !approval.items.has(item))) { partial = true; return; }
    const retain = (id: string, source: StartBasis) => {
      const key = itemKey(approval, id);
      if (!items.has(key)) items.set(key, { item: id, approval, at: event.createdAt, sequence: event.seq,
        policy: selected, stage: named(stage) ? stage : approval.items?.get(id)?.stage ?? null, basis: source });
    };
    retain(item, basis);
    // A manual implementation can first become observable when its declared check starts.
    if (basis === "check")
      for (const id of approval.items?.get(item)?.requires ?? [])
        if (approval.items?.get(id)?.kind === "implementation") retain(id, "dependent-check");
  };
  for (const event of events) {
    const detail = field(event.detail);
    if (event.kind === "check-submitted" && uuid(detail.runId) && !absent.has(detail.runId)) {
      const check = field(detail.verification);
      add(event, check.item, detail.revision, check.planDigest, "unknown", detail.stage, "check");
    }
    if (event.kind === "dispatch-control") {
      const dispatch = field(detail.dispatch);
      if (!uuid(dispatch.id) || absent.has(dispatch.id) ||
          !["submitting", "submitted", "settling", "settled", "unknown"].includes(String(dispatch.state))) continue;
      add(event, dispatch.assignmentId, dispatch.taskVersion, dispatch.planDigest, policy(dispatch.reason), workflowStages.get(dispatch.id), "dispatch");
    }
  }
  return { items: [...items.values()], partial };
}

function checkDecisions(events: LedgerEvent[], approval: Approval) {
  const decisions = new Map<string, CheckDecision>();
  const defects = new Set<string>();
  for (const event of events) {
    if (event.kind !== "check-qualified" && event.kind !== "check-defect") continue;
    const detail = field(event.detail), verification = field(detail.verification), proof = field(detail.proof);
    if (event.seq <= approval.event.seq || verification.planDigest !== approval.plan.definition_digest ||
        proof.task_revision !== String(approval.revision) || proof.task_id !== event.taskId ||
        !named(verification.item) || !named(proof.stage) || !hash(proof.subject_digest) || !uuid(proof.run_id)) continue;
    decisions.set(verification.item, { event, item: verification.item, stage: proof.stage, subject: proof.subject_digest, run: proof.run_id });
    if (event.kind === "check-defect") defects.add(verification.item);
  }
  return { decisions, defects };
}

function stageProof(events: LedgerEvent[], approval: Approval, check: CheckDecision) {
  return events.findLast(event => {
    if (event.kind !== "stage-checks-verified" || event.seq <= check.event.seq) return false;
    const row = field(event.detail);
    return row.revision === approval.revision && row.planDigest === approval.plan.definition_digest &&
      row.candidate === check.subject && row.stage === check.stage && Array.isArray(row.obligations) &&
      row.obligations.some(raw => {
        const obligation = field(raw);
        return obligation.item === check.item && obligation.event === check.event.eventId && obligation.runId === check.run;
      });
  });
}

function verificationBasis(events: LedgerEvent[], started: StartedItem, approval: Approval,
    verdict: LedgerEvent, checks: CheckDecision[], defects: Set<string>): Basis {
  if (events.some(event => event.kind === "task-amended" && event.seq > started.sequence && event.seq <= verdict.seq))
    return "criteria-changed";
  if (events.some(event => {
    if (event.kind !== "repair-verified") return false;
    const row = field(event.detail);
    return row.revision === approval.revision && row.planDigest === approval.plan.definition_digest &&
      checks.some(check => check.event.eventId === row.pass);
  })) return "repaired";
  const notStarted = new Set(events.filter(event => event.kind === "check-not-started").map(event => field(event.detail).runId));
  const firstCheck = (item: string) => events.find(event => {
    if (event.kind !== "check-submitted") return false;
    const row = field(event.detail), verification = field(row.verification);
    return !notStarted.has(row.runId) && row.revision === approval.revision &&
      verification.planDigest === approval.plan.definition_digest && verification.item === item;
  });
  return started.approval.revision === approval.revision &&
    checks.every(check => !defects.has(check.item) && field(firstCheck(check.item)?.detail).runId === check.run)
    ? "first-verification" : "other";
}

function keepsApproval(approval: Approval, approvals: Approval[], events: LedgerEvent[]) {
  const approvalVersions = new Set(approvals.map(row => row.revision));
  let previous: unknown = "open";
  for (const event of events) if (event.kind === "task-revision" && event.seq > approval.event.seq) {
    const revision = field(event.detail);
    const reopened = (previous === "accepted" || previous === "cancelled") &&
      (revision.status === "open" || revision.status === "needs-input");
    const ownerMove = revision.authorityRef === "desktop:verified-worktree-relocation";
    const ownerFinish = revision.status === "accepted" && typeof revision.authorityRef === "string" &&
      revision.authorityRef.startsWith("desktop-worktree-finish:");
    if (reopened || !(revision.contentPreserved === true || ownerMove || ownerFinish ||
        (typeof revision.version === "number" && approvalVersions.has(revision.version)))) return false;
    previous = revision.status;
  }
  return true;
}

function itemEvidence(events: LedgerEvent[], approval: Approval, obligations: string[]) {
  const { decisions, defects } = checkDecisions(events, approval);
  const rows = obligations.map(id => decisions.get(id));
  const usable = rows.every(row => row?.event.kind === "check-qualified") ? rows as CheckDecision[] : [];
  const proofs = usable.map(check => stageProof(events, approval, check));
  const verified = usable.length && new Set(usable.map(check => check.subject)).size === 1 && proofs.every(Boolean)
    ? proofs.reduce<LedgerEvent | undefined>((latest, proof) => !latest || proof!.seq > latest.seq ? proof : latest, undefined) : undefined;
  return { rows, usable, defects, verified };
}

function itemReport(task: string, item: StartedItem, approvals: Approval[], events: LedgerEvent[], window: ProjectTelemetryWindow,
    resolveApproval: (plan: string, version: number) => Approval | undefined): ItemReport {
  const latest = approvals.at(-1)!;
  const batch = approvals.filter(row => samePlan(item.approval, row));
  const approval = batch.at(-1)!;
  const definition = approval.items?.get(item.item);
  const linked = [...approval.items?.values() ?? []].filter(row => row.stage && row.requires.includes(item.item));
  const obligations = definition?.stage || !approval.items ? [item.item] : linked.map(row => row.id);
  const status = field(events.findLast(event => event.kind === "task-revision")?.detail);
  const lastControl = field(events.findLast(event => event.kind === "dispatch-control")?.detail);
  const current = !!revision(status.version) && keepsApproval(approval, approvals, events);
  let evidence = itemEvidence(events, approval, obligations), proofApproval = approval;
  if (current) for (let index = batch.length - 2; index >= 0 && !evidence.rows.some(Boolean); index--) {
    const earlier = batch[index]!;
    if (earlier.plan.definition_digest !== approval.plan.definition_digest || !keepsApproval(earlier, approvals, events)) break;
    evidence = itemEvidence(events, earlier, obligations);
    proofApproval = earlier;
  }
  const { rows, usable, defects, verified } = evidence;
  const outcome: Outcome = status.status === "cancelled" ? "cancelled" : current && verified ? "verified" :
    status.status === "accepted" || !samePlan(latest, approval) || definition === undefined && approval.items !== null ? "closed-unverified" :
    !revision(status.version) || (!definition?.stage && !linked.length) ? "unknown" : "open";
  const waiting: ItemReport["waiting"] = outcome === "unknown" ? "evidence-unavailable" : outcome !== "open" ? null :
    status.status === "needs-input" ? "operator" : !current ? "approval" : lastControl.control === "paused" ? "paused" :
    lastControl.control === "stopped" ? "stopped" : rows.some(row => row?.event.kind === "check-defect") ? "defect" : "verification";
  const checkedAt = outcome === "verified" ? verified!.createdAt : null;
  const coding = definition?.kind === "implementation" && (outcome === "verified" || outcome === "open")
    ? projectCodingOutcome(events, task, item.item, proofApproval.revision, (plan, version) => {
      const observed = resolveApproval(plan, version);
      return !!observed && samePlan(approval, observed);
    },
      outcome === "verified" ? verified : undefined, usable.map(check => check.event)) : null;
  return { id: digest({ task, item: itemKey(item.approval, item.item) }), task,
    stage: displayStage(item.stage ?? definition?.stage ?? linked[0]?.stage), policy: item.policy,
    approvalRuntime: item.approval.runtime, taskClass: "unclassified", outcome, verifiedAt: checkedAt,
    verifiedBy: outcome === "verified" ? verificationBasis(events, item, proofApproval, verified!, usable, defects) : null,
    startedAt: item.at, startBasis: item.basis, coding, ageMs: outcome === "open" ? tenure(item.at, window.asOf) : null,
    verifiedMs: checkedAt ? tenure(item.at, checkedAt) : null, waiting };
}

export function readDesktopProjectTelemetry(database: string, projectId: string, window: ProjectTelemetryWindow): ProjectTelemetryReport {
  const { start, end, asOf } = window;
  const canonicalWindow = { start, end, asOf };
  const store = new Store(database, { readOnly: true });
  try {
    const snapshot = store.projectEventWindow(canonicalWindow, activity, evidence);
    const items: ItemReport[] = [], activityRows: ReturnType<typeof projectTaskActivity>[] = [];
    let partial = snapshot.partial, incompleteTasks = 0;
    for (const task of snapshot.tasks) {
      if (task.partial || !uuid(task.taskId)) { partial = true; incompleteTasks++; continue; }
      const raw = task.events.filter(event => event.kind === "plan-approved"), approvals = raw.map(readApproval);
      const parsed = approvals.filter((row): row is Approval => row !== null);
      if (parsed.length !== raw.length) { partial = true; incompleteTasks++; continue; }
      const latest = parsed.at(-1);
      if (!latest) continue;
      const byApproval = new Map(parsed.map(row => [approvalKey(row.revision, row.plan.definition_digest), row]));
      const resolveApproval = (plan: string, version: number) => byApproval.get(approvalKey(version, plan));
      const started = startedItems(task.events, byApproval);
      if (started.partial) { partial = true; incompleteTasks++; }
      const cohort = started.items.filter(item => item.at >= start && item.at < end);
      for (const item of cohort)
        items.push(itemReport(task.taskId, item, parsed, task.events, canonicalWindow, resolveApproval));
      if (cohort.length) {
        const keys = new Set(cohort.map(row => itemKey(row.approval, row.item)));
        const from = cohort[0]!.sequence;
        const until = started.items.find(row => row.sequence > from && row.at >= end)?.sequence;
        activityRows.push(projectTaskActivity(task.events, task.taskId, { from, until }, (item, plan, version) => {
          const approval = resolveApproval(plan, version);
          return !!approval && keys.has(itemKey(approval, item));
        }));
      }
    }
    const totals = outcomeCounts(), groups = new Map<string, WorkGroup>();
    const coding: Record<CodingOutcome, number> = { "local-first-pass": 0, "local-retry": 0, "frontier-assisted": 0, "local-unresolved": 0, unknown: 0 };
    for (const { stage, policy, approvalRuntime, outcome, coding: route } of items) {
      const key = JSON.stringify([stage, policy, approvalRuntime]);
      const group = groups.get(key) ?? { stage, policy, approvalRuntime, started: 0, totals: outcomeCounts() };
      group.started++;
      group.totals[outcome]++;
      groups.set(key, group);
      totals[outcome]++;
      if (route) coding[route]++;
    }
    const elapsed = items.flatMap(row => row.verifiedMs === null ? [] : [row.verifiedMs]).sort((a, b) => a - b);
    const midpoint = Math.floor(elapsed.length / 2);
    const medianVerifiedMs = !elapsed.length ? null : elapsed.length % 2 ? elapsed[midpoint]! : (elapsed[midpoint - 1]! + elapsed[midpoint]!) / 2;
    return { version: 1, project: digest({ projectId }), window: canonicalWindow, position: snapshot.position, partial,
      incompleteTasks, started: items.length, totals, verifiedShare: items.length && !partial ? totals.verified / items.length : null,
      medianVerifiedMs, timedVerified: elapsed.length, groups: [...groups.values()], items, coding,
      ...summarizeProjectActivity(activityRows, partial, totals.verified) };
  } finally { store.close(); }
}
