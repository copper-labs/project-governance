/** The desktop rehearsal records delivery of an immutable version with current independent evidence. */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import type { LedgerEvent } from "../../harness/src/model/types.ts";
import { checkRunRoot } from "./check-run.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { withCoworkBinding } from "./cowork-binding.ts";
import { desktopCheckCapture, desktopQualifiedCheckCandidates, desktopVerifyStage, DesktopCheckRefusal,
  type QualifiedCheckCandidate } from "./cowork-checks.ts";
import { approvedDesktopPlan, desktopPlanSource } from "./desktop-task-plan.ts";
import { assertDesktopGitConfiguration, DESKTOP_GIT_EXECUTABLE, desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { readSubjectSource, resolveChangeScope } from "./change-subject.ts";
import { activeDesktopRuntime } from "./desktop-runtime.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { WorkflowStore } from "./workflow-store.ts";
import { desktopReleaseTargetEvidence, type ReleaseTargetReuse } from "./desktop-release-targets.ts";
import { digest } from "./core.ts";
import { isNamedRehearsalDestination } from "./implementation-plan.ts";
import { assertManagedCheckout } from "./desktop-managed-checkout.ts";
import { resultPublication, type PublicationRequest } from "./integration-candidate.ts";
import { approveReleaseRehearsal, driveReleaseRehearsal, hasReleaseRehearsalIntent, readReleaseRehearsal, readRetainedReleaseArtifacts,
  releaseRehearsalIntentKey, releaseRehearsalResultKey, RecordingReleaseDestination } from "./release-rehearsal.ts";
import { traceDecision, traceDigest, type TraceEvidence } from "./desktop-trace-governance.ts";

const commit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const operation = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const defaultDestination = "desktop-rehearsal";
export interface DesktopRehearsalRequest {
  taskId: string;
  revision: number;
  session: string;
  operationId: string;
  destination?: string;
  candidateCommit: string;
  expectedEvidence: string;
}

type PreviewRequest = Omit<DesktopRehearsalRequest, "candidateCommit" | "expectedEvidence">;
type ReleaseCandidate = PreviewRequest & { candidateCommit: string };
export interface ReleaseCheckMismatch {
  revision: number;
  planDigest: string;
  runtime: string;
  archiveDigest: string;
  policyDigest: string;
  candidateCommit: string;
  currentCandidate: string;
  checks: QualifiedCheckCandidate[];
}
const releaseCheckMismatchKind = "release-check-candidate-mismatch";

function desktopReleaseGit(workspace: string, args: string[], identity?: Record<string, string>) {
  return execFileSync(DESKTOP_GIT_EXECUTABLE, args, { cwd: workspace, env: { ...desktopGitEnvironment({}), ...identity },
    encoding: "utf8", timeout: 10000, maxBuffer: 16 * 1024 * 1024 }).trim();
}

export function previewDesktopRehearsal(enrollment: DesktopEnrollment, input: PreviewRequest) {
  const workspace = enrollment.context.worktree;
  if (!enrollment.applicationRegistry || !enrollment.context.branch || !operation.test(input.taskId) || !operation.test(input.operationId) ||
      !Number.isSafeInteger(input.revision) || input.revision < 1 || !/^desktop:[a-f0-9-]{36}$/u.test(input.session))
    throw new Error("desktop-release-rehearsal-invalid");
  const binding = { task_id: input.taskId, expected_version: input.revision, session: input.session };
  withEnrolledWorkContext(enrollment.context, enrollment.database, () => withCoworkBinding(workspace, binding, false, ({ store }) => {
    assertManagedCheckout(store, enrollment);
    const task = store.readTask(input.taskId);
    if (task?.status !== "open" || task.version !== input.revision) throw new Error("desktop-release-rehearsal-task-changed");
    desktopPlanSource(workspace, approvedDesktopPlan(store, input.taskId));
  }));
  assertDesktopGitConfiguration(workspace);
  let candidateCommit: string;
  try {
    const head = desktopReleaseGit(workspace, ["rev-parse", "--verify", "HEAD^{commit}"]);
    const clock = desktopReleaseGit(workspace, ["show", "-s", "--format=%ct", head]);
    const tree = desktopReleaseGit(workspace, ["write-tree"]);
    if (!commit.test(head) || !commit.test(tree) || !/^[0-9]{1,14}$/u.test(clock) ||
        desktopReleaseGit(workspace, ["show", "-s", "--format=%T", head]) === tree)
      throw new Error("Stage the verified changes before inspecting a release.");
    const date = `@${clock} +0000`;
    candidateCommit = desktopReleaseGit(workspace, ["-c", "commit.gpgsign=false", "commit-tree", tree, "-p", head, "-m", "Governance release rehearsal"], {
      GIT_AUTHOR_NAME: "Governance Rehearsal", GIT_AUTHOR_EMAIL: "rehearsal@local.invalid", GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: "Governance Rehearsal", GIT_COMMITTER_EMAIL: "rehearsal@local.invalid", GIT_COMMITTER_DATE: date,
    });
  } catch (error) {
    throw new Error("desktop-release-rehearsal-stage-required", { cause: error });
  }
  const request = { ...input, candidateCommit };
  const proof = currentReleaseProof(enrollment, request, true);
  return { operationId: input.operationId, revision: input.revision, candidateCommit,
    planDigest: proof.publication.candidate.proofPlanDigest, evidenceDigest: proof.publication.evidenceDigest,
    ...(input.destination === undefined ? {} : { destination: proof.destination }),
    ...(proof.targets?.reused.length ? { targetReuse: proof.targets.reused } : {}),
    ...(proof.publication.artifacts ? { artifacts: proof.publication.artifacts } : {}) };
}

function currentReleaseProof(enrollment: DesktopEnrollment, request: ReleaseCandidate, inspect = false) {
  const { context, database, projectId, applicationRegistry } = enrollment, workspace = context.worktree;
  const runtime = activeDesktopRuntime(workspace);
  if (!applicationRegistry || !runtime || runtime.registry !== applicationRegistry || !context.branch ||
      Object.keys(request).some(key => !["taskId", "revision", "session", "operationId", "candidateCommit", "expectedEvidence", "destination"].includes(key)) ||
      typeof request.taskId !== "string" || !operation.test(request.taskId) || typeof request.operationId !== "string" ||
      typeof request.candidateCommit !== "string" || typeof request.session !== "string" ||
      !operation.test(request.operationId) || !commit.test(request.candidateCommit) || !Number.isSafeInteger(request.revision) ||
      request.revision < 1 || !/^desktop:[a-f0-9-]{36}$/u.test(request.session))
    throw new Error("desktop-release-rehearsal-invalid");
  const input = { task_id: request.taskId, expected_version: request.revision, session: request.session };
  return withEnrolledWorkContext(context, database, () => withCoworkBinding(workspace, input, false, ({ store }) => {
    assertManagedCheckout(store, enrollment);
    const task = store.readTask(request.taskId), plan = approvedDesktopPlan(store, request.taskId);
    if (task?.version !== request.revision || task.status !== "open") throw new Error("desktop-release-rehearsal-task-changed");
    const source = desktopPlanSource(workspace, plan);
    const batch = source.declaration.batches.find(batch => batch.id === plan.batch);
    if (batch?.release_destinations ? !isNamedRehearsalDestination(request.destination) || !batch.release_destinations.includes(request.destination) :
        request.destination !== undefined) throw new Error("desktop-release-rehearsal-destination-required");
    const checks = batch?.items.filter(item => item.check) ?? [];
    const first = checks[0], stages = [...new Set(checks.map(item => item.check!.stage))];
    if (!first || stages.length < 2 || stages.length > 8 || !stages.includes("feature-review"))
      throw new Error("desktop-release-rehearsal-review-required");

    assertDesktopGitConfiguration(workspace);
    const git = (...args: string[]) => desktopReleaseGit(workspace, args);
    const head = git("rev-parse", "--verify", "HEAD^{commit}"), candidate = request.candidateCommit;
    const assertSealed = () => {
      if (!commit.test(head) || git("rev-parse", "--verify", "HEAD^{commit}") !== head ||
          git("show", "-s", "--format=%H%n%P", candidate) !== `${candidate}\n${head}` ||
          git("ls-files", "-v", "-z").split("\0").some(line => /^[Sa-z] /u.test(line)) ||
          git("ls-files", "--others", "-z", "--"))
        throw new Error("desktop-release-rehearsal-candidate-changed");
      try {
        git("diff", "--quiet", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", "--cached", candidate, "--");
        git("diff", "--quiet", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", "--");
      } catch (error) { throw new Error("desktop-release-rehearsal-candidate-changed", { cause: error }); }
    };
    assertSealed();
    const files = desktopCheckCapture(workspace, input, first.id).candidate;
    const committedChanges = resolveChangeScope(workspace, { baseRef: head, candidateRef: candidate });
    const identities = new Map<string, string>();
    for (const row of committedChanges.records) if (row.previous_path) identities.set(row.previous_path, "absent");
    for (const row of committedChanges.records) {
      if (row.after && row.after.file_type !== "regular") throw new Error("desktop-release-rehearsal-candidate-type");
      identities.set(row.path, row.after ? `sha256:${createHash("sha256").update(readSubjectSource(workspace, row.after)).digest("hex")}` : "absent");
    }
    if (identities.size !== files.length || files.some(row => identities.get(row.path) !== row.expected))
      throw new Error("desktop-release-rehearsal-candidate-out-of-scope");
    const checkRuns = checkRunRoot(join(dirname(database), "evidence"));
    const sealedFiles = digest(files);
    let verdicts: ReturnType<typeof desktopVerifyStage>[];
    try {
      verdicts = stages.map(stage => desktopVerifyStage(workspace, { ...input, stage },
        { requestId: randomUUID(), requestDigest: digest({ ...input, stage, candidate }) }, projectId, checkRuns));
    } catch (error) {
      if (inspect && error instanceof DesktopCheckRefusal &&
          ["desktop-stage-evidence-incomplete", "desktop-stage-evidence-changed"].includes(error.message)) {
        try {
          const historical = desktopQualifiedCheckCandidates(store, workspace, task.taskId, request.revision,
            checks.map(item => item.id), sealedFiles);
          if (historical?.checks.some(entry => entry.candidate !== sealedFiles)) {
            assertSealed();
            const observation: ReleaseCheckMismatch = { revision: request.revision, planDigest: plan.definition_digest,
              runtime: runtime.lockDigest, candidateCommit: candidate, currentCandidate: sealedFiles, ...historical };
            const key = digest({ kind: releaseCheckMismatchKind, task: task.taskId, observation });
            withCoworkBinding(workspace, input, true, ({ store }) => store.atomic(() => {
              if (store.readTask(task.taskId)?.version === request.revision && !store.readEvent(key))
                store.appendEvent(task.taskId, releaseCheckMismatchKind, observation, key);
            }));
          }
        } catch { /* Unavailable diagnostics preserve the original release refusal. */ }
      }
      throw error;
    }
    if (verdicts.some(row => row.planDigest !== plan.definition_digest || row.filesDigest !== sealedFiles || row.candidate !== verdicts[0]!.candidate))
      throw new Error("desktop-release-rehearsal-verification-changed");
    const requirements = [...batch?.release_targets ?? [], ...batch?.release_artifacts ?? []];
    const targets = (() => {
      if (!requirements.length) return null;
      const workflows = new WorkflowStore(database);
      try {
        return desktopReleaseTargetEvidence(enrollment, store, workflows, requirements, {
          task: task.taskId, revision: request.revision, plan: plan.definition_digest, runtime: runtime.lockDigest,
          head, tree: git("show", "-s", "--format=%T", candidate),
        }, batch?.release_reuse_docs);
      } finally { workflows.close(); }
    })();
    assertSealed();
    const review = verdicts.find(row => row.stage === "feature-review")!.event;
    const stageVerifications = verdicts.filter(row => row.stage !== "feature-review").map(row => row.event);
    const stage = digest(stageVerifications);
    const evidenceDigest = digest({ plan, candidate, stage, review, checkedSubject: verdicts[0]!.candidate,
      ...(request.destination === undefined ? {} : { destination: request.destination }),
      ...(targets?.reused.length ? { targetReuse: targets.reused } : {}),
      ...(targets ? { targetReceipts: targets.receipts } : {}) });
    const claims = task.items.filter(item => item.kind === "acceptance" && !item.revoked).map(item => item.body);
    const policyDigest = digest({ archive: runtime.lockDigest, stage, review });
    const publication: PublicationRequest = { candidate: { repository: projectId, targetBranch: context.branch!,
      headSha: head, baseSha: head, candidateSha: candidate, proofPlanDigest: plan.definition_digest, policyDigest },
      claims, evidenceDigest, producerIdentity: "desktop-verified-rehearsal",
      ...(targets?.files.length ? { artifacts: targets.files.map(file => file.artifact) } : {}) };
    return { stage, review, stageVerifications, targets, destination: request.destination ?? defaultDestination,
      publication: resultPublication(publication, publication.candidate, () => true) };
  }));
}

const requestKey = (operationId: string) => digest({ kind: "desktop-release-rehearsal-request", operationId });
const releaseKind = "desktop-release-rehearsal-request";
const releaseProofKey = (taskId: string, publication: Readonly<PublicationRequest>) =>
  digest({ kind: "desktop-release-rehearsal-proof-owner", taskId, publication: digest(publication) });
type Rehearsal = { request: DesktopRehearsalRequest; publication: PublicationRequest; grant: string;
  stageVerifications?: string[]; targetReuse?: ReleaseTargetReuse[] };
const savedDestination = (saved: Rehearsal) => {
  const { destination } = saved.request;
  if (destination !== undefined && !isNamedRehearsalDestination(destination))
    throw new Error("desktop-release-rehearsal-request-conflict");
  return destination ?? defaultDestination;
};

/** Display the original release authority and observation using the publication owner's keys. */
export function desktopRehearsalTrace(store: Store, row: LedgerEvent) {
  const saved = row.detail as Partial<Rehearsal> | null, request = saved?.request;
  const planDigest = traceDigest(saved?.publication?.candidate?.proofPlanDigest);
  if (!request || !operation.test(request.operationId) || row.eventId !== requestKey(request.operationId) ||
      request.taskId !== row.taskId || !Number.isSafeInteger(request.revision) || request.revision < 1 || !planDigest ||
      !saved?.publication || !traceDigest(saved.grant)) return null;
  const destination = `local:${savedDestination(saved as Rehearsal)}`, requestDigest = digest(saved.publication);
  const grant = store.readEvent(saved.grant!), approval = grant?.detail as
    { id: string; operation: string; revision: number; requestDigest: string; destination: string; stage: string; review: string } | undefined;
  if (grant?.kind !== "release-rehearsal-approved" || grant.taskId !== row.taskId || grant.seq >= row.seq ||
      approval?.id !== grant.eventId || approval.operation !== request.operationId || approval.revision !== request.revision ||
      approval.requestDigest !== requestDigest || approval.destination !== destination ||
      !traceDigest(approval.stage) || !traceDigest(approval.review)) return null;
  const sources = saved.stageVerifications, exact = Array.isArray(sources) && sources.length <= 128 &&
    sources.every(traceDigest) && digest(sources) === approval.stage;
  const evidence: TraceEvidence[] = [...new Set([...(exact ? sources : [approval.stage]), approval.review])]
    .map(id => ({ kind: "decision", id }));
  const decisions = [traceDecision(grant, "release-approved", { evidence })];
  const result = readReleaseRehearsal(store, row.taskId, requestDigest, destination);
  const intent = store.readEvent(releaseRehearsalIntentKey(requestDigest, destination));
  const terminal = result.state === "published" || result.state === "rejected";
  const outcome = terminal ? store.readEvent(releaseRehearsalResultKey(requestDigest, destination)) : intent;
  if (result.state !== "approved" && (!intent || intent.seq <= row.seq || !outcome ||
      (intent.detail as { grant?: string } | null)?.grant !== grant.eventId || (terminal && outcome.seq <= intent.seq)))
    return { planDigest, revision: request.revision, decisions, partial: true };
  if (result.state === "published" && !traceDigest(result.receipt))
    return { planDigest, revision: request.revision, decisions, partial: true };
  if (result.state !== "approved" && outcome) {
    const linkedEvidence: TraceEvidence[] = [{ kind: "decision", id: grant.eventId }];
    if (traceDigest(result.receipt)) linkedEvidence.push({ kind: "delivery", id: result.receipt! });
    decisions.push(traceDecision(outcome, result.state === "unknown" ? "release-awaiting-readback" :
      result.state === "published" ? "release-published" : "release-rejected", { evidence: linkedEvidence }));
  }
  return { planDigest, revision: request.revision, decisions, partial: sources !== undefined && !exact };
}

/** Called by the operator's trusted host after the exact local rehearsal is approved. */
export function approveDesktopRehearsal(enrollment: DesktopEnrollment, request: DesktopRehearsalRequest) {
  if (typeof request.expectedEvidence !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(request.expectedEvidence))
    throw new Error("desktop-release-rehearsal-evidence-required");
  const store = new Store(enrollment.database);
  try {
    const key = requestKey(request.operationId);
    const replay = () => {
      const row = store.readEvent(key);
      if (!row) return null;
      const saved = row.detail as Rehearsal;
      if (row.taskId !== request.taskId || row.kind !== "desktop-release-rehearsal-request" ||
          digest(saved.request) !== digest(request)) throw new Error("desktop-release-rehearsal-request-conflict");
      return saved;
    };
    const previous = replay();
    if (previous) return previous;
    const proof = currentReleaseProof(enrollment, request);
    if (request.expectedEvidence !== proof.publication.evidenceDigest)
      throw new Error("desktop-release-rehearsal-verification-changed");
    return store.atomic(() => {
      const original = replay();
      if (original) return original;
      const effect = releaseProofKey(request.taskId, proof.publication);
      if (store.readEvent(effect)) throw new Error("desktop-release-rehearsal-evidence-already-approved");
      const preceding = store.latestEvents(request.taskId, [releaseKind], 1)[0];
      if (preceding) {
        const saved = preceding.detail as Rehearsal;
        if (readReleaseRehearsal(store, request.taskId, digest(saved.publication), `local:${savedDestination(saved)}`).state === "unknown")
          throw new Error("desktop-release-rehearsal-unresolved");
      }
      const grant = approveReleaseRehearsal(store, { taskId: request.taskId, revision: request.revision, operation: request.operationId,
        stage: proof.stage, review: proof.review, destination: `local:${proof.destination}`, requestDigest: digest(proof.publication) },
      () => proof.targets?.stillCurrent(store) ?? true);
      const saved = { request, publication: proof.publication, grant: grant.id, stageVerifications: proof.stageVerifications,
        ...(proof.targets?.reused.length ? { targetReuse: proof.targets.reused } : {}) };
      store.appendEvent(request.taskId, releaseKind, saved, key);
      store.appendEvent(request.taskId, "desktop-release-rehearsal-proof-owner", { operationId: request.operationId }, effect);
      return saved;
    });
  } finally { store.close(); }
}

export function readDesktopRehearsal(enrollment: DesktopEnrollment, taskId: string, operationId?: string) {
  if (!operation.test(taskId) || (operationId !== undefined && !operation.test(operationId))) throw new Error("desktop-release-rehearsal-invalid");
  const store = new Store(enrollment.database, { readOnly: true });
  try {
    const row = operationId === undefined ? store.latestEvents(taskId, [releaseKind], 1)[0] : store.readEvent(requestKey(operationId));
    if (!row) return null;
    const saved = row.detail as Rehearsal;
    if (row.kind !== releaseKind || row.taskId !== taskId || saved.request.taskId !== taskId || row.eventId !== requestKey(saved.request.operationId))
      throw new Error("desktop-release-rehearsal-request-conflict");
    const destination = savedDestination(saved);
    const outcome = readReleaseRehearsal(store, taskId, digest(saved.publication), `local:${destination}`);
    const artifacts = saved.publication.artifacts;
    const directory = join(dirname(enrollment.database), "release-rehearsals");
    return {
      operationId: saved.request.operationId, revision: saved.request.revision, candidateCommit: saved.request.candidateCommit,
      planDigest: saved.publication.candidate.proofPlanDigest, evidenceDigest: saved.publication.evidenceDigest,
      ...(saved.request.destination === undefined ? {} : { destination }),
      ...(saved.targetReuse?.length ? { targetReuse: saved.targetReuse } : {}),
      ...outcome, ...(artifacts ? { artifacts, ...(outcome.state === "published" ?
        { artifactsAvailable: readRetainedReleaseArtifacts(directory, destination, saved.publication) } : {}) } : {}),
    };
  } finally { store.close(); }
}

/** Initial delivery needs current evidence. Reconciliation can only observe its original operation. */
export async function runDesktopRehearsal(enrollment: DesktopEnrollment, taskId: string, operationId: string, observeOnly = false) {
  if (!operation.test(operationId)) throw new Error("desktop-release-rehearsal-invalid");
  const store = new Store(enrollment.database);
  try {
    const row = store.readEvent(requestKey(operationId)), saved = row?.detail as Rehearsal | undefined;
    if (row?.kind !== "desktop-release-rehearsal-request" || row.taskId !== taskId || !saved)
      throw new Error("desktop-release-rehearsal-grant-required");
    const directory = join(dirname(enrollment.database), "release-rehearsals");
    mkdirSync(directory, { mode: 0o700, recursive: true });
    const parent = openSync(dirname(directory), "r");
    try { fsyncSync(parent); } finally { closeSync(parent); }
    let proof: ReturnType<typeof currentReleaseProof> | undefined;
    const destination = new RecordingReleaseDestination(directory, savedDestination(saved),
      artifact => proof?.targets?.files.find(file => digest(file.artifact) === digest(artifact))?.path);
    if (!observeOnly && !hasReleaseRehearsalIntent(store, digest(saved.publication), destination.id)) {
      try { proof = currentReleaseProof(enrollment, saved.request); }
      catch { /* The release owner returns a stable refusal before starting a new effect. */ }
    }
    return await driveReleaseRehearsal(store, { grant: saved.grant, request: saved.publication }, destination,
      approval => {
        if (store.latestEvents(taskId, [releaseKind], 1)[0]?.eventId !== row.eventId) return false;
        return !!proof && proof.stage === approval.stage && proof.review === approval.review &&
          digest(proof.publication) === approval.requestDigest && (proof.targets?.stillCurrent(store) ?? true);
      }, observeOnly);
  } finally { store.close(); }
}
