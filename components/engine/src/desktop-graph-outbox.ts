/** Approved plan and check owners enqueue exact, shareable references in their existing task transaction. */
import type { Store } from "../../harness/src/store/store.ts";
import type { PlanReference } from "../../harness/src/model/plan-reference.ts";
import { digest } from "./core.ts";
import { graphEventIdentity, validateGraphBatch, type GraphChange, type GraphEdge, type GraphEvent,
  type GraphNode, type GraphNodeKey, type GraphScope, type OwnerEventBatch } from "./learning-graph-port.ts";
import type { qualifyPlanCheck } from "./plan-proof.ts";
import type { DesktopVerificationBinding } from "./check-worker.ts";

const kind = "knowledge-graph-outbox";
const owner = "project-governance";
const classification = { visibility: "project", sharingClass: "shareable" } as const;

interface BatchContents extends GraphScope {
  expectedPosition: number;
  events: GraphEvent[];
}

function stream(scope: GraphScope) { return `graph:${digest(scope)}`; }
export function latestDesktopGraphBatchSequence(store: Store, scope: GraphScope, at?: number) {
  return store.latestEvents(stream(scope), [kind], 1, {}, at)[0]?.seq ?? 0;
}
export function desktopGraphScope(store: Store, project: string): GraphScope {
  return { origin: `governance:${store.repositoryId()}`, project };
}

function enqueue(store: Store, scope: GraphScope, record: string, changes: GraphChange[]) {
  const streamId = stream(scope);
  const previous = store.latestEvent(streamId, kind)?.detail as BatchContents | undefined;
  let expectedPosition = previous?.events.at(-1)?.sequence ?? 0;
  for (let offset = 0; offset < changes.length; offset += 16) {
    const key = digest({ kind, scope, record, offset });
    if (store.readEvent(key)) throw new Error("Desktop graph source replay bypassed its owner");
    const events = changes.slice(offset, offset + 16).map((change, index) => {
      const envelope = { ...change, owner, sourceId: record, sourceRevision: record };
      return { ...envelope, sequence: expectedPosition + index + 1, eventId: graphEventIdentity(scope, envelope),
        payloadDigest: digest({ operation: change.operation, value: change.value }) } satisfies GraphEvent;
    });
    const contents = { ...scope, expectedPosition, events };
    validateGraphBatch({ ...contents, generation: "owner" }, { scope, issuer: owner, principal: owner,
      profile: "local", actions: ["project"], visibility: [classification.visibility], sharing: [classification.sharingClass] });
    store.appendEvent(streamId, kind, contents, key);
    expectedPosition = events.at(-1)!.sequence;
  }

}

/** The ledger cursor is local to the owner. A replay uses the original batch and event positions. */
export function nextDesktopGraphBatch(store: Store, scope: GraphScope, generation: string, afterLedgerSequence: number):
    { ledgerSequence: number; batch: OwnerEventBatch } | null {
  const [entry] = store.events(stream(scope), afterLedgerSequence, 1);
  if (!entry) return null;
  if (entry.kind !== kind) throw new Error("Unexpected desktop graph owner record");
  return { ledgerSequence: entry.seq, batch: { ...(entry.detail as BatchContents), generation } };
}

function planKey(scope: GraphScope, plan: PlanReference): GraphNodeKey {
  return { ...scope, kind: "Plan", id: digest({ path: plan.path, batch: plan.batch }), revision: plan.definition_digest };
}
function node(key: GraphNodeKey, contentDigest: string): GraphNode {
  return { ...key, owner, contentDigest, ownerLocator: digest(key), ...classification };
}
function keyOf({ origin, project, kind, id, revision }: GraphNodeKey): GraphNodeKey {
  return { origin, project, kind, id, revision };
}
function edge(scope: GraphScope, relation: "implements" | "executes" | "runs" | "checks" | "forTask" | "checksCandidate" | "usesRun" |
    "addresses" | "startsFrom" | "produced" | "derivedFrom",
    from: GraphNodeKey, to: GraphNodeKey, source: GraphNodeKey): GraphEdge {
  const endpoints = { from: keyOf(from), to: keyOf(to) };
  return { ...scope, id: digest({ relation, ...endpoints }), revision: "1", relation, ...endpoints, source: keyOf(source),
    assertedBy: owner, ...classification };
}

export function enqueueDesktopPlan(store: Store, project: string, source: string, taskId: string, version: number, plan: PlanReference,
    specifications: readonly { path: string; digest: string }[] = []) {
  const scope = desktopGraphScope(store, project);
  const task = node({ ...scope, kind: "Task", id: taskId, revision: String(version) }, digest({ taskId, version, planDigest: plan.definition_digest }));
  const approved = node(planKey(scope, plan), plan.definition_digest);
  enqueue(store, scope, source, [
    { operation: "node-assert", value: task },
    { operation: "node-assert", value: approved },
    { operation: "edge-assert", value: edge(scope, "executes", task, approved, task) },
    ...specifications.flatMap((specification): GraphChange[] => {
      const spec = node({ ...scope, kind: "Specification", id: digest({ path: specification.path }),
        revision: specification.digest }, specification.digest);
      return [
        { operation: "node-assert", value: spec },
        { operation: "edge-assert", value: edge(scope, "implements", approved, spec, approved) },
      ];
    }),
  ]);
}

