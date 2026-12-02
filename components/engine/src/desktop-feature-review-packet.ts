import { createHash } from "node:crypto";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Store } from "../../harness/src/store/store.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { withinScope } from "../../harness/src/ops/authority.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";
import { readSubjectSource, resolveChangeScope, worktreeBytes } from "./change-subject.ts";
import { digest, object } from "./core.ts";
import { localContextPath } from "./context-path-policy.ts";
import { comparableDesktopCheck, desktopCheckCapture, type QualifiedCheck } from "./cowork-checks.ts";
import { approvedDesktopPlan, desktopPlanSource, releaseWorkflowChoices } from "./desktop-task-plan.ts";
import { assertManagedCheckout } from "./desktop-managed-checkout.ts";
import { activeDesktopRuntime, desktopRuntimeCheckSandbox } from "./desktop-runtime.ts";
import { desktopCheckPolicyDigest } from "./desktop-check-sandbox.ts";
import { runtimeExecutionIdentity } from "./runtime-execution-identity.ts";
import { checkRunRoot } from "./check-run.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { resolveCommandArgv } from "./command-argv.ts";
import type { Packs } from "./pack-configuration.ts";
import { desktopStagedCandidate, desktopStagedGit } from "./desktop-staged-candidate.ts";
import { parseSpecificationDeclaration } from "./specification-contract.ts";
import type { FeatureReviewSubject } from "./desktop-feature-review-evidence.ts";

const bytes = (value: Uint8Array) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const maxPacketBytes = 48 * 1024;
export type FeatureReviewRequest = { taskId: string; revision: number; session: string; operationId: string };

