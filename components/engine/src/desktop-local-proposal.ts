/** A trusted desktop assignment can request a proposal; the model receives no write capability. */
import { dirname, join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { DispatchController, type DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { digest } from "./core.ts";
import { coworkFileIdentity } from "./cowork-files.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { approvedDesktopAssignment, approvedDesktopPlan } from "./desktop-task-plan.ts";
import { activeDesktopRuntime, desktopRuntimeResources } from "./desktop-runtime.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { continueDispatch, UnsentDispatchRefusal } from "./controller-execution.ts";
import { localRepairPacketFromTask, localRepairWorker, observeLocalRepair, settledLocalRepair,
  type RepairInputFile, type RepairRoute } from "./local-repair-worker.ts";
import { applicableDesktopLesson, resolveDesktopLessonHint, type DesktopLessonHint, type DesktopLessonSelection, type DesktopLessonWitness } from "./desktop-lessons.ts";
import { optionalDesktopRecall, recallDeliveryKind, recordDesktopRecallDecision } from "./desktop-learning-recall.ts";
import { retainDesktopLessonDelivery } from "./desktop-lesson-usage.ts";
import { ResourceRegistry } from "./resources.ts";
import { workspaceClaim } from "./workspace-claims.ts";
import { desktopCheckCapture, type QualifiedCheck } from "./cowork-checks.ts";
import { currentDesktopRepairAdvice } from "./desktop-repair-advice.ts";
import { captureDesktopRepairHandoff } from "./desktop-repair-handoff.ts";
import { consumeDesktopNextPin, desktopRoutingChoice } from "./desktop-model-routing.ts";

export class DesktopLocalProposalRefusal extends Error {}

export const localProposalRunRoot = (database: string) => join(dirname(database), "local-proposal-runs");

export interface DesktopLocalProposal {
  operationId: string;
  taskId: string;
  revision: number;
  session: string;
  item: string;
  stage: string;
  planDigest: string;
  candidate: RepairInputFile;
  interfaces: RepairInputFile[];
  diagnostic: string;
  route: RepairRoute & { qualification: string; consumer?: string };
  lesson?: DesktopLessonSelection;
  recovery?: { previous: string; failedCheck: string; approval?: true };
  allowance?: number;
  dispatchLimit: number;
  deadline: number;
}

const sha = /^sha256:[a-f0-9]{64}$/u;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const identifier = /^[A-Za-z][A-Za-z0-9._-]{0,99}$/u;

const valid = (format: RegExp, value: unknown): value is string => typeof value === "string" && format.test(value);
const sessionId = /^desktop:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
type Preparation = Pick<DesktopLocalProposal, "taskId" | "revision" | "session" | "item" | "stage" | "operationId" | "route" | "recovery" | "allowance">;
type PreparedAssignment = { identity: string; worktree: string; project: string; assignment: DesktopLocalProposal };
const preparationKind = "local-proposal-prepared";
const preparationId = (operationId: string) => digest({ kind: preparationKind, operationId });

function assertPreparation(request: Preparation) {
  const route = request.route;
  const recovery = request.recovery;
  if (recovery !== undefined && (!recovery || !valid(uuid, recovery.previous) || !valid(sha, recovery.failedCheck) ||
        (recovery.approval !== undefined && recovery.approval !== true) ||
        Object.keys(recovery).some(key => !["previous", "failedCheck", "approval"].includes(key))) ||
      (request.allowance !== undefined && (!Number.isSafeInteger(request.allowance) || request.allowance < 1 || request.allowance > 8)) ||
      !valid(uuid, request.operationId) || !valid(uuid, request.taskId) || !valid(sessionId, request.session) ||
      !valid(identifier, request.item) || !valid(identifier, request.stage) ||
      !Number.isSafeInteger(request.revision) || request.revision < 1 || !route || !valid(sha, route.qualification))
    throw new DesktopLocalProposalRefusal("desktop-local-proposal-invalid");
}

function recoveryEvidence(store: Store, workspace: string, request: Preparation & { planDigest: string; candidate: RepairInputFile },
    verificationItems: string[]) {
  const { recovery } = request;
  if (!recovery) return;
  const refuse = () => new DesktopLocalProposalRefusal("desktop-local-proposal-recovery-evidence-changed");
  const applyOperation = digest({ kind: "desktop-proposal-apply", taskId: request.taskId, proposalOperation: recovery.previous });
  const applied = store.readEvent(digest({ kind: "local-proposal-applied", operation: applyOperation }));
  const application = applied?.detail as { state: string; candidate: string; proposal: string } | undefined;
  const earlier = store.readEvent(preparationId(recovery.previous));
  const prior = (earlier?.detail as PreparedAssignment | undefined)?.assignment;
  const failure = store.readEvent(recovery.failedCheck);
  const defect = failure?.detail as QualifiedCheck | undefined;
  if (applied?.taskId !== request.taskId || applied.kind !== "local-proposal-applied" ||
      application?.state !== "applied" || application.candidate !== request.candidate.digest ||
      earlier?.taskId !== request.taskId || earlier.kind !== preparationKind || !prior ||
      prior.revision !== request.revision || prior.item !== request.item || prior.stage !== request.stage ||
      prior.planDigest !== request.planDigest || prior.candidate.path !== request.candidate.path ||
      !failure || failure.seq <= applied.seq || !defect?.verification?.item ||
      prior.candidate.digest === request.candidate.digest) throw refuse();
  const binding = { task_id: request.taskId, expected_version: request.revision, session: request.session };
  const { candidate } = desktopCheckCapture(workspace, binding, defect.verification.item);
  try {
    const advice = currentDesktopRepairAdvice(store, request.taskId, { item: request.item, stage: request.stage,
      planDigest: request.planDigest, revision: request.revision, source: recovery.failedCheck,
      file: request.candidate.path, candidate, verificationItems }, "first-defect");
    if (prior.recovery && !advice.some(row => row.advice.evidence.includes(prior.recovery!.failedCheck))) throw refuse();
  } catch { throw refuse(); }
}

function withOptionalLesson<T>(read: () => T, optional: boolean) {
  try { return read(); }
  catch (error) {
    if (optional && error instanceof Error && /^desktop-lesson-(?:invalid|unavailable|selection-invalid|not-eligible|trigger-mismatch)$/u.test(error.message))
      return undefined;
    throw error;
  }
}

/** A lookup can supply only keys from the current scoped defect and declared interface facts. */
export function desktopLocalProposalContext(enrollment: DesktopEnrollment,
    request: Pick<Preparation, "taskId" | "revision" | "session" | "item" | "stage">) {
  if (!enrollment.applicationRegistry || !valid(uuid, request.taskId) || !valid(sessionId, request.session) ||
      !valid(identifier, request.item) || !valid(identifier, request.stage) || !Number.isSafeInteger(request.revision) || request.revision < 1)
    throw new DesktopLocalProposalRefusal("desktop-local-proposal-invalid");
  const { context, database } = enrollment, { worktree } = context;
  const binding = { task_id: request.taskId, expected_version: request.revision, session: request.session };
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(worktree, binding, false, ({ store, assertPaths, taskVersion }) => {
    const task = store.readTask(request.taskId);
    if (task?.status !== "open" || task.version !== request.revision || taskVersion !== task.version)
      throw new DesktopLocalProposalRefusal("desktop-local-proposal-task-changed");
    const plan = approvedDesktopPlan(store, task.taskId);
    const { worker, verificationItems } = approvedDesktopAssignment(store, task.taskId, worktree, { ...request, planDigest: plan.definition_digest });
    if (!worker) return null;
    assertPaths([worker.candidate, ...worker.interfaces.map(row => row.path)]);
    const candidate = coworkFileIdentity(worktree, worker.candidate);
    const defects = store.latestEvents(task.taskId, ["check-defect"], 64, {
      "$.proof.task_revision": String(request.revision), "$.proof.stage": request.stage, "$.verification.planDigest": plan.definition_digest,
    });
    for (const event of defects) {
      const failure = event.detail as QualifiedCheck & { proof: { findings?: string[] } };
      if (!verificationItems.includes(failure.verification?.item) || !Array.isArray(failure.proof.findings) ||
          !failure.proof.findings.length || failure.proof.findings.length > 8 || failure.proof.findings.some(value => !valid(sha, value)) ||
          !Array.isArray(failure.candidate) || !failure.candidate.some(row => row.path === worker.candidate && row.expected === candidate)) continue;
      const observedKeys = [...new Set([...failure.proof.findings.map(value => `check:${value}`),
        ...worker.interfaces.map(row => `interface:${row.digest}`)])];
      return { failedCheck: event.eventId, observedKeys };
    }
    // A pinned repair can look up the last applied worker across an unrelated amendment.
    // The same handoff checks run here and again when the operator authorizes the send.
    const applied = store.latestEvents(task.taskId, ["local-proposal-applied"], 1, { "$.state": "applied" })[0];
    const previous = (applied?.detail as { proposal?: string } | undefined)?.proposal;
    const intent = previous && store.readEvent(digest({ kind: "local-proposal-intent", operationId: previous }));
    const origin = intent && intent.detail as { item: string; stage: string; revision: number; planDigest: string };
    if (!previous || !origin || intent.taskId !== task.taskId || origin.item !== request.item || origin.stage !== request.stage ||
        origin.revision >= request.revision || origin.planDigest !== plan.definition_digest) return null;
    const matches = {
      "$.proof.task_revision": String(origin.revision), "$.proof.stage": request.stage, "$.verification.planDigest": plan.definition_digest,
    };
    const old = verificationItems.flatMap(verificationItem => store.latestEvents(task.taskId, ["check-defect"], 1,
      { ...matches, "$.verification.item": verificationItem })).sort((left, right) => right.seq - left.seq)[0];
    if (old) {
      try {
        const retained = captureDesktopRepairHandoff(enrollment, { ...request, failedCheck: old.eventId, previous });
        if (retained.pinned) return { failedCheck: old.eventId, observedKeys: [], retainedPrevious: previous };
      } catch (error) {
        if (!(error instanceof Error) || !/^(desktop-|cowork-)/u.test(error.message)) throw error;
      }
    }
    return null;
  }));
}

/** Freeze the current approved file and route before the host records a dispatch request. */
export function prepareApprovedLocalProposal(enrollment: DesktopEnrollment, input: Preparation & { lessonHint?: DesktopLessonHint }): DesktopLocalProposal {
  const { lessonHint, ...request } = input;
  assertPreparation(request);
  const { context, database } = enrollment, workspace = context.worktree;
  const binding = { task_id: request.taskId, expected_version: request.revision, session: request.session };
  // Optional graph availability cannot change the identity of a retried operator command.
  const id = preparationId(request.operationId), identity = digest(request);
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(workspace, binding, true, ({ store, taskVersion, assertPaths }) => store.atomic(() => {
    const task = store.readTask(request.taskId);
    if (!enrollment.applicationRegistry || task?.status !== "open" || task.version !== request.revision || taskVersion !== task.version)
      throw new Error("desktop-local-proposal-task-changed");
    const prior = store.readEvent(id);
    if (prior) {
      const detail = prior.detail as PreparedAssignment;
      if (prior.kind !== preparationKind || prior.taskId !== request.taskId || detail.identity !== identity ||
          detail.project !== enrollment.projectId || detail.worktree !== enrollment.worktreeId)
        throw new DesktopLocalProposalRefusal("desktop-local-proposal-preparation-conflict");
      return detail.assignment;
    }
    const plan = approvedDesktopPlan(store, task.taskId);
    const { worker, criteria, verificationItems, verificationDeclarations, independentReview, releaseWorkflowCount } =
      approvedDesktopAssignment(store, task.taskId, workspace, { ...request, planDigest: plan.definition_digest });
    if (!worker) throw new Error("desktop-local-proposal-scope-changed");
    assertPaths([worker.candidate, ...worker.interfaces.map(entry => entry.path)]);
    const candidate = { path: worker.candidate, digest: coworkFileIdentity(workspace, worker.candidate) };
    const lesson = lessonHint ? withOptionalLesson(() => {
      const selection = resolveDesktopLessonHint(store, enrollment, lessonHint);
      applicableDesktopLesson(store, enrollment, { selection, taskId: task.taskId,
        revision: task.version, stage: request.stage, candidate, interfaceDigests: worker.interfaces.map(file => file.digest),
        planDigest: plan.definition_digest, verificationItems,
        ...(request.route.consumer ? { consumer: request.route.consumer } : {}) });
      return selection;
    }, true) : undefined;
    const current = new DispatchController(store).read(task.taskId);
    recoveryEvidence(store, workspace, { ...request, planDigest: plan.definition_digest, candidate }, verificationItems);
    const diagnostic = request.recovery
      ? "The previous applied proposal failed an independent approved check. Repair the current candidate against the declared criteria and preserve the public interface."
      : "Implement the approved task against the declared interface. Preserve existing behavior outside the requested change.";
    const packet = localRepairPacketFromTask(workspace, { ...binding, planDigest: plan.definition_digest,
      candidate, interfaces: worker.interfaces, diagnostic }, request.route);
    try {
      recordDesktopRecallDecision(store, enrollment, { task: task.taskId, revision: task.version, operation: request.operationId,
        item: request.item, stage: request.stage, planDigest: plan.definition_digest,
        ...(request.route.consumer ? { consumer: request.route.consumer } : {}),
        candidate, criteria, verificationItems, verificationDeclarations, interfaceDigests: worker.interfaces.map(file => file.digest),
        ...(request.recovery ? { failedCheck: request.recovery.failedCheck } : {}),
        exact: lesson !== undefined, searchText: task.outcome }, packet);
    } catch { /* Adjacent recall is optional. The normal assignment has already been validated. */ }
    const assignment = { ...request, planDigest: plan.definition_digest, candidate, interfaces: worker.interfaces, diagnostic,
      ...(lesson ? { lesson } : {}),
      dispatchLimit: current?.limit ?? (request.allowance ?? 3) + Number(independentReview) + releaseWorkflowCount,
      deadline: current?.deadline ?? Date.now() + 10 * 60 * 1000 };
    store.appendEvent(task.taskId, preparationKind, { identity, assignment, project: enrollment.projectId,
      worktree: enrollment.worktreeId } satisfies PreparedAssignment, id);
    return assignment;
  })));
}

