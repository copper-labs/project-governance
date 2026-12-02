import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { digest } from "../src/core.ts";
import { localRepairWorker, localRepairPacketFromTask, proposeLocalRepair, repairPacket, settledLocalRepair } from "../src/local-repair-worker.ts";
import { coworkTaskStart } from "../src/cowork-tasks.ts";
import { coworkFileIdentity } from "../src/cowork-files.ts";
import { desktopTaskPlan } from "../src/desktop-task-plan.ts";
import { workContext, withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { template, path as planPath } from "./fixtures/plan-progress.ts";
import type { DispatchIntent } from "../../harness/src/controller/dispatch.ts";

const model = process.env.GOVERNANCE_TEST_LOCAL_MODEL, modelDigest = process.env.GOVERNANCE_TEST_LOCAL_MODEL_DIGEST;

function taskFixture(root: string, route: { model: string; modelDigest: string }) {
  const project = join(root, "project"), database = join(root, "task.sqlite");
  mkdirSync(join(project, "docs/exec-plans/active"), { recursive: true });
  writeFileSync(join(project, planPath), template());
  writeFileSync(join(project, "candidate.mjs"), "export function replay(store, edits) { for(const e of edits) store.apply(e) }");
  const contract = "store.ids is a Set of persisted IDs. store.apply(edit) persists its ID and is the only allowed mutator. Each edit has a string id.";
  writeFileSync(join(project, "contract.md"), contract);
  const context = workContext(project);
  return withEnrolledWorkContext(context, database, () => {
    const initial = coworkTaskStart(project, { outcome: "Replay distinct queued edits once and preserve order",
      scope: ["."], acceptance: ["Duplicate IDs do not apply twice", "All distinct IDs still apply"], constraints: [] }, "desktop");
    const inspected = desktopTaskPlan(context, database, "task.plan.inspect", { params: { path: planPath, batch: "B1" } });
    const input = { task_id: initial.task.taskId, expected_version: initial.task.version, session: initial.session,
      planDigest: inspected.plan.definition_digest,
      candidate: { path: "candidate.mjs", digest: coworkFileIdentity(project, "candidate.mjs") },
      interfaces: [{ path: "contract.md", digest: coworkFileIdentity(project, "contract.md") }],
      diagnostic: "A duplicate edit was applied during the second call. Multiple distinct edits must all apply." };
    const build = (advice?: string, outputLimit = 600) => localRepairPacketFromTask(project,
      { ...input, ...(advice === undefined ? {} : { advice }) },
      { ...route, timeoutMs: 60000, contextLimit: 4096, outputLimit });
    assert.throws(() => build(), /desktop-plan-approval-required/);
    desktopTaskPlan(context, database, "task.plan.approve", { taskId: input.task_id, requestId: "approve",
      expectedRevision: input.expected_version, params: { plan: inspected.plan, session: input.session } });
    input.expected_version++;
    const packet = build();
    assert.match(packet.interfaces, /store.ids is a Set/);
    assert.match(packet.goal, /All distinct IDs still apply/);
    const lesson = "Check persisted IDs before replay.";
    assert.deepEqual(build(lesson), { ...packet, advice: lesson });
    assert.deepEqual(build("x".repeat(3500)), packet, "an optional lesson cannot crowd out required input or output room");
    for (const invalid of ["x".repeat(4097), "", " ", "bad\0lesson"])
      assert.deepEqual(build(invalid), packet, "invalid optional advice leaves the validated required packet intact");
    assert.throws(() => build(lesson, 3500), /local-worker-context-does-not-fit/);
    writeFileSync(join(project, "contract.md"), "changed");
    assert.throws(() => build(), /local-worker-input-changed-or-too-large/);
    return { input, packet };
  });
}

test("build local repair input from the current approved revision and pinned interface", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "local-repair-packet-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  taskFixture(root, { model: "fixture", modelDigest: "1".repeat(64) });
});

test("the local proposal owner refuses a length-limited response even when its JSON is complete", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "local-repair-truncated-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { packet } = taskFixture(root, { model: "fixture", modelDigest: "1".repeat(64) });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return Response.json(url.endsWith("/api/tags") ? { models: [{ name: packet.model, digest: packet.modelDigest }] } : {
      model: packet.model, done: true, done_reason: "length", eval_count: packet.outputLimit,
      message: { content: JSON.stringify({ source: packet.source }) },
    });
  });
  await assert.rejects(proposeLocalRepair(packet), { message: /exhausted its generation allowance/,
    receipt: { kind: "generation-limit", inputTokens: null, outputTokens: packet.outputLimit } });
  assert.deepEqual(calls.map(url => new URL(url).pathname), ["/api/tags", "/api/chat", "/api/tags"]);
});

