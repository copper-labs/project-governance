import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../../harness/src/store/store.ts";
import { desktopLessonUsageReport, retainDesktopLessonCheck, retainDesktopLessonDelivery } from "../src/desktop-lesson-usage.ts";
import { digest } from "../src/core.ts";
import type { DesktopEnrollment } from "../src/desktop-api-v1.ts";
import { enqueueDesktopLesson } from "../src/desktop-graph-outbox.ts";
import { readDesktopLessonReviewPage, type LessonRevision } from "../src/desktop-lessons.ts";
import { verifyRepairPair } from "../src/desktop-repair-record.ts";

test("groundkeeper/lesson-evidence", t => {
  const root = mkdtempSync(join(tmpdir(), "groundkeeper-lesson-")), database = join(root, "harness.db");
  const store = new Store(database);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const projectId = randomUUID(), taskId = randomUUID(), proposalOperation = randomUUID(), session = "desktop:" + randomUUID();
  const planDigest = digest("approved plan"), comparisonDigest = digest("original check environment");
  const file = "replay.ts", before = digest("broken source"), after = digest("repaired source"), revision = 2;
  const check = (candidate: string) => ({
    comparisonDigest, verification: { item: "Replay.V", stage: "batch", planDigest },
    proof: { task_revision: String(revision), declaration_digest: digest("original check"), subject_digest: digest({ file, candidate }) },
    candidate: [{ path: file, expected: candidate }],
  });
  const failedCheck = store.appendEvent(taskId, "check-defect", check(before), digest("failed check")).eventId;
  const operation = digest({ kind: "desktop-proposal-apply", taskId, proposalOperation });
  store.appendEvent(taskId, "local-proposal-intent", { planDigest, session },
    digest({ kind: "local-proposal-intent", operationId: proposalOperation }));
  store.appendEvent(taskId, "local-proposal-apply-intent", { candidate: file, before, proposalDigest: after, session, revision }, operation);
  store.appendEvent(taskId, "local-proposal-applied", { state: "applied", proposal: proposalOperation, candidate: after },
    digest({ kind: "local-proposal-applied", operation }));
  const passingCheck = store.appendEvent(taskId, "check-qualified", check(after), digest("passing check")).eventId;
  const repair = verifyRepairPair(store, { taskId, revision, session, proposalOperation, failedCheck, passingCheck });
  store.appendEvent(taskId, "repair-verified", repair, repair.id);
  const lessonId = randomUUID(), stream = "lesson:" + digest({ project: projectId, id: lessonId });
  const lesson: LessonRevision = { id: lessonId, project: projectId, repair: repair.id, revision: "1",
    contentDigest: digest("approved scope"), consumer: "local-coding", capabilities: ["direct-proposal"], triggers: [["check:replay.order"]],
    diagnostic: "Replay reorders edits", action: "Keep arrival order", exclusions: "Explicit sorting", verification: "Replay a mixed queue" };
  store.appendEvent(stream, "lesson-draft", lesson);
  store.appendEvent(stream, "lesson-decision", { lesson: lessonId, lessonRevision: "1", sequence: 1, state: "active", command: randomUUID() });
  const ack = store.appendEvent(stream, "lesson-acknowledged", { decision: 1, digest: lesson.contentDigest });
  enqueueDesktopLesson(store, projectId, ack.eventId, lesson, repair);
  const enrollment = { projectId, database, applicationRegistry: join(root, "runtime.db") } as DesktopEnrollment;
  const end = Date.now() + 1000, window = { start: 0, end, cutoff: end };
  const original = readDesktopLessonReviewPage(enrollment, window);
  assert.deepEqual(original.rows, []);
  store.appendEvent(taskId, "check-defect", { ...check(after), comparisonDigest: digest("different runner environment") });
  assert.deepEqual(readDesktopLessonReviewPage(enrollment, window).rows, []);
  const opposing = store.appendEvent(taskId, "check-defect", check(after), digest("contradictory check"));
  const current = readDesktopLessonReviewPage(enrollment, window);
  assert.equal(current.rows.length, 1);
  assert.equal(current.rows[0]?.delivered, 0);
  assert.deepEqual(current.rows[0]?.evidenceIssue, { state: "contradicted", originalCheck: passingCheck, opposingCheck: opposing.eventId });
  assert.deepEqual(readDesktopLessonReviewPage(enrollment, { ...window, ledgerPosition: opposing.seq }), current);
  assert.deepEqual(readDesktopLessonReviewPage(enrollment, { ...window, ledgerPosition: opposing.seq - 1 }).rows, []);
  assert.deepEqual(readDesktopLessonReviewPage(enrollment, { ...window, sourcePosition: original.sourcePosition, ledgerPosition: original.ledgerPosition }), original);
  const databaseFixture = new DatabaseSync(database);
  try {
    const replace = databaseFixture.prepare("UPDATE ledger SET detail=? WHERE event_id=?");
    replace.run(JSON.stringify({ ...repair, planDigest: digest("different plan") }), repair.id);
    assert.deepEqual(readDesktopLessonReviewPage(enrollment, window).rows[0]?.evidenceIssue, { state: "unavailable" });
    replace.run(JSON.stringify(repair), repair.id);
  } finally { databaseFixture.close(); }
  store.appendEvent(taskId, "check-defect", check(after), "invalid synthetic check reference");
  assert.deepEqual(readDesktopLessonReviewPage(enrollment, window).rows[0]?.evidenceIssue, { state: "unavailable" });
  const oppositeFailure = store.appendEvent(taskId, "check-qualified", check(before), digest("original failing candidate passed"));
  const replaced = { ...lesson, revision: "2", contentDigest: digest("revised lesson scope") };
  store.appendEvent(stream, "lesson-draft", replaced);
  store.appendEvent(stream, "lesson-decision", { lesson: lessonId, lessonRevision: "2", sequence: 2, state: "active", command: randomUUID() });
  const replacement = store.appendEvent(stream, "lesson-acknowledged", { decision: 2, digest: replaced.contentDigest });
  enqueueDesktopLesson(store, projectId, replacement.eventId, replaced, repair, "1");
  const findings = readDesktopLessonReviewPage(enrollment, window);
  assert.equal(findings.rows.length, 1);
  assert.equal(findings.rows[0]?.revision, "2");
  assert.deepEqual(findings.rows[0]?.evidenceIssue, { state: "contradicted", originalCheck: failedCheck, opposingCheck: oppositeFailure.eventId });
  assert.deepEqual(readDesktopLessonReviewPage(enrollment, { ...window, ledgerPosition: opposing.seq }), current);
  store.appendEvent(stream, "lesson-decision", { lesson: lessonId, lessonRevision: "2", sequence: 3, state: "withdrawn", command: randomUUID() });
  assert.deepEqual(readDesktopLessonReviewPage(enrollment, window).rows, []);
});

