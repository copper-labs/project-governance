/** The desktop host owns the lifetime of one local graph process. Project ledgers own the facts. */
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import { GRAPH_PROTOCOL, type GraphLookup, type GraphNodeKey, type GraphScope } from "./learning-graph-port.ts";
import { desktopGraphScope, latestDesktopGraphBatchSequence } from "./desktop-graph-outbox.ts";
import { runDesktopGroundkeeper } from "./desktop-groundkeeper.ts";
import { sweepDesktopRecurringFailures } from "./desktop-recurring-failures.ts";
import { desktopGraphCursor, pumpDesktopGraph } from "./desktop-graph-pump.ts";
import { MnemosConnectionLost, MnemosEvidenceClient, type MnemosOwnerArtifact } from "./mnemos-evidence-client.ts";
import { graphRebuildGeneration, MnemosLearningGraph } from "./mnemos-learning-graph.ts";

const initialGeneration = "local-graph-v2";
const batchesPerSync = 8;
type ProjectLookup =
  | (Omit<Extract<GraphLookup, { kind: "lineage" }>, "scope" | "start"> & { start: Omit<GraphNodeKey, keyof GraphScope> })
  | Omit<Extract<GraphLookup, { kind: "lessons" }>, "scope">;

export class DesktopLocalKnowledge {
  #connection: Promise<MnemosEvidenceClient> | undefined;
  #closed = false;
  readonly #artifact: MnemosOwnerArtifact;

