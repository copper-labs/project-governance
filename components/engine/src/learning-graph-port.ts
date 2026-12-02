/** Versioned reference and lineage boundary for the harness's projected owner records. */
import { canonical, digest } from "./core.ts";

export const GRAPH_PROTOCOL = 2;
const edges = {
  citesSource: [["Requirement", "SourceRecord"], ["Specification", "SourceRecord"]],
  refines: [["Specification", "Requirement"]],
  implements: [["Plan", "Specification"]],
  executes: [["Task", "Plan"]],
  requiresCheck: [["Plan", "CheckDefinition"]],
  addresses: [["Attempt", "Task"]],
  continues: [["Attempt", "Attempt"]],
  startsFrom: [["Attempt", "Candidate"]],
  produced: [["Attempt", "Candidate"]],
  runs: [["CheckRun", "CheckDefinition"]],
  checks: [["CheckRun", "Candidate"]],
  forTask: [["StageVerdict", "Task"]],
  usesRun: [["StageVerdict", "CheckRun"]],
  checksCandidate: [["StageVerdict", "Candidate"]],
  derivedFrom: [["Lesson", "Attempt"], ["Lesson", "CheckRun"]],
  motivatedBy: [["Lesson", "Attempt"], ["Lesson", "CheckRun"], ["Lesson", "Lesson"]],
  supersedes: [["Lesson", "Lesson"]],
  cites: [["Delivery", "Lesson"]],
  belongsTo: [["Delivery", "Attempt"]],
  includes: [["Release", "Candidate"]],
  evaluates: [["Comparison", "Lesson"]],
  compares: [["Comparison", "Attempt"]],
} as const;

export type Relation = keyof typeof edges;
export type NodeKind = (typeof edges)[Relation][number][number];
export type SharingClass = "local-only" | "shareable";
export interface GraphScope { origin: string; project: string }
export interface GraphNodeKey extends GraphScope { id: string; revision: string; kind: NodeKind }
export interface GraphNode extends GraphNodeKey {
  owner: string;
  contentDigest: string;
  ownerLocator: string;
  visibility: string;
  sharingClass: SharingClass;
  lesson?: { capabilities: string[]; consumer: string; triggers: string[][] };
}
export type GraphEdge = GraphScope & {
  id: string; revision: string; from: GraphNodeKey; to: GraphNodeKey;
  assertedBy: string; source: GraphNodeKey; visibility: string; sharingClass: SharingClass;
} & (
  | { relation: "requiresCheck"; qualifier: { stage: string; obligation: "required" | "advisory" } }
  | { relation: "compares"; qualifier: { role: "treatment" | "control" } }
  | { relation: Exclude<Relation, "requiresCheck" | "compares">; qualifier?: never }
);
export type GraphChange =
  | { operation: "node-assert"; value: GraphNode }
  | { operation: "node-retract"; value: GraphNodeKey }
  | { operation: "edge-assert"; value: GraphEdge }
  | { operation: "edge-retract"; value: Pick<GraphEdge, "id" | "revision" | "origin" | "project"> };
export type GraphEvent = GraphChange & {
  sequence: number; eventId: string; payloadDigest: string; owner: string; sourceId: string; sourceRevision: string;
};
export interface OwnerEventBatch extends GraphScope { generation: string; expectedPosition: number; events: GraphEvent[] }
export interface ProjectionAck extends GraphScope { generation: string; position: number; replay: boolean }

export type GraphProfile = "local" | "hosted";
export interface TrustedGraphBinding {
  scope: GraphScope;
  issuer: string;
  principal: string;
  profile: GraphProfile;
  actions: ("read" | "project")[];
  visibility: string[];
  sharing: SharingClass[];
}
interface LookupBounds {
  scope: GraphScope;
  freshness: { generation?: string; minimumPosition?: number };
  deadlineAt: number;
  maximumBytes: number;
  maximumItems: number;
  maximumVisits: number;
}
export type GraphLookup =
  | (LookupBounds & { kind: "lineage"; start: GraphNodeKey; direction: "incoming" | "outgoing";
      relations: Relation[]; maximumDepth: number; targetKinds?: NodeKind[] })
  | (LookupBounds & { kind: "lessons"; task: string; attempt: string; stage: string; observedKeys: string[];
      capabilities: string[]; consumer: string });