test("the local proposal reserves output room before sending any request", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "local-repair-context-fit-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { packet } = taskFixture(root, { model: "fixture", modelDigest: "1".repeat(64) });
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const larger = { ...packet, contextLimit: 24576, outputLimit: 8192, source: "x".repeat(16300) };
  await assert.rejects(proposeLocalRepair(larger), { message: "local-worker-context-does-not-fit" });
  await assert.rejects(proposeLocalRepair({ ...packet, advice: "x".repeat(4097) }), /verified optional advice/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(repairPacket({ ...larger, outputLimit: 6144 }).source, larger.source);
  assert.equal(repairPacket({ ...larger, contextLimit: 26624, thinking: true }).source, larger.source);
});

test("a local proposal uses only its approved loopback port, including when the service is unavailable", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "local-repair-port-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { packet } = taskFixture(root, { model: "fixture", modelDigest: "1".repeat(64) });
  const calls: string[] = [];
  let available = true, remote = false;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    if (!available) throw new Error("fixture unavailable");
    return Response.json(url.endsWith("/api/tags") ? { models: [{ name: packet.model, digest: packet.modelDigest,
      ...(remote ? { remote_host: "https://remote.example.invalid" } : {}) }] } : {
      model: packet.model, done: true, done_reason: "stop", message: { content: JSON.stringify({ source: packet.source }) },
    });
  });
  const approved = { ...packet, localPort: 11447 };
  assert.equal((await proposeLocalRepair(approved)).source, packet.source);
  assert.deepEqual(calls, ["/api/tags", "/api/chat", "/api/tags"].map(path => `http://127.0.0.1:11447${path}`));
  calls.length = 0;
  available = false;
  await assert.rejects(proposeLocalRepair(approved), /fixture unavailable/);
  assert.deepEqual(calls, ["http://127.0.0.1:11447/api/tags"]);
  await assert.rejects(proposeLocalRepair({ ...packet, localPort: 65536 }), /invalid local worker loopback port/);
  assert.equal(calls.length, 1);
  calls.length = 0;
  available = true;
  remote = true;
  await assert.rejects(proposeLocalRepair(approved), /installed model identity differs/);
  assert.deepEqual(calls, ["http://127.0.0.1:11447/api/tags"]);
});

test("the prepared thinking profile requests and observes reasoning without retaining it in the proposal", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "local-repair-thinking-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { packet } = taskFixture(root, { model: "fixture", modelDigest: "1".repeat(64) });
  let observed = true;
  t.mock.method(globalThis, "fetch", async (url: string, request?: { body?: string }) => {
    if (url.endsWith("/api/tags")) return Response.json({ models: [{ name: packet.model, digest: packet.modelDigest }] });
    const body = JSON.parse(request!.body!);
    assert.equal(body.think, true);
    assert.deepEqual(body.options, { temperature: 0, num_ctx: 26624, num_predict: 8192 });
    return Response.json({ model: packet.model, done: true, done_reason: "stop", eval_count: 120,
      message: { content: JSON.stringify({ source: packet.source }), ...(observed ? { thinking: "private fixture reasoning" } : {}) },
    });
  });
  const approved = { ...packet, thinking: true, contextLimit: 26624, outputLimit: 8192, timeoutMs: 180000 };
  const result = await proposeLocalRepair(approved);
  assert.equal(result.source, packet.source);
  assert.equal(result.outputTokens, 120);
  assert.equal(JSON.stringify(result).includes("private fixture reasoning"), false);
  observed = false;
  await assert.rejects(proposeLocalRepair(approved), /thinking was not observed/);
});

