import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "../src/core.ts";
import { currentDesktopRepairAdvice, recordDesktopRepairAdvice } from "../src/desktop-repair-advice.ts";

test("routing/comparable-defects", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const task = store.createTask("Maintain inclusive bounds", []);
  const verification = { item: "Clamp.V", planDigest: digest("plan"), policyDigest: digest("policy"), archiveDigest: digest("archive") };
  const assignments = [{ id: "Clamp.I", candidate: "clamp.mjs" }];
  const observe = (candidate: string, options: { policy?: string; fixture?: string; pass?: boolean; repeat?: boolean;
      item?: string; duplicate?: boolean; malformed?: boolean } = {}) => {
    const subject = digest(candidate), source = digest({ candidate, options });
    const observed = { verification: { ...verification, item: options.item ?? verification.item }, candidate: [{ path: "clamp.mjs", expected: subject },
      { path: "fixture.md", expected: digest(options.fixture ?? "original") }],
      comparisonDigest: digest(options.policy ?? "original"), proof: { kind: "native-check" as const, run_id: source,
        subject_digest: subject, declaration_digest: digest("check"), stage: "batch", packs: ["clamp"],
        task_id: task.taskId, task_revision: "1", result_digest: digest({ source, passed: options.pass ?? false }),
        verified_at: "2026-11-22T08:00:00.000Z", limits: "fixture", findings: Array(options.duplicate ? 2 : 1).fill(digest("clamp.rule")) },
    };
    store.appendEvent(task.taskId, options.pass ? "check-qualified" : "check-defect", options.malformed ? { ...observed, candidate: null } : observed, source);
    if (options.pass || options.malformed) return;
    const result = recordDesktopRepairAdvice(store, task.taskId, source, observed, assignments);
    assert.equal(result.length, 1);
    return result[0]?.recommendation;
  };
  assert.equal(observe("first"), "first-defect");
  assert.equal(observe("first", { repeat: true }), "first-defect", "Repeating a check does not create a distinct candidate");
  assert.equal(observe("different owner environment", { policy: "changed" }), "first-defect");
  assert.equal(observe("different unchanged input", { fixture: "changed" }), "first-defect");
  for (let index = 0; index < 65; index++) observe(`other check ${index}`, { item: "Other.V", pass: true });
  assert.equal(observe("second", { duplicate: true }), "repeated-defect");
  observe("second", { pass: true });
  assert.equal(observe("second", { repeat: true }), "diagnose-check", "Contradiction requires a check diagnosis");
  observe("archived incomplete detail", { malformed: true });
  assert.equal(observe("third"), "history-incomplete", "An incomplete receipt cannot block check qualification or support a handoff");
});

test("a successor requires current comparable native defects", t => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const original = store.createTask("Keep ordered edits", []);
  const task = store.reviseTask(original.taskId, [], { expectedVersion: original.version, outcome: "Keep ordered distinct edits" });
  const stage = "batch", criterion = digest("ordering"), item = "Replay.I";
  const planDigest = digest("plan"), checkItem = "Replay.V", path = "queue.ts";
  const check = (source: string, candidateDigest: string, pass: boolean, revision = task.version) => {
    const id = digest(source), candidate = [{ path, expected: digest(candidateDigest) }];
    const observed = { verification: { item: checkItem, planDigest, archiveDigest: digest("archive"), policyDigest: digest("policy") },
      candidate, comparisonDigest: digest("comparison"), proof: {
        kind: "native-check" as const, task_id: task.taskId, task_revision: String(revision),
        run_id: id, stage, packs: ["order"], subject_digest: digest(candidate), declaration_digest: digest("check"),
        result_digest: digest({ source, pass }), verified_at: "2026-11-22T08:00:00.000Z", limits: "fixture", findings: [criterion],
      } };
    store.appendEvent(task.taskId, pass ? "check-qualified" : "check-defect", observed, id);
    if (!pass) recordDesktopRepairAdvice(store, task.taskId, id, observed, [{ id: item, candidate: path }]);
    return { item, stage, planDigest, revision, source: id, file: path, candidate, verificationItems: [checkItem] };
  };
  check("failure on the prior revision", "prior bytes", false, original.version);
  const first = check("first failure", "first bytes", false);
  const route = (binding = first) => currentDesktopRepairAdvice(store, task.taskId, binding);
  assert.throws(() => route(), /needs-comparable-failures/);
  const firstAdvice = currentDesktopRepairAdvice(store, task.taskId, first, "first-defect")[0]?.advice;
  assert.equal(firstAdvice?.recommendation, "first-defect");
  assert.deepEqual(firstAdvice?.evidence, [first.source]);
  const second = check("second failure", "second bytes", false);
  assert.equal(route(second)[0]?.advice.criterion, criterion);
  assert.throws(() => route({ ...second, candidate: first.candidate }), /evidence-changed/);
  check("contrary first pass", "first bytes", true);
  assert.throws(() => route(second), /needs-comparable-failures/);
  check("contrary second pass", "second bytes", true);
  assert.throws(() => route(second), /contradictory/);
});
