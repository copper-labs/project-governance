/** Shared decision fixtures exercise readback without any local approval or storage fallback. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { digest } from "../src/core.ts";
import type { SharedApiSignoffQuery, SharedApiSignoffSnapshot } from "../src/host-api-v1.ts";

const selected = process.env.GOVERNANCE_HOST_TEST_PACKAGE;
const { apiSignoffSubjectDigest, verifySharedApiSignoff }: typeof import("../src/host-api-v1.ts") = selected
  ? await import(pathToFileURL(join(selected, "dist/engine/src/host-api-v1.js")).href)
  : await import("../src/host-api-v1.ts");

const project = "fixture-project";
const subject = {
  version: 1, contractId: "fixture-api", contractDigest: digest("contract"),
  cells: [{ product: "sample", language: "typescript", platform: "ios" }],
  sections: { methods: digest("methods") }, reviewDigest: digest("review"),
};

function approved(query: SharedApiSignoffQuery) {
  return { ...query, state: "approved", decisionId: "decision-1", revision: 1,
    subjectDigest: apiSignoffSubjectDigest(subject) } satisfies SharedApiSignoffSnapshot;
}

test("independent clients and a hosted verifier observe revocation and refuse stale response replay", async () => {
  const reads: SharedApiSignoffQuery[] = [];
  let revoked = false;
  const authority = { async readCurrent(query: SharedApiSignoffQuery): Promise<SharedApiSignoffSnapshot> {
    reads.push(query);
    const snapshot = approved(query);
    return revoked ? { ...snapshot, state: "revoked", decisionId: "decision-2", revision: 2 } : snapshot;
  } };
  const clients = Array.from({ length: 3 }, () => ({ readCurrent: authority.readCurrent }));
  for (const client of clients) {
    const result = await verifySharedApiSignoff(project, subject, client);
    assert.equal(result.status, "approved");
    assert.equal(result.decision.decisionId, "decision-1");
    assert.equal(result.decision.revision, 1);
    assert.ok(Number.isFinite(Date.parse(result.decision.checkedAt)));
  }
  revoked = true;
  for (const client of clients) {
    assert.deepEqual(await verifySharedApiSignoff(project, subject, client), { status: "pending", reason: "revoked" });
  }
  assert.deepEqual(await verifySharedApiSignoff(project, subject, { async readCurrent() { return approved(reads[0]!); } }),
    { status: "pending", reason: "unavailable" });
  assert.equal(new Set(reads.map(read => read.readId)).size, 6);
  assert.deepEqual(Object.keys(reads[0]!).sort(), ["contractId", "projectId", "readId", "version"]);
});

test("every normalized subject field participates in the comparison", async () => {
  const reader = { async readCurrent(query: SharedApiSignoffQuery) { return approved(query); } };
  for (const changed of [
    { contractId: "other-api" }, { contractDigest: digest("other") }, { reviewDigest: digest("other") },
    { sections: { methods: digest("other") } },
    { cells: [{ product: "sample", language: "typescript", platform: "android" }] },
  ]) {
    assert.deepEqual(await verifySharedApiSignoff(project, { ...subject, ...changed }, reader),
      { status: "pending", reason: "subject-mismatch" });
  }
});

test("unavailable, malformed and missing authority results fail closed", async () => {
  const unavailable = { status: "pending", reason: "unavailable" };
  assert.deepEqual(await verifySharedApiSignoff(project, subject, {
    async readCurrent() { throw new Error("protected authority unavailable"); },
  }), unavailable);
  for (const change of [
    { version: 2 }, { projectId: "other-project" }, { contractId: "other-lineage" },
    { revision: 0 }, { revision: 1.5 }, { state: "historical" }, { subjectDigest: "invalid" },
    { approval: true },
  ]) {
    assert.deepEqual(await verifySharedApiSignoff(project, subject, {
      async readCurrent(query) { return { ...approved(query), ...change }; },
    }), unavailable);
  }
  assert.deepEqual(await verifySharedApiSignoff(project, subject, {
    async readCurrent(query) { return { ...query, state: "missing" }; },
  }), { status: "pending", reason: "missing" });
});

test("invalid inputs never make a request to the authority", async () => {
  const reader = { async readCurrent() { assert.fail("invalid input performed a protected read"); } };
  await assert.rejects(verifySharedApiSignoff(project, { ...subject, cells: [] }, reader), /signoff cells/);
  await assert.rejects(verifySharedApiSignoff("wrong project", subject, reader), /signoff identifier/);
});
