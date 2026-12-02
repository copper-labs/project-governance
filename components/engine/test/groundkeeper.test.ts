import { test } from "node:test";
import assert from "node:assert/strict";
import { graphIntegrity, lessonUsage, type LessonReceipt } from "../src/groundkeeper.ts";
import type { TrustedGraphBinding } from "../src/learning-graph-port.ts";

const scope = { origin: "local", project: "example" };
const binding: TrustedGraphBinding = { scope, issuer: "harness", principal: "operator", profile: "local", actions: ["read"], visibility: ["project"], sharing: ["shareable"] };
const lesson = { id: "normalize-edit", revision: "2" };
const window = { lesson, start: 200, end: 400, cutoff: 600, positions: { harness: 2000, runner: 100 } };
const common = { ...scope, sharingClass: "shareable", visibility: "project" } as const;
const delivery = (position: number, task: string, occurredAt = 250): LessonReceipt => ({ ...common,
  kind: "delivery", owner: "harness", position, id: `delivery-${position}`, occurredAt,
  lesson, task, attempt: `attempt-${position}`, workerClass: "local" });
const historical: LessonReceipt = delivery(1, "last-month", 100);
const timely: LessonReceipt = delivery(2, "current");
const resumed: LessonReceipt = delivery(3, "current");
const application = (position: number, delivered: number, occurredAt: number): LessonReceipt => ({ ...common,
  kind: "use", owner: "harness", position, id: `use-${position}`, occurredAt,
  delivery: { owner: "harness", id: `delivery-${delivered}` }, attempt: `attempt-${delivered}`,
  candidate: "candidate", witness: "targeted-test" });

test("Groundkeeper binds usage to the original delivery and reproduces a past cutoff", () => {
  const old = application(4, 1, 120), late = application(5, 3, 290);
  const selfReport: LessonReceipt = { ...application(6, 2, 400), kind: "use", witness: "self-report" } as LessonReceipt;
  const hidden = { ...application(8, 3, 550), visibility: "private" };
  const check: LessonReceipt = { ...common, kind: "check", owner: "runner", id: "check-a", position: 2, occurredAt: 320,
    delivery: { owner: "harness", id: "delivery-3" }, attempt: "attempt-3", candidate: "candidate", independent: true, outcome: "fail" };
  const receipts = [historical, timely, resumed, old, old, late, selfReport, hidden, check, check];
  const previous = lessonUsage(binding, { ...window, positions: { harness: 4, runner: 1 } }, receipts);
  assert.equal(previous.delivered, 1);
  assert.equal(previous.observedUse, 0);
  assert.equal(previous.lastUse, 120);
  const next = lessonUsage(binding, window, receipts);
  assert.equal(next.delivered, 1);
  assert.equal(next.observedUse, 1);
  assert.equal(next.lastUse, 290);
  assert.equal(next.outcomes.fail, 1);
  assert.deepEqual(next, lessonUsage(binding, window, [...receipts].reverse()));
  assert.equal(lessonUsage(binding, { ...window, workerClass: "remote" }, receipts).share, null);
});

test("Groundkeeper exposes 500 deliveries with one observed use and filters hidden records first", () => {
  const delivered = Array.from({ length: 500 }, (_, i) => delivery(i + 1, `task-${i}`));
  const observations = delivered.slice(1).map((_, index): LessonReceipt => ({ ...common, kind: "observation",
    owner: "harness", id: `observation-${index}`, position: 501 + index, occurredAt: 300,
    delivery: { owner: "harness", id: `delivery-${index + 2}` }, attempt: `attempt-${index + 2}`, observation: "declined" }));
  const use = application(1200, 1, 290);
  const report = lessonUsage(binding, window, [...delivered, ...observations, use, use]);
  assert.equal(report.share, 1 / 500);
  assert.deepEqual(report.coverage, { observed: 1, open: 0, declined: 499, actionHidden: 0, unconfirmed: 0 });
  const restricted = lessonUsage(binding, window, [...delivered.slice(0, 499), { ...delivered[499]!, visibility: "private" }, ...observations, use]);
  assert.equal(restricted.delivered, 499);
  assert.equal(restricted.coverage.declined, 498);
  assert.throws(() => lessonUsage({ ...binding, actions: [] }, window, delivered), /groundkeeper-read-unauthorized/);
});

test("Groundkeeper distinguishes positive lag from an inaccessible or contradictory graph view", () => {
  const needed = { expected: "candidate-v2", observed: "candidate-v1", requiredPosition: 5 };
  assert.equal(graphIntegrity({ ...needed, observedPosition: 4, completeAtCutoff: false }), "pending");
  assert.equal(graphIntegrity({ ...needed, observedPosition: null, completeAtCutoff: false }), "unknown");
  assert.equal(graphIntegrity({ ...needed, observedPosition: 5, completeAtCutoff: false }), "unknown");
  assert.equal(graphIntegrity({ ...needed, observedPosition: 5, completeAtCutoff: true }), "mismatch");
  assert.equal(graphIntegrity({ ...needed, observed: needed.expected, observedPosition: 5, completeAtCutoff: true }), "match");
});
