import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../../harness/src/store/store.ts";
import { acceptedFeatureReview, featureReviewId, featureReviewIntent, featureReviewObserved,
  parseFeatureReviewVerdict, type FeatureReviewSubject } from "../src/desktop-feature-review-evidence.ts";
import { reviewCheckText } from "../src/desktop-feature-review-packet.ts";

test("scoped checks keep relative paths while removing host paths from native arguments and inline text", () => {
  assert.equal(reviewCheckText("--config=/Users/example/config.json -I/opt/build/include"), "--config=<host path> -I<host path>");
  assert.equal(reviewCheckText("load('file:///private/tmp/value') and read('tests/file.mjs')"),
    "load('<host path>') and read('tests/file.mjs')");
});

test("a passing feature review names every accepted requirement and rejects unknown finding paths", () => {
  const paths = new Set(["replay.mjs"]), requirements = new Set(["outcome", "criterion-1"]);
  const parse = (value: object) => parseFeatureReviewVerdict(JSON.stringify(value), paths, requirements);
  assert.equal(parse({ verdict: "passed", findings: [], covered: [...requirements] }).verdict, "passed");
  for (const covered of [["outcome"], ["outcome", "outcome"], ["outcome", "invented"]])
    assert.throws(() => parse({ verdict: "passed", findings: [], covered }), /verdict-invalid/);
  assert.throws(() => parse({ verdict: "findings", covered: [], findings: [{ path: "../elsewhere", message: "Fail" }] }), /verdict-invalid/);
  assert.throws(() => parse({ verdict: "passed", covered: [...requirements], findings: [], approved: true }), /verdict-invalid/);
});

test("a finding survives repeated reviews of the same tree and cannot block a different candidate", () => {
  const store = new Store(":memory:");
  try {
    const task = "one", subject: FeatureReviewSubject = { project: "project", head: "base", tree: "one",
      plan: "plan", runtime: "runtime", files: "first", revision: "1" };
    const begin = (operation: string, scope: FeatureReviewSubject) => store.appendEvent(task, featureReviewIntent,
      { ...scope, operation, packet: operation }, featureReviewId(featureReviewIntent, operation));
    const finish = (operation: string, scope: FeatureReviewSubject, verdict: "passed" | "findings") =>
      store.appendEvent(task, featureReviewObserved, { ...scope, verdict, packet: operation, intent: featureReviewId(featureReviewIntent, operation) },
        featureReviewId(featureReviewObserved, operation));
    assert.throws(() => acceptedFeatureReview(store, task, subject), /review-required/);
    begin("original", subject);
    finish("original", subject, "findings");
    begin("repeat", subject);
    finish("repeat", subject, "passed");
    assert.throws(() => acceptedFeatureReview(store, task, subject), /review-findings/);
    const fixed = { ...subject, tree: "two", files: "fixed" };
    begin("new", fixed);
    assert.throws(() => acceptedFeatureReview(store, task, fixed), /review-required/);
    const pass = finish("new", fixed, "passed");
    assert.equal(acceptedFeatureReview(store, task, fixed), pass.eventId);
    begin("newer", fixed);
    assert.throws(() => acceptedFeatureReview(store, task, fixed), /review-required/);
  } finally { store.close(); }
});