export function reviewCheckText(value: string) {
  return value.replace(/file:\/\/\/[^\s"'\x60,;:|()[\]{}<>]+/gu, "<host path>")
    .replace(/(^|[\s"'\x60=:(,[{;]|-[A-Za-z])\/(?!\/)[^\s"'\x60,;:|()[\]{}<>]+/gu, "$1<host path>");
}

/** The approved task, whole staged diff and mechanical receipts travel together in a bounded packet. */
export function captureFeatureReviewPacket(enrollment: DesktopEnrollment, store: Store, request: FeatureReviewRequest) {
  const { taskId, revision, session } = request, workspace = enrollment.context.worktree;
  assertManagedCheckout(store, enrollment);
  const runtime = activeDesktopRuntime(workspace), task = store.readTask(taskId);
  if (!runtime || task?.status !== "open" || task.version !== revision || task.session !== session)
    throw new Error("desktop-feature-review-task-changed");
  const reference = approvedDesktopPlan(store, taskId), candidate = desktopStagedCandidate(workspace);
  const captured = new Map<string, string>();
  const plan = desktopPlanSource(workspace, reference, captured);
  const batch = plan.declaration.batches.find(item => item.id === reference.batch);
  if (!batch?.independent_review) throw new Error("desktop-feature-review-not-required");
  const checks = batch.items.filter(item => item.check);
  if (checks.length > 32) throw new Error("desktop-feature-review-evidence-too-large");
  const input = { task_id: taskId, expected_version: revision, session };
  const { candidate: files } = withEnrolledWorkContext(enrollment.context, enrollment.database,
    () => desktopCheckCapture(workspace, input, checks[0]!.id));
  const records = resolveChangeScope(workspace, { staged: true, baseRef: candidate.head }).records;
  const identities = new Map<string, string>();
  for (const row of records) {
    if (row.previous_path) identities.set(row.previous_path, "absent");
    if (row.after && row.after.file_type !== "regular") throw new Error("desktop-feature-review-candidate-type");
    identities.set(row.path, row.after ? bytes(readSubjectSource(workspace, row.after)) : "absent");
  }
  if (identities.size !== files.length || files.some(row => identities.get(row.path) !== row.expected))
    throw new Error("desktop-feature-review-candidate-out-of-scope");
  const filesDigest = digest([...files].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const subject: FeatureReviewSubject = { ...candidate, project: enrollment.projectId, plan: reference.definition_digest,
    runtime: runtime.lockDigest, revision: String(revision), files: filesDigest };
  const profile = desktopRuntimeCheckSandbox(), { archiveDigest } = runtimeExecutionIdentity();
  if (!profile || !archiveDigest) throw new Error("desktop-feature-review-checks-incomplete");
  const policyDigest = desktopCheckPolicyDigest(profile);
  const scope = task.items.filter(item => item.kind === "scope" && !item.revoked).map(item => item.body);
  const checkPaths = new Set<string>();

  const evidence = checks.map(item => {
    const [qualified] = store.latestEvents(taskId, ["check-qualified"], 1, {
      "$.verification.item": item.id, "$.verification.planDigest": subject.plan,
      "$.verification.archiveDigest": archiveDigest, "$.verification.policyDigest": policyDigest,
      "$.proof.task_revision": subject.revision, "$.candidateDigest": filesDigest,
    });
    if (!qualified) throw new Error("desktop-feature-review-checks-incomplete");
    const detail = qualified.detail as QualifiedCheck;
    const comparable = comparableDesktopCheck(detail.verification, detail.proof, detail.comparisonDigest);
    if (!comparable || store.latestEvents(taskId, ["check-defect"], 1, comparable).length)
      throw new Error("desktop-feature-review-checks-incomplete");
    // Treat native receipt identifiers and declared pack names as evidence, never checker prose or model output.
    const runId = detail.proof.run_id;
    if (!/^[a-f0-9-]{36}$/u.test(runId)) throw new Error("desktop-feature-review-checks-incomplete");
    const run = join(checkRunRoot(join(dirname(enrollment.database), "evidence")), runId);
    const read = (file: string) => object(JSON.parse(narrativeFile(run, file, 4 * 1024 * 1024)));
    const original = read("run.json"), dispatch = read("dispatch.json"), result = read("result.json"), originalScope = object(original.scope);
    const comparison = digest({ base: originalScope.base_ref, unborn: originalScope.unborn ?? false, packs: original.packs_digest,
      verification: detail.verification, node: process.version, platform: process.platform, architecture: process.arch });
    if (original.root !== workspace || original.id !== runId || result.status !== "passed" ||
        digest(result) !== detail.proof.result_digest || digest(dispatch.packs) !== original.packs_digest ||
        originalScope.subject_digest !== detail.proof.subject_digest || comparison !== detail.comparisonDigest)
      throw new Error("desktop-feature-review-checks-incomplete");
    const packs = item.check!.packs.map(id => {
      const pack = (dispatch.packs as Packs)[id];
      if (!pack || id !== pack.id) throw new Error("desktop-feature-review-checks-incomplete");
      const targetInScope = pack._origin === "target" && withinScope(pack._source, scope, workspace) && localContextPath(pack._source);
      if (targetInScope) checkPaths.add(pack._source);
      const commands = targetInScope ? pack.commands.flatMap<{ builtin: string; argv?: never } | { argv: string[] }>(value => {
        const command = value && typeof value === "object" && !Array.isArray(value) ? object(value) : null;
        if (Array.isArray(command?.stages) && command.stages.length && !command.stages.includes(item.check!.stage)) return [];
        if (typeof command?.builtin === "string") return [{ builtin: command.builtin }];
        const argv = resolveCommandArgv(value, { stage: item.check!.stage });
        return [{ argv: argv.map((arg, index) => index === 0 && isAbsolute(arg) ? basename(arg) : reviewCheckText(arg)) }];
      }) : undefined;
      const coverage = pack.decision_context && { purpose: reviewCheckText(pack.decision_context.purpose),
        covers: pack.decision_context.covers.map(reviewCheckText), limits: pack.decision_context.limits.map(reviewCheckText) };
      return { id, ...(targetInScope ? { path: pack._source, commands } : {}), ...(coverage ? { coverage } : {}) };
    });
    const criteriaUnderTest = batch.items.filter(implementation => item.requires.includes(implementation.id))
      .flatMap(implementation => implementation.criteria?.map(criterion => criterion.id) ?? []);
    return { item: item.id, stage: item.check!.stage, packs, criteriaUnderTest, status: "passed" as const, run: runId,
      result: detail.proof.result_digest, event: qualified.eventId };
  });
  const specifications = new Map<string, ReturnType<typeof parseSpecificationDeclaration>>();
  const criteria = batch.items.flatMap(item => item.criteria ?? []).map(criterion => {
    if (!specifications.has(criterion.path)) {
      if (!withinScope(criterion.path, scope, workspace)) throw new Error("desktop-feature-review-context-out-of-scope");
      const file = worktreeBytes(workspace, criterion.path);
      if (file.type !== "regular" || bytes(file.bytes) !== captured.get(criterion.path)) throw new Error("desktop-feature-review-context-changed");
      specifications.set(criterion.path, parseSpecificationDeclaration(file.bytes));
    }
    const selected = specifications.get(criterion.path)?.criteria.find(row => row.id === criterion.id);
    if (!selected) throw new Error("desktop-feature-review-context-changed");
    return { specification: criterion.path, ...selected };
  });
  const text = new TextDecoder("utf-8", { fatal: true });
  const interfaces = new Map<string, string>();
  for (const item of batch.items) for (const file of item.worker?.interfaces ?? []) {
    if (!withinScope(file.path, scope, workspace)) throw new Error("desktop-feature-review-context-out-of-scope");
    const entry = worktreeBytes(workspace, file.path);
    if (entry.type !== "regular" || bytes(entry.bytes) !== file.digest || entry.bytes.length > 8192)
      throw new Error("desktop-feature-review-context-changed");
    interfaces.set(file.path, text.decode(entry.bytes));
    captured.set(file.path, file.digest);
  }
  const diff = desktopStagedGit(workspace, ["diff", "--cached", "--no-color", "--no-ext-diff", "--no-textconv",
    "--full-index", "--binary", "--no-renames", candidate.head, "--"], maxPacketBytes);
  if (!diff || /^(?:GIT binary patch|Binary files .* differ|[+-]version https:\/\/git-lfs.github.com\/spec\/v1)$/mu.test(diff) ||
      diff.includes("\ufffd")) throw new Error("desktop-feature-review-candidate-type");
  const requirements = [
    { id: "outcome", claim: task.outcome },
    ...task.items.filter(item => item.kind === "acceptance" && !item.revoked).map((item, index) =>
      ({ id: `acceptance-${index + 1}`, claim: item.body })),
    ...criteria.map((criterion, index) => ({ ...criterion, id: `criterion-${index + 1}`, sourceId: criterion.id })),
  ];
  const paths = [...new Set([...identities.keys(), ...specifications.keys(), ...interfaces.keys(), ...checkPaths])].sort();
  const packet = { requirements, interfaces: [...interfaces].map(([path, contents]) => ({ path, contents })),
    candidate, diff, evidence, reviewablePaths: paths };
  if (paths.some(path => !localContextPath(path))) throw new Error("desktop-feature-review-path-refused");
  if (paths.length > 64 || requirements.length > 32 || Buffer.byteLength(JSON.stringify(JSON.stringify(packet))) > maxPacketBytes)
    throw new Error("desktop-feature-review-evidence-too-large");
  if (digest(candidate) !== digest(desktopStagedCandidate(workspace)) ||
      [...captured].some(([path, expected]) => {
        const file = worktreeBytes(workspace, path);
        return file.type !== "regular" || bytes(file.bytes) !== expected;
      }))
    throw new Error("desktop-feature-review-context-changed");
  return { subject, packet, paths, releaseWorkflowCount: releaseWorkflowChoices(batch).length };
}