/** The transport may relay a prepared assignment, but only the stored preparation can authorize it. */
export async function drivePreparedLocalProposal(enrollment: DesktopEnrollment, request: DesktopLocalProposal) {
  assertPreparation(request);
  const store = new Store(enrollment.database, { readOnly: true });
  let prepared: DesktopLocalProposal;
  try {
    const stored = store.readEvent(preparationId(request.operationId));
    const detail = stored?.detail as PreparedAssignment | undefined;
    if (stored?.kind !== preparationKind || stored.taskId !== request.taskId || !detail ||
        detail.project !== enrollment.projectId || detail.worktree !== enrollment.worktreeId ||
        digest(detail.assignment) !== digest(request))
      throw new DesktopLocalProposalRefusal("desktop-local-proposal-preparation-required");
    prepared = detail.assignment;
  } finally { store.close(); }
  return driveApprovedLocalProposal(enrollment, prepared, true);
}

export async function driveApprovedLocalProposal(enrollment: DesktopEnrollment, request: DesktopLocalProposal, optionalLesson = false) {
  assertPreparation(request);
  const { database, context } = enrollment, workspace = context.worktree;
  const runtime = activeDesktopRuntime(workspace);
  if (!enrollment.applicationRegistry || !runtime || runtime.registry !== enrollment.applicationRegistry ||
      !valid(sha, request.planDigest) || !Array.isArray(request.interfaces) ||
      request.interfaces.length < 1 || request.interfaces.length > 8 ||
      ![request.candidate, ...request.interfaces].every(file => file && typeof file.path === "string" && valid(sha, file.digest)) ||
      typeof request.diagnostic !== "string" || !Number.isSafeInteger(request.deadline) ||
      !Number.isSafeInteger(request.dispatchLimit) || request.dispatchLimit < 1)
    throw new DesktopLocalProposalRefusal("desktop-local-proposal-invalid");
  const { taskId, revision, session, item, stage, planDigest, operationId, deadline, dispatchLimit } = request;
  const binding = { task_id: taskId, expected_version: revision, session };
  const scoped = <T>(fn: () => T) => withEnrolledWorkContext(context, database, fn);
  using closing = new DisposableStack();
  const store = closing.adopt(new Store(database), value => value.close());
  const resources = closing.adopt(new ResourceRegistry(desktopRuntimeResources()), value => value.close());
  const controller = new DispatchController(store), directory = localProposalRunRoot(database);
  const intent = { operationId, item, stage, planDigest, revision, session, identity: digest(request) };
  const intentId = digest({ kind: "local-proposal-intent", operationId });
  const receiptId = digest({ kind: "local-proposal-observed", operationId });
  const before = store.readEvent(intentId);
  const assertIntent = () => {
    const record = store.readEvent(intentId);
    if (!record || record.taskId !== taskId || record.kind !== "local-proposal-intent" || digest(record.detail) !== digest(intent))
      throw new Error("desktop-local-proposal-conflict");
  };
  if (before) assertIntent();

  const build = () => {
    const plan = approvedDesktopAssignment(store, taskId, workspace, request);
    if (!plan.worker || plan.worker.candidate !== request.candidate.path ||
        digest(plan.worker.interfaces) !== digest(request.interfaces)) throw new Error("desktop-local-proposal-scope-changed");
    scoped(() => recoveryEvidence(store, workspace, request, plan.verificationItems));
    const selection = request.lesson;
    const advice = selection ? withOptionalLesson(() => applicableDesktopLesson(store, enrollment, { selection, taskId, revision, stage,
      candidate: request.candidate, interfaceDigests: request.interfaces.map(file => file.digest), planDigest, verificationItems: plan.verificationItems,
      ...(request.route.consumer ? { consumer: request.route.consumer } : {}) }), optionalLesson) : undefined;
    let adjacent: ReturnType<typeof optionalDesktopRecall>;
    if (!selection) try { adjacent = optionalDesktopRecall(store, enrollment, { task: taskId, revision, operation: operationId,
      planDigest, ...(request.route.consumer ? { consumer: request.route.consumer } : {}) }); }
    catch { /* Missing optional access or corrupt optional history leaves the ordinary packet. */ }
    const optionalText = advice ? JSON.stringify({ diagnostic: advice.diagnostic, action: advice.action,
      exclusions: advice.exclusions, verification: advice.verification }) : adjacent?.text;
    const packet = scoped(() => localRepairPacketFromTask(workspace, { ...binding, planDigest, candidate: request.candidate,
      interfaces: request.interfaces, diagnostic: request.diagnostic, ...(optionalText ? { advice: optionalText } : {}) }, request.route));
    return { packet, advice: packet.advice ? advice : undefined, adjacent: packet.advice ? adjacent : undefined };
  };
  if (!before) {
    try {
      const { packet } = build();
      store.atomic(() => {
        if (store.readEvent(intentId)) { assertIntent(); return; }
        const preference = desktopRoutingChoice(store, taskId);
        const recovery = request.recovery;
        const useId = recovery && digest({ kind: "local-recovery-used", previous: recovery.previous });
        const priorDispatch = recovery && controller.settledOperation(taskId, recovery.previous);
        if (useId && store.readEvent(useId)) throw new DesktopLocalProposalRefusal("desktop-local-proposal-recovery-already-used");
        const switchAuthorized = recovery?.approval === true;
        if (recovery && (priorDispatch?.reason === "next-pin" || priorDispatch?.reason === "task-pin" ||
            priorDispatch?.reason === "escalate-once" || preference.mode !== "auto") && !switchAuthorized)
          throw new DesktopLocalProposalRefusal("desktop-local-proposal-recovery-needs-approval");
        if (!switchAuthorized && preference.mode !== "auto" && preference.modelDigest !== `sha256:${packet.modelDigest}`)
          throw new DesktopLocalProposalRefusal("desktop-local-proposal-pinned-route-unavailable");
        controller.initialize(taskId, dispatchLimit, deadline);
        controller.prepare({ id: operationId, taskId, taskVersion: revision, planDigest,
          grant: intentId, packetDigest: digest(packet), resource: workspaceClaim([workspace], "reader", `task:${taskId}`),
          routes: [{ id: "local-proposal", model: packet.model, access: "local", session, evidence: request.route.qualification,
            available: true, contextLimit: packet.contextLimit, maximumCharge: 0, capabilities: ["bounded-proposal"] }],
          order: { implementation: ["local-proposal"] },
          assignment: { id: item, workClass: "implementation", authorizedRoutes: ["local-proposal"], permittedAccess: ["local"],
            requiredCapabilities: ["bounded-proposal"], authorSessions: [], contextUnits: 0, chargeRemaining: 0, requiresExactModel: true,
            ...(switchAuthorized ? { escalateOnce: { assignmentId: item, routeId: "local-proposal", authorization: intentId } } :
              preference.mode === "pin-next" ? { next: { assignmentId: item, routeId: "local-proposal" } } : {}),
            ...(!switchAuthorized && preference.mode === "pin-task" ? { taskPin: "local-proposal" } : {}) },
        });
        store.appendEvent(taskId, "local-proposal-intent", intent, intentId);
        if (useId) store.appendEvent(taskId, "local-recovery-used", { operationId, predecessor: recovery!.previous, proof: recovery!.failedCheck }, useId);
        if (!switchAuthorized) consumeDesktopNextPin(store, taskId, preference, operationId);
      });
    } catch (error) {
      if (!store.readEvent(intentId) && error instanceof Error &&
          /^(?:local-worker-|desktop-(?:plan-|workflow-|lesson-|local-proposal-scope-)|cowork-(?:file-|task-binding-|path-outside-task)|controller-(?:allowance|not-runnable|dispatch-outstanding|task-plan))/.test(error.message))
        throw new DesktopLocalProposalRefusal(error.message, { cause: error });
      throw error;
    }
  }
  const historical = () => {
    const entry = store.readEvent(receiptId);
    return entry?.taskId === taskId && entry.kind === "local-proposal-observed" ? entry.detail as LocalProposalReceipt : null;
  };
  const finalized = historical();
  if (finalized) return { state: "settled" as const, receipt: finalized };

  const persist = () => {
    const dispatch = controller.settledOperation(taskId, operationId);
    if (!dispatch) return null;
    if (dispatch.grant !== intentId || dispatch.routeId !== "local-proposal")
      throw new Error("desktop-local-proposal-conflict");
    let observed: ReturnType<typeof settledLocalRepair> | null = null;
    if (!dispatch.notStarted) {
      try { observed = settledLocalRepair(directory, dispatch); }
      catch { /* The recorded operation did settle. Its native artifact cannot be read back. */ }
    }
    const proposal = observed?.proposal, receipt = observed?.receipt;
    const result: LocalProposalReceipt = {
      operationId, item, stage, planDigest, revision, execution: "local-model",
      routing: dispatch.reason,
      model: observed?.packet.model ?? request.route.model,
      modelDigest: `sha256:${observed?.packet.modelDigest ?? request.route.modelDigest.replace(/^sha256:/u, "")}`,
      packetDigest: dispatch.packetDigest, candidateDigest: request.candidate.digest,
      interfaceDigests: request.interfaces.map(file => file.digest),
      thinking: request.route.thinking === true,
      ...(observed?.packet && receipt?.startedAt ? { limits: { contextTokens: observed.packet.contextLimit,
        outputTokens: observed.packet.outputLimit, timeoutMs: observed.packet.timeoutMs } } : {}),
      ...(observed?.limit ? { failure: observed.limit.kind } : receipt?.reason === "deadline" ? { failure: "timeout" as const } : {}),
      state: dispatch.notStarted ? "not-started"
        : !receipt || observed?.artifact === "unavailable" ? "artifact-unavailable" : receipt.state,
      startedAt: receipt?.startedAt ?? null,
      endedAt: receipt?.endedAt ?? null, elapsedMs: receipt?.durationMs ?? null,
      inputTokens: proposal?.inputTokens ?? observed?.limit?.inputTokens ?? null,
      outputTokens: proposal?.outputTokens ?? observed?.limit?.outputTokens ?? null,
      ...(request.lesson && observed && !observed.packet.advice ? { lessonOmitted: true as const } : {}),
      proposalDigest: proposal ? `sha256:${createHash("sha256").update(proposal.source).digest("hex")}` : null,
    };
    // A missing artifact can return after a local storage interruption. Do not freeze the omission.
    if (result.state === "artifact-unavailable") return result;
    return store.atomic(() => {
      const original = historical();
      if (original) return original;
      const includedAdvice = Boolean(observed?.packet.advice);
      const answered = Boolean(proposal || observed?.limit?.kind === "generation-limit");
      const authorization = includedAdvice && answered ?
        store.readEvent(digest({ kind: "lesson-advice-authorized", operationId })) : null;
      const detail = authorization?.detail as { id: string; revision: string; digest: string; decision: string; packet: string;
        failedCheck?: string; witness?: DesktopLessonWitness } | undefined;
      const confirmed = authorization?.taskId === taskId && authorization.kind === "lesson-advice-authorized" &&
        detail?.packet === dispatch.packetDigest && detail.id === request.lesson?.id &&
        detail.digest === request.lesson.contentDigest && detail.failedCheck === request.lesson.failedCheck &&
        valid(sha, detail.decision) && typeof detail.revision === "string" && /^[1-9][0-9]*$/u.test(detail.revision) ? detail : null;
      const adjacentAuthorization = includedAdvice && answered ?
        store.readEvent(digest({ kind: "adjacent-recall-authorized", operationId })) : null;
      const adjacent = adjacentAuthorization?.detail as { packet?: string; decision?: string; cue?: string;
        cueRevision?: string; diagnosticId?: string; factsDigest?: string } | undefined;
      const adjacentConfirmed = adjacentAuthorization?.kind === "adjacent-recall-authorized" &&
        adjacentAuthorization.taskId === taskId && adjacent?.packet === dispatch.packetDigest && valid(sha, adjacent.decision);
      if (includedAdvice && !confirmed && !adjacentConfirmed) result.lessonDeliveryUnconfirmed = true;
      if (adjacentConfirmed) store.appendEvent(taskId, recallDeliveryKind, { ...adjacent, operationId,
        project: enrollment.projectId, observedAt: receipt!.endedAt }, digest({ kind: recallDeliveryKind, operationId }));
      store.appendEvent(taskId, "local-proposal-observed", result, receiptId);
      // A length-limited reply still establishes that the pinned model received the packet.
      if (confirmed) {
        store.appendEvent(taskId, "lesson-delivered", { lesson: confirmed.id, revision: confirmed.revision, digest: confirmed.digest,
          decision: confirmed.decision, operationId, acceptedAt: receipt!.endedAt, consumer: request.route.consumer,
          ...(confirmed.failedCheck ? { failedCheck: confirmed.failedCheck } : {}),
          ...(confirmed.witness ? { witness: confirmed.witness } : {}) },
          digest({ kind: "lesson-delivered", operationId }));
        retainDesktopLessonDelivery(store, enrollment.projectId, taskId, operationId,
          { id: confirmed.id, revision: confirmed.revision }, "local-model", receipt!.endedAt);
      }
      return result;
    });
  };
  const previous = persist();
  if (previous) return { state: "settled" as const, receipt: previous };

  const assertCurrent = (expected: string, authorize: boolean) => {
    assertIntent();
    try {
      const { packet, advice, adjacent } = build();
      if (digest(packet) === expected) {
        // The claim transaction holds this same Store connection while advice eligibility is compared and recorded.
        if (authorize && advice) {
          const kind = "lesson-advice-authorized", key = digest({ kind, operationId });
          const payload = { operationId, id: advice.id, revision: advice.revision, digest: advice.digest,
            decision: advice.decision, packet: expected, failedCheck: advice.failedCheck, ...(advice.witness ? { witness: advice.witness } : {}) };
          const original = store.readEvent(key);
          if (original && (original.taskId !== taskId || original.kind !== kind || digest(original.detail) !== digest(payload)))
            throw new Error("desktop-lesson-delivery-authorization-conflict");
          if (!original) store.appendEvent(taskId, kind, payload, key);
        }
        if (authorize && adjacent) {
          const kind = "adjacent-recall-authorized", key = digest({ kind, operationId });
          const payload = { operationId, decision: adjacent.decision, cue: adjacent.cue.id, cueRevision: adjacent.cue.revision,
            diagnosticId: adjacent.cue.diagnosticId, factsDigest: adjacent.factsDigest, packet: expected };
          const original = store.readEvent(key);
          if (original && (original.taskId !== taskId || original.kind !== kind || digest(original.detail) !== digest(payload)))
            throw new Error("desktop-lesson-delivery-authorization-conflict");
          if (!original) store.appendEvent(taskId, kind, payload, key);
        }
        return packet;
      }
    } catch (error) {
      if (!(error instanceof Error) ||
          !(/^(?:local-worker-|desktop-(?:plan-|workflow-|local-proposal-(?:scope-|recovery-)|lesson-)|cowork-file-|cowork-path-outside-task)/u.test(error.message) ||
             (error as NodeJS.ErrnoException).code === "ENOENT")) throw error;
    }
    throw new UnsentDispatchRefusal("desktop-local-proposal-input-changed");
  };
  let checked: ReturnType<typeof assertCurrent> | undefined;
  const state = await continueDispatch({
    controller, resources, taskId, operationId,
    assertGrant: (dispatch, phase) => {
      checked = assertCurrent(dispatch.packetDigest, phase === "send");
      try { mkdirSync(directory, { recursive: true, mode: 0o700 }); }
      catch { throw new UnsentDispatchRefusal("desktop-local-proposal-storage-unavailable"); }
    },
    worker: () => ({
      async send(dispatch) {
        if (!checked) throw new Error("desktop-local-proposal-input-unconfirmed");
        return localRepairWorker(directory, checked, runtime, deadline).send(dispatch);
      },
      observe: async dispatch => observeLocalRepair(directory, dispatch),
    }),
  });
  return { state: state.dispatch!.state, receipt: persist() };
}

export interface LocalProposalReceipt {
  operationId: string;
  item: string;
  stage: string;
  planDigest: string;
  revision: number;
  execution: "local-model";
  routing?: DispatchIntent["reason"];
  model: string;
  modelDigest: string;
  packetDigest: string;
  candidateDigest: string;
  interfaceDigests: string[];
  state: "succeeded" | "failed" | "cancelled" | "unknown" | "not-started" | "artifact-unavailable";
  startedAt: string | null;
  endedAt: string | null;
  elapsedMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  proposalDigest: string | null;
  thinking?: boolean;
  limits?: { contextTokens: number; outputTokens: number; timeoutMs: number };
  lessonOmitted?: true;
  lessonDeliveryUnconfirmed?: true;
  failure?: "generation-limit" | "timeout";
}
