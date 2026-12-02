/** Record what the authorized local assignment would see. Shadow records do not enter the packet. */
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { readDesktopHostedPolicy } from "./desktop-remote-repair.ts";
import { desktopScopedTransferCues, desktopTransferEvidence } from "./desktop-lessons.ts";
import { decideLearningRecall, renderRecallDiagnostic, type RecallObservation } from "./learning-recall.ts";
import type { DesktopTaskLessonScope } from "./desktop-repair-record.ts";
import { repairOptionalContextBytes, type LocalRepairPacket } from "./local-repair-worker.ts";

export const recallDecisionKind = "local-proposal-recall";
const policy = "adjacent-recall-shadow-v1";

interface RecallAssignment {
  task: string;
  revision: number;
  operation: string;
  item: string;
  stage: string;
  planDigest: string;
  consumer?: string;
  candidate: { path: string; digest: string };
  interfaceDigests: readonly string[];
  criteria: readonly { path: string; id: string }[];
  verificationItems: readonly string[];
  verificationDeclarations?: readonly string[];
  failedCheck?: string;
  exact: boolean;
  searchText: string;
}

type PilotScope = Pick<RecallAssignment, "task" | "revision" | "planDigest" | "consumer">;

function localPilot(enrollment: DesktopEnrollment, assignment: PilotScope) {
  if (!enrollment.applicationRegistry || assignment.consumer !== "local-coding") return null;
  try {
    const current = readDesktopHostedPolicy(enrollment.applicationRegistry, enrollment.context.worktree, "learning-recall-pilot.json");
    const policy = current?.policy as { version?: number; projects?: Record<string, {
      qualification?: string; expiresAt?: number; tasks?: Record<string, { revision: number; plan: string }>;
    }> } | undefined;
    if (!current || policy?.version !== 1 || !policy.projects || !Object.hasOwn(policy.projects, enrollment.projectId)) return null;
    const projection = policy.projects[enrollment.projectId];
    if (!projection?.qualification || !/^sha256:[0-9a-f]{64}$/u.test(projection.qualification) ||
        !Number.isSafeInteger(projection.expiresAt) || projection.expiresAt! <= Date.now() ||
        !projection.tasks || !Object.hasOwn(projection.tasks, assignment.task)) return null;
    const grant = projection.tasks[assignment.task];
    if (!grant || grant.revision !== assignment.revision || grant.plan !== assignment.planDigest) return null;
    return { digest: current.approvalFile.digest, qualification: projection.qualification };
  } catch { return null; }
}

const decisionId = (operation: string) => digest({ kind: recallDecisionKind, operation });
export const recallDeliveryKind = "local-proposal-recall-delivered";
export const recallDisproofKind = "adjacent-recall-disproved";
const disproofKind = recallDisproofKind;

export function readDesktopRecallHistory(store: Store, enrollment: DesktopEnrollment, scope: DesktopTaskLessonScope) {
  const rows = store.latestEvents(scope.taskId, [recallDecisionKind], 16, { "$.project": enrollment.projectId });
  return rows.flatMap(row => {
    const record = row.detail as { operation?: string; mode?: string; revision?: number; phase?: string; trigger?: string | null;
      outcome?: { state?: string } };
    const operation = record.operation;
    if (typeof operation !== "string" || row.eventId !== decisionId(operation) || record.revision !== scope.revision ||
        (record.mode !== "shadow" && record.mode !== "pilot") || typeof record.outcome?.state !== "string") return [];
    const delivery = store.readEvent(digest({ kind: recallDeliveryKind, operationId: operation }));
    const received = delivery?.kind === recallDeliveryKind && delivery.taskId === scope.taskId &&
      (delivery.detail as { decision?: string; project?: string }).decision === row.eventId &&
      (delivery.detail as { project?: string }).project === enrollment.projectId;
    return [{ operation, mode: record.mode, phase: record.phase ?? "unknown", state: record.outcome.state,
      trigger: record.trigger ?? null, delivered: received, disproved: received &&
        store.latestEvents(scope.taskId, [disproofKind], 1, { "$.delivery": delivery!.eventId, "$.project": enrollment.projectId }).length > 0 }];
  });
}