test("groundkeeper/usage-receipts", async t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const project = "project", lesson = { id: "lesson", revision: "1" };
  const completed = "2026-11-22T08:00:00.000Z", start = Date.parse(completed) - 1, end = start + 500000;
  const window = { start, end, cutoff: end };
  for (let n = 0; n < 500; n++)
    retainDesktopLessonDelivery(store, project, `task-${n}`, `attempt-${n}`, lesson, "local-model", completed);
  retainDesktopLessonDelivery(store, project, "task-0", "retry-0", lesson, "local-model", completed);
  retainDesktopLessonDelivery(store, project, "task-0", "retry-0", lesson, "local-model", completed);
  const original = desktopLessonUsageReport(store, project, lesson, window);
  assert.equal(original.delivered, 500);
  assert.equal(original.observedUse, 0);
  assert.equal(original.coverage.unconfirmed, 500);
  assert.equal(original.outcomes.missing, 501, "Outcomes keep distinct attempts even when delivery counts a task once");
  assert.equal(original.partial, false);
  assert.equal(desktopLessonUsageReport(store, "other-project", lesson, window).delivered, 0);
  assert.equal(desktopLessonUsageReport(store, project, { ...lesson, revision: "2" }, window).delivered, 0);

  retainDesktopLessonDelivery(store, project, "task-0", "retry-0", lesson, "local-model", "invalid timestamp");
  const flagged = desktopLessonUsageReport(store, project, lesson, window);
  assert.equal(flagged.delivered, 500);
  assert.equal(flagged.partial, true);
  assert.deepEqual(desktopLessonUsageReport(store, project, lesson, { ...window, position: original.position }), original);
  await t.test("independent check outcomes need a qualified lesson witness before they count as use", verifyLessonCheckReceipts);
});

