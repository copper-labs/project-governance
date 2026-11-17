import { test } from "node:test";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { digest, durableJson } from "../src/core.ts";
import { processFingerprint } from "../src/process-owner.ts";
import { CHECK_PAYLOAD_AVAILABILITY, inspectCheckRun } from "../src/check-status.ts";

test("check observation distinguishes live owner, incomplete run and matching terminal receipt", () => {
  const root = mkdtempSync(join(tmpdir(), "check-status-")), id = randomUUID(), directory = join(root, id);
  try {
    mkdirSync(directory);
    const intent = { version: 1, id, plan: { execution_order: [] }, owner: { pid: process.pid, fingerprint: processFingerprint(process.pid) } };
    durableJson(join(directory, "run.json"), intent);
    assert.equal(inspectCheckRun(id, root).state, "running");
    durableJson(join(directory, "run.json"), { ...intent, owner: { pid: process.pid, fingerprint: "different-process" } });
    assert.equal(inspectCheckRun(id, root).state, "incomplete");
    assert.equal(inspectCheckRun(id, root).status, "outcome-unknown");
    durableJson(join(directory, "result.json"), { run_id: id, status: "passed" });
    assert.equal(inspectCheckRun(id, root).state, "terminal");
    durableJson(join(directory, "result.json"), { run_id: randomUUID(), status: "passed" });
    assert.throws(() => inspectCheckRun(id, root));
    assert.throws(() => inspectCheckRun("../other", root));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a result-bound availability record keeps the original history and fails closed on malformed observations", () => {
  const root = mkdtempSync(join(tmpdir(), "check-availability-")), id = randomUUID(), directory = join(root, id);
  try {
    mkdirSync(directory);
    durableJson(join(directory, "run.json"), { version: 1, id, plan: { execution_order: [] } });
    const result = { run_id: id, status: "passed", termination_reason: "completed" };
    const resultPath = join(directory, "result.json"), sidecar = join(directory, CHECK_PAYLOAD_AVAILABILITY);
    durableJson(resultPath, result);
    const original = readFileSync(resultPath);
    const inspect = () => { const value = inspectCheckRun(id, root); assert.equal(value.state, "terminal"); assert.deepEqual(value.result, result); return value; };
    assert.equal(inspect().payload_availability, undefined);
    const binding = { version: 1, run_id: id, result_digest: digest(result) };
    for (const state of ["retirement-pending", "expired", "offline", "missing"]) {
      durableJson(sidecar, { ...binding, state });
      assert.deepEqual(inspect().payload_availability, { state });
    }
    for (const record of [{ ...binding, state: "local" }, { ...binding, version: 2, state: "expired" }]) {
      durableJson(sidecar, record);
      assert.deepEqual(inspect().payload_availability, { state: "unknown", reason: "unsupported" });
    }
    for (const record of [{ ...binding, state: "expired", result_digest: digest({}) }, { ...binding, state: "offline", run_id: randomUUID() }]) {
      durableJson(sidecar, record);
      assert.deepEqual(inspect().payload_availability, { state: "unknown", reason: "invalid" });
    }
    writeFileSync(sidecar, "{" + " ".repeat(4096));
    assert.deepEqual(inspect().payload_availability, { state: "unknown", reason: "invalid" });
    rmSync(sidecar);
    symlinkSync(resultPath, sidecar);
    assert.deepEqual(inspect().payload_availability, { state: "unknown", reason: "invalid" });
    assert.deepEqual(readFileSync(resultPath), original);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("queued checks remain pending until claimed and never hide a failed worker", () => {
  const root = mkdtempSync(join(tmpdir(), "check-queued-")), id = randomUUID(), directory = join(root, id);
  try {
    mkdirSync(directory);
    const intent = { version: 1, id, state: "queued", plan: { execution_order: [] }, owner: null };
    durableJson(join(directory, "run.json"), intent);
    assert.equal(inspectCheckRun(id, root).state, "queued");
    durableJson(join(directory, "worker.claim"), {});
    assert.equal(inspectCheckRun(id, root).state, "incomplete");
    rmSync(join(directory, "worker.claim"));
    durableJson(join(directory, "failure.json"), { id, reason: "worker-incomplete" });
    assert.equal(inspectCheckRun(id, root).state, "incomplete");
    rmSync(join(directory, "failure.json"));
    durableJson(join(directory, "run.json"), { ...intent, state: "running" });
    assert.equal(inspectCheckRun(id, root).state, "incomplete");
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test("completion published during the owner probe is observed without another run", t => {
  const root = mkdtempSync(join(tmpdir(), "check-status-completion-")), id = randomUUID(), directory = join(root, id);
  try {
    mkdirSync(directory);
    durableJson(join(directory, "run.json"), { version: 1, id, plan: { execution_order: [] }, owner: { pid: 1234, fingerprint: "original" } });
    const result = { run_id: id, status: "passed", termination_reason: "completed" };
    const probe = t.mock.method(childProcess, "execFileSync", () => {
      durableJson(join(directory, "result.json"), result);
      throw new Error("Original owner exited after publication");
    });
    syncBuiltinESMExports();
    try {
      const observed = inspectCheckRun(id, root);
      assert.equal(observed.state, "terminal"); assert.deepEqual(observed.result, result);
    } finally { probe.mock.restore(); syncBuiltinESMExports(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a claim appearing after the queued snapshot refreshes the worker identity", t => {
  const root = mkdtempSync(join(tmpdir(), "check-status-start-")), id = randomUUID(), directory = join(root, id);
  try {
    mkdirSync(directory);
    const queued = { version: 1, id, state: "queued", plan: { execution_order: [] }, owner: null };
    const owner = { pid: process.pid, fingerprint: processFingerprint(process.pid) };
    durableJson(join(directory, "run.json"), queued);
    const original = fs.existsSync;
    const claim = t.mock.method(fs, "existsSync", (path: fs.PathLike) => {
      if (path === join(directory, "worker.claim")) {
        durableJson(join(directory, "run.json"), { ...queued, state: "running", owner });
        return true;
      }
      return original(path);
    });
    syncBuiltinESMExports();
    try {
      const observed = inspectCheckRun(id, root);
      assert.equal(observed.state, "running"); assert.equal(observed.status, "outcome-unknown");
    } finally { claim.mock.restore(); syncBuiltinESMExports(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
