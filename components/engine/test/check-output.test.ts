import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { linkSync, mkdtempSync, mkdirSync, realpathSync, rmSync, readFileSync, writeFileSync, renameSync, symlinkSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { runChecks } from "../src/check-run.ts";
import { checkOutput } from "../src/check-output.ts";
import { mergePacks } from "../src/pack-configuration.ts";
import { buildPlan } from "../src/planning.ts";
import { ValidationSubject, resolveChangeScope } from "../src/change-subject.ts";
import { PackagedCheckerAssets } from "../src/checker-assets.ts";
import { digest, durableJson, fileDigest } from "../src/core.ts";
import { CHECK_PAYLOAD_AVAILABILITY } from "../src/check-status.ts";
import { CHECK_PAYLOAD_MANIFEST, claimCheckPayload, CheckPayloadBusy } from "../src/check-payload.ts";
import { decisionOutcomeReport } from "../src/decision-outcomes.ts";

test("native check output selects before delivery, preserves failure and cleanup, joins outcomes and refuses changed evidence", async () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "check-output-"))), root = join(temp, "repo"), runs = join(temp, "runs");
  const previous = process.env.XDG_STATE_HOME; process.env.XDG_STATE_HOME = join(temp, "state");
  mkdirSync(root); mkdirSync(join(root, "config/governance"), { recursive: true });
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "fixture"], { cwd: root });
    const profilePath = join(root, "config/governance/profile.yaml");
    const configure = (mode: string) => durableJson(profilePath, { continuity: { decisions: { mode, allowed_data_classes: ["diagnostic"], consumers: { DL13: { mode } } } } });
    configure("auto");
    const packs = mergePacks([{ source: "fixture", origin: "target", value: { id: "fixture", enforcement: "blocking", stages: ["pre-commit"], commands: [{ run: [process.execPath, "-e", "console.log(['start',...Array.from({length:40},(_,i)=>'DEBUG Routine progress '+i+' '+'.'.repeat(160)),'ERROR original failure','  at source.ts:1','cleanup unknown','Result: fixture failed','end'].join('\\n\\n'));process.exitCode=1"] }] } }]);
    const plan = buildPlan(packs, { stage: "pre-commit", mode: "all", changedPaths: [] }), scope = resolveChangeScope(root, { all: true });
    const result = await runChecks(packs, plan, { scope, subject: new ValidationSubject(root, scope), assets: new PackagedCheckerAssets(resolve("src/project_governance_runtime/defaults")), packIds: new Set(["fixture"]), stage: "pre-commit", asOf: new Date().toISOString() }, { root: runs, deadlineMs: 3000 });
    const directory = result.run_directory, resultPath = join(directory, "result.json"), original = readFileSync(resultPath, "utf8");
    const context = { version: 1, workspace: root, taskId: "bug", revision: "1", requirement: "Diagnose the error", acceptance: ["Retain all failure evidence"], sourcePaths: [] };
    const dispatch = (revision: string, bound = true) => durableJson(join(directory, "dispatch.json"), { id: result.run_id, root, plan, ...(bound ? { decisionContext: { ...context, revision } } : {}) });
    dispatch("1");
    let calls = 0;
    const transport: typeof fetch = async (_url, init) => { calls++; const body = JSON.parse(String(init?.body));
      return Response.json({ model: "jev-1.13.0", answers: Object.fromEntries(Object.keys(body.questions).map(name => [name, { type: "noul", noul: 0.01 }])) }); };
    const pilot = { purpose: "long-log-filtering" as const, arm: "jev" as const };
    const untouched = await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport });
    assert.ok("outputs" in untouched); assert.equal(untouched.outputs[0]!.reason, "log-pilot-not-requested"); assert.equal(calls, 0);
    const createDirectory = fs.mkdirSync;
    fs.mkdirSync = ((path, options) => {
      if (typeof path === "string" && path.startsWith(join(directory, ".payload-reader-")))
        throw Object.assign(new Error("Fixture read-only allocation"), { code: "EROFS" });
      return createDirectory(path, options);
    }) as typeof fs.mkdirSync;
    syncBuiltinESMExports();
    const unreadable = await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot })
      .finally(() => { fs.mkdirSync = createDirectory; syncBuiltinESMExports(); });
    assert.ok("payload_availability" in unreadable);
    assert.deepEqual(unreadable.payload_availability, { state: "unknown", reason: "unreadable" });
    const inventoryLink = join(temp, "linked-inventory.json");
    linkSync(join(directory, CHECK_PAYLOAD_MANIFEST), inventoryLink);
    const invalid = await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot });
    assert.ok("payload_availability" in invalid);
    assert.deepEqual(invalid.payload_availability, { state: "unknown", reason: "invalid" });
    rmSync(inventoryLink);
    {
      using writer = claimCheckPayload(directory, "writer");
      assert.ok(writer);
      assert.throws(() => claimCheckPayload(directory, "writer"), CheckPayloadBusy);
      const busy = await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot });
      assert.ok("outputs" in busy && "payload_availability" in busy);
      assert.deepEqual(busy.outputs, []);
      assert.deepEqual(busy.payload_availability, { state: "unknown", reason: "busy" });
      const inventory = join(directory, CHECK_PAYLOAD_MANIFEST), hidden = `${inventory}.hidden`;
      renameSync(inventory, hidden);
      try {
        const hiddenInventory = await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot });
        assert.ok("payload_availability" in hiddenInventory);
        assert.deepEqual(hiddenInventory.payload_availability, { state: "unknown", reason: "busy" });
      } finally { renameSync(hidden, inventory); }
      assert.equal(calls, 0);
    }
    const contender = `import { claimCheckPayload, CheckPayloadBusy } from ${JSON.stringify(new URL("../src/check-payload.ts", import.meta.url).href)};
      try { using writer = claimCheckPayload(process.argv[1], "writer"); process.stdout.write(writer ? "admitted" : "unrecorded"); }
      catch (error) { if (!(error instanceof CheckPayloadBusy)) throw error; process.stdout.write("busy"); }`;
    const tryWriter = () => execFileSync(process.execPath, ["--input-type=module", "-e", contender, directory], { encoding: "utf8", timeout: 5000 });
    const selected = await checkOutput(result.run_id, root, { root: runs, token: "fixture", pilot, fetch: async (...args) => {
      assert.equal(tryWriter(), "busy");
      return transport(...args);
    } });
    assert.equal(tryWriter(), "admitted");
    assert.ok("outputs" in selected);
    assert.equal(calls, 1); assert.equal(selected.status, "failed");
    const output = selected.outputs[0]!;
    assert.equal(output.decision?.providerCalled, true); assert.equal(output.delivered, true);
    assert.doesNotMatch(output.selection!.text, /Routine progress/);
    assert.match(output.selection!.text, /ERROR original failure/); assert.match(output.selection!.text, /at source.ts:1/); assert.match(output.selection!.text, /cleanup unknown/);
    assert.equal(readFileSync(resultPath, "utf8"), original);
    await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot }); assert.equal(calls, 1);
    assert.equal(selected.episode.status, "recorded");
    if (selected.episode.status === "recorded") {
      const caller = JSON.parse(readFileSync(selected.episode.episode.path, "utf8")), manifest = join(temp, "manifest.json");
      durableJson(manifest, { version: 2, episodes: [{ id: caller.id, scope: caller.scope, decisions: caller.decisions, caller: selected.episode.episode,
        native: [{ kind: "check", path: join(directory, "metrics.json"), digest: fileDigest(join(directory, "metrics.json")) }] }] });
      const joined = decisionOutcomeReport(dirname(dirname(selected.episode.episode.path)), manifest);
      assert.equal(joined.counts.joined, 1); assert.equal(joined.counts.invalid, 0); assert.equal(joined.avoided_llm_tokens, null);
    }
    for (const [mode, token, revision] of [["off", "fixture", "2"], ["shadow", "fixture", "3"], ["auto", "", "4"]]) {
      configure(mode!); dispatch(revision!);
      const fallback = await checkOutput(result.run_id, root, { root: runs, token, fetch: transport, pilot });
      assert.ok("outputs" in fallback); assert.equal(fallback.outputs[0]!.delivered, true);
      assert.doesNotMatch(fallback.outputs[0]!.selection!.text, /Routine progress/);
      assert.notEqual(fallback.outputs[0]!.decision?.delivered, true);
      if (mode === "shadow") assert.equal(fallback.outputs[0]!.decision?.providerCalled, true);
    }
    assert.equal(calls, 2);
    configure("auto"); dispatch("5", false);
    const unbound = await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot });
    assert.ok("outputs" in unbound); assert.equal(unbound.outputs[0]!.reason, "scope-unavailable"); assert.equal(calls, 2);
    dispatch("6");
    const log = output.source.path, retainedLog = `${log}.retained`; renameSync(log, retainedLog); symlinkSync(retainedLog, log);
    await assert.rejects(checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot }));
    rmSync(log); renameSync(retainedLog, log);
    durableJson(resultPath, { ...result, results: [{ ...result.results[0], commands: [{ ...result.results[0]!.commands[0], request_digest: "sha256:" + "0".repeat(64) }] }] });
    await assert.rejects(checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot }), /binding/);
    writeFileSync(resultPath, original);
    const originalLog = readFileSync(log);
    await assert.rejects(checkOutput(result.run_id, root, { root: runs, token: "fixture", pilot, fetch: async (...args) => { const answer = await transport(...args); writeFileSync(log, "changed"); return answer; } }), /changed/);
    const availability = (state: string) => durableJson(join(directory, CHECK_PAYLOAD_AVAILABILITY), {
      version: 1, run_id: result.run_id, result_digest: digest(result), state,
    });
    writeFileSync(log, originalLog); dispatch("7");
    const openFile = fs.openSync;
    let retireOnNextLogRead = false;
    fs.openSync = (...args) => {
      if (args[0] === log && retireOnNextLogRead) {
        retireOnNextLogRead = false;
        availability("retirement-pending"); rmSync(log);
      }
      return openFile(...args);
    };
    syncBuiltinESMExports();
    const pending = await checkOutput(result.run_id, root, { root: runs, token: "fixture", pilot, fetch: async (...args) => {
      const answer = await transport(...args);
      retireOnNextLogRead = true;
      return answer;
    } }).finally(() => { fs.openSync = openFile; syncBuiltinESMExports(); });
    assert.ok("outputs" in pending && "payload_availability" in pending);
    assert.deepEqual(pending.payload_availability, { state: "retirement-pending" });
    assert.deepEqual(pending.outputs, []);
    assert.equal(pending.episode.status, "recorded");
    if (pending.episode.status === "recorded") {
      const caller = JSON.parse(readFileSync(pending.episode.episode.path, "utf8"));
      assert.equal(caller.decisions.length, 1);
      assert.equal(caller.exposure.outputs[0].delivered, false);
      assert.equal(caller.exposure.outputs[0].deliveredBytes, 0);
    }
    availability("expired");
    const beforeRead = calls, expired = await checkOutput(result.run_id, root, { root: runs, token: "fixture", fetch: transport, pilot });
    assert.ok("outputs" in expired && "payload_availability" in expired);
    assert.equal(expired.state, "terminal"); assert.equal(expired.status, "failed");
    assert.deepEqual(expired.payload_availability, { state: "expired" });
    assert.deepEqual(expired.outputs, []); assert.equal(calls, beforeRead);
    assert.doesNotMatch(JSON.stringify(expired), /output\.log|stdout\.log|stderr\.log/u);
    assert.equal(readFileSync(resultPath, "utf8"), original);
    await assert.rejects(checkOutput(result.run_id, temp, { root: runs }), /workspace binding/u);
    const abandoned = `import { claimCheckPayload } from ${JSON.stringify(new URL("../src/check-payload.ts", import.meta.url).href)};
      if (!claimCheckPayload(process.argv[1], "reader")) process.exit(1);`;
    execFileSync(process.execPath, ["--input-type=module", "-e", abandoned, directory], { timeout: 5000 });
    assert.throws(() => claimCheckPayload(directory, "writer"), CheckPayloadBusy);
  } finally { if (previous === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = previous; rmSync(temp, { recursive: true, force: true }); }
});
