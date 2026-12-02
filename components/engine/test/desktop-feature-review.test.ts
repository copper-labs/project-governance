import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "../src/core.ts";
import type { DesktopEnrollment } from "../src/desktop-api-v1.ts";
import { previewDesktopFeatureReview } from "../src/desktop-feature-review.ts";
import { remoteRepairIntentId } from "../src/desktop-remote-repair.ts";

test("feature-review refuses authoring operation IDs before reading the reviewer route", async t => {
  const directory = mkdtempSync(join(tmpdir(), "desktop-feature-review-"));
  const database = join(directory, "tasks.sqlite");
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const store = new Store(database);
  const task = store.createTask("Verify a bounded change", []);
  const local = randomUUID(), hosted = randomUUID();
  store.appendEvent(task.taskId, "local-proposal-intent", {}, digest({ kind: "local-proposal-intent", operationId: local }));
  store.appendEvent(task.taskId, "desktop-remote-repair", {}, remoteRepairIntentId(hosted));
  store.close();

  const enrollment = { database } as DesktopEnrollment;
  const request = { taskId: task.taskId, revision: task.version, session: `desktop:${randomUUID()}` };
  for (const operationId of [local, hosted])
    await assert.rejects(previewDesktopFeatureReview(enrollment, { ...request, operationId }), /desktop-feature-review-author-conflict/);
  await assert.rejects(previewDesktopFeatureReview(enrollment, { ...request, operationId: randomUUID() }),
    /desktop-feature-review-route-unavailable/);
});
