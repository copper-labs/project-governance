import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { processLiveFingerprint } from "../src/process-owner.ts";
import { ResourceRegistry } from "../src/resources.ts";
import {
  DEFAULT_STATE_RETENTION_MS,
  configuredRetentionMs,
  maybePruneExpiredState,
  pruneExpiredState,
} from "../src/state-retention.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const WS_HASH = "a".repeat(64);
const JOB_OLD = "b".repeat(64);
const JOB_NEW = "c".repeat(64);
const JOB_LIVE = "d".repeat(64);

const ID_OLD_DONE = "11111111-1111-4111-8111-111111111111";
const ID_RECENT = "22222222-2222-4222-8222-222222222222";
const ID_LIVE = "33333333-3333-4333-8333-333333333333";
const ID_HELD = "44444444-4444-4444-8444-444444444444";
const ID_WAITER = "55555555-5555-4555-8555-555555555555";
const ID_RUNNING = "66666666-6666-4666-8666-666666666666";

function setMtime(path: string, ms: number): void {
  const sec = ms / 1000;
  utimesSync(path, sec, sec);
}

function makeTempState(): string {
  return mkdtempSync(join(tmpdir(), "state-retention-"));
}

function liveOwner(): { pid: number; fingerprint: string } {
  const fingerprint = processLiveFingerprint(process.pid);
  assert.ok(fingerprint, "current process must expose a live fingerprint");
  return { pid: process.pid, fingerprint };
}

test("configuredRetentionMs parses default, disable, and numeric overrides", () => {
  assert.equal(configuredRetentionMs({}), DEFAULT_STATE_RETENTION_MS);
  assert.equal(configuredRetentionMs({ PROJECT_GOVERNANCE_STATE_RETENTION_DAYS: "0" }), null);
  assert.equal(configuredRetentionMs({ PROJECT_GOVERNANCE_STATE_RETENTION_DAYS: "off" }), null);
  assert.equal(configuredRetentionMs({ PROJECT_GOVERNANCE_STATE_RETENTION_DAYS: "1" }), DAY_MS);
  assert.equal(configuredRetentionMs({ PROJECT_GOVERNANCE_STATE_RETENTION_DAYS: "-2" }), DEFAULT_STATE_RETENTION_MS);
  assert.equal(configuredRetentionMs({ PROJECT_GOVERNANCE_STATE_RETENTION_DAYS: "abc" }), DEFAULT_STATE_RETENTION_MS);
});

