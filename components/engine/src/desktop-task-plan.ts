/** A desktop approval references the plan's existing structured declaration and a canonical task revision. */
import { canonical, digest, object, text } from "./core.ts";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolvePlanReference } from "./task-facts.ts";
import { parseImplementationPlan, decodePlanBytes, normalizedPlanContent, planBytesDigest, type PlanDeclaration, type PlanItem } from "./implementation-plan.ts";
import { worktreeBytes } from "./change-subject.ts";
import { parsePlanReference, type PlanReference } from "../../harness/src/model/plan-reference.ts";
import { Store } from "../../harness/src/store/store.ts";
import { enqueueDesktopPlan } from "./desktop-graph-outbox.ts";
import type { WorkContext } from "../../harness/src/store/location.ts";
import { validateSpecificationReferences } from "./specification-contract.ts";
import { loadPacks, type Packs } from "./pack-configuration.ts";
import { buildPlan } from "./planning.ts";
import { activeDesktopRuntime } from "./desktop-runtime.ts";
import { planCheckDeclarationDigest } from "./plan-proof.ts";

export const desktopPlanOperations = ["task.plan.inspect", "task.plan.approve"] as const;

export class DesktopPlanRefusal extends Error {}

const builtinPacks = fileURLToPath(new URL("../assets/packs/", import.meta.url));

function assertionPacks(workspace: string) {
  try { return loadPacks(workspace, builtinPacks); }
  catch { throw new DesktopPlanRefusal("desktop-plan-check-definition-changed"); }
}

export function assertionCheckDefinition(workspace: string, check: NonNullable<PlanItem["check"]>, captured?: Packs) {
  const packs = captured ?? assertionPacks(workspace);
  const plan = buildPlan(packs, { stage: check.stage, mode: "impacted", changedPaths: [], explicitPackIds: check.packs });
  if (plan.status === "ready" && plan.execution_order.length)
    return digest(plan.execution_order.map(id => packs[id]!));
  throw new DesktopPlanRefusal("desktop-plan-check-definition-changed");
}

export function releaseWorkflowChoices(batch: PlanDeclaration["batches"][number]) {
  const choices = new Map<string, { item: string; stage: string; workflow: string; simulator: boolean }>();
  for (const requirement of [...batch.release_targets ?? [], ...batch.release_artifacts ?? []]) {
    const key = `${requirement.item}/${requirement.workflow}`;
    // A shared device and build recipe is a single task dispatch.
    if (choices.has(key)) continue;
    const checks = batch.items.flatMap(item => item.check && item.requires.includes(requirement.item) ? [item.check.stage] : []);
    const stage = checks.includes("batch") ? "batch" : checks[0];
    if (stage) choices.set(key, { item: requirement.item, stage, workflow: requirement.workflow, simulator: requirement.kind === "ios-simulator-xctest" });
  }
  return [...choices.values()];
}

/** Provenance labels describe origin. Only the operator approval event binds the accepted revision. */
export function approvedDesktopPlan(store: Store, taskId: string) {
  const task = store.readTask(taskId);
  const item = task?.items.find(entry => entry.kind === "plan-reference" && !entry.revoked);
  const event = store.latestEvent(taskId, "plan-approved");
  const detail = event?.detail as { version: number; plan: unknown } | undefined;
  if (!task || item?.provenance !== "operator" || detail?.version !== task.version || canonical(detail.plan) !== item.body)
    throw new DesktopPlanRefusal("desktop-plan-approval-required");
  return parsePlanReference(detail.plan);
}

