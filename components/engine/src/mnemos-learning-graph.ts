/** The local graph projects owner assertions into one Rust Mnemos store. */
import { canonical, digest } from "./core.ts";
import { GRAPH_PROTOCOL, validateGraphBatch, validateGraphLookup,
  type GraphCapabilities, type GraphEdge, type GraphLookup, type GraphNode, type GraphNodeKey,
  type GraphScope, type KnowledgeGraph, type LessonMatch, type LookupResult, type OwnerEventBatch, type ProjectionAck,
  type SharingClass, type TrustedGraphBinding } from "./learning-graph-port.ts";
import { MnemosConnectionLost, type MnemosDraft, type MnemosEvidenceClient, type MnemosOperation } from "./mnemos-evidence-client.ts";

const maximumEvents = 16;
const activeSlot = "graph-head-v2";
const capabilities: GraphCapabilities = {
  version: GRAPH_PROTOCOL, profiles: ["local"], typedEdges: true, orderedWithdrawal: true,
  boundedResponses: true, cancellation: true, lessons: true, lineage: true,
  maximumBytes: 512 * 1024, maximumItems: 256, maximumDepth: 6, maximumVisits: 128, maximumBatchEvents: maximumEvents,
};
type Direction = "incoming" | "outgoing";
interface Head { generation: string; position: number }
interface ReplacementHead extends Head { replaces: string | null; published?: true }
interface Access { visibility: string[]; sharing: SharingClass[] }
interface Adjacent { edge: GraphEdge; from: GraphNode; to: GraphNode; source: GraphNode }
interface StoredEdge { value: GraphEdge; indexes: string[] }

function nodeKey({ origin, project, id, revision, kind }: GraphNodeKey): GraphNodeKey {
  return { origin, project, id, revision, kind };
}
function identifier(...fields: unknown[]) { return digest(fields); }
const rebuildPrefix = "rebuild-";
export function graphRebuildGeneration(scope: GraphScope, operation: string) {
  return rebuildPrefix + identifier("graph-rebuild", scope, operation).slice("sha256:".length);
}
function replacementSlot(generation: string) {
  if (!/^rebuild-[a-f0-9]{64}$/u.test(generation)) throw new Error("graph-rebuild-generation-invalid");
  return identifier("graph-rebuild-head", generation);
}
function encode(value: unknown) { return Buffer.from(canonical(value)).toString("base64"); }
function decode<T>(value: string): T { return JSON.parse(Buffer.from(value, "base64").toString("utf8")) as T; }
function combination<T>(values: T[]): T[][] {
  return values.reduce<T[][]>((sets, value) => [...sets, [value], ...sets.map(set => [...set, value])], []);
}
function labels<T extends string>(values: readonly T[]) { return [...new Set(values)].sort(); }
function accessible(binding: TrustedGraphBinding, node: Pick<GraphNode, "visibility" | "sharingClass">) {
  return binding.visibility.includes(node.visibility) && binding.sharing.includes(node.sharingClass);
}
function accessOf({ edge, from, to, source }: Adjacent): Access {
  const rows = [edge, from, to, source];
  return { visibility: labels(rows.map(row => row.visibility)), sharing: labels(rows.map(row => row.sharingClass)) };
}
function nodeId(generation: string, key: GraphNodeKey) { return identifier(generation, "node", nodeKey(key)); }
function adjacencyIndex(generation: string, direction: Direction, anchor: GraphNodeKey, relation: GraphEdge["relation"], access: Access) {
  return identifier(generation, direction, nodeKey(anchor), relation, access);
}

function incidentIndex(generation: string, anchor: GraphNodeKey) { return identifier(generation, "incident", nodeKey(anchor)); }
function maintenanceIndex(generation: string) { return identifier(generation, "pending-retirements"); }

function lessonIndex(generation: string, consumer: string, requiredKey: string, visibility: string, sharing: SharingClass) {
  return identifier(generation, "lesson-trigger", consumer, requiredKey, visibility, sharing);
}

