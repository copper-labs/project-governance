import { test } from "node:test";
import assert from "node:assert/strict";
import { desktopCheckRetention as limits, selectCheckPayloadRetention } from "../src/check-payload-policy.ts";

const now = Date.parse("2026-11-17T12:00:00.000Z");
const dayMs = 86_400_000;
const expired = now - limits.ageDays * dayMs;
type Row = Parameters<typeof selectCheckPayloadRetention>[0][number];
function row(runId: string, options: Partial<Row> = {}): Row {
  return { runId, endedAt: now - 2 * dayMs, bytes: 100, inventory: runId, operationId: runId, passed: false, resume: false, ...options };
}

test("retention finishes its pending operations and ages out originals while preserving protection", () => {
  const preview = selectCheckPayloadRetention([
    row("past", { endedAt: expired }), row("newest", { endedAt: expired - 100, protection: "newest-pass" }),
    row("held", { endedAt: expired - 100, protection: "hold" }), row("too-soon", { endedAt: expired + 1 }),
    row("future", { endedAt: now + 1, protection: "future-clock" }), row("resume", { resume: true }),
    row("unknown-pending", { endedAt: expired - 100, protection: "unavailable" }),
  ], now);
  assert.deepEqual(preview.candidates.map(({ runId, reason }) => [runId, reason]), [["resume", "resume"], ["past", "age"]]);
  assert.deepEqual(preview.protectedRuns, { "newest-pass": 1, hold: 1, unavailable: 1, "future-clock": 1 });
  assert.deepEqual(preview.overageAfterPolicy, { runs: 0, bytes: 0 });
});

test("count pressure keeps deterministic oldest-first order and caps a single batch", () => {
  const rows = Array.from({ length: limits.maxRuns + limits.batchRuns + 2 }, (_, i) =>
    row(String(i).padStart(3, "0"), i === 0 ? { protection: "hold" } : {}));
  const preview = selectCheckPayloadRetention(rows.toReversed(), now);
  assert.equal(preview.dueRuns, limits.batchRuns + 2);
  assert.equal(preview.candidates.length, limits.batchRuns);
  assert.deepEqual(preview.candidates.map(({ runId, reason }) => [runId, reason]),
    rows.slice(1, limits.batchRuns + 1).map(({ runId }) => [runId, "count"]));
  assert.deepEqual(preview.overageAfterPolicy, { runs: 0, bytes: 0 });
});

test("byte pressure accounts for protected bytes and exposes an unsatisfiable budget", () => {
  const preview = selectCheckPayloadRetention([
    row("small"), row("newest", { bytes: limits.maxBytes + 1, protection: "newest-pass" }),
    row("available", { endedAt: now - 2 * dayMs - 1 }), row("held", { bytes: 2, protection: "hold" }),
  ], now);
  assert.equal(preview.apparentBytes, limits.maxBytes + 203);
  assert.deepEqual(preview.candidates.map(({ runId, reason }) => [runId, reason]), [["available", "bytes"], ["small", "bytes"]]);
  assert.deepEqual(preview.overageAfterPolicy, { runs: 0, bytes: 3 });
});

test("unavailable age and pressure candidates leave room for later originals and count toward overage", () => {
  const rows = Array.from({ length: limits.maxRuns + limits.batchRuns }, (_, i) =>
    row(String(i).padStart(3, "0"), { endedAt: expired + i }));
  const preview = selectCheckPayloadRetention(rows, now, candidate => Number(candidate.runId) >= limits.maxRuns + 1);
  assert.equal(preview.protectedRuns.unavailable, limits.maxRuns + 1);
  assert.equal(preview.dueRuns, limits.batchRuns - 1);
  assert.equal(preview.candidates[0]?.runId, String(limits.maxRuns + 1).padStart(3, "0"));
  assert.deepEqual(preview.overageAfterPolicy, { runs: 1, bytes: 0 });
});

test("pressure preserves a recent diagnostic even when protected originals exceed the budgets", () => {
  const rows = Array.from({ length: limits.maxRuns }, (_, i) =>
    row(String(i), { bytes: limits.maxBytes, protection: "unavailable" }));
  const preview = selectCheckPayloadRetention([...rows, row("recent", { endedAt: now - 60000 })], now);
  assert.deepEqual(preview.candidates, []);
  assert.equal(preview.overageAfterPolicy.runs, 1);
  assert.ok(preview.overageAfterPolicy.bytes > 0);
  const boundary = now - limits.pressureMinDays * dayMs;
  const atBoundary = selectCheckPayloadRetention([...rows, row("newer", { endedAt: boundary + 1 }), row("eligible", { endedAt: boundary })], now);
  assert.deepEqual(atBoundary.candidates.map(candidate => candidate.runId), ["eligible"]);
});