test("pruneExpiredState cleans check-runs while keeping recent runs, telemetry, and live owners", () => {
  const stateRoot = makeTempState();
  try {
    const nowMs = Date.now();
    const oldMs = nowMs - 4 * DAY_MS;
    const recentMs = nowMs - 1 * DAY_MS;
    const cr = join(stateRoot, "check-runs");
    const oldDone = join(cr, ID_OLD_DONE);
    const recent = join(cr, ID_RECENT);
    const live = join(cr, ID_LIVE);
    const telemetry = join(cr, "telemetry");
    for (const dir of [oldDone, recent, live, telemetry]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(oldDone, "result.json"), "{}");
    writeFileSync(join(live, "run.json"), JSON.stringify({ owner: liveOwner() }));
    writeFileSync(join(telemetry, "metrics.sqlite"), "keep");
    setMtime(oldDone, oldMs);
    setMtime(live, oldMs);
    setMtime(telemetry, oldMs);
    setMtime(recent, recentMs);

    const res = pruneExpiredState({ stateRoot, resourceRegistry: join(stateRoot, "missing.sqlite"), nowMs });
    assert.equal(res.checkRunsRemoved, 1);
    assert.equal(existsSync(oldDone), false);
    assert.equal(existsSync(recent), true);
    assert.equal(existsSync(live), true);
    assert.equal(existsSync(telemetry), true);
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test("pruneExpiredState respects held leases, device waiters, non-terminal runs, live owners, and corrupt registries", () => {
  const stateRoot = makeTempState();
  try {
    const nowMs = Date.now();
    const oldMs = nowMs - 5 * DAY_MS;
    const registryPath = join(stateRoot, "resources", "registry.sqlite");
    const registry = new ResourceRegistry(registryPath);
    registry.acquire(["device:pixel-test"], "owner-1", ID_HELD);
    registry.enqueue(ID_WAITER, join(stateRoot, "harness.db"), "binding-1", ["android:sim-test"], nowMs + 60_000);
    registry.close();

    const db = new DatabaseSync(registryPath);
    db.exec(`CREATE TABLE engine_run (id TEXT PRIMARY KEY, state TEXT NOT NULL);
      INSERT INTO engine_run (id, state) VALUES ('${ID_RUNNING}', 'running');`);
    db.close();

    const wf = join(stateRoot, "workflows");
    const dirs = [ID_OLD_DONE, ID_HELD, ID_WAITER, ID_RUNNING, ID_LIVE, ID_RECENT];
    for (const id of dirs) mkdirSync(join(wf, id), { recursive: true });
    writeFileSync(join(wf, ID_LIVE, "owner.json"), JSON.stringify(liveOwner()));
    for (const id of [ID_OLD_DONE, ID_HELD, ID_WAITER, ID_RUNNING, ID_LIVE]) setMtime(join(wf, id), oldMs);
    setMtime(join(wf, ID_RECENT), nowMs - DAY_MS);

    const res = pruneExpiredState({ stateRoot, resourceRegistry: registryPath, nowMs });
    assert.equal(res.workflowsRemoved, 1);
    assert.equal(existsSync(join(wf, ID_OLD_DONE)), false);
    for (const kept of [ID_HELD, ID_WAITER, ID_RUNNING, ID_LIVE, ID_RECENT]) {
      assert.equal(existsSync(join(wf, kept)), true, `expected ${kept} to be preserved`);
    }

    // Corrupt registry must fail safe and skip workflows completely.
    const corrupt = join(stateRoot, "corrupt.sqlite");
    writeFileSync(corrupt, "not a sqlite database");
    const another = join(wf, "77777777-7777-4777-8777-777777777777");
    mkdirSync(another, { recursive: true });
    setMtime(another, oldMs);
    const safeRes = pruneExpiredState({ stateRoot, resourceRegistry: corrupt, nowMs });
    assert.equal(safeRes.workflowsRemoved, 0);
    assert.equal(existsSync(another), true);
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test("pruneExpiredState prunes only old context dump files and ignores protected dirs and symlinks", () => {
  const stateRoot = makeTempState();
  try {
    const nowMs = Date.now();
    const oldMs = nowMs - 4 * DAY_MS;
    const recentMs = nowMs - DAY_MS;
    const ws = join(stateRoot, "context", WS_HASH);
    const targetFile = join(stateRoot, "external-keep.txt");
    writeFileSync(targetFile, "do not follow");
    setMtime(targetFile, oldMs);

    const oldDumpFiles = [
      join(ws, "decisions", "old.json"),
      join(ws, "prompt-packets", "nested", "old.json"),
      join(ws, "routes", "old.json"),
      join(ws, "context-observations", "old.json"),
      join(ws, "episodes", "old.json"),
    ];
    for (const fp of oldDumpFiles) {
      mkdirSync(join(fp, ".."), { recursive: true });
      writeFileSync(fp, "{}");
      setMtime(fp, oldMs);
    }
    const recentRoute = join(ws, "routes", "new.json");
    writeFileSync(recentRoute, "{}");
    setMtime(recentRoute, recentMs);
    const linkPath = join(ws, "routes", "link.json");
    symlinkSync(targetFile, linkPath);

    const protectedFiles = [
      join(ws, "prompt-entries", "keep.json"),
      join(ws, "prompt-session-index", "keep.json"),
      join(ws, "native-usage-cursors", "keep.json"),
      join(ws, "telemetry", "keep.sqlite"),
    ];
    for (const fp of protectedFiles) {
      mkdirSync(join(fp, ".."), { recursive: true });
      writeFileSync(fp, "keep");
      setMtime(fp, oldMs);
    }

    const res = pruneExpiredState({ stateRoot, resourceRegistry: join(stateRoot, "missing.sqlite"), nowMs });
    assert.equal(res.contextFilesRemoved, oldDumpFiles.length);
    for (const fp of oldDumpFiles) assert.equal(existsSync(fp), false, `expected ${fp} removed`);
    assert.equal(existsSync(join(ws, "prompt-packets", "nested")), false);
    assert.equal(existsSync(recentRoute), true);
    assert.equal(existsSync(linkPath), true);
    assert.equal(existsSync(targetFile), true);
    for (const fp of protectedFiles) assert.equal(existsSync(fp), true, `expected ${fp} kept`);
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test("pruneExpiredState removes expired provider jobs, cleans empty parent, and respects live owners", () => {
  const stateRoot = makeTempState();
  try {
    const nowMs = Date.now();
    const oldMs = nowMs - 4 * DAY_MS;
    const pj = join(stateRoot, "provider-jobs");
    const wsEmpty = join(pj, WS_HASH);
    const oldJob = join(wsEmpty, JOB_OLD);
    mkdirSync(oldJob, { recursive: true });
    writeFileSync(join(oldJob, "result.json"), "{}");
    setMtime(join(oldJob, "result.json"), oldMs);
    setMtime(oldJob, oldMs);
    setMtime(wsEmpty, oldMs);

    const wsKeep = join(pj, "e".repeat(64));
    const recentJob = join(wsKeep, JOB_NEW);
    const liveJob = join(wsKeep, JOB_LIVE);
    mkdirSync(recentJob, { recursive: true });
    mkdirSync(liveJob, { recursive: true });
    writeFileSync(join(liveJob, "owner.json"), JSON.stringify(liveOwner()));
    setMtime(join(liveJob, "owner.json"), oldMs);
    setMtime(liveJob, oldMs);
    setMtime(recentJob, nowMs - DAY_MS);

    const res = pruneExpiredState({ stateRoot, resourceRegistry: join(stateRoot, "missing.sqlite"), nowMs });
    assert.equal(res.providerJobsRemoved, 1);
    assert.equal(existsSync(oldJob), false);
    assert.equal(existsSync(wsEmpty), false);
    assert.equal(existsSync(recentJob), true);
    assert.equal(existsSync(liveJob), true);
  } finally {
    rmSync(stateRoot, { recursive: true, force: true });
  }
});

test("maybePruneExpiredState throttles repeats and honors env override", () => {
  const stateRoot = makeTempState();
  const prev = process.env["PROJECT_GOVERNANCE_STATE_RETENTION_DAYS"];
  try {
    const nowMs = Date.now();
    const oldRun = join(stateRoot, "check-runs", ID_OLD_DONE);
    mkdirSync(oldRun, { recursive: true });
    setMtime(oldRun, nowMs - 2 * DAY_MS);

    process.env["PROJECT_GOVERNANCE_STATE_RETENTION_DAYS"] = "0";
    assert.equal(maybePruneExpiredState({ stateRoot, resourceRegistry: join(stateRoot, "missing.sqlite"), nowMs }), null);
    assert.equal(existsSync(oldRun), true);

    process.env["PROJECT_GOVERNANCE_STATE_RETENTION_DAYS"] = "1";
    const first = maybePruneExpiredState({ stateRoot, resourceRegistry: join(stateRoot, "missing.sqlite"), nowMs });
    assert.equal(first?.checkRunsRemoved, 1);
    assert.equal(existsSync(oldRun), false);

    const secondRun = join(stateRoot, "check-runs", ID_RECENT);
    mkdirSync(secondRun, { recursive: true });
    setMtime(secondRun, nowMs - 2 * DAY_MS);
    const second = maybePruneExpiredState({ stateRoot, resourceRegistry: join(stateRoot, "missing.sqlite"), nowMs: nowMs + 60_000 });
    assert.equal(second, null);
    assert.equal(existsSync(secondRun), true);
  } finally {
    if (prev === undefined) delete process.env["PROJECT_GOVERNANCE_STATE_RETENTION_DAYS"];
    else process.env["PROJECT_GOVERNANCE_STATE_RETENTION_DAYS"] = prev;
    rmSync(stateRoot, { recursive: true, force: true });
  }
});
