import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { desktopGraphScope, enqueueDesktopPlan } from "../src/desktop-graph-outbox.ts";
import { pumpDesktopGraph } from "../src/desktop-graph-pump.ts";
import { digest } from "../src/core.ts";
import type { OwnerEventBatch } from "../src/learning-graph-port.ts";

test("graph outbox replays the exact batch after a lost acknowledgment", async t => {
  const root = mkdtempSync(join(tmpdir(), "desktop-graph-pump-")), db = join(root, "harness.db");
  let store = new Store(db);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = "fixture-project", scope = desktopGraphScope(store, project), generation = "first", signal = AbortSignal.timeout(5000);
  const task = store.createTask("Do not put this goal in the graph", []);
  const plan = { version: 1 as const, path: "docs/exec-plans/active/fixture.md", batch: "B1", definition_digest: digest("plan") };
  store.atomic(() => enqueueDesktopPlan(store, project, digest("approval"), task.taskId, task.version, plan));
  const requests: OwnerEventBatch[] = [];
  const ack = { ...scope, generation, position: 3, replay: true };
  const graph = {
    async project(batch: OwnerEventBatch) {
      requests.push(batch);
      if (requests.length === 1) throw new Error("Lost delivery acknowledgment");
      return ack;
    },
  };
  await assert.rejects(pumpDesktopGraph(store, graph, scope, generation, 1, signal), /Lost delivery/);
  store.close(); store = new Store(db);
  await assert.rejects(pumpDesktopGraph(store, { async project() { return { ...ack, position: 2 }; } },
    scope, generation, 1, signal), /does not match/);
  assert.equal((await pumpDesktopGraph(store, graph, scope, generation, 1, signal)).position, 3);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal((await pumpDesktopGraph(store, graph, scope, generation, 2, signal)).position, 3);
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /Do not put this goal|fixture\.md/);
});
