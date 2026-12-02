import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { prepareCommand, dispatchPreparedChecks } from "./cli.ts";
import { withCoworkBinding, type CoworkBinding } from "./cowork-binding.ts";
import { checkRunRoot } from "./check-run.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { inspectCheckRun } from "./check-status.ts";
import { checkSummary } from "./check-summary.ts";
import { checkOutput } from "./check-output.ts";
import { approvedDesktopPlan, assertionCheckDefinition, desktopPlanSource, desktopTaskPlanStatus, DesktopPlanRefusal } from "./desktop-task-plan.ts";
import type { Packs } from "./pack-configuration.ts";
import { canonical, digest } from "./core.ts";
import type { PlanItem } from "./implementation-plan.ts";
import { qualifyPlanCheck, qualifyPlanDefect } from "./plan-proof.ts";
import { coworkFileIdentity } from "./cowork-files.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { withinScope } from "../../harness/src/ops/authority.ts";
import { activeDesktopRuntime, desktopRuntimeCheckSandbox } from "./desktop-runtime.ts";
import { desktopCheckPolicyDigest } from "./desktop-check-sandbox.ts";
import { runtimeExecutionIdentity } from "./runtime-execution-identity.ts";
import type { DesktopCheckReservation, DesktopVerificationBinding } from "./check-worker.ts";
import { resolveChangeScope, worktreeBytes } from "./change-subject.ts";
import { parseSpecificationDeclaration, specificationDefinitionDigest } from "./specification-contract.ts";
import { requestCheckCancellation } from "./check-cancellation.ts";
import { enqueueDesktopCheck, enqueueDesktopVerifiedStage } from "./desktop-graph-outbox.ts";
import { desktopQueuedCheckWasWithdrawn, recordDesktopCheckNotStarted } from "./desktop-check-claim.ts";
import { recordDesktopRepairAdvice } from "./desktop-repair-advice.ts";
import { retainDesktopLessonCheck } from "./desktop-lesson-usage.ts";
import { acceptedFeatureReview } from "./desktop-feature-review-evidence.ts";
import { desktopStagedCandidate } from "./desktop-staged-candidate.ts";

export class DesktopCheckRefusal extends Error {}

type CheckCandidate = CoworkBinding & { candidate: Array<{ path: string; expected: string }> };
export type QualifiedCheckCandidate = { item: string; runId: string; candidate: string };

function approvedCheck(store: Store, workspace: string, taskId: string, verificationItem: string) {
  let reference, plan;
  try {
    reference = approvedDesktopPlan(store, taskId);
    plan = desktopPlanSource(workspace, reference);
  }
  catch (error) {
    if (error instanceof DesktopPlanRefusal) throw new DesktopCheckRefusal(error.message);
    throw error;
  }
  const planDigest = reference.definition_digest;
  const batch = plan.declaration.batches.find(entry => entry.id === reference.batch);
  const item = batch?.items.find(entry => entry.id === verificationItem);
  if (!item?.check) throw new DesktopCheckRefusal("desktop-plan-check-unavailable");
  const check = item.check, approval = store.latestEvent(taskId, "plan-approved")?.detail as
    { assertionChecks?: Record<string, string> } | undefined;
  const assertDefinition = (packs?: Packs) => {
    if (!check.assertion_inputs) return;
    try {
      if (assertionCheckDefinition(workspace, check, packs) === approval?.assertionChecks?.[item.id]) return;
    } catch (error) {
      if (!(error instanceof DesktopPlanRefusal)) throw error;
    }
    throw new DesktopCheckRefusal("desktop-plan-check-definition-changed");
  };
  assertDefinition();
  const selection = ["--stage", item.check.stage, ...item.check.packs.flatMap(id => ["--pack", id]),
    "--implementation-plan", reference.path, "--batch", reference.batch];
  const sandbox = desktopRuntimeCheckSandbox(), { archiveDigest } = runtimeExecutionIdentity();
  if (!sandbox || !archiveDigest) throw new DesktopCheckRefusal("desktop-check-proof-unqualified");
  const verification: DesktopVerificationBinding = { item: item.id, planDigest, policyDigest: desktopCheckPolicyDigest(sandbox), archiveDigest,
    ...(item.check.lesson_witness ? { lessonWitness: true } : {}) };
  return { reference, plan, item, selection, verification, assertDefinition };
}