test("a busy old lesson retains recent deliveries and a pinned report ignores a late backdated receipt", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const project = "project", lesson = { id: "old-lesson", revision: "1" };
  for (let n = 0; n < 4100; n++)
    retainDesktopLessonDelivery(store, project, `old-${n}`, `old-attempt-${n}`, lesson, "local-model", "2026-05-01T00:00:00Z");
  retainDesktopLessonDelivery(store, project, "recent", "recent", lesson, "local-model", "2026-11-19T00:00:00Z");
  const cutoff = Date.parse("2026-11-22T00:00:00Z");
  const window = { start: Date.parse("2026-11-01T00:00:00Z"), end: cutoff, cutoff };
  const usagePosition = store.ledgerPosition();
  store.appendEvent("another-task", "task-note", {});
  const ledgerPosition = store.ledgerPosition();
  const first = desktopLessonUsageReport(store, project, lesson, { ...window, ledgerPosition });
  assert.equal(first.position, usagePosition);
  assert.equal(first.delivered, 1);
  assert.equal(first.partial, true);
  retainDesktopLessonDelivery(store, project, "late", "late", lesson, "local-model", "2026-11-20T00:00:00Z");
  assert.deepEqual(desktopLessonUsageReport(store, project, lesson, { ...window, ledgerPosition }), first);
  assert.equal(desktopLessonUsageReport(store, project, lesson, window).delivered, 2);
});

