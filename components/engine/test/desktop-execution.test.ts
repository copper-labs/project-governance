/** Exercise the compiled public desktop export with real project policy and native check receipts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { processLiveFingerprint } from "../src/process-owner.ts";
import { contextStateRoot } from "../src/context-command.ts";
import { digest, durableJson } from "../src/core.ts";
import { CHECK_PAYLOAD_AVAILABILITY } from "../src/check-status.ts";
import { enrollDesktopProject, desktopOperation } from "@organta/project-governance/desktop/v1";

function checkHandle(value: unknown) {
  assert.ok(value && typeof value === "object");
  const result = value as Record<string, unknown>;
  assert.equal(typeof result.run_id, "string");
  assert.equal(typeof result.run_directory, "string");
  return { run_id: result.run_id as string, run_directory: result.run_directory as string };
}

test("public desktop API delivers required local context and checks the real unstaged candidate", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-execution-")));
  const oldState = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = join(root, "state");
  let completed = false;
  t.after(() => {
    if (oldState === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = oldState;
    if (completed) rmSync(root, { recursive: true, force: true });
    else console.error(`Preserved desktop execution evidence: ${root}`);
  });
  const project = join(root, "project"); mkdirSync(project);
  const git = (...args: string[]) => execFileSync("/usr/bin/git", ["-C", project, ...args], { stdio: "pipe" });
  git("init", "-q");
  const write = (path: string, value: string) => { mkdirSync(join(project, path, ".."), { recursive: true }); writeFileSync(join(project, path), value); };
  write("config/governance/profile.yaml", JSON.stringify({ profile_id: "desktop-fixture", context_router: { default_route: "project", routes: [{ id: "project", primary_context: ["rules.md"] }] } }));
  write("config/governance/facts.lock.yaml", JSON.stringify({ profile_id: "desktop-fixture", facts: {} }));
  write("rules.md", "Required project instruction: preserve the active owner.\n");
  const command = [process.execPath, "-e", `
    const fs=require('node:fs');
    const packet=JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET,'utf8'));
    const row=packet.records.find(r=>r.path==='value.proof');
    const content=fs.readFileSync(row.after_path,'utf8').trim();
    const ok=content==='valid';
    const finish=()=>{ console.log(JSON.stringify({status:ok?'passed':'failed',findings:ok?[]:[{rule_id:'fixture.invalid-value',severity:'blocking',path:'value.proof',message:'Expected valid value'}],evidence:{subject_digest:packet.subject_digest,evaluated_paths:['value.proof']}}));
    process.exitCode=ok?0:1; };
    if(content==='slow'){fs.writeFileSync('checker-started','ready');setTimeout(finish,10000);}else finish();
  `];
  write("config/validation/packs/desktop-fixture.yaml", JSON.stringify({ id: "desktop-fixture", enforcement: "blocking",
    change_packet_contract: 1, stages: ["pre-commit"], path_globs: ["*.proof"], commands: [{ run: command }] }));
  write("value.proof", "baseline\n");
  git("add", "."); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Baseline");
  const binding = enrollDesktopProject("project-one", project);
  const request = (operation: string, params: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    protocol: 1, requestId: randomUUID(), projectId: binding.projectId, worktreeId: binding.worktreeId,
    operation, params, ...extra,
  });
  const started = await desktopOperation(binding, request("task.start", { outcome: "Verify local change", scope: ["."], acceptance: ["Check passes"], constraints: [] }));
  const start = started.result as { session: string; task: { taskId: string; version: number } };
  const task = { taskId: start.task.taskId, expectedRevision: start.task.version };
  const params = { session: start.session };
  const packet = await desktopOperation(binding, request("context.read", { ...params, question: "Verify local change", retrieval: "none" }, task));
  const context = packet.result as { ready: boolean; entries: Array<{ content: string }> };
  assert.equal(context.ready, true, JSON.stringify(packet.result));
  assert.ok(context.entries.some(entry => entry.content.includes("preserve the active owner")));
  await assert.rejects(desktopOperation(binding, request("context.read", { ...params, question: "Verify", retrieval: "none" },
    { ...task, expectedRevision: task.expectedRevision + 1 })), /cowork-task-version-conflict/);
  await assert.rejects(desktopOperation(binding, request("context.read", { ...params, question: "Verify", retrieval: "semantic" }, task)), /request-invalid/);

  const savedText = "This saved instruction must only be returned by a project read.";
  const instruction = { id: randomUUID(), text: savedText };
  const saved = await desktopOperation(binding, request("instructions.save", { instruction }, { expectedRevision: 0 }));
  assert.equal(saved.status, "succeeded");
  const set = saved.result as { repositoryId: string; revision: number; digest: string };
  const expected = { repository_id: set.repositoryId, revision: set.revision, digest: set.digest, maximum_optional_bytes: 0 };
  const stdio = "../../../dist/engine/src/desktop-stdio.js";
  const { dispatchDesktopRequest } = await import(stdio) as typeof import("../src/desktop-stdio.ts");
  const boundRequest = request("context.read", { ...params, question: "Verify local change", retrieval: "local",
    project_instructions: expected }, task);
  const bound = await dispatchDesktopRequest(binding, boundRequest);
  const prepared = bound.result as { ready: boolean; receiptId: string; projectInstructions: unknown; optionalBudget: number };
  assert.equal(prepared.ready, true);
  assert.equal(prepared.optionalBudget, 0);
  assert.deepEqual(prepared.projectInstructions, { repositoryId: expected.repository_id, revision: expected.revision,
    digest: expected.digest, items: [{ id: instruction.id, revision: 1 }] });
  const receipt = readFileSync(join(contextStateRoot(project), "routes", `${prepared.receiptId}.json`), "utf8");
  assert.deepEqual(JSON.parse(receipt).projectInstructions, prepared.projectInstructions);
  assert.ok(!receipt.includes(savedText) && !JSON.stringify(prepared).includes(savedText));
  await desktopOperation(binding, request("instructions.remove", { id: instruction.id }, { expectedRevision: 1 }));
  await assert.rejects(dispatchDesktopRequest(binding, boundRequest), /desktop-context-instructions-changed/u);

  const waitWorker = async (directory: string) => {
    const owner = JSON.parse(readFileSync(join(directory, "run.json"), "utf8")).owner as { pid: number; fingerprint: string };
    const deadline = Date.now() + 5000;
    while (processLiveFingerprint(owner.pid) === owner.fingerprint && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.notEqual(processLiveFingerprint(owner.pid), owner.fingerprint, "Worker must finish before fixture cleanup");
  };
  for (const [content, expected] of [["valid\n", "passed"], ["invalid\n", "failed"], ["valid\n", "passed"]]) {
    write("value.proof", content!);
    const candidate = [{ path: "value.proof", expected: `sha256:${createHash('sha256').update(content!).digest('hex')}` }];
    assert.equal(git("diff", "--cached", "--name-only").toString().trim(), "");
    const submitted = await desktopOperation(binding, request("check.start", { ...params, candidate }, task));
    const run = checkHandle(submitted.result);
    let state: { state?: string; result?: { status?: string } } = {};
    const deadline = Date.now() + 20000;
    do {
      const observed = await desktopOperation(binding, request("check.status", { ...params, run_id: run.run_id }, { taskId: task.taskId }));
      state = observed.result as typeof state;
      if (state.state === "terminal") break;
      await new Promise(resolve => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.equal(state.state, "terminal");
    assert.equal(state.result?.status, expected);
    await waitWorker(run.run_directory);
    const output = await desktopOperation(binding, request("check.output", { ...params, run_id: run.run_id }, { taskId: task.taskId }));
    const delivered = output.result as { run_id: string; state: string; status: string };
    assert.equal(delivered.run_id, run.run_id);
    assert.equal(delivered.state, "terminal");
    assert.equal(delivered.status, expected);
    const resultPath = join(run.run_directory, "result.json");
    const original = readFileSync(resultPath, "utf8");
    durableJson(join(run.run_directory, CHECK_PAYLOAD_AVAILABILITY), {
      version: 1, run_id: run.run_id, result_digest: digest(JSON.parse(original)), state: "expired",
    });
    const expiredStatus = await desktopOperation(binding, request("check.status", { ...params, run_id: run.run_id }, { taskId: task.taskId }));
    const history = expiredStatus.result as typeof state & { payload_availability: unknown };
    assert.equal(expiredStatus.status, "succeeded");
    assert.equal(history.result?.status, expected);
    assert.deepEqual(history.payload_availability, { state: "expired" });
    assert.doesNotMatch(JSON.stringify(history), /output\.log|stdout\.log|stderr\.log/u);
    const expiredOutput = await desktopOperation(binding, request("check.output", { ...params, run_id: run.run_id }, { taskId: task.taskId }));
    const archived = expiredOutput.result as typeof delivered & { payload_availability: unknown; outputs: unknown[] };
    assert.equal(expiredOutput.status, "succeeded");
    assert.equal(archived.status, expected);
    assert.deepEqual(archived.payload_availability, { state: "expired" });
    assert.deepEqual(archived.outputs, []);
    assert.equal(readFileSync(resultPath, "utf8"), original);
    const dispatch = JSON.parse(readFileSync(join(run.run_directory, "dispatch.json"), "utf8"));
    assert.equal(dispatch.taskBinding.taskId, task.taskId);
    assert.equal(dispatch.taskBinding.source, "session");
    const other = await desktopOperation(binding, request("task.start", { outcome: "Another task", scope: ["."], acceptance: [], constraints: [] }));
    const foreign = other.result as typeof start;
    await assert.rejects(desktopOperation(binding, request("check.status", { session: foreign.session, run_id: run.run_id }, { taskId: foreign.task.taskId })), /binding-mismatch/);
  }
  write("value.proof", "second-change\n");
  await assert.rejects(desktopOperation(binding, request("check.start", { ...params,
    candidate: [{ path: "value.proof", expected: `sha256:${createHash('sha256').update('valid\n').digest('hex')}` }],
  }, task)), /candidate-conflict/);
  write("value.proof", "slow\n");
  const slow = await desktopOperation(binding, request("check.start", { ...params,
    candidate: [{ path: "value.proof", expected: `sha256:${createHash('sha256').update('slow\n').digest('hex')}` }],
  }, task));
  const run = checkHandle(slow.result);
  const startedDeadline = Date.now() + 10000;
  while (!existsSync(join(project, "checker-started")) && Date.now() < startedDeadline) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(existsSync(join(project, "checker-started")));
  const cancelled = await desktopOperation(binding, request("check.cancel", { ...params, run_id: run.run_id }, task));
  assert.equal((cancelled.result as { status: string }).status, "cancellation-requested");
  let terminal: { state?: string; result?: { termination_reason?: string } } = {};
  const stopDeadline = Date.now() + 10000;
  while (Date.now() < stopDeadline) {
    const status = await desktopOperation(binding, request("check.status", { ...params, run_id: run.run_id }, { taskId: task.taskId }));
    terminal = status.result as typeof terminal;
    if (terminal.state === "terminal") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(terminal.state, "terminal");
  assert.equal(terminal.result?.termination_reason, "cancelled");
  await waitWorker(run.run_directory);
  completed = true;
});
