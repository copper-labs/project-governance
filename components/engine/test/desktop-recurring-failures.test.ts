import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "../src/core.ts";
import { sweepDesktopRecurringFailures } from "../src/desktop-recurring-failures.ts";

test("Groundkeeper counts assignments with no checks and requires accepted comparable evidence", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const assign = (task: string) => store.appendEvent(task, "local-proposal-prepared", {
    project: "project-a", assignment: { item: "role-changes", stage: "batch" },
  });
  const task = "first";
  assign(task);
  assign("zero-checks");
  const plan = digest("plan"), original = digest("independent-check"), comparison = digest("comparison");
  const check = (result: "qualified" | "defect", candidate: string, definition = original, paths = ["feature.ts"]) =>
    store.appendEvent(task, `check-${result}`, {
      verification: { item: "restored-session", planDigest: plan, policyDigest: digest("policy") },
      proof: { subject_digest: digest(candidate), declaration_digest: definition, task_revision: "1", stage: "batch" },
      comparisonDigest: comparison,
      candidate: paths.map(path => ({ path, expected: digest({ candidate, path }) })),
    });
  const accept = (passed: ReturnType<typeof check>, candidate: string) => store.appendEvent(task, "stage-checks-verified", {
    candidate: digest(candidate), planDigest: plan, revision: 1, obligations: [{ event: passed.eventId }],
  });
  const policy = { quietMs: 5, repeatFailures: 2, windowMs: 5000 };
  const report = () => sweepDesktopRecurringFailures(store, "project-a", Date.now() + 50, policy);
  check("defect", "first-candidate");
  check("defect", "first-candidate");
  assert.equal(report().episodes[0]?.failedAttempts, 1);
  check("defect", "second-candidate");
  check("qualified", "unused-candidate");
  assert.deepEqual(report().areas[0], { area: "batch/role-changes", assigned: 2, unknown: 0, affected: 1,
    open: 1, closed: 0, repeatedVerified: 0 });
  accept(check("qualified", "amended-check", digest("new-check")), "amended-check");
  assert.equal(report().episodes[0]?.quiet, true);
  const pass = check("qualified", "third-candidate", original, ["feature.ts", "helper.ts"]);
  accept(pass, "third-candidate");
  const settled = report();
  assert.equal(settled.partial, false);
  assert.equal(settled.areas[0]?.repeatedVerified, 1);
  assert.equal(settled.episodes[0]?.quiet, false);
  assert.equal(report().position, settled.position, "The report itself must not move the owner position");
});

test("Groundkeeper retains an owner's episode dispositions across task revisions and checker changes", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const project = "project-a", candidate = digest("before"), prior = digest("checker-v1");
  const planDigest = digest("plan"), policyDigest = digest("policy");
  const proof = (declaration_digest: string) => ({
    verification: { item: "migration-check", planDigest, policyDigest },
    proof: { stage: "batch", task_revision: "1", subject_digest: candidate, declaration_digest },
    comparisonDigest: digest("environment"), candidate: [{ path: "migration.ts", expected: candidate }],
  });
  for (let index = 0; index < 10; index++) {
    const task = `migration-${index}`;
    store.appendEvent(task, "local-proposal-prepared", { project, assignment: { item: "migration", stage: "batch" } });
    const failure = store.appendEvent(task, "check-defect", proof(prior));
    if (index < 2) store.appendEvent(task, "recurring-failure-disposition", { project,
      state: index === 0 ? "waived" : "superseded", opened: failure.eventId });
    store.appendEvent(task, "task-revision", { status: "open" });
    const unrelatedPass = store.appendEvent(task, "check-qualified", proof(digest("checker-v2")));
    store.appendEvent(task, "stage-checks-verified", { candidate, planDigest, revision: 1,
      obligations: [{ event: unrelatedPass.eventId }] });
  }
  const report = sweepDesktopRecurringFailures(store, project, Date.now() + 50,
    { quietMs: 5, repeatFailures: 2, windowMs: 5000 });
  assert.equal(report.partial, false);
  assert.deepEqual(report.episodes.slice(0, 2).map(row => row.state), ["waived", "superseded"]);
  assert.ok(report.episodes.every(row => row.accepted === undefined));
  assert.deepEqual(report.areas, [{ area: "batch/migration", assigned: 10, unknown: 0, affected: 8,
    open: 8, closed: 0, repeatedVerified: 0 }]);
});

