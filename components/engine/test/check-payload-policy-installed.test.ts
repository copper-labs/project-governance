/** Prove retention using the actual staged runtime and detached native check owner. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";
import { digest } from "../src/core.ts";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";

const archive = process.env.GOVERNANCE_TEST_DESKTOP_RETENTION_ARCHIVE;
test("the installed check owner retires superseded originals and keeps immutable check history", { skip: !archive, timeout: 90000 }, async t => {
  assert.ok(archive);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-retention-")));
  const previousState = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = join(root, "state");
  let complete = false;
  let registry: RuntimeGenerations | undefined;
  t.after(() => {
    registry?.close();
    if (previousState === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = previousState;
    if (complete) removeRuntimeFixture(root);
    else console.error(`Preserved retention proof at ${root}`);
  });
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const staged = stageRuntimeArchive(resolve(archive), { schema_version: 2, configuration_schema: 1,
    package: manifest.name, version: manifest.version, node: manifest.engines.node,
    source_commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    artifact: { url: "https://example.invalid/local-retention-proof.tgz",
      integrity: `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}` },
  }, join(root, "runtime"));
  const consumer = join(staged.directory, "retention-consumer.mjs");
  writeFileSync(consumer, 'export * from "@organta/project-governance/desktop/v1";\n');
  const api = await import(pathToFileURL(consumer).href) as typeof import("../src/desktop-api-v1.ts");
  const installed = (filename: string) => pathToFileURL(join(staged.directory, "node_modules/@organta/project-governance/dist/engine/src", filename)).href;
  const { previewCheckPayloadRetention, applyCheckPayloadRetention } = await import(installed("check-payload-policy.js")) as typeof import("../src/check-payload-policy.ts");
  const { CHECK_PAYLOAD_MANIFEST, claimCheckPayload, setCheckPayloadHold } = await import(installed("check-payload.js")) as typeof import("../src/check-payload.ts");
  const registryPath = join(root, "registry.db");
  api.initializeDesktopRuntime(staged.directory, registryPath);
  const generations = registry = new RuntimeGenerations(registryPath);
  const parent = { kind: "desktop" as const, registry: registryPath, ...generations.acquire("retention-fixture") };
  const workspace = join(root, "project");
  mkdirSync(workspace);
  const git = (...args: string[]) => execFileSync("/usr/bin/git", ["-C", workspace, ...args], { stdio: "pipe" });
  const write = (name: string, contents: string) => {
    const path = join(workspace, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
  };
  git("init", "-q");
  write("config/validation/packs/retention.yaml", JSON.stringify({ id: "retention", enforcement: "blocking", stages: ["pre-commit"],
    path_globs: ["test.txt"], change_packet_contract: 1, commands: [{ run: [process.execPath, "-e", `
      const fs=require('node:fs'), path=require('node:path');
      fs.writeFileSync(path.join(process.env.PROJECT_GOVERNANCE_EVIDENCE_ROOT,'unique.fixture'),'sole copy');
      const packet=JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET,'utf8'));
      const input=packet.records.find(row=>row.path==='test.txt');
      const failed=fs.readFileSync(input.after_path,'utf8').startsWith('fail');
      if(failed) process.exitCode=1;
      console.error('L'.repeat(128*1024));
      console.log(JSON.stringify({status:failed?'failed':'passed',
        findings:failed?[{rule_id:'retention.fixture',severity:'blocking',path:'test.txt',message:'Fixture failure'}]:[],
        evidence:{subject_digest:packet.subject_digest,evaluated_paths:['test.txt']}}));
    `] }] }));
  write("test.txt", "baseline");
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Fixture");
  const binding = api.enrollDesktopProject("retention-fixture", workspace);
  await api.prepareDesktopProject(staged.directory, registryPath, binding.projectId, workspace, join(root, "hooks"));
  const call = (operation: string, params: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    api.desktopOperation(binding, { protocol: 1, requestId: randomUUID(), projectId: binding.projectId, worktreeId: binding.worktreeId,
      operation, params, ...extra });
  await api.withDesktopRuntime(workspace, parent, async () => {
    const started = await call("task.start", { outcome: "Verify retention", scope: ["test.txt"], acceptance: ["Check passes"], constraints: [] });
    const task = started.result as { session: string; task: { taskId: string; version: number } };
    const ref = { taskId: task.task.taskId, expectedRevision: task.task.version };
    const params = { session: task.session };
    const run = async (contents: string, expected: string) => {
      write("test.txt", contents);
      const submitted = await call("check.start", { ...params, candidate: [{ path: "test.txt",
        expected: `sha256:${createHash("sha256").update(contents).digest("hex")}` }] }, ref);
      const handle = submitted.result as unknown as { run_id: string; run_directory: string };
      assert.ok(handle?.run_id, JSON.stringify(submitted));
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        const result = await call("check.status", { ...params, run_id: handle.run_id }, { taskId: ref.taskId });
        const receipt = result.result as { state: string; status: string };
        if (receipt.state === "terminal" && !generations.state().readers.some(row => row.owner === `check:${handle.run_id}`)) {
          const { owner } = JSON.parse(readFileSync(join(handle.run_directory, "run.json"), "utf8"));
          try { process.kill(owner.pid, 0); }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
            assert.equal(receipt.status, expected);
            return handle;
          }
        }
        await setTimeout(40);
      }
      throw new Error("Fixture worker did not finish");
    };
    const missing = await run("pass missing original", "passed");
    const old = await run("pass old", "passed");
    const held = await run("fail held", "failed");
    const latest = await run("pass latest", "passed");
    const scope = { root: dirname(old.run_directory), workspace, registry: registryPath };
    const original = readFileSync(join(old.run_directory, "result.json"), "utf8");
    const inventory = (directory: string) => JSON.parse(readFileSync(join(directory, CHECK_PAYLOAD_MANIFEST), "utf8")) as {
      bytes: number; files: Array<{ path: string }>;
    };
    const heldInventory = inventory(held.run_directory), originalInventory = inventory(old.run_directory);
    rmSync(join(missing.run_directory, inventory(missing.run_directory).files[0]!.path));
    assert.equal(previewCheckPayloadRetention(scope).dueRuns, 0);
    const now = Date.now() + 31 * 86_400_000;
    const prior = previewCheckPayloadRetention(scope, now);
    assert.deepEqual(prior.candidates.map(row => row.runId), [old.run_id, held.run_id]);
    assert.equal(prior.protectedRuns.unavailable, 1);
    setCheckPayloadHold({ ...scope, runId: held.run_id, inventory: digest(heldInventory), hold: { kind: "acceptance", id: "retention-proof" }, retain: true });
    assert.throws(() => applyCheckPayloadRetention({ ...scope, preview: prior.identity }, now), /preview changed/);
    const preview = previewCheckPayloadRetention(scope, now);
    assert.deepEqual(preview.candidates.map(row => [row.runId, row.reason]), [[old.run_id, "age"]]);
    assert.equal(preview.newestPass, latest.run_id);
    const exact = { ...scope, preview: preview.identity };
    const unrelated = join(scope.root, randomUUID());
    mkdirSync(unrelated, { mode: 0o700 });
    writeFileSync(join(unrelated, "dispatch.json"), "not a readable dispatch");
    const withUnscopedRun = previewCheckPayloadRetention(scope, now);
    assert.equal(withUnscopedRun.unscopedRuns, 1);
    assert.equal(withUnscopedRun.identity, exact.preview);
    {
      using reader = claimCheckPayload(old.run_directory, "reader");
      assert.equal(previewCheckPayloadRetention(scope, now).dueRuns, 0);
      assert.throws(() => applyCheckPayloadRetention(exact, now), /preview changed/);
    }
    const originalRegistryPath = registryPath + ".original";
    renameSync(registryPath, originalRegistryPath);
    try {
      new RuntimeGenerations(registryPath).close();
      assert.equal(previewCheckPayloadRetention(scope, now).dueRuns, 0);
      assert.throws(() => applyCheckPayloadRetention(exact, now), /preview changed/);
    } finally {
      rmSync(registryPath, { force: true });
      renameSync(originalRegistryPath, registryPath);
    }
    const admin = join(workspace, ".git"), originalAdmin = join(root, "original-git");
    renameSync(admin, originalAdmin);
    try {
      git("init", "-q");
      assert.equal(previewCheckPayloadRetention(scope, now).inventoriedRuns, 0);
      assert.throws(() => applyCheckPayloadRetention(exact, now), /preview changed/);
    } finally {
      rmSync(admin, { recursive: true, force: true });
      renameSync(originalAdmin, admin);
    }
    const candidate = preview.candidates[0]!;
    const destination = join(old.run_directory, `.payload-retirement-${candidate.operationId}`, "0");
    const interrupt = `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      import { retireCheckPayload } from ${JSON.stringify(installed("check-payload-retirement.js"))};
      const [request, destination] = process.argv.slice(1);
      const rename = fs.renameSync;
      fs.renameSync = (src, dest) => { rename(src, dest); if (dest === destination) process.exit(72); };
      syncBuiltinESMExports();
      retireCheckPayload(JSON.parse(request));
    `;
    const interrupted = spawnSync(process.execPath, ["--input-type=module", "-e", interrupt,
      JSON.stringify({ ...scope, ...candidate }), destination], { encoding: "utf8", timeout: 10000 });
    assert.equal(interrupted.status, 72, interrupted.stderr);
    assert.equal(existsSync(destination), true);
    assert.ok(originalInventory.files[1]);
    assert.equal(existsSync(join(old.run_directory, originalInventory.files[1].path)), true);
    const formerWorkspace = join(root, "removed-worktree");
    renameSync(workspace, formerWorkspace);
    renameSync(registryPath, originalRegistryPath);
    try {
      mkdirSync(workspace);
      try {
        git("init", "-q");
        const reused = previewCheckPayloadRetention(scope, now);
        assert.equal(reused.inventoriedRuns, 1);
        assert.deepEqual(reused.candidates.map(row => [row.runId, row.reason]), [[old.run_id, "resume"]]);
      } finally { rmSync(workspace, { recursive: true, force: true }); }
      const pending = previewCheckPayloadRetention(scope, now);
      assert.deepEqual(pending.candidates.map(row => [row.runId, row.reason]), [[old.run_id, "resume"]]);
      assert.equal(applyCheckPayloadRetention({ ...scope, preview: pending.identity }, now).removedBytes, originalInventory.bytes);
    } finally {
      renameSync(originalRegistryPath, registryPath);
      renameSync(formerWorkspace, workspace);
    }
    assert.ok(originalInventory.bytes > 128 * 1024);
    for (const file of originalInventory.files) assert.equal(existsSync(join(old.run_directory, file.path)), false);
    for (const handle of [held, latest]) {
      for (const file of inventory(handle.run_directory).files) assert.equal(existsSync(join(handle.run_directory, file.path)), true);
    }
    assert.equal(readFileSync(join(old.run_directory, digest("retention").slice(7), "evidence", "unique.fixture"), "utf8"), "sole copy");
    assert.equal(readFileSync(join(old.run_directory, "result.json"), "utf8"), original);
    const history = (await call("check.output", { ...params, run_id: old.run_id }, { taskId: ref.taskId })).result as Record<string, unknown>;
    assert.equal(history.status, "passed");
    assert.deepEqual(history.payload_availability, { state: "expired" });
    assert.deepEqual(history.outputs, []);
    assert.equal(previewCheckPayloadRetention(scope, now).dueRuns, 0);
  });
  generations.release(parent.token, parent.owner);
  complete = true;
});
