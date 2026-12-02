import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { desktopGraphScope, enqueueDesktopPlan, nextDesktopGraphBatch } from "../src/desktop-graph-outbox.ts";
import { runDesktopGroundkeeper } from "../src/desktop-groundkeeper.ts";
import { pumpDesktopGraph } from "../src/desktop-graph-pump.ts";
import { digest } from "../src/core.ts";
import type { GraphEdge, GraphLookup, LookupResult } from "../src/learning-graph-port.ts";

test("groundkeeper/integrity", async t => {
  const root = mkdtempSync(join(tmpdir(), "groundkeeper-integrity-")), path = join(root, "tasks.db");
  let store = new Store(path);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const scope = desktopGraphScope(store, "fixture"), generation = "fixture-v1";
  const expected = new Map<string, GraphEdge>();
  let last = 0;
  const add = (index: number) => {
    store.atomic(() => enqueueDesktopPlan(store, scope.project, digest(index), `task-${index}`, 1, {
      version: 1, path: `docs/exec-plans/active/${index}.md`, batch: "B1", definition_digest: digest(index),
    }));
    const next = nextDesktopGraphBatch(store, scope, generation, last)!;
    last = next.ledgerSequence;
    const assertion = next.batch.events.find(event => event.operation === "edge-assert")!;
    expected.set(assertion.value.from.id, assertion.value);
    return assertion;
  };
  const first = add(1);
  for (let index = 2; index <= 6; index++) add(index);
  let committed = 0, defect: "missing" | "other-endpoint" | null = "missing";
  let reachable = true;
  const samples: string[] = [], signal = new AbortController().signal;
  const read = async (query: GraphLookup): Promise<LookupResult> => {
    if (!reachable) return { version: 2, state: "unavailable", reason: "offline" };
    assert.equal(query.kind, "lineage");
    const id = query.start.id, edge = expected.get(id)!;
    assert.ok(edge);
    samples.push(id);
    const visible = id === "task-1" && defect === "missing" ? [] : id === "task-1" && defect === "other-endpoint"
      ? [{ ...edge, to: { ...edge.to, id: "different-plan" } }] : [edge];
    return { version: 2, state: "ready", coverage: { ...scope, generation, position: committed, replay: false }, nodes: [], edges: visible };
  };
  const audit = () => runDesktopGroundkeeper(store, scope, generation, read, signal);
  assert.equal((await audit()).state, "pending");
  const finding = `groundkeeper-finding:${digest({ scope, event: first.eventId })}`;
  assert.equal(store.latestEvent(finding, "groundkeeper-integrity-finding"), null);
  committed = 18;
  assert.deepEqual(await audit(), { state: "needs-review", observations: 2, openFindings: 1 });
  assert.equal(store.events(finding).length, 1, "Two lanes coalesce the same missing relationship");
  store.close();
  store = new Store(path);
  for (let index = 7; index <= 12; index++) {
    add(index);
    committed = index * 3;
    await audit();
  }
  assert.ok(Array.from({ length: 6 }, (_, index) => `task-${index + 1}`).every(id => samples.includes(id)));
  assert.equal(store.events(finding).length, 1);
  defect = "other-endpoint";
  for (let index = 0; index < 12; index++) await audit();
  assert.equal(store.events(finding).length, 1, "A changed endpoint keeps the same issue open");
  defect = null;
  for (let index = 0; index < 18; index++) await audit();
  assert.equal((store.latestEvent(finding, "groundkeeper-integrity-finding")?.detail as { result: string }).result, "match");
  assert.equal((await audit()).openFindings, 0);
  const acknowledge = () => pumpDesktopGraph(store, {
    project: async batch => ({ ...scope, generation, position: batch.events.at(-1)!.sequence, replay: false }),
  }, scope, generation, 32, signal);
  await acknowledge();
  assert.equal((await audit()).state, "ready");
  add(13);
  committed = 39;
  assert.equal((await audit()).state, "pending", "A comparable sample does not settle the unacknowledged owner position");
  await acknowledge();
  assert.equal((await audit()).state, "ready");
  reachable = false;
  assert.equal((await audit()).state, "unknown", "No comparable read means unknown even at an acknowledged owner position");
});

test("a truncated comparison leaves Groundkeeper unknown while the sweep advances", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const scope = desktopGraphScope(store, "fixture"), generation = "fixture-v1", signal = new AbortController().signal;
  const edges = new Map<string, GraphEdge>();
  let after = 0;
  const add = (task: string) => {
    store.atomic(() => enqueueDesktopPlan(store, scope.project, digest(task), task, 1, {
      version: 1, path: "docs/exec-plans/active/task.md", batch: "B1", definition_digest: digest(task),
    }));
    const next = nextDesktopGraphBatch(store, scope, generation, after)!;
    after = next.ledgerSequence;
    edges.set(task, next.batch.events.find(event => event.operation === "edge-assert")!.value);
  };
  add("large");
  add("later");
  const acknowledge = () => pumpDesktopGraph(store, {
    project: async batch => ({ ...scope, generation, position: batch.events.at(-1)!.sequence, replay: false }),
  }, scope, generation, 8, signal);
  let position = (await acknowledge()).position;
  const observed = new Set<string>();
  let limited = "large";
  let found = false;
  const audit = () => runDesktopGroundkeeper(store, scope, generation, async query => {
    assert.equal(query.kind, "lineage");
    const task = query.start.id, truncated = task === limited;
    observed.add(task);
    return { version: 2, state: truncated ? "degraded" : "ready",
      coverage: { ...scope, generation, position, replay: false },
      nodes: [], edges: truncated && !found ? [] : [edges.get(task)!], ...(truncated ? { omission: "visit-limit" } : {}) };
  }, signal);
  for (let pass = 0; pass < 6; pass++)
    assert.equal((await audit()).state, "unknown");
  assert.ok(observed.has("later"));
  found = true;
  for (let pass = 0; pass < 6; pass++) await audit();
  assert.deepEqual(await audit(), { state: "ready", observations: 1, openFindings: 0 });

  // The sweep already captured its cutoff. A later bounded miss must survive that sweep.
  limited = "new-after-cutoff";
  found = false;
  add(limited);
  position = (await acknowledge()).position;
  for (let pass = 0; pass < 7; pass++)
    assert.equal((await audit()).state, "unknown");
  assert.ok(observed.has(limited));
  found = true;
  for (let pass = 0; pass < 8; pass++) await audit();
  assert.equal((await audit()).state, "ready");
});