export function recordDesktopRecallDecision(store: Store, enrollment: DesktopEnrollment,
    input: RecallAssignment, packet: LocalRepairPacket) {
  const id = decisionId(input.operation);
  const budgetWords = 99;
  const budgetBytes = repairOptionalContextBytes(packet);
  const recorded = store.latestEvent(input.task, "plan-approved");
  const planDetail = recorded?.detail as { plan?: { definition_digest?: string }; version?: number } | undefined;
  const plan = planDetail?.plan?.definition_digest === input.planDigest && planDetail.version === input.revision ? recorded : null;
  const interfaces = input.interfaceDigests.map(value => `interface:${value}`);
  const observations: RecallObservation[] = [];
  const scopedCriterion = plan && input.criteria.length === 1 ? input.criteria[0] : undefined;
  const criterionFacts = scopedCriterion ? [`criterion:${scopedCriterion.path}#${scopedCriterion.id}`] : [];
  if (input.failedCheck) {
    const event = store.readEvent(input.failedCheck);
    const failure = event?.detail as QualifiedCheck & { proof: { findings?: string[] } } | undefined;
    if (event?.kind === "check-defect" && event.taskId === input.task &&
        failure?.verification?.planDigest === input.planDigest &&
        input.verificationItems.includes(failure.verification.item) &&
        failure.proof.task_revision === String(input.revision) && failure.proof.stage === input.stage &&
        failure.candidate.some(file => file.path === input.candidate.path && file.expected === input.candidate.digest)) {
      for (const finding of failure.proof.findings ?? []) observations.push({
        event: event.eventId, subject: input.candidate.digest, criterion: failure.verification.item,
        evidence: event.eventId, facts: [`check:${finding}`, ...criterionFacts, ...interfaces],
      });
    }
  } else if (plan) {
    for (const criterion of input.criteria) {
      const fact = `criterion:${criterion.path}#${criterion.id}`;
      observations.push({ event: plan.eventId, subject: input.candidate.digest, criterion: fact,
        evidence: plan.eventId, facts: [fact, ...interfaces] });
    }
    if (!input.criteria.length && interfaces.length) observations.push({ event: plan.eventId,
      subject: input.candidate.digest, criterion: input.item, evidence: plan.eventId, facts: interfaces });
  }

  const factsDigest = digest(observations.map(({ criterion, facts }) => digest({ criterion, facts: facts.filter(fact => !fact.startsWith("interface:")).sort() })).sort());
  const evaluate = () => {
    if (input.exact) return { state: "exact-advice-priority" } as const;
    if (!input.consumer) return { state: "disabled" } as const;
    if (!observations.length) return { state: "missing-observation" } as const;
    const cues = desktopScopedTransferCues(store, enrollment, input.consumer);
    if (!cues) return { state: "unavailable" } as const;
    const prior = store.latestEvents(input.task, [recallDeliveryKind, disproofKind], 128, { "$.factsDigest": factsDigest });
    const suppressed = new Set(prior.flatMap(row => {
      const { diagnosticId } = row.detail as { diagnosticId?: string };
      return diagnosticId ? [diagnosticId] : [];
    }));
    const selection = decideLearningRecall({ observations, searchText: input.searchText, budgetWords, suppressed,
      entryDeclarations: input.verificationDeclarations ?? [] }, cues);
    if (selection.state !== "selected") return selection;
    const chosenRevision = selection.selected.revision;
    const cue = cues.find(row => row.revision === chosenRevision)!;
    if (Buffer.byteLength(JSON.stringify(renderRecallDiagnostic(cue))) + Buffer.byteLength(',"optionalVerifiedAdvice":') > budgetBytes)
      return { state: "outside-budget", shortlist: selection.shortlist, bound: selection.bound } as const;
    return selection;
  };
  const started = performance.now();
  let outcome: ReturnType<typeof evaluate>;
  try { outcome = evaluate(); } catch { outcome = { state: "unavailable" }; }
  const lookupMs = Math.round((performance.now() - started) * 100) / 100;
  const grant = outcome.state === "selected" ? localPilot(enrollment, input) : null;
  const record = { project: enrollment.projectId, task: input.task, revision: input.revision, item: input.item,
    operation: input.operation, policy, shortlistMethod: "words-and-verified-check-neighbors", mode: grant ? "pilot" : "shadow", grant,
    consumer: input.consumer ?? null, planDigest: input.planDigest, factsDigest, budgetWords, budgetBytes, lookupMs,
    phase: input.failedCheck ? "retry" : "intake", position: store.ledgerPosition(),
    trigger: input.failedCheck ?? plan?.eventId ?? null,
    observations: observations.map(({ event, subject, criterion, evidence, facts }) => ({
      event, subject, criterion, evidence, facts: facts.map(fact => digest(fact)),
    })),
    outcome, delivered: 0 };
  store.appendEvent(input.task, recallDecisionKind, record, id);
}

type Selected = Extract<ReturnType<typeof decideLearningRecall>, { state: "selected" }>["selected"];