function inScopeChanges(store: Store, workspace: string, taskId: string) {
  const scope = store.readTask(taskId)?.items.filter(item => item.kind === "scope" && !item.revoked).map(item => item.body) ?? [];
  const all = resolveChangeScope(workspace, { baseRef: "HEAD" });
  const changed = all.records.flatMap(record => record.previous_path ? [record.previous_path, record.path] : [record.path]);
  return [...new Set(changed.filter(path => withinScope(path, scope, workspace)))].sort();
}

function assertCompleteCandidate(store: Store, workspace: string, input: CheckCandidate) {
  const paths = new Set(input.candidate.map(item => item.path));
  if (inScopeChanges(store, workspace, input.task_id).some(path => !paths.has(path)))
    throw new DesktopCheckRefusal("desktop-check-candidate-incomplete");
}

/** Take the operator's fresh view of changed inputs. Dispatch still checks every identity again. */
export function desktopCheckCapture(workspace: string, input: CoworkBinding, verificationItem: string) {
  return withCoworkBinding(workspace, input, false, ({ store, taskVersion }) => {
    const task = store.readTask(input.task_id);
    if (taskVersion !== input.expected_version || task?.version !== taskVersion || task.status !== "open")
      throw new DesktopCheckRefusal("desktop-task-revision-changed");
    approvedCheck(store, workspace, input.task_id, verificationItem);
    const paths = inScopeChanges(store, workspace, input.task_id);
    if (!paths.length || paths.length > 64) throw new DesktopCheckRefusal("desktop-check-candidate-unavailable");
    try { return { candidate: paths.map(path => ({ path, expected: coworkFileIdentity(workspace, path) })) }; }
    catch { throw new DesktopCheckRefusal("desktop-check-candidate-unavailable"); }
  });
}

function prepareCandidate(workspace: string, input: CheckCandidate, selection: string[], dispatch: boolean, verificationItem?: string) {
  return prepareCommand([...selection, "--mode", "impacted", "--base-ref", "HEAD", ...(dispatch ? ["--detach"] : []),
    "--decision-task", input.task_id, "--decision-revision", String(input.expected_version),
    ...input.candidate.flatMap(item => ["--changed-path", item.path])], workspace,
    fileURLToPath(new URL("../assets/packs/", import.meta.url)), dispatch ? "check" : "plan",
    { session: input.session, candidate: input.candidate, ...(verificationItem === undefined ? {} : { verificationItem }) });
}

export function coworkCheckStart(workspace: string, input: CheckCandidate, verificationItem?: string, reservation?: DesktopCheckReservation) {
  return withCoworkBinding(workspace, input, true, ({ store, assertPaths }) => {
    assertPaths(input.candidate.map(item => item.path));
    const approved = verificationItem ? approvedCheck(store, workspace, input.task_id, verificationItem) : null;
    if (approved) assertCompleteCandidate(store, workspace, input);
    let prepared;
    try { prepared = prepareCandidate(workspace, input, approved?.selection ?? ["--stage", "pre-commit"], true, approved?.item.id); }
    catch (error) {
      if (!approved) throw error;
      const changed = error instanceof Error && /^cowork-check-(candidate|capture)-conflict$/u.test(error.message);
      throw new DesktopCheckRefusal(changed ? "desktop-check-candidate-changed" : "desktop-plan-check-unavailable");
    }
    if (approved && prepared.progress?.digest !== approved.plan.digest)
      throw new DesktopCheckRefusal("desktop-plan-revision-changed");
    approved?.assertDefinition(prepared.registry);
    if (approved && reservation) store.appendEvent(input.task_id, "check-submitted", { runId: reservation.id,
      revision: input.expected_version, stage: approved.item.check?.stage, verification: approved.verification });
    const run = dispatchPreparedChecks(prepared, "desktop-check", approved?.verification, reservation);
    return { status: "submitted", ...run };
  });
}