async function verifyLessonCheckReceipts(t: TestContext) {
  const cases: { name: string; kind: "check-qualified" | "check-defect"; lessonWitness: boolean;
    pass: number; fail: number; use: number; replacement?: true; candidateChanged?: true; earlierPass?: true;
    sourceUnqualified?: true; mismatch?: "item" | "declaration" | "comparison" }[] = [
    { name: "non-witness pass", kind: "check-qualified", lessonWitness: false, pass: 1, fail: 0, use: 0 },
    { name: "witness failure", kind: "check-defect", lessonWitness: true, pass: 0, fail: 1, use: 0 },
    { name: "witness pass", kind: "check-qualified", lessonWitness: true, pass: 1, fail: 0, use: 1 },
    { name: "different applied proposal", kind: "check-qualified", lessonWitness: true, replacement: true, pass: 0, fail: 0, use: 0 },
    { name: "candidate changed after application", kind: "check-qualified", lessonWitness: true, candidateChanged: true, pass: 0, fail: 0, use: 0 },
    { name: "previous candidate also passed", kind: "check-qualified", lessonWitness: true, earlierPass: true, pass: 1, fail: 0, use: 0 },
    { name: "unqualified witness source", kind: "check-qualified", lessonWitness: true, sourceUnqualified: true, pass: 1, fail: 0, use: 0 },
    { name: "different item", kind: "check-qualified", lessonWitness: true, mismatch: "item", pass: 1, fail: 0, use: 0 },
    { name: "different declaration", kind: "check-qualified", lessonWitness: true, mismatch: "declaration", pass: 1, fail: 0, use: 0 },
    { name: "different environment", kind: "check-qualified", lessonWitness: true, mismatch: "comparison", pass: 1, fail: 0, use: 0 },
  ];
  for (const scenario of cases) await t.test(scenario.name, t => {
    const store = new Store(":memory:");
    t.after(() => store.close());
    const project = "project", task = "receiver", lesson = { id: "lesson", revision: "1" };
    const attempt = "delivered", latest = scenario.replacement ? "different-proposal" : attempt;
    const item = "Replay.V", stage = "batch", path = "queue.ts";
    const planDigest = digest("plan"), declaration = digest("check"), comparison = digest("environment");
    const before = digest("sort"), after = digest("preserve arrival order");
    const checkDetail = (candidate: string, lessonWitness: boolean) => ({
      verification: { item, planDigest, lessonWitness },
      proof: { stage, task_revision: "1", subject_digest: digest({ candidate }), declaration_digest: declaration },
      candidate: [{ path, expected: candidate }], comparisonDigest: comparison,
    });
    const source = store.appendEvent("repair", scenario.sourceUnqualified ? "check-defect" : "check-qualified", checkDetail(after, true)).eventId;
    if (scenario.earlierPass) store.appendEvent(task, "check-qualified", checkDetail(before, true));
    const failedCheck = store.appendEvent(task, "check-defect", checkDetail(before, true)).eventId;
    store.appendEvent(task, "local-proposal-intent", { operationId: attempt, revision: 1, planDigest, stage },
      digest({ kind: "local-proposal-intent", operationId: attempt }));
    const delivery = store.appendEvent(task, "lesson-delivered", {
      lesson: lesson.id, revision: lesson.revision, operationId: attempt, failedCheck,
      witness: { item, declaration, comparison, source },
    }, digest({ kind: "lesson-delivered", operationId: attempt }));
    retainDesktopLessonDelivery(store, project, task, attempt, lesson, "local-model", delivery.createdAt);
    const operation = digest({ kind: "desktop-proposal-apply", taskId: task, proposalOperation: latest });
    store.appendEvent(task, "local-proposal-apply-intent", { candidate: path, before }, operation);
    store.appendEvent(task, "local-proposal-applied", { state: "applied", proposal: latest, candidate: after },
      digest({ kind: "local-proposal-applied", operation }));
    const result = checkDetail(scenario.candidateChanged ? digest("edited after apply") : after, scenario.lessonWitness);
    if (scenario.mismatch === "item") result.verification.item = "Replay.Other";
    if (scenario.mismatch === "declaration") result.proof.declaration_digest = digest("other check");
    if (scenario.mismatch === "comparison") result.comparisonDigest = digest("other environment");
    const checked = store.appendEvent(task, scenario.kind, result);
    retainDesktopLessonCheck(store, project, task, checked.eventId);
    const firstPosition = store.ledgerPosition();
    retainDesktopLessonCheck(store, project, task, checked.eventId);
    assert.equal(store.ledgerPosition(), firstPosition, "An identical check receipt adds no events");
    const end = Date.parse(checked.createdAt) + 1000, window = { start: end - 60000, end, cutoff: end };
    const view = desktopLessonUsageReport(store, project, lesson, window);
    assert.equal(view.delivered, 1);
    assert.equal(view.observedUse, scenario.use);
    assert.deepEqual(view.outcomes, { pass: scenario.pass, fail: scenario.fail, inconclusive: 0,
      missing: Number(Boolean(scenario.replacement || scenario.candidateChanged)) });
    assert.equal(view.partial, false);
    retainDesktopLessonDelivery(store, project, task, attempt, lesson, "local-model",
      new Date(Date.parse(delivery.createdAt) + 1).toISOString());
    const changed = desktopLessonUsageReport(store, project, lesson, window);
    assert.equal(changed.delivered, 1);
    assert.equal(changed.observedUse, scenario.use);
    assert.equal(changed.partial, true);
  });
}
