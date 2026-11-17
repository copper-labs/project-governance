import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { appendFileSync, existsSync, linkSync, mkdtempSync, realpathSync, renameSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { readRunProjection } from "../src/telemetry-projection.ts";
import { runChecks } from "../src/check-run.ts";
import { mergePacks } from "../src/pack-configuration.ts";
import { buildPlan } from "../src/planning.ts";
import { resolveChangeScope, ValidationSubject } from "../src/change-subject.ts";
import { PackagedCheckerAssets } from "../src/checker-assets.ts";
import { inspectEvidenceManifest } from "../src/evidence-manifest.ts";
import { CHECK_PAYLOAD_MANIFEST, claimCheckPayload, inspectCheckPayload, setCheckPayloadHold } from "../src/check-payload.ts";
import { CHECK_PAYLOAD_AVAILABILITY } from "../src/check-status.ts";
import { retireCheckPayload } from "../src/check-payload-retirement.ts";
import { digest, durableJson } from "../src/core.ts";
const defaults = fileURLToPath(new URL("../../../src/project_governance_runtime/defaults/", import.meta.url));

test("custom pack receives captured packet bytes and durable terminal evidence", async () => {
  const root = mkdtempSync(join(tmpdir(), "check-run-")), runs = mkdtempSync(join(tmpdir(), "check-run-records-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  try {
    git("init", "-q"); git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Initial");
    writeFileSync(join(root, "example.txt"), "staged\n"); git("add", ".");
    const scope = resolveChangeScope(root, { staged: true }); writeFileSync(join(root, "example.txt"), "later\n");
    const code = "const fs=require('fs');const p=JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET));if(fs.readFileSync(p.records[0].after_path,'utf8')!=='staged\\n')process.exit(7);if(process.env.GOVERNANCE_WORK_ID!=='approved-work')process.exit(8);console.error('diagnostic');console.log(JSON.stringify({status:'passed',findings:[]}));";
    const draft = "require('fs').writeFileSync(require('path').join(process.env.PROJECT_GOVERNANCE_EVIDENCE_ROOT,'evidence-manifest.json'),'unfinished');";
    const finish = "const fs=require('fs');fs.writeFileSync(require('path').join(process.env.PROJECT_GOVERNANCE_EVIDENCE_ROOT,'evidence-manifest.json'),JSON.stringify({kind:'project-governance-evidence-manifest',version:1,subject_digest:process.env.PROJECT_GOVERNANCE_SUBJECT_DIGEST,claims:[]}));console.log(JSON.stringify({status:'passed',findings:[]}));";
    const packs = mergePacks([{ source: "fixture", origin: "target", value: { id: "fixture", enforcement: "blocking", stages: ["pre-commit"], commands: [{ run: [process.execPath, "-e", draft + code] }, { run: [process.execPath, "-e", finish] }] } }]);
    const plan = buildPlan(packs, { stage: "pre-commit", mode: "all", changedPaths: [] });
    const move = fs.renameSync, runsRoot = realpathSync(runs);
    let terminalPublished = false;
    fs.renameSync = (temporary, destination) => {
      if (typeof destination === "string" && basename(destination) === "result.json" && dirname(dirname(destination)) === runsRoot) {
        assert.ok(existsSync(join(dirname(destination), CHECK_PAYLOAD_MANIFEST)));
        terminalPublished = true;
      }
      return move(temporary, destination);
    };
    syncBuiltinESMExports();
    const result = await runChecks(packs, plan, { scope, subject: new ValidationSubject(root, scope), assets: new PackagedCheckerAssets(defaults), packIds: new Set(["fixture"]), stage: "pre-commit", asOf: "2026-09-20T12:00:00Z", workId: "approved-work" }, { root: runs, deadlineMs: 3000, trigger: "hook" })
      .finally(() => { fs.renameSync = move; syncBuiltinESMExports(); });
    assert.equal(terminalPublished, true);
    assert.equal(result.status, "passed");
    const projection = readRunProjection(runs, root);
    assert.equal(projection.state, "available");
    const manifestVersion = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")).version;
    const version = execFileSync(process.execPath, [fileURLToPath(new URL("../src/cli.ts", import.meta.url)), "--version"], { encoding: "utf8" }).trim();
    assert.equal(version, `project-governance ${manifestVersion}`);
    assert.equal(projection.metrics[0]?.runtime_version, manifestVersion);
    assert.equal(projection.metrics[0]?.trigger, "hook");
    assert.equal(projection.metrics[0]?.run_id, result.run_id);
    assert.equal(result.results[0]?.commands.length, 2);
    assert.equal(result.results[0]?.evidence_manifest?.status, "valid");
    assert.equal(JSON.parse(readFileSync(join(result.run_directory, "result.json"), "utf8")).run_id, result.run_id);
    assert.equal(result.results[0]?.commands[0]?.["stderr"], "diagnostic\n");

    const inspect = () => inspectCheckPayload(runs, result.run_id, root);
    const observed = inspect();
    assert.equal(observed.state, "observed");
    const firstPack = digest("fixture").slice(7);
    const logs = [0, 1].flatMap(index => ["output", "stdout", "stderr"].map(name => `${firstPack}/command-${index}/${name}.log`));
    const expected = ["packet/change-packet.json", "packet/0-after.source", ...logs];
    assert.deepEqual(observed.manifest.files.map(file => file.path), expected);
    assert.deepEqual(observed.manifest.files.map(file => file.kind), ["captured-input", "captured-input", ...logs.map(() => "command-output")]);
    assert.equal(observed.manifest.bytes, expected.reduce((bytes, path) => bytes + readFileSync(join(result.run_directory, path)).length, 0));
    assert.equal(observed.manifest.result_digest, digest(result));
    assert.throws(() => inspectCheckPayload(runs, result.run_id, runs), /workspace binding/);

    const holdRequest = { root: runs, runId: result.run_id, workspace: root, inventory: observed.identity };
    assert.throws(() => retireCheckPayload({ ...holdRequest, operationId: randomUUID() }), /runner PID remains present/);
    const release = { kind: "release" as const, id: "release-1" }, operator = { kind: "operator" as const, id: "manual" };
    assert.throws(() => setCheckPayloadHold({ ...holdRequest, inventory: digest("previous preview"), hold: release, retain: true }), /inventory changed/);
    assert.deepEqual(setCheckPayloadHold({ ...holdRequest, hold: release, retain: true }), [release]);
    assert.deepEqual(setCheckPayloadHold({ ...holdRequest, hold: operator, retain: true }), [release, operator]);
    assert.deepEqual(setCheckPayloadHold({ ...holdRequest, hold: operator, retain: true }), [release, operator]);
    assert.deepEqual(setCheckPayloadHold({ ...holdRequest, hold: operator, retain: false }), [release]);
    const held = inspect();
    assert.equal(held.state, "observed");
    assert.deepEqual(held.holds, [release]);
    {
      using reader = claimCheckPayload(result.run_directory, "reader");
      assert.ok(reader);
      assert.deepEqual(setCheckPayloadHold({ ...holdRequest, hold: operator, retain: true }), [release, operator]);
      assert.throws(() => claimCheckPayload(result.run_directory, "writer"), /payload is in use/);
    }
    {
      using writer = claimCheckPayload(result.run_directory, "writer");
      assert.ok(writer);
      assert.throws(() => setCheckPayloadHold({ ...holdRequest, hold: release, retain: false }), /payload is in use/);
    }
    const holds = join(result.run_directory, "payload-holds.json");
    durableJson(holds, { version: 1, run_id: result.run_id, result_digest: digest("other run"), holds: [release] });
    assert.throws(inspect, /hold binding differs/);
    rmSync(holds);

    const file = join(result.run_directory, CHECK_PAYLOAD_MANIFEST), originalInventory = readFileSync(file);
    durableJson(file, { ...observed.manifest, version: 1 });
    assert.deepEqual(inspect(), { state: "unrecorded", runId: result.run_id });
    durableJson(file, { ...observed.manifest, files: [...observed.manifest.files, { path: "result.json" }] });
    assert.throws(inspect, /Invalid check payload file set/);
    rmSync(file);
    assert.deepEqual(inspect(), { state: "unrecorded", runId: result.run_id });
    writeFileSync(file, originalInventory);

    const availability = join(result.run_directory, CHECK_PAYLOAD_AVAILABILITY);
    durableJson(availability, { version: 1, run_id: result.run_id, result_digest: digest(result), state: "retirement-pending" });
    assert.deepEqual(inspect(), { state: "unavailable", runId: result.run_id, availability: { state: "retirement-pending" } });
    rmSync(availability);
    const firstLog = join(result.run_directory, logs[0]!);
    appendFileSync(firstLog, "changed");
    assert.throws(inspect, /file changed/);
    linkSync(firstLog, join(runs, "other-owner.log"));
    assert.throws(inspect, /uniquely owned regular file/);

    const mutations = [
      "const p=JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET));const input=p.records[0].after_path;fs.chmodSync(input,0o600);fs.writeFileSync(input,'replaced');",
      "const path=require('path');const log=path.join(path.dirname(process.env.PROJECT_GOVERNANCE_EVIDENCE_ROOT),'command-0/output.log');fs.writeFileSync(log+'.other','replacement');fs.renameSync(log+'.other',log);",
    ];
    for (const mutate of mutations) {
      const script = `const fs=require('fs');${mutate}console.log(JSON.stringify({status:'passed',findings:[]}));`;
      const changed = mergePacks([{ source: "fixture", origin: "target", value: { id: "fixture", enforcement: "blocking", stages: ["pre-commit"], commands: [{ run: [process.execPath, "-e", script] }] } }]);
      const altered = await runChecks(changed, buildPlan(changed, { stage: "pre-commit", mode: "all", changedPaths: [] }),
        { scope, subject: new ValidationSubject(root, scope), assets: new PackagedCheckerAssets(defaults), packIds: new Set(["fixture"]), stage: "pre-commit", asOf: "2026-09-20T12:00:00Z" }, { root: runs });
      assert.equal(altered.status, "passed");
      assert.deepEqual(inspectCheckPayload(runs, altered.run_id, root), { state: "unrecorded", runId: altered.run_id });
    }
    const canonicalRoot = realpathSync(root), moved = join(runs, "moved-workspace");
    renameSync(root, moved);
    try { assert.deepEqual(inspectCheckPayload(runs, result.run_id, canonicalRoot), { state: "workspace-unavailable", runId: result.run_id }); }
    finally { renameSync(moved, root); }
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runs, { recursive: true, force: true }); }
});
test("manifest summaries reject duplicate keys and source identity mismatches", () => {
  const root = mkdtempSync(join(tmpdir(), "evidence-manifest-"));
  try {
    const schema = new PackagedCheckerAssets(defaults).schema("evidence-manifest"), subject = "sha256:" + "a".repeat(64);
    const value = { kind: "project-governance-evidence-manifest", version: 1, subject_digest: subject, claims: [{ id: "example", outcome: "passed", artifact_digests: [] }] };
    writeFileSync(join(root, "evidence-manifest.json"), JSON.stringify(value));
    assert.equal(inspectEvidenceManifest(root, subject, schema).status, "valid");
    assert.equal(inspectEvidenceManifest(root, null, schema).status, "invalid");
    writeFileSync(join(root, "evidence-manifest.json"), JSON.stringify(value).replace('"version":1', '"version":1,"version":1'));
    assert.equal(inspectEvidenceManifest(root, subject, schema).status, "invalid");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("sequential commands share one check deadline", async () => {
  const root = mkdtempSync(join(tmpdir(), "check-budget-")), runs = mkdtempSync(join(tmpdir(), "check-budget-records-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "Initial"], { cwd: root });
    const scope = resolveChangeScope(root, { all: true });
    const command = { run: [process.execPath, "-e", "setTimeout(()=>console.log(JSON.stringify({status:'passed',findings:[]})),2400)"] };
    const packs = mergePacks([{ source: "fixture", origin: "target", value: { id: "budget", enforcement: "blocking", stages: ["pre-commit"], commands: [command, command] } }]);
    const plan = buildPlan(packs, { stage: "pre-commit", mode: "all", changedPaths: [] });
    const started = Date.now();
    const result = await runChecks(packs, plan, { scope, subject: new ValidationSubject(root, scope), assets: new PackagedCheckerAssets(defaults), packIds: new Set(["budget"]), stage: "pre-commit", asOf: new Date().toISOString() }, { root: runs, deadlineMs: 4000 });
    assert.equal(result.status, "failed");
    assert.equal(result.termination_reason, "deadline");
    assert.deepEqual(inspectCheckPayload(runs, result.run_id, root), { state: "unrecorded", runId: result.run_id });
    assert.equal(result.results[0]?.commands.length, 2);
    assert.ok(Date.now() - started < 7000, "one budget plus process cleanup grace");
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(runs, { recursive: true, force: true }); }
});
