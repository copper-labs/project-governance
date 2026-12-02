import assert from "node:assert/strict";
import test from "node:test";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "../src/core.ts";
import { recallDecisionKind, recallDeliveryKind, recallDisproofKind } from "../src/desktop-learning-recall.ts";
import { readDesktopLearningTelemetry } from "../src/desktop-learning-telemetry.ts";

test("learning telemetry counts selected, delivered and disproved at their own evidence levels", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const project = "local";
  const decision = (operation: string, mode: "shadow" | "pilot", state: string, task = "same", owner = project) =>
    store.appendEvent(task, recallDecisionKind, { operation, mode, project: owner, outcome: { state }, lookupMs: 5 },
      digest({ kind: recallDecisionKind, operation }));
  const delivery = (operationId: string, decision: string, task = "same") =>
    store.appendEvent(task, recallDeliveryKind, { project, operationId, decision },
      digest({ kind: recallDeliveryKind, operationId }));
  const start = Date.now() - 100;
  const shadow = decision("one", "shadow", "selected");
  delivery("one", shadow.eventId);
  const pilot = decision("two", "pilot", "selected");
  const confirmed = delivery("two", pilot.eventId);
  store.appendEvent("same", recallDisproofKind, { project, delivery: confirmed.eventId });
  store.appendEvent("same", recallDisproofKind, { project, delivery: confirmed.eventId });
  decision("three", "shadow", "missing-observation", "elsewhere");
  decision("four", "shadow", "selected", "other-project", "other-owner");
  const misplaced = decision("five", "pilot", "selected", "different");
  delivery("five", misplaced.eventId, "same");
  const report = readDesktopLearningTelemetry(store, project, start, Date.now() + 50);
  assert.equal(report.assignments, 4);
  assert.equal(report.outcomes.selected, 3);
  assert.equal(report.outcomes["missing-observation"], 1);
  assert.equal(report.pilot, 2);
  assert.equal(report.delivered, 1);
  assert.equal(report.disproved, 1);
  assert.equal(report.lookupP95Ms, 5);
  assert.equal(report.partial, false);
});