  constructor(artifact: MnemosOwnerArtifact) { this.#artifact = { ...artifact }; }

  async sync(project: string, database: string, signal: AbortSignal) {
    return this.withProject(project, database, false, signal, async (store, graph, scope) => {
      let active = await graph.activeProjection(signal);
      const generation = active?.generation ?? initialGeneration;
      const acknowledged = desktopGraphCursor(store, scope, generation).position;
      if (acknowledged > (active?.position ?? 0)) {
        active = await graph.activeProjection(signal);
        if ((active?.generation ?? initialGeneration) !== generation)
          return { state: "pending" as const };
        if (acknowledged > (active?.position ?? 0)) {
          // Reconstruct the projection from its owner when the store has lost acknowledged writes.
          const replacement = graphRebuildGeneration(scope, digest({ active, acknowledged }));
          return this.rebuildProjection(store, graph, scope, replacement, signal);
        }
      }
      const cursor = await pumpDesktopGraph(store, graph, scope, generation, batchesPerSync, signal);
      return { state: "ready" as const, generation, position: cursor.position };
    });
  }

  /** An explicit, repeatable maintenance request replays only this project's owner journal. */
  async rebuild(project: string, database: string, operationId: string, signal: AbortSignal) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(operationId))
      throw new Error("desktop-graph-rebuild-operation-invalid");
    return this.withProject(project, database, false, signal, (store, graph, scope) =>
      this.rebuildProjection(store, graph, scope, graphRebuildGeneration(scope, operationId), signal));
  }

  private async rebuildProjection(store: Store, graph: MnemosLearningGraph, scope: GraphScope, requested: string,
      signal: AbortSignal) {
    const attempts = `graph-rebuild:${digest({ scope, requested })}`, kind = "knowledge-graph-rebuild-restarted";
    const current = () => (store.latestEvent(attempts, kind)?.detail as { generation: string } | undefined)?.generation ?? requested;
    const generation = current();
    const result = (state: "pending" | "ready") =>
      ({ state, generation, position: desktopGraphCursor(store, scope, generation).position });
    try {
      const acknowledged = desktopGraphCursor(store, scope, generation).position;
      const staged = await graph.beginRebuild(generation, signal);
      if (staged.state === "lost" || acknowledged > staged.position) {
        // The owner lost part of this replacement. Keep its original acknowledgements as history.
        return store.atomic(() => {
          if (current() === generation) {
            const replacement = graphRebuildGeneration(scope, digest({ generation, acknowledged, observed: staged.position }));
            store.appendEvent(attempts, kind, { generation: replacement });
          }
          return { state: "pending" as const, generation: current(), position: 0 };
        });
      }
      if (staged.state === "published") return result("ready");
      const target = { project: graph.projectReplacement.bind(graph) };
      const cursor = await pumpDesktopGraph(store, target, scope, generation, batchesPerSync, signal);
      if (cursor.ledgerSequence < latestDesktopGraphBatchSequence(store, scope))
        return result("pending");
      await graph.publishRebuild(generation, cursor.position, signal);
      return result("ready");
    } catch (error) {
      if (error instanceof Error && ["graph-store-conflict", "graph-rebuild-position-changed"].includes(error.message))
        return result("pending");
      throw error;
    }
  }

  async maintain(project: string, database: string, signal: AbortSignal) {
    return this.withProject(project, database, false, signal, async (_store, graph) => {
      for (let step = 0; step < 32; step++) {
        if (signal.aborted) return { state: "limited" as const };
        if (!await graph.prune(signal))
          return { state: await graph.maintenanceNeedsReview(signal) ? "needs-review" as const : "drained" as const };
      }
      return { state: "limited" as const };
    });
  }

  async audit(project: string, database: string, signal: AbortSignal, includeRecurring = true) {
    let recurring: ReturnType<typeof sweepDesktopRecurringFailures> | { state: "unavailable" } | undefined;
    if (includeRecurring && !this.#closed && !signal.aborted) try {
      const store = new Store(database);
      try {
        desktopGraphScope(store, project);
        recurring = sweepDesktopRecurringFailures(store, project, Date.now(), undefined, signal);
      } finally { store.close(); }
    } catch { recurring = { state: "unavailable" }; }
    const graphAudit = await this.withProject(project, database, false, signal, async (store, graph, scope) => {
      const generation = (await graph.activeProjection(signal))?.generation ?? initialGeneration;
      return runDesktopGroundkeeper(store, scope, generation, (query, signal) => graph.retrieve(query, signal), signal);
    });
    return recurring ? { ...graphAudit, recurring } : graphAudit;
  }

  async retrieve(project: string, database: string, query: ProjectLookup, signal: AbortSignal) {
    const now = Date.now();
    if (!Number.isSafeInteger(query.deadlineAt) || query.deadlineAt <= now)
      return { version: GRAPH_PROTOCOL, state: "unavailable" as const, reason: "deadline" as const };
    const deadline = AbortSignal.timeout(Math.min(query.deadlineAt - now, 30000));
    const bounded = AbortSignal.any([signal, deadline]);
    const result = await this.withProject(project, database, true, bounded, async (_store, graph, scope) => {
      const request = query.kind === "lineage" ? { ...query, scope, start: { ...query.start, ...scope } } : { ...query, scope };
      return graph.retrieve(request, bounded);
    });
    return deadline.aborted && !signal.aborted
      ? { version: GRAPH_PROTOCOL, state: "unavailable" as const, reason: "deadline" as const } : result;
  }

  private async withProject<T>(project: string, database: string, readOnly: boolean, signal: AbortSignal,
      run: (store: Store, graph: MnemosLearningGraph, scope: ReturnType<typeof desktopGraphScope>) => Promise<T>) {
    if (this.#closed || signal.aborted) return { version: GRAPH_PROTOCOL, state: "unavailable" as const, reason: "cancelled" as const };
    const connection = this.#connection ??= MnemosEvidenceClient.open(this.#artifact, AbortSignal.timeout(5000));
    let client: MnemosEvidenceClient;
    try { client = await connection; }
    catch {
      if (this.#connection === connection) this.#connection = undefined;
      return { version: GRAPH_PROTOCOL, state: "unavailable" as const, reason: "offline" as const };
    }
    if (this.#closed || signal.aborted) return { version: GRAPH_PROTOCOL, state: "unavailable" as const, reason: "cancelled" as const };
    const store = new Store(database, { readOnly });
    const graph = new MnemosLearningGraph(client);
    try {
      const scope = desktopGraphScope(store, project);
      await graph.open({ scope, profile: "local", issuer: "project-governance", principal: "desktop-operator",
        actions: readOnly ? ["read"] : ["read", "project"], visibility: ["project"], sharing: ["shareable", "local-only"] }, signal);
      const result = await run(store, graph, scope);
      if (result && typeof result === "object" && "state" in result && result.state === "unavailable" &&
          "reason" in result && result.reason === "offline") throw new MnemosConnectionLost();
      return result;
    } catch (error) {
      if (signal.aborted) return { version: GRAPH_PROTOCOL, state: "unavailable" as const, reason: "cancelled" as const };
      if (!(error instanceof MnemosConnectionLost)) throw error;
      // Preserve the owner cursor. The next call explicitly reopens and replays the original batch.
      if (this.#connection === connection) {
        await client.close();
        if (this.#connection === connection) this.#connection = undefined;
      }
      return { version: GRAPH_PROTOCOL, state: "unavailable" as const, reason: "offline" as const };
    } finally { await graph.close(); store.close(); }
  }

  async close() {
    this.#closed = true;
    const connection = this.#connection;
    if (!connection) return;
    const client = await connection.catch(() => null);
    await client?.close();
    this.#connection = undefined;
  }
}