export interface LessonMatch { lesson: GraphNodeKey; matchedKeys: string[] }
export type LookupResult =
  | { version: typeof GRAPH_PROTOCOL; state: "ready" | "degraded"; coverage: ProjectionAck; nodes: GraphNode[]; edges: GraphEdge[];
      matches?: LessonMatch[];
      omission?: "byte-limit" | "item-limit" | "visit-limit" | "scan-limit" | "depth-limit" | "deadline" | "stale" }
  | { version: typeof GRAPH_PROTOCOL; state: "unavailable"; reason: "unsupported" | "cancelled" | "offline" | "deadline" };
export interface GraphCapabilities {
  version: typeof GRAPH_PROTOCOL;
  profiles: GraphProfile[];
  typedEdges: boolean;
  orderedWithdrawal: boolean;
  boundedResponses: boolean;
  cancellation: boolean;
  lessons: boolean;
  lineage: boolean;
  maximumBytes: number;
  maximumItems: number;
  maximumDepth: number;
  maximumVisits: number;
  maximumBatchEvents?: number;
}
export interface KnowledgeGraph {
  capabilities(): GraphCapabilities;
  open(binding: TrustedGraphBinding, signal: AbortSignal): Promise<void>;
  project(batch: OwnerEventBatch, signal: AbortSignal): Promise<ProjectionAck>;
  retrieve(query: GraphLookup, signal: AbortSignal): Promise<LookupResult>;
  close(): Promise<void>;
}

export function graphScopeEquals(a: GraphScope, b: GraphScope) {
  return a.origin === b.origin && a.project === b.project;
}

export function graphEventIdentity(scope: GraphScope, event: GraphChange & Pick<GraphEvent, "owner" | "sourceId" | "sourceRevision">) {
  const reference = ({ origin, project, id, revision, kind }: GraphNodeKey) =>
    ({ origin, project, id, revision, kind });
  const identity = event.operation === "edge-assert"
    ? { id: event.value.id, revision: event.value.revision, relation: event.value.relation,
        from: reference(event.value.from), to: reference(event.value.to) }
    : event.operation === "edge-retract"
      ? { id: event.value.id, revision: event.value.revision }
      : reference(event.value);
  return digest({ origin: scope.origin, project: scope.project, owner: event.owner, sourceId: event.sourceId,
    sourceRevision: event.sourceRevision, operation: event.operation, identity });
}