function proveDesktopCheck(workspace: string, input: CheckCandidate & { run_id: string },
    approved: ReturnType<typeof approvedCheck>, held: DisposableStack, defect = false, runsRoot = checkRunRoot(), retainedTaskRevision?: string) {
  const { item, plan, selection, verification } = approved;
  let proof, comparisonDigest: string;
  try {
    const prepared = prepareCandidate(workspace, input, selection, false, item.id);
    if (prepared.progress?.digest !== plan.digest) throw new DesktopCheckRefusal("desktop-plan-revision-changed");
    approved.assertDefinition(prepared.registry);
    const run = join(runsRoot, input.run_id);
    const dispatch = JSON.parse(narrativeFile(run, "dispatch.json"));
    const result = JSON.parse(narrativeFile(run, "result.json"));
    if (digest(dispatch.desktopVerification) !== digest(verification) ||
        result.check_policy_digest !== verification.policyDigest || result.archiveDigest !== verification.archiveDigest)
      throw new Error("Approved check identity changed");
    comparisonDigest = digest({ base: prepared.scope.base_ref, unborn: prepared.scope.unborn ?? false,
      packs: digest(JSON.parse(JSON.stringify(prepared.registry))), verification, node: process.version, platform: process.platform, architecture: process.arch });
    proof = (defect ? qualifyPlanDefect : qualifyPlanCheck)({ plan, item, subject: prepared.subject, scope: prepared.scope, packs: prepared.registry,
      runId: input.run_id, session: input.session, runsRoot, ...(retainedTaskRevision ? { retainedTaskRevision } : {}) }, held);
  } catch (error) {
    if (error instanceof DesktopCheckRefusal) throw error;
    throw new DesktopCheckRefusal("desktop-check-proof-unqualified", { cause: error });
  }
  if (proof.task_id !== input.task_id || proof.task_revision !== (retainedTaskRevision ?? String(input.expected_version)))
    throw new DesktopCheckRefusal("desktop-check-proof-unqualified");
  return { proof, comparisonDigest };
}

type CheckProof = ReturnType<typeof proveDesktopCheck>["proof"];
const sortedCandidate = (candidate: CheckCandidate["candidate"]) => [...candidate]
  .sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
export interface QualifiedCheck { comparisonDigest?: string; verification: DesktopVerificationBinding; candidate: CheckCandidate["candidate"]; proof: CheckProof }