for (const failure of ["generation-limit", "timeout"] as const)
test(`a local ${failure} settles through the command owner without exposing a proposal`, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "local-repair-generation-limit-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { input, packet: captured } = taskFixture(root, { model: "fixture", modelDigest: "1".repeat(64) });
  let chatRequests = 0;
  const server = createServer((request, response) => {
    request.resume();
    if (request.url === "/api/chat") {
      chatRequests++;
      if (failure === "timeout") return;
    }
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(request.url === "/api/tags" ? { models: [{ name: captured.model, digest: captured.modelDigest }] } :
      { model: captured.model, done: true, done_reason: "length", prompt_eval_count: 137, eval_count: captured.outputLimit,
        message: { content: "", thinking: "private synthetic thought" } }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const endpoint = server.address();
  assert.ok(endpoint && typeof endpoint !== "string");
  const packet = { ...captured, localPort: endpoint.port, thinking: true,
    ...(failure === "timeout" ? { timeoutMs: 750 } : {}) };
  const dispatch: DispatchIntent = { id: "limited-worker", taskId: input.task_id, taskVersion: input.expected_version,
    planDigest: input.planDigest, grant: "fixture-authority", assignmentId: "repair", routeId: "local", reason: "auto",
    authorization: null, packetDigest: digest(packet), resource: "fixture", state: "submitting", leaseGeneration: 1, handle: null, receipt: null };
  const worker = localRepairWorker(root, packet);
  const submitted = await worker.send(dispatch);
  assert.equal(submitted.state, "pending");
  const bound = { ...dispatch, handle: submitted.handle }, deadline = Date.now() + 10000;
  let terminal = await worker.observe(bound);
  while (terminal.state !== "terminal") {
    assert.ok(Date.now() < deadline, "limited command did not settle");
    await delay(50);
    terminal = await worker.observe(bound);
  }
  assert.ok(terminal.cleanupReceipt);
  const read = settledLocalRepair(root, { ...bound, state: "settled", receipt: terminal.outcomeReceipt, cleanupReceipt: terminal.cleanupReceipt });
  assert.equal(chatRequests, 1);
  assert.equal(read.receipt.state, "failed");
  assert.equal(read.proposal, null);
  assert.deepEqual(read.limit, failure === "timeout"
    ? { kind: failure, inputTokens: null, outputTokens: null }
    : { kind: failure, inputTokens: 137, outputTokens: captured.outputLimit });
  assert.doesNotMatch(JSON.stringify(read), /private synthetic thought/);
});

test("a pinned Ollama route produces a bounded proposal through the command owner", {
  skip: process.platform !== "darwin" || !model || !modelDigest, timeout: 120000,
}, async t => {
  assert.ok(model && modelDigest);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "local-repair-worker-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { input, packet } = taskFixture(root, { model, modelDigest });
  const evaluator = join(root, "evaluator");
  mkdirSync(evaluator);
  const worker = localRepairWorker(root, packet);
  const dispatch: DispatchIntent = { id: "fixture-worker", taskId: input.task_id, taskVersion: input.expected_version, planDigest: input.planDigest,
    grant: "fixture-authority", assignmentId: "repair", routeId: "local", reason: "auto", authorization: null,
    packetDigest: digest(packet), resource: "fixture", state: "submitting", leaseGeneration: 1, handle: null, receipt: null };
  await assert.rejects(worker.send({ ...dispatch, packetDigest: "changed" }), /local worker packet changed/);
  assert.equal((await worker.observe(dispatch)).state, "unknown");
  const submitted = await worker.send(dispatch);
  assert.equal(submitted.state, "pending");
  const started = Date.now();
  let terminal;
  do {
    assert.ok(Date.now() - started < 75000, "worker never confirmed termination");
    await delay(200);
    terminal = await worker.observe(dispatch);
  } while (terminal.state !== "terminal");
  assert.ok(terminal.cleanupReceipt);
  assert.equal(existsSync(join(evaluator, "candidate.mjs")), false);
  const dir = join(root, digest({ kind: "local-repair", id: dispatch.id }).slice(7));
  const settled: DispatchIntent = { ...dispatch, state: "settled", handle: submitted.handle,
    receipt: terminal.outcomeReceipt, cleanupReceipt: terminal.cleanupReceipt };
  const { proposal: output } = settledLocalRepair(root, settled);
  assert.ok(output);
  const stdout = join(dir, "stdout.log"), original = readFileSync(stdout);
  writeFileSync(stdout, Buffer.concat([original, Buffer.from(" ")]));
  assert.equal(settledLocalRepair(root, settled).artifact, "unavailable");
  assert.equal(settledLocalRepair(root, settled).proposal, null);
  writeFileSync(stdout, original);
  assert.deepEqual(settledLocalRepair(root, settled).proposal, output);
  assert.equal(output.model, model);
  assert.equal(output.path, packet.path);
  assert.ok(output.inputTokens && output.outputTokens);
  writeFileSync(join(evaluator, "candidate.mjs"), output.source);
  writeFileSync(join(evaluator, "check.mjs"), `import assert from 'node:assert/strict';
import { replay } from './candidate.mjs';
const seen=[]; const store={ids:new Set(),apply(e){this.ids.add(e.id);seen.push(e.id)}};
const a={id:'a'}, b={id:'b'};
replay(store,[a,a,b]); replay(store,[a,b]); assert.deepEqual(seen,['a','b']);`);
  const node = realpathSync(process.execPath);
  const profile = fileURLToPath(new URL("../../../docs/research/task-steering-suite/node-evaluator.sb", import.meta.url));
  const checked = spawnSync("/usr/bin/sandbox-exec", ["-D", `node=${node}`, "-D", `fixture=${evaluator}`, "-f", profile,
    node, "--permission", `--allow-fs-read=${evaluator}`, "check.mjs"],
    { cwd: evaluator, timeout: 10000, env: { PATH: "/usr/bin:/bin" }, encoding: "utf8" });
  assert.ok(!checked.error && [0, 1].includes(checked.status ?? -1));
  if (checked.status === 1) assert.ok(/AssertionError|SyntaxError/u.test(checked.stderr), "evaluator failed before checking the proposal");
  t.diagnostic(JSON.stringify({ model, modelDigest, inputTokens: output.inputTokens, outputTokens: output.outputTokens,
    verdict: checked.status === 0 ? "passed" : "candidate-failed" }));
});