export function optionalDesktopRecall(store: Store, enrollment: DesktopEnrollment,
    scope: PilotScope & { operation: string }, purpose: "send" | "evidence" = "send") {
  const decision = store.readEvent(decisionId(scope.operation));
  const record = decision?.detail as { mode?: string; project?: string; revision?: number; consumer?: string;
    planDigest?: string; grant?: { digest: string }; outcome?: { state: string; selected?: Selected }; factsDigest: string } | undefined;
  const grant = localPilot(enrollment, scope);
  if (decision?.kind !== recallDecisionKind || decision.taskId !== scope.task || !grant ||
      record?.project !== enrollment.projectId || record.revision !== scope.revision || record.consumer !== scope.consumer ||
      record.planDigest !== scope.planDigest || record.mode !== "pilot" || record.grant?.digest !== grant.digest ||
      record.outcome?.state !== "selected" || !record.outcome.selected || !scope.consumer) return undefined;
  const selected = record.outcome.selected;
  if (purpose === "send" && store.latestEvents(scope.task, [disproofKind], 1, {
    "$.factsDigest": record.factsDigest, "$.diagnosticId": selected.diagnosticId,
  }).length) return undefined;
  const cue = desktopScopedTransferCues(store, enrollment, scope.consumer)?.find(row =>
    row.id === selected.cue && row.revision === selected.revision && row.lessonRevision === selected.lessonRevision);
  return cue ? { cue, text: renderRecallDiagnostic(cue), decision: decision.eventId, factsDigest: record.factsDigest } : undefined;
}

/** Evidence stays in the local owner. A historical locator does not itself grant a read. */
export function openDesktopRecallEvidence(enrollment: DesktopEnrollment, scope: DesktopTaskLessonScope, operation: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(operation)) return null;
  const store = new Store(enrollment.database, { readOnly: true });
  try {
    const task = store.readTask(scope.taskId);
    if (!enrollment.applicationRegistry || task?.version !== scope.revision || task.session !== scope.session ||
        task.worktree !== enrollment.context.worktree) return null;
    const event = store.readEvent(decisionId(operation));
    const record = event?.detail as { revision?: number; planDigest?: string; consumer?: string } | undefined;
    if (record?.revision !== scope.revision || !record.planDigest || record.consumer !== "local-coding") return null;
    const eligible = optionalDesktopRecall(store, enrollment, { task: scope.taskId, revision: scope.revision,
      planDigest: record.planDigest, consumer: record.consumer, operation }, "evidence");
    if (!eligible || eligible.decision !== event?.eventId) return null;
    const delivery = store.readEvent(digest({ kind: recallDeliveryKind, operationId: operation }));
    const receipt = delivery?.detail as { project?: string; decision?: string; cue?: string; cueRevision?: string } | undefined;
    if (delivery?.kind !== recallDeliveryKind || delivery.taskId !== scope.taskId || receipt?.project !== enrollment.projectId ||
        receipt.decision !== eligible.decision || receipt.cue !== eligible.cue.id || receipt.cueRevision !== eligible.cue.revision)
      return null;
    return desktopTransferEvidence(store, enrollment, { cue: eligible.cue.id,
      revision: eligible.cue.revision, lessonRevision: eligible.cue.lessonRevision });
  } finally { store.close(); }
}


export function recordDesktopRecallDisproof(enrollment: DesktopEnrollment, scope: DesktopTaskLessonScope,
    operation: string, command: string) {
  const valid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
  if (!enrollment.applicationRegistry || !valid.test(operation) || !valid.test(command))
    throw new Error("desktop-lesson-disproof-invalid");
  const store = new Store(enrollment.database);
  try {
    return store.atomic(() => {
      const task = store.readTask(scope.taskId);
      if (task?.version !== scope.revision || task.session !== scope.session || task.worktree !== enrollment.context.worktree)
        throw new Error("desktop-lesson-disproof-task-changed");
      const delivery = store.readEvent(digest({ kind: recallDeliveryKind, operationId: operation }));
      const receipt = delivery?.detail as { project?: string; diagnosticId?: string; factsDigest?: string } | undefined;
      if (delivery?.taskId !== task.taskId || delivery.kind !== recallDeliveryKind || receipt?.project !== enrollment.projectId ||
          !receipt.factsDigest || !receipt.diagnosticId) throw new Error("desktop-lesson-disproof-unavailable");
      const id = digest({ kind: disproofKind, project: enrollment.projectId, command });
      const payload = { project: enrollment.projectId, delivery: delivery.eventId, diagnosticId: receipt.diagnosticId,
        factsDigest: receipt.factsDigest, taskRevision: scope.revision };
      const existing = store.readEvent(id);
      if (existing) {
        if (existing.taskId !== task.taskId || existing.kind !== disproofKind || digest(existing.detail) !== digest(payload))
          throw new Error("desktop-lesson-disproof-conflict");
        return existing;
      }
      return store.appendEvent(task.taskId, disproofKind, payload, id);
    });
  } finally { store.close(); }
}
