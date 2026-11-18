import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";
import { PackagedCheckerAssets } from "../src/checker-assets.ts";
import { bindCheckPayloadInventory, CHECK_PAYLOAD_MANIFEST, checkRetentionRegistryIdentity, claimCheckPayload, inspectCheckPayload, setCheckPayloadHold } from "../src/check-payload.ts";
import { inspectCheckPayloadRetirement, retireCheckPayload, verifyDetachedReaderReleased } from "../src/check-payload-retirement.ts";
import { CHECK_PAYLOAD_AVAILABILITY, inspectCheckRun } from "../src/check-status.ts";
import { checkOutput } from "../src/check-output.ts";
import { dispatchChecks } from "../src/check-worker.ts";
import { resolveChangeScope, ValidationSubject } from "../src/change-subject.ts";
import { digest, object } from "../src/core.ts";
import { mergePacks } from "../src/pack-configuration.ts";
import { buildPlan } from "../src/planning.ts";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { checkRunRoot } from "../src/check-run.ts";
import { assertDesktopWorktreeEvidenceIdle } from "../src/desktop-worktree-evidence.ts";

async function completedFixture(t: TestContext, withGeneration = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "verification-retirement-")));
  let generations: RuntimeGenerations | undefined, mayRemoveFixture = true;
  t.after(() => {
    generations?.close();
    if (mayRemoveFixture) rmSync(root, { recursive: true, force: true });
    else console.error(`Preserved unresolved check worker fixture at ${root}`);
  });
  const workspace = join(root, "repo"), state = join(root, "state"), runs = checkRunRoot(state);
  mkdirSync(state, { mode: 0o700 });
  mkdirSync(workspace);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: workspace, stdio: "pipe" });
  git("init", "-q");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Fixture");
  writeFileSync(join(workspace, "project.txt"), "Captured project input\n");
  git("add", "project.txt");
  const script = `const fs=require('node:fs'), path=require('node:path');
    fs.writeFileSync(path.join(process.env.PROJECT_GOVERNANCE_EVIDENCE_ROOT,'unique.fixture'),'sole copy');
    console.error('D'.repeat(128*1024));
    console.log(JSON.stringify({status:'passed',findings:[]}));`;
  const packs = mergePacks([{ source: "fixture", origin: "target", value: { id: "fixture", enforcement: "blocking",
    stages: ["pre-commit"], commands: [{ run: [process.execPath, "-e", script] }] } }]);
  const stage = "pre-commit", scope = resolveChangeScope(workspace, { staged: true });
  const plan = buildPlan(packs, { stage, mode: "all", changedPaths: [] });
  const assets = new PackagedCheckerAssets(fileURLToPath(new URL("../../../src/project_governance_runtime/defaults/", import.meta.url)));
  const registry = join(root, "fixture-generation.sqlite");
  const generationVariables = ["GOVERNANCE_GENERATION_REGISTRY", "GOVERNANCE_GENERATION_TOKEN", "GOVERNANCE_GENERATION_OWNER"];
  const previous = generationVariables.map(name => process.env[name]);
  for (const name of generationVariables) delete process.env[name];
  let launched: ReturnType<typeof dispatchChecks>;
  try {
    if (withGeneration) {
      generations = new RuntimeGenerations(registry);
      const db = new DatabaseSync(registry);
      try { db.prepare("UPDATE current SET revision=1,directory=? WHERE id=1").run(root); }
      finally { db.close(); }
      const reader = generations.acquire("fixture-parent");
      const alias = join(root, "registry-path-alias");
      symlinkSync(root, alias);
      Object.assign(process.env, { GOVERNANCE_GENERATION_REGISTRY: join(alias, basename(registry)),
        GOVERNANCE_GENERATION_TOKEN: reader.token, GOVERNANCE_GENERATION_OWNER: reader.owner });
    }
    launched = dispatchChecks(packs, plan, { scope, subject: new ValidationSubject(workspace, scope),
      assets, stage, packIds: new Set(["fixture"]), asOf: new Date().toISOString() }, { root: runs, deadlineMs: 5000 });
    mayRemoveFixture = false;
  } finally {
    for (const [index, name] of generationVariables.entries()) {
      const value = previous[index]; if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
  const { run_id: runId, run_directory: directory } = launched;
  const deadline = Date.now() + 10000;
  while (true) {
    if (Date.now() > deadline) throw new Error("Fixture check runner did not close");
    const observed = inspectCheckRun(runId, runs);
    if (observed.state === "terminal") {
      assert.equal(observed.status, "passed");
      const pid = JSON.parse(readFileSync(join(directory, "run.json"), "utf8")).owner.pid;
      assert.ok(Number.isSafeInteger(pid) && pid > 1);
      try { process.kill(pid, 0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
        mayRemoveFixture = true;
        break;
      }
    }
    await setTimeout(25);
  }
  const preview = inspectCheckPayload(runs, runId, workspace);
  assert.equal(preview.state, "observed");
  const operationId = randomUUID();
  return { root, state, directory, preview, generations, registry, marker: join(directory, CHECK_PAYLOAD_AVAILABILITY),
    quarantine: join(directory, `.payload-retirement-${operationId}`),
    request: { root: runs, workspace, runId, inventory: preview.identity, operationId } };
}

test("worktree evidence inspection preserves the original result and refuses holds and live canonical readers", async t => {
  const { state, directory, generations, request } = await completedFixture(t, true);
  const admin = { volume: "ab8f9ece-29fa-4ea7-a3db-cfa71fe8b5ef", inode: "42", birth: "42" };
  const assertIdle = () => assertDesktopWorktreeEvidenceIdle(state, request.workspace, join(request.workspace, ".git"), admin);
  const outcome = readFileSync(join(directory, "result.json"));
  assertIdle();
  const hold = { kind: "release", id: "fixture" } as const;
  setCheckPayloadHold({ ...request, hold, retain: true });
  assert.throws(assertIdle, /retirement-evidence-held/u);
  setCheckPayloadHold({ ...request, hold, retain: false });
  {
    using claim = claimCheckPayload(directory, "reader");
    assert.ok(claim);
    assert.throws(assertIdle, /payload is in use/u);
  }
  const reader = generations!.acquire(`check:${request.runId}`);
  assert.throws(assertIdle, /runtime reservation/u);
  generations!.release(reader.token, reader.owner);
  assertIdle();
  assert.deepEqual(readFileSync(join(directory, "result.json")), outcome);
  assert.equal(inspectCheckPayload(request.root, request.runId, request.workspace).state, "observed");
  const staged = join(request.workspace, "..", "relocated");
  renameSync(request.workspace, staged);
  const assertRelocated = () => assertDesktopWorktreeEvidenceIdle(state, request.workspace, join(staged, ".git"), admin,
    { adminPath: join(staged, ".git"), relocated: { path: staged, checkout: admin } });
  try {
    assertRelocated();
    const relocatedReader = generations!.acquire(`check:${request.runId}`);
    try { assert.throws(assertRelocated, /runtime reservation/u); }
    finally { generations!.release(relocatedReader.token, relocatedReader.owner); }
    using claim = claimCheckPayload(directory, "reader");
    assert.ok(claim);
    assert.throws(assertRelocated, /payload is in use/u);
  } finally { renameSync(staged, request.workspace); }
  assert.deepEqual(readFileSync(join(directory, "result.json")), outcome);
});

test("a large unrelated verification history does not exhaust a checkout's evidence count", t => {
  const state = realpathSync(mkdtempSync(join(tmpdir(), "verification-scan-")));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const runs = checkRunRoot(state), checkout = join(state, "..", "managed-checkout-fixture"), repository = join(checkout, ".git");
  mkdirSync(runs, { mode: 0o700, recursive: true });
  for (let number = 0; number < 4100; number++) {
    const id = `00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`;
    const directory = join(runs, id);
    mkdirSync(directory, { mode: 0o700 });
    writeFileSync(join(directory, "run.json"), JSON.stringify({ id, version: 1, root: "/unrelated/project" }), { mode: 0o600 });
  }
  assert.doesNotThrow(() => assertDesktopWorktreeEvidenceIdle(state, checkout, repository,
    { volume: "fixture", inode: "1", birth: "1" }));
  const clock = t.mock.method(performance, "now", () => 5001);
  clock.mock.mockImplementationOnce(() => 0);
  assert.throws(() => assertDesktopWorktreeEvidenceIdle(state, checkout, repository,
    { volume: "fixture", inode: "1", birth: "1" }), /retirement-evidence-scan-limit/u);
});

test("only a desktop checkout removal can treat a different Git object as historical", async t => {
  const { request, registry } = await completedFixture(t, true);
  const inventory = bindCheckPayloadInventory(request.root, request.runId, request.workspace);
  assert.equal(inventory.state, "bound");
  const fixture = (locator: string, { kind = "desktop", owner = "desktop-check" } = {}) => ({ ...inventory,
    dispatch: { ...inventory.dispatch, generation: { ...object(inventory.dispatch?.generation), kind },
      retention: { worktreeLocator: locator, owner, registryIdentity: checkRetentionRegistryIdentity(registry) } },
  });
  const checkout = { root: request.workspace, readLocator: () => "fs:1:42:100" };
  const historical = fixture("fs:1:43:100");
  assert.equal(verifyDetachedReaderReleased(fixture("fs:1:42:100"), checkout), "current");
  assert.equal(verifyDetachedReaderReleased(historical, checkout), "historical");
  for (const changed of [fixture("fs:2:42:100"), fixture("fs:1:43:100", { kind: "cli" }), fixture("fs:1:43:100", { owner: "other" })])
    assert.throws(() => verifyDetachedReaderReleased(changed, checkout), /worktree identity changed/u);
  assert.throws(() => verifyDetachedReaderReleased(historical), /worktree identity changed/u);
});

function interruptRetirement(request: Parameters<typeof retireCheckPayload>[0], target: string) {
  const crash = `import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { retireCheckPayload } from ${JSON.stringify(new URL("../src/check-payload-retirement.ts", import.meta.url).href)};
    const [request, target] = process.argv.slice(1);
    const rename = fs.renameSync;
    fs.renameSync = (src, dest) => { rename(src, dest); if (dest === target) process.exit(72); };
    syncBuiltinESMExports();
    retireCheckPayload(JSON.parse(request));`;
  const exited = spawnSync(process.execPath, ["--input-type=module", "-e", crash, JSON.stringify(request), target], { encoding: "utf8", timeout: 10000 });
  assert.equal(exited.status, 72, exited.stderr);
}

test("retirement defers for holds, runtime reservations and hard links, then resumes before a quarantine was created", async t => {
  const { root, directory, preview, request, marker, quarantine, generations, registry } = await completedFixture(t, true);
  const controls = ["run.json", "dispatch.json", "result.json", "metrics.json", CHECK_PAYLOAD_MANIFEST,
    `${digest("fixture").slice(7)}/command-0/request.json`, `${digest("fixture").slice(7)}/command-0/result.json`,
    `${digest("fixture").slice(7)}/evidence/unique.fixture`];
  const snapshot = () => controls.map(path => readFileSync(join(directory, path)));
  const original = snapshot();
  const retire = () => retireCheckPayload(request);
  assert.throws(() => retireCheckPayload({ ...request, inventory: digest("stale preview") }), /preview identity/);
  assert.ok(generations);
  const reader = generations.acquire(`check:${request.runId}`), registryState = readFileSync(registry);
  assert.throws(retire, /runtime reservation/);
  assert.deepEqual(readFileSync(registry), registryState);
  generations.release(reader.token, reader.owner);
  const originalReservation = JSON.parse(readFileSync(join(directory, "dispatch.json"), "utf8")).generation;
  assert.equal(originalReservation.registry, registry);
  const database = new DatabaseSync(registry);
  try {
    database.prepare("INSERT INTO readers VALUES(?,?,?)").run(originalReservation.token, originalReservation.revision, "fixture-other-owner");
    assert.throws(retire, /runtime reservation/);
    database.prepare("DELETE FROM readers WHERE token=?").run(originalReservation.token);
  } finally { database.close(); }
  {
    using reader = claimCheckPayload(directory, "reader");
    assert.ok(reader);
    assert.throws(retire, /payload is in use/);
  }
  const ownerPID = JSON.parse(readFileSync(join(directory, "run.json"), "utf8")).owner.pid;
  const foreign = join(directory, `.payload-reader-${digest("fixture foreign machine").slice(7)}-${ownerPID}-${randomUUID()}`);
  mkdirSync(foreign, { mode: 0o700 });
  assert.throws(retire, /payload is in use/);
  assert.equal(existsSync(foreign), true);
  rmSync(foreign, { recursive: true });
  for (const kind of ["operator", "acceptance", "release"] as const) {
    const hold = { kind, id: "fixture" };
    setCheckPayloadHold({ ...request, hold, retain: true });
    assert.throws(retire, /retained hold/);
    setCheckPayloadHold({ ...request, hold, retain: false });
  }
  const hardlink = join(root, "external-link");
  linkSync(join(directory, preview.manifest.files[0]!.path), hardlink);
  assert.throws(retire, /uniquely owned regular file/);
  assert.equal(existsSync(marker), false);
  // Removing the link changes only metadata. The original single-link file can qualify again.
  rmSync(hardlink);
  const refreshed = inspectCheckPayload(request.root, request.runId, request.workspace);
  assert.equal(refreshed.state, "observed");
  assert.equal(refreshed.identity, request.inventory);
  interruptRetirement(request, marker);
  assert.equal(JSON.parse(readFileSync(marker, "utf8")).quarantine, undefined);
  assert.equal(existsSync(quarantine), false);
  const staleClaim = readdirSync(directory).find(name => name.startsWith(".payload-writer-"));
  assert.ok(staleClaim);
  assert.equal(retire().removedBytes, preview.manifest.bytes);
  assert.equal(existsSync(join(directory, staleClaim)), false);
  assert.deepEqual(snapshot(), original);
  for (const file of preview.manifest.files) assert.equal(existsSync(join(directory, file.path)), false);
  const movedWorkspace = join(root, "moved-workspace"), movedRegistry = `${registry}.moved`;
  renameSync(request.workspace, movedWorkspace);
  renameSync(registry, movedRegistry);
  try { assert.equal(retire().replayed, true); }
  finally { renameSync(movedWorkspace, request.workspace); renameSync(movedRegistry, registry); }
});

test("retirement resumes the same operation after native process loss between rename and unlink", async t => {
  const { directory, preview, request, marker, quarantine } = await completedFixture(t);
  const resultPath = join(directory, "result.json"), original = readFileSync(resultPath);
  const paths = preview.manifest.files.map(file => join(directory, file.path));
  const initialBytes = preview.manifest.bytes;
  assert.ok(initialBytes > 128 * 1024);
  interruptRetirement(request, join(quarantine, "1"));
  assert.equal(existsSync(paths[0]!), false);
  assert.equal(existsSync(paths[1]!), false);
  assert.equal(existsSync(join(quarantine, "1")), true);
  assert.equal(existsSync(paths[2]!), true);
  const processes = new Set([process.pid]);
  assert.doesNotThrow(() => inspectCheckPayloadRetirement(request, processes));
  const unknownClaim = join(directory, `.payload-reader-${process.pid}-${randomUUID()}`);
  mkdirSync(unknownClaim, { mode: 0o700 });
  assert.throws(() => inspectCheckPayloadRetirement(request, processes), /payload is in use/);
  assert.equal(existsSync(unknownClaim), true);
  rmSync(unknownClaim, { recursive: true });
  const pending = inspectCheckRun(request.runId, request.root);
  assert.equal(pending.state, "terminal");
  assert.deepEqual(pending.payload_availability, { state: "retirement-pending" });
  assert.equal(pending.status, "passed");
  assert.throws(() => retireCheckPayload({ ...request, operationId: randomUUID() }), /retirement binding differs/);
  const packet = join(directory, "packet"), replacement = `${packet}.moved`;
  renameSync(packet, replacement);
  mkdirSync(packet, { mode: 0o700 });
  try {
    assert.throws(() => retireCheckPayload(request), /parent directory identity changed/);
    assert.equal(JSON.parse(readFileSync(marker, "utf8")).state, "retirement-pending");
  } finally { rmSync(packet, { recursive: true }); renameSync(replacement, packet); }
  const retired = retireCheckPayload(request);
  assert.equal(retired.state, "expired");
  assert.equal(retired.removedBytes, initialBytes - preview.manifest.files[0]!.bytes);
  assert.deepEqual(retireCheckPayload(request), { state: "expired", runId: request.runId, operationId: request.operationId, replayed: true, removedBytes: 0 });
  for (const file of paths) assert.equal(existsSync(file), false);
  const receipt = JSON.parse(readFileSync(marker, "utf8"));
  assert.equal(receipt.previously_absent_files, 1);
  assert.equal(existsSync(quarantine), false);
  assert.deepEqual(readFileSync(resultPath), original);
  const outcome = inspectCheckRun(request.runId, request.root);
  assert.equal(outcome.state, "terminal");
  assert.equal(outcome.status, "passed");
  assert.deepEqual(outcome.payload_availability, { state: "expired" });
  const output = await checkOutput(request.runId, request.workspace, { root: request.root });
  assert.ok("payload_availability" in output && "outputs" in output);
  assert.deepEqual(output.payload_availability, { state: "expired" });
  assert.deepEqual(output.outputs, []);
  assert.equal(readFileSync(join(directory, digest("fixture").slice(7), "evidence", "unique.fixture"), "utf8"), "sole copy");
});

test("retirement preserves substituted files and refuses data loss when its journal cannot be written", async t => {
  const { directory, preview, request, marker, quarantine } = await completedFixture(t);
  const move = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === marker) throw Object.assign(new Error("Fixture storage full"), { code: "ENOSPC" });
    return move(from, to);
  };
  syncBuiltinESMExports();
  try { assert.throws(() => retireCheckPayload(request), { code: "ENOSPC" }); }
  finally { fs.renameSync = move; syncBuiltinESMExports(); }
  assert.equal(existsSync(marker), false);
  for (const file of preview.manifest.files) assert.equal(existsSync(join(directory, file.path)), true);

  const first = join(directory, preview.manifest.files[0]!.path), saved = `${first}.saved`;
  const original = readFileSync(first);
  fs.renameSync = (from, to) => {
    if (from === first && typeof to === "string" && basename(to) === "0") {
      move(first, saved);
      writeFileSync(first, "replacement to preserve", { mode: 0o600 });
    }
    return move(from, to);
  };
  syncBuiltinESMExports();
  try { assert.throws(() => retireCheckPayload(request), /Moved verification file does not match/); }
  finally { fs.renameSync = move; syncBuiltinESMExports(); }
  assert.deepEqual(readFileSync(saved), original);
  assert.equal(readFileSync(join(quarantine, "0"), "utf8"), "replacement to preserve");
  assert.throws(() => retireCheckPayload(request), /file identity changed/);
  assert.equal(readFileSync(join(quarantine, "0"), "utf8"), "replacement to preserve");
  const outcome = inspectCheckRun(request.runId, request.root);
  assert.equal(outcome.state, "terminal");
  assert.deepEqual(outcome.payload_availability, { state: "retirement-pending" });
});
