import assert from "node:assert/strict";
import test from "node:test";
import { decideLearningRecall, type RecallObservation, type TransferCue } from "../src/learning-recall.ts";

const cue: TransferCue = {
  id: "cue-1", revision: "1", lesson: "lesson-1", lessonRevision: "1", diagnosticId: "callback-comparison",
  requires: ["old-workspace", "action-missing"], excludes: ["same-action-list"],
  diagnostic: "Compare the actions in the restored and fresh windows.",
  disproof: "Both windows show the same actions.",
  summary: "The restored window shows stale actions.", cost: 1, check: "restored-actions",
};
const observation: RecallObservation = {
  event: "after-role-change", subject: "workspace-2", criterion: "restored-actions", evidence: "check-2",
  facts: ["old-workspace", "action-missing"],
};

test("learning recall keeps direct candidates outside the ranked cap", () => {
  const alternatives = ["a", "b", "c"].map(id => ({
    ...cue, id, lesson: id, summary: "selected prose", requires: ["unrelated-symptom"],
  }));
  const result = decideLearningRecall({ observations: [observation], budgetWords: 99,
    searchText: "selected prose" }, [cue, ...alternatives]);
  assert.equal(result.state, "selected");
  assert.deepEqual(result.shortlist.map(item => item.cue), ["a", "b", "c"]);
  assert.ok(result.state === "selected" && result.selected.cue === cue.id);
});

test("learning recall requires one authorized occurrence and respects a disproof", () => {
  const split = [
    { ...observation, facts: ["old-workspace"] },
    { ...observation, event: "new-window", subject: "workspace-3", facts: ["action-missing"] },
  ];
  const input = { observations: split, budgetWords: 99, searchText: cue.summary };
  assert.equal(decideLearningRecall(input, [cue]).state, "no-eligible-lead");
  const disproof = { ...observation, facts: [...observation.facts, "same-action-list"] };
  assert.equal(decideLearningRecall({ ...input, observations: [disproof] }, [cue]).state, "no-eligible-lead");
  assert.equal(decideLearningRecall({ ...input, observations: [observation], budgetWords: 1 }, [cue]).state, "outside-budget");
});

test("learning recall abstains when two distinct checks are equally supported", () => {
  const input = { observations: [observation], searchText: "", budgetWords: 99 };
  const conflict = { ...cue, id: "cue-2", lesson: "lesson-2", diagnosticId: "different-check" };
  assert.equal(decideLearningRecall(input, [cue, conflict]).state, "ambiguous");
  assert.equal(decideLearningRecall({ ...input, suppressed: new Set([cue.diagnosticId]) }, [cue, conflict]).state, "selected");
});

test("a typed check path ranks a candidate without borrowing eligibility from it", () => {
  const neighbor = { ...cue, id: "neighbor", lesson: "other-lesson", requires: ["other-failure"],
    sourceRun: "earlier-run", checkDeclaration: "same-declaration" };
  const result = decideLearningRecall({ observations: [observation], searchText: "", budgetWords: 99,
    entryDeclarations: ["same-declaration"] }, [cue, neighbor]);
  assert.deepEqual(result.shortlist, [{ cue: "neighbor", revision: "1",
    sourceRun: "earlier-run", checkDeclaration: "same-declaration" }]);
  assert.equal(result.state, "selected");
  if (result.state === "selected") assert.equal(result.selected.cue, cue.id);
});