/** An earlier verified defect can inform routing after an unrelated edit. The original run keeps its revision. */
export function revalidateDesktopRepairHistory(store: Store, workspace: string, input: CheckCandidate,
    observed: QualifiedCheck, file: string, earlier: readonly string[], runsRoot: string) {
  const fail = () => new DesktopCheckRefusal("desktop-repair-handoff-evidence-changed");
  const originalRevision = Number(observed.proof.task_revision);
  const prior = store.readTask(input.task_id, originalRevision), current = store.readTask(input.task_id);
  const approved = approvedCheck(store, workspace, input.task_id, observed.verification.item);
  if (!prior || !current || current.version !== input.expected_version || prior.version >= current.version ||
      prior.status !== "open" || current.status !== "open" || prior.session !== input.session || current.session !== input.session ||
      prior.worktree !== workspace || current.worktree !== workspace || prior.outcome !== current.outcome ||
      !prior.items.some(row => row.kind === "plan-reference" && row.provenance === "operator" &&
        !row.revoked && row.body === canonical(approved.reference)) ||
      !observed.proof.subject_digest || !observed.comparisonDigest ||
      digest(observed.verification) !== digest(approved.verification) || digest(input.candidate) !== digest(observed.candidate))
    throw fail();

  // A finding is owned by a named check. Its scope is the declared criteria of its prerequisite plan items.
  const batch = approved.plan.declaration.batches.find(row => row.id === approved.reference.batch);
  const references = batch?.items.filter(row => approved.item.requires.includes(row.id)).flatMap(row => row.criteria ?? []) ?? [];
  if (!references.length) throw fail();
  const claims = new Set<string>();
  for (const path of new Set(references.map(row => row.path))) {
    const source = worktreeBytes(workspace, path), specification = approved.plan.declaration.specifications.find(row => row.path === path);
    if (source.type !== "regular" || specificationDefinitionDigest(source.bytes) !== specification?.digest) throw fail();
    const declaration = parseSpecificationDeclaration(source.bytes);
    for (const ref of references.filter(row => row.path === path)) {
      const criterion = declaration?.criteria.find(row => row.id === ref.id);
      if (!criterion) throw fail();
      claims.add(criterion.claim);
    }
  }
  const authority = (task: typeof prior) => task.items.filter(row => !row.revoked && row.kind !== "plan-reference" &&
    (row.kind !== "acceptance" || row.provenance !== "operator" || claims.has(row.body)));
  const authorized = authority(current);
  if ([...claims].some(claim => !authorized.some(row => row.kind === "acceptance" && row.provenance === "operator" && row.body === claim)) ||
      digest(authorized) !== digest(authority(prior))) throw fail();

  // A later verdict on these same bytes supersedes the retained routing suggestion.
  const newer = store.latestEvents(input.task_id, ["check-defect", "check-qualified"], 1, {
    "$.verification.item": approved.verification.item, "$.verification.planDigest": approved.verification.planDigest,
    "$.proof.subject_digest": observed.proof.subject_digest, "$.proof.declaration_digest": observed.proof.declaration_digest,
    "$.comparisonDigest": observed.comparisonDigest,
  })[0]?.detail as QualifiedCheck | undefined;
  if (Number(newer?.proof.task_revision) > originalRevision) throw fail();
  assertCompleteCandidate(store, workspace, input);
  using held = new DisposableStack();
  const verified = proveDesktopCheck(workspace, { ...input, run_id: observed.proof.run_id }, approved, held, true, runsRoot, String(originalRevision));
  if (digest(verified.proof) !== digest(observed.proof) || verified.comparisonDigest !== observed.comparisonDigest) throw fail();
  const unchangedInputs = (check: QualifiedCheck) => {
    if (!/^[a-f0-9-]{36}$/u.test(check.proof.run_id)) throw fail();
    const result = JSON.parse(narrativeFile(join(runsRoot, check.proof.run_id), "result.json"));
    if (digest(result) !== check.proof.result_digest || !Array.isArray(result.results)) throw fail();
    let candidateObserved = false;
    const inputs = check.proof.packs.map(pack => {
      const row = result.results.find((entry: { pack_id: string }) => entry.pack_id === pack);
      if (!Array.isArray(row?.commands) || !row.commands.length) throw fail();
      return row.commands.map((command: { input_manifest?: { files?: Array<{ path: string; sha256: string }> } }) => {
        const files = command.input_manifest?.files;
        if (!Array.isArray(files) || !files.length) throw fail();
        candidateObserved ||= files.some(entry => entry.path === file);
        return files.filter(entry => entry.path !== file).map(entry => [entry.path, entry.sha256.replace(/^sha256:/u, "")])
          .sort(([left], [right]) => left!.localeCompare(right!));
      });
    });
    if (!candidateObserved) throw fail();
    return digest(inputs);
  };
  const inputs = unchangedInputs(observed);
  for (const id of new Set(earlier)) {
    const event = store.readEvent(id), check = event?.detail as QualifiedCheck | undefined;
    if (event?.taskId !== input.task_id || !["check-defect", "check-qualified"].includes(event.kind) ||
        !check || check.proof.task_revision !== observed.proof.task_revision ||
        check.proof.stage !== observed.proof.stage || check.proof.declaration_digest !== observed.proof.declaration_digest ||
        check.comparisonDigest !== observed.comparisonDigest || digest(check.verification) !== digest(observed.verification) ||
        unchangedInputs(check) !== inputs) throw fail();
  }
}

export function comparableDesktopCheck(verification: DesktopVerificationBinding, proof: CheckProof, comparisonDigest?: string) {
  if (!proof.subject_digest || !proof.declaration_digest || !proof.task_revision || !comparisonDigest) return null;
  return { "$.verification.item": verification.item, "$.verification.planDigest": verification.planDigest,
    "$.proof.subject_digest": proof.subject_digest, "$.proof.task_revision": proof.task_revision,
    "$.proof.declaration_digest": proof.declaration_digest, "$.comparisonDigest": comparisonDigest };
}