export function enqueueDesktopCheck(store: Store, project: string, source: string, plan: PlanReference,
    verification: DesktopVerificationBinding, proof: ReturnType<typeof qualifyPlanCheck>) {
  const scope = desktopGraphScope(store, project), approved = planKey(scope, plan);
  const check = node({ ...scope, kind: "CheckRun", id: proof.run_id, revision: proof.result_digest }, proof.result_digest);
  const definitionDigest = digest({ declaration: proof.declaration_digest, policy: verification.policyDigest });
  const definition = node({ ...scope, kind: "CheckDefinition", id: digest({ plan: approved.id, item: verification.item }),
    revision: definitionDigest }, definitionDigest);
  const subject = proof.subject_digest;
  if (!subject) throw new Error("Qualified check candidate identity unavailable");
  const candidate = node({ ...scope, kind: "Candidate", id: subject, revision: subject }, subject);
  const declares: GraphEdge = {
    ...scope, id: digest({ relation: "requiresCheck", plan: approved, definition: keyOf(definition), stage: proof.stage }), revision: "1",
    relation: "requiresCheck", from: approved, to: keyOf(definition), source: approved, assertedBy: owner, ...classification,
    qualifier: { stage: proof.stage, obligation: "required" },
  };
  enqueue(store, scope, source, [
    { operation: "node-assert", value: node(approved, approved.revision) },
    { operation: "node-assert", value: check },
    { operation: "node-assert", value: definition },
    { operation: "node-assert", value: candidate },
    { operation: "edge-assert", value: declares },
    { operation: "edge-assert", value: edge(scope, "runs", check, definition, check) },
    { operation: "edge-assert", value: edge(scope, "checks", check, candidate, check) },
  ]);
}


export function enqueueDesktopVerifiedStage(store: Store, project: string, source: string, input: {
  task: string; revision: number; planDigest: string; candidate: string; checks: { run: string; revision: string }[];
}) {
  const scope = desktopGraphScope(store, project);
  const task = node({ ...scope, kind: "Task", id: input.task, revision: String(input.revision) },
    digest({ taskId: input.task, version: input.revision, planDigest: input.planDigest }));
  const candidate = node({ ...scope, kind: "Candidate", id: input.candidate, revision: input.candidate }, input.candidate);
  const verdict = node({ ...scope, kind: "StageVerdict", id: source, revision: source }, source);
  const checks = input.checks.map(check => node({ ...scope, kind: "CheckRun", id: check.run, revision: check.revision }, check.revision));
  enqueue(store, scope, source, [
    ...[task, candidate, verdict, ...checks].map<GraphChange>(value => ({ operation: "node-assert", value })),
    { operation: "edge-assert", value: edge(scope, "forTask", verdict, task, verdict) },
    { operation: "edge-assert", value: edge(scope, "checksCandidate", verdict, candidate, verdict) },
    ...checks.map<GraphChange>(check => ({ operation: "edge-assert", value: edge(scope, "usesRun", verdict, check, verdict) })),
  ]);
}

export function enqueueDesktopRepair(store: Store, project: string, source: string, facts: {
  taskId: string; revision: number; planDigest: string; attempt: string; before: string; after: string;
}) {
  const scope = desktopGraphScope(store, project);
  const task = { ...scope, kind: "Task", id: facts.taskId, revision: String(facts.revision) } as const;
  const attempt = node({ ...scope, kind: "Attempt", id: facts.attempt, revision: source }, source);
  const before = { ...scope, kind: "Candidate", id: facts.before, revision: facts.before } as const;
  const after = { ...scope, kind: "Candidate", id: facts.after, revision: facts.after } as const;
  enqueue(store, scope, source, [
    { operation: "node-assert", value: attempt },
    { operation: "edge-assert", value: edge(scope, "addresses", attempt, task, attempt) },
    { operation: "edge-assert", value: edge(scope, "startsFrom", attempt, before, attempt) },
    { operation: "edge-assert", value: edge(scope, "produced", attempt, after, attempt) },
  ]);
}

export function enqueueDesktopLesson(store: Store, project: string, source: string, lesson: {
  id: string; revision: string; contentDigest: string;
  capabilities: string[]; consumer: string; triggers: string[][];
}, repair: { attempt: string; id: string; failure?: string; pass?: string; taskId?: string }, replaces?: string) {
  const scope = desktopGraphScope(store, project);
  const lessonNode: GraphNode = { ...node({ ...scope, kind: "Lesson", id: lesson.id, revision: lesson.revision },
    lesson.contentDigest), lesson: { capabilities: lesson.capabilities, consumer: lesson.consumer, triggers: lesson.triggers } };
  const attempt = { ...scope, kind: "Attempt", id: repair.attempt, revision: repair.id } as const;
  const evidence = ([["check-defect", repair.failure], ["check-qualified", repair.pass]] as const).flatMap(([kind, id]): GraphChange[] => {
    const row = id ? store.readEvent(id) : null;
    const proof = (row?.detail as { proof?: { run_id?: string; result_digest?: string } } | undefined)?.proof;
    if (row?.kind !== kind || row.taskId !== repair.taskId || !proof?.run_id || !proof.result_digest) return [];
    const run = { ...scope, kind: "CheckRun" as const, id: proof.run_id, revision: proof.result_digest };
    return [{ operation: "edge-assert", value: edge(scope, "derivedFrom", lessonNode, run, lessonNode) }];
  });
  enqueue(store, scope, source, [
    ...(replaces ? [{ operation: "node-retract" as const, value: { ...keyOf(lessonNode), revision: replaces } }] : []),
    { operation: "node-assert", value: lessonNode },
    { operation: "edge-assert", value: edge(scope, "derivedFrom", lessonNode, attempt, lessonNode) },
    ...evidence,
  ]);
}

export function enqueueDesktopLessonWithdrawal(store: Store, project: string, source: string, id: string, revision: string) {
  const scope = desktopGraphScope(store, project);
  enqueue(store, scope, source, [{ operation: "node-retract", value: { ...scope, kind: "Lesson", id, revision } }]);
}
