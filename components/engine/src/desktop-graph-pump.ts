/** Deliver committed graph assertions in order. The owner ledger survives a missing or failed graph. */
import type { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import { graphScopeEquals, type GraphScope, type KnowledgeGraph } from "./learning-graph-port.ts";
import { nextDesktopGraphBatch } from "./desktop-graph-outbox.ts";

const kind = "knowledge-graph-ack";
interface Cursor { ledgerSequence: number; position: number }
const acknowledgementStream = (scope: GraphScope, generation: string) => `graph-ack:${digest({ scope, generation })}`;

export function desktopGraphCursor(store: Store, scope: GraphScope, generation: string): Cursor {
  return store.latestEvent(acknowledgementStream(scope, generation), kind)?.detail as Cursor ?? { ledgerSequence: 0, position: 0 };
}

export async function pumpDesktopGraph(store: Store, graph: Pick<KnowledgeGraph, "project">, scope: GraphScope,
    generation: string, maximumBatches: number, signal: AbortSignal) {
  if (!generation || !Number.isSafeInteger(maximumBatches) || maximumBatches < 1 || maximumBatches > 32)
    throw new Error("Desktop graph pump bounds are invalid");
  const stream = acknowledgementStream(scope, generation);
  const read = () => desktopGraphCursor(store, scope, generation);
  let cursor = read();
  for (let sent = 0; sent < maximumBatches; sent++) {
    signal.throwIfAborted();
    const next = nextDesktopGraphBatch(store, scope, generation, cursor.ledgerSequence);
    if (!next) break;
    if (next.batch.expectedPosition !== cursor.position) throw new Error("Desktop graph owner position is discontinuous");
    const target = next.batch.events.at(-1)!.sequence;
    // A transport failure leaves the cursor at the previous verified acknowledgment.
    const ack = await graph.project(next.batch, signal);
    if (!graphScopeEquals(ack, scope) || ack.generation !== generation || ack.position !== target)
      throw new Error("Desktop graph acknowledgment does not match the batch");
    cursor = store.atomic(() => {
      const latest = read();
      if (latest.ledgerSequence >= next.ledgerSequence) return latest;
      if (latest.ledgerSequence !== cursor.ledgerSequence || latest.position !== cursor.position)
        throw new Error("Desktop graph cursor changed");
      const updated = { ledgerSequence: next.ledgerSequence, position: target };
      store.appendEvent(stream, kind, updated, digest({ kind, stream, ...updated }));
      return updated;
    });
  }
  return cursor;
}