/** Establish one passing proof or actionable defect from original native receipts for the current candidate. */
export function desktopCheckQualify(workspace: string, input: CheckCandidate & { run_id: string }, verificationItem: string,
    request: { requestId: string; requestDigest: string }, projectId: string, defect = false) {
  const recordKind = defect ? "check-defect" : "check-qualified";
  const requestKind = defect ? "check-defect-request" : "check-qualification-request";
  const replayKey = digest({ kind: defect ? "desktop-check-defect" : "desktop-check-qualify", requestId: request.requestId });
  type Result = { proof: ReturnType<typeof qualifyPlanCheck>; eventId: string; candidate: CheckCandidate["candidate"] };
  const replay = (store: Store): Result | null => {
    const entry = store.readEvent(replayKey);
    if (!entry) return null;
    const detail = entry.detail as { requestDigest: string; result: Result };
    if (entry.taskId !== input.task_id || entry.kind !== requestKind || detail.requestDigest !== request.requestDigest)
      throw new DesktopCheckRefusal("desktop-request-id-conflict");
    return detail.result;
  };
  const original = withCoworkBinding(workspace, input, false, ({ store }) => replay(store));
  if (original) return original;
  return withCoworkBinding(workspace, input, true, ({ store, assertPaths }) => {
    assertPaths(input.candidate.map(item => item.path));
    const approved = approvedCheck(store, workspace, input.task_id, verificationItem);
    const { reference, verification } = approved;
    assertCompleteCandidate(store, workspace, input);
    using held = new DisposableStack();
    const { proof, comparisonDigest } = proveDesktopCheck(workspace, input, approved, held, defect);
    const candidate = sortedCandidate(input.candidate);
    return store.atomic(() => {
      const original = replay(store);
      if (original) return original;
      const current = store.readTask(input.task_id);
      if (current?.status !== "open" || current.version !== input.expected_version)
        throw new DesktopCheckRefusal("desktop-task-revision-changed");
      const eventId = digest({ kind: recordKind, task: input.task_id, revision: input.expected_version,
        verification, candidate, proof });
      if (!store.readEvent(eventId)) {
        store.appendEvent(input.task_id, recordKind, { verification, candidate, candidateDigest: digest(candidate), proof, comparisonDigest }, eventId);
        enqueueDesktopCheck(store, projectId, eventId, reference, verification, proof);
        retainDesktopLessonCheck(store, projectId, input.task_id, eventId);
        if (defect && "findings" in proof && Array.isArray(proof.findings)) {
          const batch = approved.plan.declaration.batches.find(entry => entry.id === reference.batch);
          const workers = batch?.items.flatMap(entry => entry.worker && approved.item.requires.includes(entry.id)
            ? [{ id: entry.id, candidate: entry.worker.candidate }] : []) ?? [];
          recordDesktopRepairAdvice(store, input.task_id, eventId, { verification, candidate,
            proof: { ...proof, findings: proof.findings }, comparisonDigest }, workers);
        }
      }
      const result = { proof, eventId, candidate };
      store.appendEvent(input.task_id, requestKind, { requestDigest: request.requestDigest, result }, replayKey);
      return result;
    });
  });
}

function selectRecordedCheck(store: Store, taskId: string, verification: DesktopVerificationBinding, revision: number,
    candidate: string, kind: "check-qualified" | "check-defect") {
  const matching = {
    "$.verification.item": verification.item, "$.verification.planDigest": verification.planDigest,
    "$.verification.policyDigest": verification.policyDigest, "$.verification.archiveDigest": verification.archiveDigest,
    "$.proof.task_revision": String(revision),
  };
  const [exact] = store.latestEvents(taskId, [kind], 1, { ...matching, "$.candidateDigest": candidate });
  if (exact) return { exact, latest: exact };
  const history = store.latestEvents(taskId, [kind], 64, matching);
  // Older evidence predates the search field. The same live proof checks still apply.
  return { exact: history.find(entry => {
    const row = entry.detail as QualifiedCheck;
    return Array.isArray(row.candidate) && digest(sortedCandidate(row.candidate)) === candidate;
  }), latest: history[0] };
}