/** Validate the specification definitions and assertion sources named by this approval. */
export function desktopPlanSource(workspace: string, reference: PlanReference, sourceDigests?: Map<string, string>) {
  const capture = (path: string) => {
    const source = worktreeBytes(workspace, path);
    if (sourceDigests && source.type === "regular")
      sourceDigests.set(path, `sha256:${createHash("sha256").update(source.bytes).digest("hex")}`);
    return source;
  };
  let plan;
  try {
    const source = capture(reference.path);
    if (source.type !== "regular") throw new Error("An ordinary plan file is required");
    plan = parseImplementationPlan(reference.path, decodePlanBytes(source.bytes));
  } catch (error) { throw new DesktopPlanRefusal("desktop-plan-unavailable", { cause: error }); }
  if (planBytesDigest(normalizedPlanContent(plan)) !== reference.definition_digest)
    throw new DesktopPlanRefusal("desktop-plan-revision-changed");
  let captured: { path: string; file: ReturnType<typeof worktreeBytes> } | undefined;
  const findings = validateSpecificationReferences({
    source(path) {
      const file = capture(path);
      captured = { path, file };
      return { file_type: file.type };
    },
    read(path) {
      if (captured?.path !== path) throw new Error("Specification was not captured");
      const { bytes } = captured.file;
      captured = undefined;
      return bytes;
    },
  }, plan.declaration);
  if (findings.some(finding => finding.rule_id === "specification.source-unavailable"))
    throw new DesktopPlanRefusal("desktop-plan-specification-unavailable");
  if (findings.length) throw new DesktopPlanRefusal("desktop-plan-specification-changed");
  const approvedBatch = plan.declaration.batches.find(batch => batch.id === reference.batch);
  const assertions = approvedBatch?.items.flatMap(item => item.check?.assertion_inputs ?? []) ?? [];
  for (const { path, digest: approved } of assertions) {
    try {
      const source = worktreeBytes(workspace, path);
      if (source.type === "regular" && planBytesDigest(source.bytes) === approved) continue;
    } catch { /* An unreadable assertion cannot provide approved bytes. */ }
    throw new DesktopPlanRefusal("desktop-plan-assertion-input-changed");
  }
  return plan;
}

/** The assignment is tied to a declared implementation item and its verification obligation. */
export function approvedDesktopAssignment(store: Store, taskId: string, workspace: string,
    requested: { planDigest: string; item: string; stage: string }) {
  const reference = approvedDesktopPlan(store, taskId);
  if (reference.definition_digest !== requested.planDigest) throw new Error("desktop-workflow-plan-changed");
  const plan = desktopPlanSource(workspace, reference);
  const batch = plan.declaration.batches.find(entry => entry.id === reference.batch);
  const item = batch?.items.find(entry => entry.kind === "implementation" && entry.id === requested.item);
  const verification = batch?.items.filter(entry => item && entry.check?.stage === requested.stage && entry.requires.includes(item.id)) ?? [];
  const verificationItems = verification.map(entry => entry.id);
  if (!item || item.requires.length || !verificationItems.length)
    throw new Error("desktop-workflow-item-unapproved");
  return { ...reference, worker: item.worker, criteria: item.criteria ?? [], verificationItems,
    verificationDeclarations: verification.map(entry => planCheckDeclarationDigest(plan, entry)), independentReview: batch?.independent_review === true,
    releaseWorkflowCount: batch ? releaseWorkflowChoices(batch).length : 0 };
}

/** Read only the approval for this revision and whether that exact definition is still present. */
export function desktopTaskPlanStatus(store: Store, taskId: string, workspace: string) {
  let plan;
  try { plan = approvedDesktopPlan(store, taskId); }
  catch (error) {
    if (error instanceof DesktopPlanRefusal) return { state: "unapproved" as const };
    throw error;
  }
  try {
    const parsed = desktopPlanSource(workspace, plan);
    const approvedBatch = parsed.declaration.batches.find(batch => batch.id === plan.batch);
    if (!approvedBatch)
      return { state: "changed" as const, plan };
    const checks = approvedBatch.items.flatMap(item => item.check ? [{ item: item.id, stage: item.check.stage }] : []);
    const assignments = approvedBatch.items.flatMap(item => {
      if (!item.worker || item.requires.length) return [];
      const stages = new Set(approvedBatch.items.filter(check => check.check && check.requires.includes(item.id))
        .map(check => check.check!.stage));
      return [...stages].map(stage => ({ item: item.id, stage }));
    });
    const releaseWorkflows = releaseWorkflowChoices(approvedBatch);
    return { state: "current" as const, plan, checks, ...(assignments.length ? { assignments } : {}),
      ...(releaseWorkflows.length ? { releaseWorkflows } : {}),
      ...(approvedBatch.release_destinations ? { releaseDestinations: approvedBatch.release_destinations } : {}),
      ...(approvedBatch.independent_review ? { independentReview: true as const } : {}) };
  } catch (error) {
    if (error instanceof DesktopPlanRefusal && !["desktop-plan-unavailable", "desktop-plan-specification-unavailable"].includes(error.message))
      return { state: "changed" as const, plan };
    return { state: "unavailable" as const, plan };
  }
}