export class MnemosLearningGraph implements KnowledgeGraph {
  #binding: TrustedGraphBinding | undefined;
  #lifetime = new AbortController();
  readonly #native: Pick<MnemosEvidenceClient, "request">;
  constructor(connection: Pick<MnemosEvidenceClient, "request">) { this.#native = connection; }

  capabilities() { return structuredClone(capabilities); }
  async open(binding: TrustedGraphBinding, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.#binding) throw new Error("graph-binding-already-open");
    if (binding.profile !== "local" || !binding.issuer || !binding.principal || !binding.scope.project || !binding.scope.origin ||
        !binding.sharing.length || binding.sharing.some(value => value !== "shareable" && value !== "local-only") ||
        !binding.visibility.length || labels(binding.visibility).length > 3)
      throw new Error("graph-binding-unsupported");
    this.#binding = structuredClone(binding);
    this.#lifetime = new AbortController();
  }
  async close() {
    this.#binding = undefined;
    this.#lifetime.abort();
  }
  private binding() {
    if (!this.#binding) throw new Error("graph-binding-unavailable");
    return this.#binding;
  }
  private async call(scope: GraphScope, command: MnemosOperation, signal: AbortSignal) {
    const reply = await this.#native.request(identifier("graph-stream", scope), command, signal);
    if (reply.state === "refused") throw new Error(`graph-store-${reply.code}`);
    return reply;
  }
  private async head<T extends Head = Head>(scope: GraphScope, signal: AbortSignal, slot = activeSlot) {
    const { checkpoint } = await this.call(scope, { operation: "checkpoint", slot }, signal);
    return checkpoint ? { value: decode<T>(checkpoint.value), token: checkpoint.token } : null;
  }
  private async record(scope: GraphScope, id: string, signal: AbortSignal) {
    return (await this.call(scope, { operation: "record", record: id }, signal)).records?.[0] ?? null;
  }
  private async rows(scope: GraphScope, type: string, indexes: string[], limit: number, signal: AbortSignal, cursor?: string) {
    const result = await this.call(scope, { operation: "query", type, indexes, limit, ...(cursor ? { cursor } : {}) }, signal);
    return { records: result.records ?? [], cursor: result.cursor };
  }

  private async rememberRetirements(scope: GraphScope, generation: string, references: GraphNodeKey[],
      known: Map<string, boolean>, signal: AbortSignal) {
    const ids = [...new Set(references.map(node => nodeId(generation, node)))].filter(id => !known.has(id));
    for (let offset = 0; offset < ids.length; offset += 32) {
      const group = ids.slice(offset, offset + 32);
      const page = await this.rows(scope, "retired", group, group.length, signal);
      if (page.cursor) throw new Error("graph-store-retirement-changed");
      const retired = new Set(page.records.map(row => row.draft.index));
      for (const id of group) known.set(id, retired.has(id));
    }
  }

  async activeProjection(signal: AbortSignal): Promise<Head | null> {
    const binding = this.binding();
    if (!binding.actions.length) throw new Error("graph-read-unauthorized");
    return (await this.head(binding.scope, AbortSignal.any([signal, this.#lifetime.signal])))?.value ?? null;
  }

  async beginRebuild(generation: string, signal: AbortSignal): Promise<{ state: "building" | "published" | "lost"; position: number }> {
    const binding = this.binding(), scope = binding.scope, slot = replacementSlot(generation);
    if (!binding.actions.includes("project")) throw new Error("graph-projection-unauthorized");
    signal = AbortSignal.any([signal, this.#lifetime.signal]);
    const staged = await this.head<ReplacementHead>(scope, signal, slot);
    const active = await this.head(scope, signal);
    if (staged?.value.published && active?.value.generation === generation)
      return { state: "published", position: active.value.position };
    const replaces = active?.value.generation ?? null;
    if (staged) {
      if (staged.value.replaces !== replaces) throw new Error("graph-generation-changed");
      if (staged.value.published) return { state: "lost", position: 0 };
      return { state: "building", position: staged.value.position };
    }
    await this.call(scope, { operation: "commit", retry: identifier("graph-rebuild-begin", generation, replaces),
      drafts: [], removals: [], checkpoints: [{ slot, value: encode({ generation, position: 0, replaces }) }] }, signal);
    return { state: "building", position: 0 };
  }

  async publishRebuild(generation: string, position: number, signal: AbortSignal) {
    const binding = this.binding(), scope = binding.scope, slot = replacementSlot(generation);
    if (!binding.actions.includes("project")) throw new Error("graph-projection-unauthorized");
    signal = AbortSignal.any([signal, this.#lifetime.signal]);
    const staged = await this.head<ReplacementHead>(scope, signal, slot);
    const active = await this.head(scope, signal);
    if (staged?.value.published && active?.value.generation === generation && staged.value.position === position) return;
    if (!staged?.token || staged.value.published || staged.value.replaces !== (active?.value.generation ?? null))
      throw new Error("graph-generation-changed");
    if (staged.value.position !== position || (active?.value.position ?? 0) > position)
      throw new Error("graph-rebuild-position-changed");
    await this.call(scope, { operation: "commit", retry: identifier("graph-rebuild-publish", generation, staged.token, active?.token ?? null),
      drafts: [], removals: [], checkpoints: [
        { slot: activeSlot, ...(active?.token ? { token: active.token } : {}), value: encode({ generation, position }) },
        { slot, token: staged.token, value: encode({ ...staged.value, published: true }) },
      ] }, signal);
  }

  projectReplacement(batch: OwnerEventBatch, signal: AbortSignal) {
    return this.projectBatch(batch, replacementSlot(batch.generation), signal);
  }

  project(batch: OwnerEventBatch, signal: AbortSignal) {
    return this.projectBatch(batch, activeSlot, signal);
  }

  private async projectBatch(batch: OwnerEventBatch, slot: string, signal: AbortSignal): Promise<ProjectionAck> {
    const binding = this.binding();
    validateGraphBatch(batch, binding);
    signal = AbortSignal.any([signal, this.#lifetime.signal]);
    if (batch.events.length > maximumEvents) throw new Error("graph-batch-limit");
    const scope = binding.scope, generation = batch.generation, position = batch.events.at(-1)!.sequence;
    const head = await this.head<Head | ReplacementHead>(scope, signal, slot);
    if (slot !== activeSlot) {
      const active = await this.head(scope, signal);
      if (!head || !("replaces" in head.value) || head.value.published ||
          head.value.replaces !== (active?.value.generation ?? null)) throw new Error("graph-generation-changed");
    } else if (!head && generation.startsWith(rebuildPrefix)) throw new Error("graph-generation-changed");
    if (head && head.value.generation !== generation) throw new Error("graph-generation-changed");
    const ack = { ...scope, generation, position };
    if ((head?.value.position ?? 0) > batch.expectedPosition) {
      if (!head || position > head.value.position) throw new Error("graph-replay-conflict");
      for (const { eventId, sequence, payloadDigest } of batch.events) {
        const original = await this.record(scope, identifier(generation, "event", eventId), signal);
        if (!original || original.draft.value !== encode({ sequence, payloadDigest }))
          throw new Error("graph-replay-conflict");
      }
      return { ...ack, replay: true };
    }
    if ((head?.value.position ?? 0) !== batch.expectedPosition) throw new Error("graph-position-gap");

    const drafts = new Map<string, MnemosDraft>(), removals = new Map<string, { id: string; revision: number }>();
    const read = async (id: string) => drafts.get(id) ?? (await this.record(scope, id, signal))?.draft ?? null;
    const write = (id: string, type: string, index: string, value: unknown) => drafts.set(id, { id, type, index, value: encode(value) });
    const assertNew = async (id: string, type: string, value: unknown) => {
      if (await read(identifier("retired", id))) throw new Error("graph-revision-retired");
      const old = await read(id);
      if (old && old.value !== encode(value)) throw new Error("graph-assertion-conflict");
      if (!old) write(id, type, id, value);
      return old === null;
    };
    const removeIndex = async (id: string) => {
      if (drafts.delete(id)) return;
      const row = await this.record(scope, id, signal);
      if (row) removals.set(id, { id, revision: row.revision });
    };
    const activeNode = async (key: GraphNodeKey) => {
      const id = nodeId(generation, key), row = await read(id);
      if (!row || await read(identifier("retired", id))) throw new Error("graph-node-unavailable");
      return decode<GraphNode>(row.value);
    };
    const retireEdge = async (id: string) => {
      if (await read(identifier("retired", id))) return;
      const stored = await read(id);
      if (stored) for (const index of decode<StoredEdge>(stored.value).indexes) await removeIndex(index);
      write(identifier("retired", id), "retired", id, true);
    };

    for (const event of batch.events) {
      signal.throwIfAborted();
      const eventRecord = identifier(generation, "event", event.eventId);
      if (await read(eventRecord)) throw new Error("graph-event-reused");
      write(eventRecord, "event", eventRecord, { sequence: event.sequence, payloadDigest: event.payloadDigest });
      switch (event.operation) {
        case "node-assert": {
          const value = event.value, id = nodeId(generation, value);
          if (await assertNew(id, "node", value) && value.lesson) {
            for (const keys of value.lesson.triggers) {
              const index = lessonIndex(generation, value.lesson.consumer, labels(keys)[0]!, value.visibility, value.sharingClass);
              write(identifier(id, index), "lesson-trigger", index, value);
            }
          }
          break;
        }
        case "node-retract": {
          // One tombstone withdraws any number of incident edges from the local read view.
          const id = nodeId(generation, event.value), tombstone = identifier("retired", id);
          if (!await read(tombstone)) {
            write(tombstone, "retired", id, true);
            write(identifier("prune", id), "prune", maintenanceIndex(generation), nodeKey(event.value));
          }
          break;
        }
        case "edge-assert": {
          const edge = event.value, id = identifier(generation, "edge", edge.id, edge.revision);
          const from = await activeNode(edge.from), to = await activeNode(edge.to), source = await activeNode(edge.source);
          const adjacent = { edge, from, to, source }, access = accessOf(adjacent);
          const indexes = new Map<string, { type: string; index: string; value: unknown }>();
          for (const [direction, anchor] of [["outgoing", from], ["incoming", to]] as const) {
            const index = adjacencyIndex(generation, direction, anchor, edge.relation, access);
            indexes.set(identifier("adjacent", id, index), { type: "adjacent", index, value: adjacent });
          }
          for (const anchor of [from, to, source]) {
            const index = incidentIndex(generation, anchor);
            indexes.set(identifier("incident", id, index), { type: "incident", index, value: id });
          }
          if (await assertNew(id, "edge", { value: edge, indexes: [...indexes.keys()] }))
            for (const [key, row] of indexes) write(key, row.type, row.index, row.value);
          break;
        }
        case "edge-retract":
          await retireEdge(identifier(generation, "edge", event.value.id, event.value.revision));
          break;
      }
    }
    if (drafts.size + removals.size + 1 > 256) throw new Error("graph-batch-cost");
    await this.call(scope, { operation: "commit", retry: identifier("graph-commit", batch), drafts: [...drafts.values()], removals: [...removals.values()],
      checkpoints: [{ slot, ...(head?.token ? { token: head.token } : {}), value: encode({ ...head?.value, generation, position }) }] }, signal);
    return { ...ack, replay: false };
  }

  async maintenanceNeedsReview(signal: AbortSignal) {
    const binding = this.binding();
    if (!binding.actions.includes("project")) throw new Error("graph-projection-unauthorized");
    signal = AbortSignal.any([signal, this.#lifetime.signal]);
    const head = await this.head(binding.scope, signal);
    if (!head) return false;
    return (await this.rows(binding.scope, "prune-issue", [maintenanceIndex(head.value.generation)], 1, signal)).records.length > 0;
  }

  /** Reclaim retired indexes a few at a time. The tombstone already controls visibility. */
  async prune(signal: AbortSignal) {
    const binding = this.binding(), scope = binding.scope;
    if (!binding.actions.includes("project")) throw new Error("graph-projection-unauthorized");
    signal = AbortSignal.any([signal, this.#lifetime.signal]);
    const head = await this.head(scope, signal);
    if (!head) return false;
    const { generation } = head.value;
    const [pending] = (await this.rows(scope, "prune", [maintenanceIndex(generation)], 1, signal)).records;
    if (!pending) return false;
    const node = decode<GraphNodeKey>(pending.draft.value);
    const incident = await this.rows(scope, "incident", [incidentIndex(generation, node)], 8, signal);
    const removals = new Map<string, { id: string; revision: number }>();
    const remove = async (id: string) => {
      if (removals.has(id)) return;
      const record = await this.record(scope, id, signal);
      if (record) removals.set(id, { id, revision: record.revision });
    };
    const missing: string[] = [];
    for (const entry of incident.records) {
      const edge = await this.record(scope, decode<string>(entry.draft.value), signal);
      if (!edge) missing.push(entry.draft.id);
      else for (const id of decode<StoredEdge>(edge.draft.value).indexes) await remove(id);
    }
    if (!incident.cursor || missing.length) {
      const original = await this.record(scope, nodeId(generation, node), signal);
      const value = original && decode<GraphNode>(original.draft.value);
      if (original && value?.lesson) for (const keys of value.lesson.triggers) {
        const index = lessonIndex(generation, value.lesson.consumer, labels(keys)[0]!, value.visibility, value.sharingClass);
        await remove(identifier(original.draft.id, index));
      }
      removals.set(pending.draft.id, { id: pending.draft.id, revision: pending.revision });
    }
    const values = [...removals.values()];
    // Preserve the damaged entries as evidence and let later retirements progress.
    const drafts = missing.length ? [{ id: identifier("prune-issue", pending.draft.id), type: "prune-issue",
      index: maintenanceIndex(generation), value: encode({ pending: pending.draft.id, missing }) }] : [];
    if (!head.token) throw new Error("graph-maintenance-position-unavailable");
    await this.call(scope, { operation: "commit", retry: identifier("graph-maintenance", head.token, values, drafts),
      drafts, removals: values, checkpoints: [{ slot: activeSlot, token: head.token, value: encode(head.value) }] }, signal);
    return true;
  }

  async retrieve(query: GraphLookup, signal: AbortSignal): Promise<LookupResult> {
    const binding = this.binding(), validation = validateGraphLookup(query, binding, capabilities);
    if (signal.aborted) return { version: GRAPH_PROTOCOL, state: "unavailable", reason: "cancelled" };
    if (validation === "unsupported")
      return { version: GRAPH_PROTOCOL, state: "unavailable", reason: "unsupported" };
    if (validation === "deadline") return { version: GRAPH_PROTOCOL, state: "unavailable", reason: "deadline" };
    const lifetime = this.#lifetime.signal;
    const bounded = AbortSignal.any([signal, lifetime, AbortSignal.timeout(Math.max(1, Math.min(query.deadlineAt - Date.now(), 30000)))]);
    try {
      return query.kind === "lineage" ? await this.lineage(binding, query, bounded) : await this.lessons(binding, query, bounded);
    }
    catch (error) {
      if (signal.aborted || lifetime.aborted) return { version: GRAPH_PROTOCOL, state: "unavailable", reason: "cancelled" };
      if (bounded.aborted) return { version: GRAPH_PROTOCOL, state: "unavailable", reason: "deadline" };
      if (error instanceof MnemosConnectionLost || error instanceof Error &&
          (error.message.startsWith("graph-store-") || error.message === "graph-adjacency-access-changed"))
        return { version: GRAPH_PROTOCOL, state: "unavailable", reason: "offline" };
      throw error;
    }
  }

  private async lessons(binding: TrustedGraphBinding, query: Extract<GraphLookup, { kind: "lessons" }>,
      signal: AbortSignal): Promise<LookupResult> {
    const scope = binding.scope, head = await this.head(scope, signal);
    const coverage = { ...scope, generation: head?.value.generation ?? "empty", position: head?.value.position ?? 0, replay: false };
    type Omission = Extract<LookupResult, { nodes: unknown }>["omission"];
    const matches: LessonMatch[] = [], nodes: GraphNode[] = [];
    const result = (omission?: Omission): LookupResult => ({ version: GRAPH_PROTOCOL, state: omission ? "degraded" : "ready",
      coverage, nodes, edges: [], matches, ...(omission ? { omission } : {}) });
    if (query.freshness.generation && query.freshness.generation !== coverage.generation ||
        (query.freshness.minimumPosition ?? 0) > coverage.position) return result("stale");
    if (!head) return result();
    const observed = new Set(labels([...query.observedKeys, `stage:${query.stage}`]));
    const indices = [...observed].flatMap(key => labels(binding.visibility).flatMap(visibility =>
      labels(binding.sharing).map(sharing => lessonIndex(coverage.generation, query.consumer, key, visibility, sharing))));
    const found = new Map<string, { node: GraphNode; keys: string[] }>();
    const inspected = new Set<string>(), retired = new Map<string, boolean>();
    let omission: Omission, scanned = 0;
    const scanLimit = query.maximumVisits + 128;
    selection: for (let offset = 0; offset < indices.length; offset += 32) {
      const group = indices.slice(offset, offset + 32);
      let cursor: string | undefined;
      do {
        const remaining = scanLimit - scanned;
        if (remaining < 1) { omission = "scan-limit"; break selection; }
        let page;
        try { page = await this.rows(scope, "lesson-trigger", group, Math.min(remaining, 32), signal, cursor); }
        catch (error) {
          if (!(error instanceof Error) || error.message !== "graph-store-cursor") throw error;
          return result("stale");
        }
        cursor = page.cursor;
        if (!page.records.length && cursor) return result("stale");
        const candidates = page.records.map(row => decode<GraphNode>(row.draft.value));
        if (candidates.some(node => !accessible(binding, node) || node.lesson?.consumer !== query.consumer))
          throw new Error("graph-adjacency-access-changed");
        await this.rememberRetirements(scope, coverage.generation, candidates, retired, signal);
        for (const node of candidates) {
          scanned++;
          const meta = node.lesson!, id = nodeId(coverage.generation, node);
          if (inspected.has(id) || retired.get(id)) continue;
          if (inspected.size === query.maximumVisits) { omission = "visit-limit"; break selection; }
          inspected.add(id);
          if (!meta.capabilities.every(capability => query.capabilities.includes(capability))) continue;
          const keys = meta.triggers.find(alternative => alternative.every(key => observed.has(key)));
          if (keys) found.set(id, { node, keys });
        }
      } while (cursor);
    }
    const newest = await this.head(scope, signal);
    if (!newest || digest(newest.value) !== digest(head.value)) return result("stale");
    for (const { node, keys } of [...found.values()].sort((left, right) => {
      if (left.node.id !== right.node.id) return left.node.id < right.node.id ? -1 : 1;
      return left.node.revision < right.node.revision ? -1 : Number(left.node.revision !== right.node.revision);
    })) {
      if (nodes.length === query.maximumItems) { omission = "item-limit"; break; }
      nodes.push(node);
      matches.push({ lesson: nodeKey(node), matchedKeys: keys });
      if (Buffer.byteLength(canonical(result("byte-limit"))) > query.maximumBytes) {
        nodes.pop(); matches.pop(); omission = "byte-limit"; break;
      }
    }
    return result(omission);
  }

  private async lineage(binding: TrustedGraphBinding, query: Extract<GraphLookup, { kind: "lineage" }>,
      bounded: AbortSignal): Promise<LookupResult> {
    const scope = binding.scope;
    const head = await this.head(scope, bounded);
    const coverage = { ...scope, generation: head?.value.generation ?? "empty",
      position: head?.value.position ?? 0, replay: false };
    const nodes = new Map<string, GraphNode>(), edges = new Map<string, GraphEdge>();
    type Omission = Extract<LookupResult, { nodes: unknown }>["omission"];
    const result = (omission?: Omission): LookupResult => ({ version: GRAPH_PROTOCOL, state: omission ? "degraded" : "ready",
      coverage, nodes: [...nodes.values()], edges: [...edges.values()], ...(omission ? { omission } : {}) });
    if (query.freshness.generation && query.freshness.generation !== coverage.generation ||
        (query.freshness.minimumPosition ?? 0) > coverage.position) return result("stale");
    if (!head) return result();
    const finalize = async (omission?: Omission) => {
      const newest = await this.head(scope, bounded);
      if (!newest || digest(newest.value) !== digest(head.value)) { nodes.clear(); edges.clear(); return result("stale"); }
      return result(omission);
    };
    const id = nodeId(coverage.generation, query.start), original = await this.record(scope, id, bounded);
    if (!original || await this.record(scope, identifier("retired", id), bounded)) return finalize();
    const start = decode<GraphNode>(original.draft.value);
    if (!accessible(binding, start)) return finalize();
    nodes.set(id, start);
    if (Buffer.byteLength(canonical(result("byte-limit"))) > query.maximumBytes) {
      nodes.clear();
      return finalize("byte-limit");
    }

    const queue: { node: GraphNode; depth: number }[] = [{ node: start, depth: 0 }];
    const access = combination(labels(binding.visibility)).flatMap(visibility =>
      combination(labels(binding.sharing)).map(sharing => ({ visibility, sharing })));
    const retired = new Map<string, boolean>([[id, false]]);
    const inactive = (reference: GraphNodeKey) => retired.get(nodeId(coverage.generation, reference)) === true;
    let scans = 0, visits = 0, omission: Omission;
    const scanLimit = query.maximumVisits + 128;
    traversal: for (const { node, depth } of queue) {
      if (depth >= query.maximumDepth) continue;
      for (const relation of query.relations) {
        const indexes = access.map(rule => adjacencyIndex(coverage.generation, query.direction, node, relation, rule));
        let cursor: string | undefined;
        do {
          const remaining = scanLimit - scans;
          if (remaining === 0) { omission = "scan-limit"; break traversal; }
          let page;
          try { page = await this.rows(scope, "adjacent", indexes, Math.min(32, remaining), bounded, cursor); }
          catch (error) {
            if (!(error instanceof Error) || error.message !== "graph-store-cursor") throw error;
            nodes.clear(); edges.clear();
            return result("stale");
          }
          cursor = page.cursor;
          if (!page.records.length && cursor) { nodes.clear(); edges.clear(); return result("stale"); }
          const adjacent = page.records.map(row => decode<Adjacent>(row.draft.value));
          if (adjacent.some(({ edge, from, to, source }) => ![edge, from, to, source].every(value => accessible(binding, value))))
            throw new Error("graph-adjacency-access-changed");
          await this.rememberRetirements(scope, coverage.generation, adjacent.flatMap(row => [row.from, row.to, row.source]), retired, bounded);
          for (const { edge, from, to, source } of adjacent) {
            scans++;
            if (inactive(from) || inactive(to) || inactive(source)) continue;
            if (visits === query.maximumVisits) { omission = "visit-limit"; break traversal; }
            visits++;
            const target = query.direction === "outgoing" ? to : from;
            if (query.targetKinds && !query.targetKinds.includes(target.kind)) continue;
            const key = nodeId(coverage.generation, target), relationship = identifier(edge.id, edge.revision);
            if (edges.has(relationship)) continue;
            const known = nodes.has(key);
            if (nodes.size + edges.size + 1 + Number(!known) > query.maximumItems) { omission = "item-limit"; break traversal; }
            if (!known) nodes.set(key, target);
            edges.set(relationship, edge);
            if (Buffer.byteLength(canonical(result("byte-limit"))) > query.maximumBytes) {
              if (!known) nodes.delete(key);
              edges.delete(relationship);
              omission = "byte-limit";
              break traversal;
            }
            if (!known) queue.push({ node: target, depth: depth + 1 });
          }
        } while (cursor);
      }
    }
    return finalize(omission);
  }
}