/** Describe passing receipts for a release refusal. The release gate still revalidates the native evidence. */
export function desktopQualifiedCheckCandidates(store: Store, workspace: string, taskId: string, revision: number,
    items: readonly string[], candidate: string) {
  if (!items.length || items.length > 32) return;
  const checks: QualifiedCheckCandidate[] = [];
  let scope: Pick<DesktopVerificationBinding, "archiveDigest" | "policyDigest"> | undefined;
  for (const item of items) {
    const { verification } = approvedCheck(store, workspace, taskId, item);
    const { archiveDigest, policyDigest } = verification;
    scope ??= { archiveDigest, policyDigest };
    if (scope.archiveDigest !== archiveDigest || scope.policyDigest !== policyDigest) return;
    const { exact, latest } = selectRecordedCheck(store, taskId, verification, revision, candidate, "check-qualified");
    const row = (exact ?? latest)?.detail as QualifiedCheck | undefined;
    if (!row || !Array.isArray(row.candidate) || !/^[a-f0-9-]{36}$/u.test(row.proof?.run_id) ||
        selectRecordedCheck(store, taskId, verification, revision, candidate, "check-defect").exact) return;
    checks.push({ item, runId: row.proof.run_id, candidate: digest(sortedCandidate(row.candidate)) });
  }
  if (scope) return { ...scope, checks };
}

/** Retrieve the already qualified receipts when the caller leaves both stage inputs implicit. */
function stageEvidence(store: Store, workspace: string,
  input: CoworkBinding & { stage: string; candidate?: CheckCandidate["candidate"]; evidence?: string[] }) {
  let { candidate: files, evidence } = input;
  if (!files || !evidence) {
    if (files || evidence) throw new DesktopCheckRefusal("desktop-stage-evidence-incomplete");
    const status = desktopTaskPlanStatus(store, input.task_id, workspace);
    if (status.state !== "current") throw new DesktopCheckRefusal("desktop-stage-evidence-incomplete");
    const checks = status.checks.filter(check => check.stage === input.stage);
    if (!checks.length || checks.length > 32) throw new DesktopCheckRefusal("desktop-stage-evidence-incomplete");
    files = desktopCheckCapture(workspace, input, checks[0]!.item).candidate;
    const captured = digest(sortedCandidate(files));
    evidence = checks.map(check => {
      const { verification } = approvedCheck(store, workspace, input.task_id, check.item);
      const { exact: accepted } = selectRecordedCheck(store, input.task_id, verification, input.expected_version!, captured, "check-qualified");
      if (!accepted) throw new DesktopCheckRefusal("desktop-stage-evidence-incomplete");
      return accepted.eventId;
    });
  }
  return { files, evidence };
}

/** Preserve the requirement that the same assertion failed against an earlier candidate. */
function requireReproducedRegressions(store: Store, taskId: string,
  required: PlanItem[],
  comparableChecks: Record<string, string>[], qualifiedSequence: (item: string) => number) {
  for (const [index, item] of required.entries()) {
    const regression = item.check?.regression;
    if (!regression) continue;
    const { ["$.proof.subject_digest"]: passingSubject, ...matching } = comparableChecks[index]!;
    const finding = digest({ pack: regression.pack, rule: regression.rule });
    const beforePass = qualifiedSequence(item.id) - 1;
    const reproduced = store.latestEvents(taskId, ["check-defect"], 64, matching, beforePass).some(event => {
      const { proof } = event.detail as QualifiedCheck;
      return proof.subject_digest !== passingSubject && "findings" in proof &&
        Array.isArray(proof.findings) && proof.findings.includes(finding);
    });
    if (!reproduced) throw new DesktopCheckRefusal("desktop-stage-regression-proof-required");
  }
}