export function desktopTaskPlan(context: WorkContext, database: string, operation: string, input: Record<string, unknown>, project?: string) {
  const params = object(input.params);
  if (operation === "task.plan.inspect") {
    if (input.taskId !== undefined || input.expectedRevision !== undefined ||
        Object.keys(params).some(key => key !== "path" && key !== "batch")) throw new DesktopPlanRefusal("desktop-plan-invalid");
    try {
      const plan = resolvePlanReference(context.worktree, text(params.path, "plan path"), text(params.batch, "plan batch", 100));
      desktopPlanSource(context.worktree, plan);
      return { plan };
    } catch (error) {
      if (error instanceof DesktopPlanRefusal) throw error;
      throw new DesktopPlanRefusal("desktop-plan-unavailable");
    }
  }
  const taskId = text(input.taskId, "task ID", 160), requestId = text(input.requestId, "request ID", 160);
  const session = text(params.session, "execution session", 160), expected = input.expectedRevision;
  if (Object.keys(params).some(key => !["session", "plan"].includes(key)) ||
      typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 1 ||
      !/^desktop:[a-f0-9-]{36}$/u.test(session)) throw new DesktopPlanRefusal("desktop-plan-invalid");
  let plan;
  try { plan = parsePlanReference(params.plan); }
  catch { throw new DesktopPlanRefusal("desktop-plan-invalid"); }
  const store = new Store(database);
  try {
    return store.atomic(() => {
      const current = store.readTask(taskId), workspace = store.workspaceId(context.locator);
      const bound = workspace && store.boundAttempt(session, workspace);
      if (!current || !workspace || !bound || bound.taskId !== taskId ||
          bound.worktree !== context.worktree || current.worktree !== context.worktree)
        throw new DesktopPlanRefusal("desktop-task-binding-changed");
      // A lost transport reply can be reconciled from the committed new revision.
      const authorityRef = `desktop-plan-approval:${requestId}`;
      const requestDigest = digest(input), eventId = digest({ type: "desktop-plan-approval", requestId });
      const original = store.readEvent(eventId);
      if (original) {
        const detail = original.detail as { requestDigest: string; version: number };
        if (original.kind !== "plan-approved" || original.taskId !== taskId || detail.requestDigest !== requestDigest)
          throw new DesktopPlanRefusal("desktop-request-id-conflict");
        const historical = store.readTask(taskId, detail.version);
        if (!historical) throw new Error("desktop-plan-history-unavailable");
        return { task: historical, plan };
      }
      if (current.status !== "open" || current.version !== expected || bound.taskVersion !== expected)
        throw new DesktopPlanRefusal("desktop-task-revision-changed");
      let observed;
      try { observed = resolvePlanReference(context.worktree, plan.path, plan.batch); }
      catch { throw new DesktopPlanRefusal("desktop-plan-unavailable"); }
      if (canonical(observed) !== canonical(plan)) throw new DesktopPlanRefusal("desktop-plan-revision-changed");
      const approved = desktopPlanSource(context.worktree, plan);
      const items = approved.declaration.batches.find(batch => batch.id === plan.batch)?.items ?? [];
      const checks = items.filter(item => item.check?.assertion_inputs);
      const packs = checks.length ? assertionPacks(context.worktree) : undefined;
      const assertionChecks = Object.fromEntries(checks.map(item => [item.id, assertionCheckDefinition(context.worktree, item.check!, packs)]));
      const prior = current.items.filter(item => item.kind === "plan-reference" && !item.revoked);
      const task = store.reviseTask(taskId, [{ kind: "plan-reference", provenance: "operator", body: canonical(plan) }],
        { expectedVersion: expected, revoke: prior.map(item => item.seq), session, authorityRef });
      store.bind(taskId, session, workspace, context.worktree);
      const runtime = activeDesktopRuntime(context.worktree);
      store.appendEvent(taskId, "plan-approved", { requestDigest, version: task.version, plan,
        report: { version: 1, items: items.map(({ id, kind, requires, check }) => ({ id, kind, requires, ...(check ? { stage: check.stage } : {}) })) },
        ...(runtime ? { runtimeVersion: runtime.version } : {}),
        ...(checks.length ? { assertionChecks } : {}) }, eventId);
      if (project !== undefined) enqueueDesktopPlan(store, project, eventId, taskId, task.version, plan, approved.declaration.specifications);
      return { task, plan };
    });
  } finally { store.close(); }
}
