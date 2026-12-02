/** Freeze a candidate-bound repair packet for a separately authorized read-only hosted worker. */
import { type Store } from "../../harness/src/store/store.ts";
import { dirname, join } from "node:path";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { coworkFileRead } from "./cowork-files.ts";
import { approvedDesktopAssignment, approvedDesktopPlan, desktopPlanSource } from "./desktop-task-plan.ts";
import { desktopRoutingChoice } from "./desktop-model-routing.ts";
import { desktopCheckCapture, revalidateDesktopRepairHistory } from "./cowork-checks.ts";
import { checkRunRoot } from "./check-run.ts";
import { currentDesktopRepairAdvice } from "./desktop-repair-advice.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";
import { digest } from "./core.ts";

export interface DesktopRepairHandoffInput {
  taskId: string;
  revision: number;
  session: string;
  item: string;
  stage: string;
  failedCheck: string;
  previous?: string;
}

const sha = /^sha256:[a-f0-9]{64}$/u;
export const repairHandoffUse = (input: DesktopRepairHandoffInput, criterion: string) =>
  digest({ kind: "desktop-repair-handoff-used", task: input.taskId, revision: input.revision, item: input.item, criterion });

export function captureDesktopRepairHandoff(enrollment: DesktopEnrollment, input: DesktopRepairHandoffInput, preparedOperation?: string) {
  if (!enrollment.applicationRegistry || !sha.test(input.failedCheck) || !Number.isSafeInteger(input.revision) || input.revision < 1)
    throw new Error("desktop-repair-handoff-invalid");
  const { database, context } = enrollment, workspace = context.worktree;
  const binding = { task_id: input.taskId, expected_version: input.revision, session: input.session };
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(workspace, binding, false, ({ store, taskVersion, assertPaths }) => {
    const task = store.readTask(input.taskId), controller = new DispatchController(store).read(input.taskId);
    if (taskVersion !== input.revision || task?.version !== input.revision || task.status !== "open")
      throw new Error("desktop-repair-handoff-task-changed");
    const phase = preparedOperation === undefined ? ["settled", "withdrawn"] : ["intent", "prepared", "submitting"];
    if (!controller || controller.deadline <= Date.now() || controller.control !== "runnable" || controller.used >= controller.limit ||
        !controller.dispatch || !phase.includes(controller.dispatch.state) ||
        (preparedOperation !== undefined && controller.dispatch.id !== preparedOperation))
      throw new Error("desktop-repair-handoff-awaits-controller");

    const plan = approvedDesktopPlan(store, task.taskId), planDigest = plan.definition_digest;
    const assignment = approvedDesktopAssignment(store, task.taskId, workspace, { ...input, planDigest });
    if (!assignment.worker) throw new Error("desktop-repair-handoff-missing-scope");
    const worker = assignment.worker;
    const failed = store.readEvent(input.failedCheck);
    const failure = failed?.detail as QualifiedCheck | undefined;
    const evidenceRevision = Number(failure?.proof?.task_revision);
    if (failed?.taskId !== task.taskId || failed.kind !== "check-defect" || !failure?.verification?.item ||
        !assignment.verificationItems.includes(failure.verification.item) ||
        !Number.isSafeInteger(evidenceRevision) || evidenceRevision < 1 || evidenceRevision > input.revision)
      throw new Error("desktop-repair-handoff-evidence-changed");
    const { candidate } = desktopCheckCapture(workspace, binding, failure.verification.item);
    const prepared = input.previous ? store.readEvent(digest({ kind: "local-proposal-prepared", operationId: input.previous })) : null;
    const precedingFailure = (prepared?.detail as { assignment?: { recovery?: { failedCheck: string } } } | undefined)
      ?.assignment?.recovery?.failedCheck;
    if (input.previous && (prepared?.taskId !== task.taskId || prepared.kind !== "local-proposal-prepared"))
      throw new Error("desktop-repair-handoff-needs-local-attempt");
    const retained = evidenceRevision !== input.revision;
    if (retained && !precedingFailure) throw new Error("desktop-repair-handoff-needs-comparable-failures");
    const evidence = currentDesktopRepairAdvice(store, task.taskId, { item: input.item, stage: input.stage, planDigest,
      revision: evidenceRevision, source: input.failedCheck, file: worker.candidate, candidate, verificationItems: assignment.verificationItems },
    input.previous && !precedingFailure ? "first-defect" : "repeated-defect");
    if (retained) {
      try {
        revalidateDesktopRepairHistory(store, workspace, { ...binding, candidate }, failure, worker.candidate,
          evidence.flatMap(row => row.advice.evidence.filter(id => id !== input.failedCheck)),
          checkRunRoot(join(dirname(database), "evidence")));
      } catch (error) { throw new Error("desktop-repair-handoff-evidence-changed", { cause: error }); }
    }
    for (const row of evidence) {
      const prior = store.readEvent(repairHandoffUse({ ...input, revision: evidenceRevision }, row.advice.criterion));
      const detail = prior?.detail as { operationId?: string; advice?: string } | undefined;
      if (preparedOperation === undefined ? prior !== null :
          prior?.taskId !== task.taskId || prior.kind !== "desktop-repair-handoff-used" ||
          detail?.operationId !== preparedOperation || detail.advice !== row.id)
        throw new Error("desktop-repair-handoff-already-used");
    }

    const codingAttempt = store.latestEvents(task.taskId, ["local-proposal-applied"], 1, { "$.state": "applied" })[0];
    const applied = codingAttempt?.detail as { proposal: string; candidate: string } | undefined;
    const previous = applied ? store.readEvent(digest({ kind: "local-proposal-intent", operationId: applied.proposal })) : null;
    const local = previous?.detail as { item: string; stage: string; revision: number; planDigest: string } | undefined;
    const sourceDigest = candidate.find(file => file.path === worker.candidate)?.expected;
    if (!codingAttempt || !applied || !previous || previous.taskId !== task.taskId || !failed || codingAttempt.seq >= failed.seq ||
        applied.candidate !== sourceDigest || local?.item !== input.item || local.stage !== input.stage ||
        local.revision !== evidenceRevision || local.planDigest !== planDigest)
      throw new Error("desktop-repair-handoff-needs-local-attempt");

    if (input.previous && (applied.proposal !== input.previous ||
        precedingFailure && !evidence.some(row => row.advice.evidence.includes(precedingFailure))))
      throw new Error("desktop-repair-handoff-needs-comparable-failures");
    if (!sourceDigest || !worker.interfaces.length) throw new Error("desktop-repair-handoff-missing-scope");
    assertPaths([worker.candidate, ...worker.interfaces.map(file => file.path)]);
    const read = (file: { path: string; digest: string }, maximum: number) => {
      const snapshot = coworkFileRead(workspace, file.path, 0, maximum);
      if (snapshot.next_offset !== null || snapshot.size_bytes > maximum || snapshot.sha256 !== file.digest)
        throw new Error("desktop-repair-handoff-input-changed");
      return { path: file.path, contents: snapshot.text, digest: file.digest };
    };
    const approvedCriteria = task.items.filter(entry => entry.kind === "acceptance" && !entry.revoked && entry.provenance === "operator")
      .map(entry => entry.body);
    if (!approvedCriteria.length) throw new Error("desktop-repair-handoff-needs-approved-criteria");
    const scope = { taskId: input.taskId, revision: input.revision, session: input.session, item: input.item, stage: input.stage, failedCheck: input.failedCheck, ...(input.previous ? { previous: input.previous } : {}) };
    const guidance = desktopPlanSource(workspace, plan).declaration.batches.find(row => row.id === plan.batch)?.items
      .find(row => row.id === failure.verification.item)?.check?.repair_guidance;
    const packet = { scope, planDigest, candidateDigest: digest(candidate), ...(retained ? { evidenceRevision } : {}), ...(guidance ? { guidance } : {}),
      file: read({ path: worker.candidate, digest: sourceDigest }, 16000),
      interfaces: worker.interfaces.map(file => read(file, 3000)), criteria: approvedCriteria,
      observations: evidence.map(row => ({ advice: row.id, criterion: row.advice.criterion, runs: row.advice.evidence })),
    };
    if (Buffer.byteLength(JSON.stringify(packet)) > 32 * 1024) throw new Error("desktop-repair-handoff-context-limit");
    const routing = desktopRoutingChoice(store, task.taskId);
    const prior = input.previous ? new DispatchController(store).settledOperation(task.taskId, input.previous) : null;
    const pinned = routing.mode !== "auto" || (prior?.reason === "task-pin" || prior?.reason === "next-pin" || prior?.reason === "escalate-once");
    return { packet, packetDigest: digest(packet), routing, pinned, evidenceRevision, deadline: controller.deadline,
      remainingDispatches: controller.limit - controller.used };
  }));
}

/** Packet contains exact local source. The durable decision retains only its identity and exact scopes. */
export function retainRepairHandoff(store: Store, input: DesktopRepairHandoffInput,
    observations: readonly { criterion: string; advice: string }[], operationId: string, evidenceRevision: number) {
  for (const { criterion, advice } of observations) {
    const key = repairHandoffUse({ ...input, revision: evidenceRevision }, criterion), prior = store.readEvent(key);
    if (prior) throw new Error("desktop-repair-handoff-already-used");
    store.appendEvent(input.taskId, "desktop-repair-handoff-used", { ...input, criterion, advice, operationId,
      ...(evidenceRevision !== input.revision ? { evidenceRevision } : {}) }, key);
  }
}
