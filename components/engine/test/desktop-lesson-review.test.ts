import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLessonReviewSuggestion } from "../src/desktop-lesson-review.ts";

test("a lesson reviewer can only return bounded wording or abstain", () => {
  const wording = { diagnostic: "Order changed.", action: "Walk the queue in arrival order.",
    exclusions: "Sorted views.", verification: "Check a queue with repeat IDs." };
  const input = { outcome: "suggested", ...wording };
  assert.deepEqual(parseLessonReviewSuggestion(JSON.stringify(input)), { outcome: "suggested", wording });
  assert.deepEqual(parseLessonReviewSuggestion('{"outcome":"abstain"}'), { outcome: "abstain" });
  for (const value of [
    { ...input, activate: true }, { ...input, action: " ".repeat(15) }, { ...input, verification: "a".repeat(701) },
    { ...input, outcome: "abstain" }, { ...input, diagnostic: null },
  ]) assert.throws(() => parseLessonReviewSuggestion(JSON.stringify(value)));
});