/** Reuse the original native check results when every declared stage obligation covers the same current candidate. */
export function desktopVerifyStage(workspace: string,
    input: CoworkBinding & { stage: string; candidate?: CheckCandidate["candidate"]; evidence?: string[] },
    request: { requestId: string; requestDigest: string }, projectId: string, runsRoot?: string) {
  const replayKey = digest({ kind: "desktop-verify-stage", requestId: request.requestId });
  type Result = { stage: string; candidate: string; planDigest: string; filesDigest?: string;
    obligations: { item: string; event: string; runId: string }[]; event: string; featureReview?: string };
  const replay = (store: Store): Result | null => {
    const entry = store.readEvent(replayKey);
    if (!entry) return null;
    const detail = entry.detail as { requestDigest: string; result: Result };
    if (entry.taskId !== input.task_id || entry.kind !== "verify-stage-request" || detail.requestDigest !== request.requestDigest)
      throw new DesktopCheckRefusal("desktop-request-id-conflict");
    return detail.result;
  };
  const historical = withCoworkBinding(workspace, input, false, ({ store }) => replay(store));
  if (historical) return historical;
  return withCoworkBinding(workspace, input, true, ({ store, assertPaths }) => {
    const { files, evidence } = stageEvidence(store, workspace, input);
    const checkCandidate = { ...input, candidate: files };
    assertPaths(files.map(row => row.path));
    assertCompleteCandidate(store, workspace, checkCandidate);
    const entries = evidence.map(event => store.readEvent(event));
    if (!entries.length || entries.some(entry => entry?.kind !== "check-qualified" || entry.taskId !== input.task_id))
      throw new DesktopCheckRefusal("desktop-stage-evidence-incomplete");
    const approvedEvidence = entries.map(entry => ({ event: entry!.eventId, sequence: entry!.seq, ...(entry!.detail as QualifiedCheck) }));
    const first = approvedCheck(store, workspace, input.task_id, approvedEvidence[0]!.verification.item);
    const batch = first.plan.declaration.batches.find(batch => batch.id === first.reference.batch);
    const required = batch?.items.filter(item => item.check?.stage === input.stage) ?? [];
    const supplied = new Map(approvedEvidence.map(row => [row.verification.item, row]));
    if (!required.length || required.length !== approvedEvidence.length || supplied.size !== required.length ||
        required.some(item => !supplied.has(item.id))) throw new DesktopCheckRefusal("desktop-stage-evidence-incomplete");
    const candidate = digest(sortedCandidate(files));
    let subject: string | null = null;
    const comparableChecks: Record<string, string>[] = [];
    using held = new DisposableStack();
    const obligations = required.map(item => {
      const original = supplied.get(item.id)!;
      const approved = approvedCheck(store, workspace, input.task_id, item.id);
      const { proof, comparisonDigest } = proveDesktopCheck(workspace, { ...checkCandidate, run_id: original.proof.run_id }, approved, held,
        false, runsRoot);
      const comparable = comparableDesktopCheck(approved.verification, proof, comparisonDigest);
      if (!comparable || !proof.subject_digest || digest(sortedCandidate(original.candidate)) !== candidate || digest(original.proof) !== digest(proof) ||
          digest(original.verification) !== digest(approved.verification) || (subject && subject !== proof.subject_digest))
        throw new DesktopCheckRefusal("desktop-stage-evidence-changed");
      subject = proof.subject_digest;
      comparableChecks.push(comparable);
      return { item: item.id, event: original.event, runId: proof.run_id };
    });
    const runtime = activeDesktopRuntime(workspace);
    const independent = batch?.independent_review && input.stage === "feature-review";
    const reviewSubject = independent && runtime ? { ...desktopStagedCandidate(workspace), project: projectId,
      plan: first.verification.planDigest, runtime: runtime.lockDigest, revision: String(input.expected_version), files: candidate } : null;
    if (reviewSubject && digest(sortedCandidate(desktopCheckCapture(workspace, input, required[0]!.id).candidate)) !== candidate)
      throw new DesktopCheckRefusal("desktop-stage-evidence-changed");
    return store.atomic(() => {
      const prior = replay(store);
      if (prior) return prior;
      const current = store.readTask(input.task_id);
      if (current?.status !== "open" || current.version !== input.expected_version)
        throw new DesktopCheckRefusal("desktop-task-revision-changed");
      if (comparableChecks.some(selection => store.latestEvents(input.task_id, ["check-defect"], 1, selection).length > 0))
        throw new DesktopCheckRefusal("desktop-stage-evidence-contradictory");
      requireReproducedRegressions(store, input.task_id, required, comparableChecks, item => supplied.get(item)!.sequence);
      let featureReview: string | undefined;
      if (independent) {
        if (!reviewSubject) throw new DesktopCheckRefusal("desktop-feature-review-required");
        try { featureReview = acceptedFeatureReview(store, input.task_id, reviewSubject); }
        catch (error) { throw new DesktopCheckRefusal((error as Error).message, { cause: error }); }
      }
      const verified = { stage: input.stage, candidate: subject!, planDigest: first.verification.planDigest, obligations,
        ...(featureReview ? { featureReview } : {}) };
      const event = digest({ kind: "stage-checks-verified", taskId: input.task_id, revision: current.version, verified });
      if (!store.readEvent(event)) {
        store.appendEvent(input.task_id, "stage-checks-verified", { revision: current.version, ...verified }, event);
        enqueueDesktopVerifiedStage(store, projectId, event, {
          task: input.task_id, revision: current.version, planDigest: verified.planDigest, candidate: verified.candidate,
          checks: obligations.map(row => ({ run: row.runId, revision: supplied.get(row.item)!.proof.result_digest })),
        });
      }
      const result = { ...verified, event, filesDigest: candidate };
      store.appendEvent(input.task_id, "verify-stage-request", { requestDigest: request.requestDigest, result }, replayKey);
      return result;
    });
  });
}