const kinds = new Set<string>(Object.values(edges).flat().flat());
const referenceFields = ["origin", "project", "id", "revision", "kind"];
const edgeKeyFields = ["origin", "project", "id", "revision"];
const fieldsAllowed = (value: object, allowed: readonly string[]) => Object.keys(value).every(key => allowed.includes(key));
export function validateGraphBatch(batch: OwnerEventBatch, binding: TrustedGraphBinding) {
  if (!binding.actions.includes("project") || !graphScopeEquals(batch, binding.scope))
    throw new Error("graph-projection-unauthorized");
  if (!batch.generation || !Number.isSafeInteger(batch.expectedPosition) || batch.expectedPosition < 0 ||
      !Array.isArray(batch.events) || !batch.events.length || batch.events.length > 256)
    throw new Error("graph-invalid-batch");
  const validateKey = (key: GraphNodeKey, extra: string[] = []) => {
    if (!key.id || !key.revision || !kinds.has(key.kind) || !graphScopeEquals(key, binding.scope) ||
        !fieldsAllowed(key, [...referenceFields, ...extra]))
      throw new Error("graph-invalid-reference");
  };
  for (const [index, event] of batch.events.entries()) {
    const { value } = event;
    if (Buffer.byteLength(canonical(value)) > 4096) throw new Error("graph-event-payload-bound");
    if (!graphScopeEquals(value, binding.scope) || event.sequence !== batch.expectedPosition + index + 1 ||
        !Number.isSafeInteger(event.sequence) || !event.owner || !event.sourceId || !event.sourceRevision ||
        event.eventId !== graphEventIdentity(batch, event) || event.payloadDigest !== digest({ operation: event.operation, value }))
      throw new Error("graph-invalid-event");
    switch (event.operation) {
      case "node-assert":
        validateKey(event.value, ["owner", "contentDigest", "ownerLocator", "visibility", "sharingClass", "lesson"]);
        if (event.value.owner !== event.owner || !/^sha256:[a-f0-9]{64}$/u.test(event.value.contentDigest) || !event.value.ownerLocator ||
            !binding.visibility.includes(event.value.visibility) || !binding.sharing.includes(event.value.sharingClass) ||
            (event.value.lesson && (event.value.kind !== "Lesson" || !event.value.lesson.consumer ||
              !fieldsAllowed(event.value.lesson, ["capabilities", "consumer", "triggers"]) ||
              !Array.isArray(event.value.lesson.capabilities) || !Array.isArray(event.value.lesson.triggers) ||
              event.value.lesson.triggers.length === 0 || event.value.lesson.triggers.length > 8 ||
              event.value.lesson.triggers.some(trigger => !Array.isArray(trigger) || trigger.length === 0 || trigger.length > 16 ||
                trigger.some(key => typeof key !== "string" || !key || key.length > 256)))))
          throw new Error("graph-invalid-node");
        break;
      case "node-retract":
        validateKey(event.value);
        break;
      case "edge-assert": {
        const edge = event.value, allowed = edges[edge.relation];
        validateKey(edge.from); validateKey(edge.to); validateKey(edge.source);
        const qualified = edge.relation === "requiresCheck"
          ? edge.qualifier && /^[A-Za-z][A-Za-z0-9._-]{0,99}$/u.test(edge.qualifier.stage) &&
            (edge.qualifier.obligation === "required" || edge.qualifier.obligation === "advisory")
          : edge.relation === "compares"
            ? edge.qualifier && (edge.qualifier.role === "treatment" || edge.qualifier.role === "control")
            : edge.qualifier === undefined;
        if (!edge.id || !edge.revision || edge.assertedBy !== event.owner || !qualified ||
            !fieldsAllowed(edge, [...edgeKeyFields, "relation", "from", "to", "source", "assertedBy", "visibility", "sharingClass", "qualifier"]) ||
            (edge.qualifier !== undefined && !fieldsAllowed(edge.qualifier, edge.relation === "requiresCheck" ? ["stage", "obligation"] : ["role"])) ||
            !Array.isArray(allowed) || !allowed.some(([from, to]) => edge.from.kind === from && edge.to.kind === to) ||
            !binding.visibility.includes(edge.visibility) || !binding.sharing.includes(edge.sharingClass))
          throw new Error("graph-invalid-edge");
        break;
      }
      case "edge-retract":
        if (!event.value.id || !event.value.revision || !fieldsAllowed(event.value, edgeKeyFields))
          throw new Error("graph-invalid-edge");
        break;
      default: throw new Error("graph-invalid-operation");
    }
  }
}

/** Refuse an unsupported profile or unbounded request before the adapter reads any records. */
export function validateGraphLookup(query: GraphLookup, binding: TrustedGraphBinding, caps: GraphCapabilities, now = Date.now()) {
  if (!binding.actions.includes("read") || !graphScopeEquals(query.scope, binding.scope) ||
      (query.kind === "lineage" && !graphScopeEquals(query.start, binding.scope)))
    throw new Error("graph-read-unauthorized");
  if (caps.version !== GRAPH_PROTOCOL || !caps.profiles.includes(binding.profile) || !caps.boundedResponses ||
      !caps.cancellation || (query.kind === "lineage" ? !caps.lineage : !caps.lessons))
    return "unsupported" as const;
  const within = (value: number, max: number, minimum = 1) =>
    Number.isSafeInteger(value) && value >= minimum && value <= max;
  if (!within(query.maximumBytes, caps.maximumBytes) || !within(query.maximumItems, caps.maximumItems) ||
      !within(query.maximumVisits, caps.maximumVisits) || !Number.isSafeInteger(query.deadlineAt) ||
      (query.freshness.minimumPosition !== undefined && !within(query.freshness.minimumPosition, Number.MAX_SAFE_INTEGER, 0)))
    throw new Error("graph-lookup-bounds");
  if (query.kind === "lineage" && (!within(query.maximumDepth, caps.maximumDepth, 0) ||
      !query.relations.length || query.relations.some(name => !Object.hasOwn(edges, name))))
    throw new Error("graph-lookup-bounds");
  if (query.kind === "lessons" && (!query.task || !query.attempt || !query.stage || !query.consumer ||
      query.observedKeys.length > 32 || query.capabilities.length > 32 ||
      [...query.observedKeys, ...query.capabilities].some(key => !key || key.length > 256)))
    throw new Error("graph-lookup-bounds");
  return query.deadlineAt <= now ? "deadline" as const : "ready" as const;
}