test("Groundkeeper resumes a frozen cohort after restart", t => {
  const directory = mkdtempSync(join(tmpdir(), "groundkeeper-restart-"));
  const database = join(directory, "ledger.sqlite3");
  let store = new Store(database);
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  for (let number = 0; number < 67; number++) {
    store.appendEvent(`task-${number}`, "local-proposal-prepared", {
      project: "project-a", assignment: { item: "review", stage: "batch" },
    });
  }
  const scan = sweepDesktopRecurringFailures(store, "project-a", Date.now() + 5);
  assert.equal(scan.scanning, true);
  store.close();
  store = new Store(database);
  store.appendEvent("new", "local-proposal-prepared", { project: "project-a", assignment: { item: "review", stage: "batch" } });
  const finished = sweepDesktopRecurringFailures(store, "project-a", Date.now() + 15);
  assert.equal(finished.scanning, false);
  assert.equal(finished.cutoff, scan.cutoff);
  assert.equal(finished.position, scan.position);
  assert.equal(finished.areas[0]?.assigned, 67);
});

test("Groundkeeper keeps heavily retried tasks in the denominator with incomplete evidence", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  for (let run = 0; run < 300; run++) store.appendEvent("busy-task", "check-defect", { run });
  store.appendEvent("busy-task", "local-proposal-prepared", { project: "project-a",
    assignment: { item: "maintain", stage: "batch" } });
  const review = sweepDesktopRecurringFailures(store, "project-a", Date.now() + 10);
  assert.deepEqual(review.areas[0], { area: "batch/maintain", assigned: 1, unknown: 1,
    affected: 0, open: 0, closed: 0, repeatedVerified: 0 });
  assert.deepEqual(review.unknownTasks, ["busy-task"]);
  assert.equal(review.partial, true);
});

test("Groundkeeper clears a verified area while another area has incomplete evidence", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const project = "project-a", planDigest = digest("plan"), policyDigest = digest("policy");
  const task = "bounded-task", policy = { quietMs: 5, repeatFailures: 2, windowMs: 5000 };
  const check = (kind: string, name: string) => store.appendEvent(task, kind, {
    verification: { item: "review-check", planDigest, policyDigest },
    proof: { stage: "batch", task_revision: "1", subject_digest: digest(name), declaration_digest: digest("check") },
    comparisonDigest: digest("environment"), candidate: [{ path: "review.ts", expected: digest(name) }],
  });
  store.appendEvent(task, "local-proposal-prepared", { project, assignment: { item: "review", stage: "batch" } });
  store.appendEvent("noisy-task", "local-proposal-prepared", { project, assignment: { item: "maintain", stage: "batch" } });
  check("check-defect", "broken");
  const read = () => sweepDesktopRecurringFailures(store, project, Date.now() + 50, policy);
  assert.deepEqual(read().openAreas, ["batch/review"]);
  store.appendEvent("foreign-task", "local-proposal-prepared", { project: "project-b", assignment: { item: "review", stage: "batch" } });
  for (let attempt = 0; attempt < 300; attempt++) store.appendEvent("foreign-task", "check-defect", { attempt });
  assert.equal(read().partial, false);
  for (let attempt = 0; attempt < 300; attempt++) store.appendEvent("noisy-task", "check-defect", { attempt });
  const passed = check("check-qualified", "fixed");
  store.appendEvent(task, "stage-checks-verified", { candidate: digest("fixed"), planDigest, revision: 1,
    obligations: [{ event: passed.eventId }] });
  const cleared = read();
  assert.equal(cleared.partial, true);
  assert.deepEqual(cleared.unknownAreas, ["batch/maintain"]);
  assert.deepEqual(cleared.openAreas, []);
});

test("Groundkeeper retains a known finding when its task becomes incomplete", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const project = "project-a", task = "possibly-unresolved";
  const policy = { quietMs: 5, repeatFailures: 2, windowMs: 5000 };
  const read = () => sweepDesktopRecurringFailures(store, project, Date.now() + 50, policy);
  store.appendEvent(task, "local-proposal-prepared", { project, assignment: { item: "review", stage: "batch" } });
  store.appendEvent(task, "check-defect", {
    verification: { item: "review-check", planDigest: digest("plan"), policyDigest: digest("policy") },
    proof: { stage: "batch", task_revision: "1", subject_digest: digest("broken"), declaration_digest: digest("check") },
    comparisonDigest: digest("environment"), candidate: [{ path: "review.ts", expected: digest("broken") }],
  });
  assert.deepEqual(read().openAreas, ["batch/review"]);
  for (let attempt = 0; attempt < 300; attempt++) store.appendEvent(task, "check-defect", { attempt });
  const incomplete = read();
  assert.equal(incomplete.partial, true);
  assert.equal(incomplete.areas[0]?.unknown, 1);
  assert.deepEqual(incomplete.openAreas, ["batch/review"]);
});