export async function coworkCheckObserve(workspace: string, input: CoworkBinding & { run_id: string }, operation: string) {
  if (!/^[a-f0-9-]{36}$/u.test(input.run_id)) throw new Error("cowork-check-id-invalid");
  const directory = join(checkRunRoot(), input.run_id);
  const { withdrawn, applicationCheck } = withCoworkBinding(workspace, input, operation === "check-cancel", ({ store }) => {
    const dispatch = JSON.parse(narrativeFile(directory, "dispatch.json")) as {
      root?: string; taskBinding?: { taskId?: string }; desktopReservation?: DesktopCheckReservation;
      generation?: { kind?: string; registry?: string; owner?: string };
    };
    if (dispatch.root !== realpathSync(workspace) || dispatch.taskBinding?.taskId !== input.task_id)
      throw new Error("cowork-check-binding-mismatch");
    const reservation = dispatch.desktopReservation, runtime = activeDesktopRuntime(workspace);
    const applicationCheck = reservation?.id === input.run_id;
    const withdrawn = applicationCheck && runtime !== null && desktopQueuedCheckWasWithdrawn(directory, reservation);
    if (withdrawn) {
      if (dispatch.generation?.kind !== "desktop" || dispatch.generation.registry !== runtime.registry ||
          dispatch.generation.owner !== `check:${input.run_id}`) throw new Error("cowork-check-binding-mismatch");
      recordDesktopCheckNotStarted(store, runtime.registry, input.task_id, input.run_id);
    }
    return { withdrawn, applicationCheck };
  });
  if (withdrawn) return { run_id: input.run_id, state: "terminal", status: "failed",
    result: { run_id: input.run_id, status: "failed", termination_reason: "desktop-check-not-started", blocked: {}, results: [] },
    ...(operation === "check-output" ? { outputs: [] } : {}) };
  if (operation === "check-output") return await checkOutput(input.run_id, workspace);
  const observed = inspectCheckRun(input.run_id);
  if (applicationCheck && observed.state === "incomplete" &&
      observed.orchestrator_failure?.status === "failed" && observed.orchestrator_failure.commands_started === false) {
    return { run_id: input.run_id, state: "terminal", status: "failed",
      result: { run_id: input.run_id, status: "failed", termination_reason: "check-preparation-failed",
        blocked: {}, results: [] } };
  }
  if (operation === "check-cancel" && observed.state !== "terminal") {
    requestCheckCancellation(directory, input.run_id, input.session);
    return { run_id: input.run_id, status: "cancellation-requested" };
  }
  return observed.state === "terminal" ? { ...observed, result: checkSummary(observed.result, !observed.payload_availability) } : observed;
}
