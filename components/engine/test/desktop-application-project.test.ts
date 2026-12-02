import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { replaceDeclaration, template, path as planPath } from "./fixtures/plan-progress.ts";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { ResourceRegistry, resourceRegistryPath } from "../src/resources.ts";
import { workspaceClaim } from "../src/workspace-claims.ts";
import { digest, fileDigest } from "../src/core.ts";
import { coworkFileIdentity } from "../src/cowork-files.ts";
import { desktopGraphScope, nextDesktopGraphBatch } from "../src/desktop-graph-outbox.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";
import { specificationDefinitionDigest } from "../src/specification-contract.ts";
import type { TraceDecision } from "../src/desktop-trace-governance.ts";

const archive = process.env.GOVERNANCE_TEST_APPLICATION_ARCHIVE;
const git = (root: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", root, ...args], {
  encoding: "utf8", timeout: 10000, env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
}).trim();

function inventory(root: string): Array<[string, number, Buffer | null]> {
  return readdirSync(root, { recursive: true, encoding: "utf8" }).sort().map(name => {
    const path = join(root, name);
    const info = lstatSync(path);
    return [name, info.mode, info.isFile() ? readFileSync(path) : null];
  });
}

async function interruptProposalApply(cut: "intent-committed" | "file-renamed", root: string, entry: string, candidate: string,
    args: Parameters<typeof import("../src/desktop-api-v1.ts").applyDesktopLocalProposal>, inspect: () => void) {
  const marker = join(root, `apply-${cut}`);
  const fixture = fileURLToPath(new URL("./fixtures/desktop-proposal-apply-cut.mjs", import.meta.url));
  const child = spawn(process.execPath, [fixture, JSON.stringify({ cut, marker, candidate, entry, args })], { stdio: ["ignore", "ignore", "pipe"] });
  const exit = once(child, "exit");
  let errorText = "";
  let reached = false;
  child.stderr?.setEncoding("utf8").on("data", (value: string) => { errorText = (errorText + value).slice(-8000); });
  try {
    const deadline = Date.now() + 10000;
    while (!existsSync(marker)) {
      assert.ok(child.exitCode === null && child.signalCode === null && Date.now() < deadline,
        `Apply did not reach ${cut}. ${errorText}`);
      await delay(40);
    }
    assert.equal(readFileSync(marker, "utf8"), cut);
    reached = true;
    inspect();
  } finally {
    child.kill("SIGKILL");
    const status = await exit;
    if (reached) assert.deepEqual(status, [null, "SIGKILL"]);
  }
}

test("loop/pipeline/scripted-installed", {
  skip: !archive || process.platform !== "darwin", timeout: 120000,
}, async t => {
  assert.ok(archive);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-application-")));
  t.after(() => removeRuntimeFixture(root));
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const staged = stageRuntimeArchive(archive, { schema_version: 2, configuration_schema: 1,
    package: manifest.name, version: manifest.version, node: manifest.engines.node,
    source_commit: "a".repeat(40), artifact: { url: "https://example.invalid/desktop-application.tgz",
      integrity: `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}` },
  }, join(root, "installed"));
  const entry = join(staged.directory, "desktop-consumer.mjs");
  writeFileSync(entry, 'export * from "@organta/project-governance/desktop/v1";\n');
  const api = await import(pathToFileURL(entry).href) as typeof import("../src/desktop-api-v1.ts");
  const hostEntry = join(staged.directory, "workflow-test-host.mjs");
  writeFileSync(hostEntry, 'export * from "@organta/project-governance/host/v1";\n');
  const host = await import(pathToFileURL(hostEntry).href) as typeof import("../src/host-api-v1.ts");
  const control = join(root, "application"), registry = join(control, "runtime.db");
  mkdirSync(control, { mode: 0o700 });
  const setup = (name: string) => {
    const project = join(root, name);
    mkdirSync(project);
    git(project, "init", "-qb", "main");
    git(project, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Baseline", "--allow-empty");
    return project;
  };
  const project = setup("project");
  git(project, "config", "--local", "core.hooksPath", "project-hooks");
  mkdirSync(join(project, "project-hooks"));
  writeFileSync(join(project, "project-hooks", "pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  mkdirSync(join(project, "config/governance"), { recursive: true });
  writeFileSync(join(project, "config/governance/runtime.lock.yaml"), "# Existing standalone pin\n");
  mkdirSync(join(project, "docs/exec-plans/active"), { recursive: true });
  mkdirSync(join(project, "docs/specs"), { recursive: true });
  const specPath = "docs/specs/queue.md", criterion = "Queue.Order";
  const specification = "# Queue order\n\n```governance-spec\n" + JSON.stringify({
    version: 1, criteria: [{ id: criterion, claim: "Preserve replay order", verification: "mechanical" }],
  }) + "\n```\n";
  writeFileSync(join(project, specPath), specification);
  const withSecondCheck = replaceDeclaration(template(), declaration => {
    declaration.specifications = [{ path: specPath, digest: specificationDefinitionDigest(specification), criteria: [criterion] }];
    const batch = declaration.batches[0]!;
    batch.items[0]!.criteria = [{ path: specPath, id: criterion }];
    const index = batch.items.findIndex(item => item.id === "B1.C");
    batch.items.splice(index, 0, { id: "B1.W", kind: "verification", requires: ["B1.I"],
      check: { stage: "batch", packs: ["fixture-secondary"] } });
    batch.items.at(-1)!.requires.push("B1.W");
  });
  const multiplePlan = withSecondCheck +
    "\n<!-- governance:item B1.W -->\n- [ ] Check the second rule.\n<!-- governance:evidence B1.W -->[]<!-- /governance:evidence -->\n";
  writeFileSync(join(project, planPath), multiplePlan);
  const candidate = join(project, "candidate.proof");
  writeFileSync(candidate, "verified code");
  const script = "verified-repair.mjs";
  const operationCatalog = "config/governance/operations.json";
  if (process.platform === "darwin") {
    writeFileSync(join(project, script), `import { readFileSync, writeFileSync } from "node:fs";
if (readFileSync("candidate.proof", "utf8") !== "partial fix") throw new Error("unexpected candidate or duplicate write");
writeFileSync("candidate.proof", "verified code");
`);
    const policyFile = join(root, "worker.sb");
    writeFileSync(policyFile, '(version 1)(deny default)(allow file-read* sysctl-read)(allow process-exec (literal (param "node")))(allow process-fork)(allow file-write-data (literal (param "output")) (literal "/dev/null"))');
    const node = realpathSync(process.execPath);
    writeFileSync(join(project, operationCatalog), JSON.stringify({ version: 1, operations: { repair: {
      argv: ["/usr/bin/sandbox-exec", "-D", `node=${node}`, "-D", `output=${candidate}`, "-f", policyFile,
        node, "--permission", `--allow-fs-read=${project}`, `--allow-fs-write=${candidate}`, script],
      cwd: ".", effect: "local",
    } } }));
  }
  const packs = join(project, "config/validation/packs");
  mkdirSync(packs, { recursive: true });
  const command = `const fs=require('node:fs'); const packet=JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET,'utf8')); const row=packet.records.find(r=>r.path==='candidate.proof'); if(!row||fs.readFileSync(row.after_path,'utf8')!=='verified code') throw new Error('wrong candidate'); console.log(JSON.stringify({status:'passed',findings:[],evidence:{subject_digest:packet.subject_digest,evaluated_paths:['candidate.proof']},input_manifest:{version:1,status:'complete',files:[{path:row.path,sha256:row.after_sha256}]}}));`;
  writeFileSync(join(packs, "fixture-format.yaml"), JSON.stringify({ id: "fixture-format", enforcement: "blocking",
    stages: ["batch"], path_globs: ["candidate.proof"], change_packet_contract: 1, commands: [{ run: [process.execPath, "-e", command] }] }));
  writeFileSync(join(packs, "fixture-secondary.yaml"), JSON.stringify({ id: "fixture-secondary", enforcement: "blocking",
    stages: ["batch"], path_globs: ["candidate.proof"], change_packet_contract: 1,
    commands: [{ run: [process.execPath, "-e", command.replace("!=='verified code'", "==='partial fix'")] }] }));
  git(project, "add", "--", "docs", "config", "project-hooks", ...(process.platform === "darwin" ? [script] : []));
  git(project, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Declare the check");
  const before = inventory(project);
  const prepare = (projectId: string, workspace: string) =>
    api.prepareDesktopApplicationProject(staged.directory, registry, projectId, workspace);
  const enrolled = prepare("project-a", project);
  assert.deepEqual(prepare("project-a", project), enrolled);
  assert.throws(() => api.enrollDesktopProject("project-a", project, registry), /desktop-application-project-required/);
  await assert.rejects(api.prepareDesktopProject(staged.directory, registry, "other", project, join(root, "unexpected-hooks")),
    /desktop-project-cutover-required|desktop-application-project-required/);
  assert.throws(() => prepare("other", project), /desktop-project-already-registered/);
  assert.equal(enrolled.repository.commonDirectory, join(project, ".git"));
  assert.ok(enrolled.repository.storeDirectory.startsWith(control + "/"));
  const request = (operation: string, params: Record<string, unknown>, taskId?: string, expectedRevision?: number) => ({
    protocol: 1, projectId: enrolled.projectId, worktreeId: enrolled.worktreeId, requestId: randomUUID(), operation, params,
    ...(taskId ? { taskId } : {}), ...(expectedRevision === undefined ? {} : { expectedRevision }),
  });
  const profile = `(version 1)(deny default)(allow process* file-read* sysctl-read mach-lookup)
(allow file-write-data (literal "/dev/null"))(allow file-write* (subpath (param "checkEvidence")))`;
  const policy = "sha256:" + createHash("sha256").update(profile).digest("hex");
  const call = (input: ReturnType<typeof request>, workspace = project, checked = false) => {
    const [hello, result] = execFileSync(enrolled.executable, [enrolled.entry, enrolled.generation, workspace, enrolled.projectId,
      registry, "--application-project", ...(checked ? [policy] : [])], { input: JSON.stringify(input) + "\n",
      encoding: "utf8", timeout: 30000, env: { ...process.env, ...(checked ? { PROJECT_GOVERNANCE_CHECK_SANDBOX: profile } : {}) } })
      .trim().split("\n").map(line => JSON.parse(line));
    assert.equal(hello.artifactDigest, enrolled.artifactDigest);
    assert.equal(hello.worktreeId, enrolled.worktreeId);
    assert.deepEqual(hello.capabilities, checked ? [...enrolled.capabilities, ...enrolled.checkCapabilities] : enrolled.capabilities);
    return result;
  };
  const start = request("task.start", { outcome: "Replay an edit once", scope: ["."], acceptance: [], constraints: [] });
  const started = call(start);
  assert.equal(started.status, "succeeded");
  assert.deepEqual(call(start), started);
  const { task, session } = started.result;
  const shown = call(request("task.show", { session }, task.taskId));
  assert.equal(shown.result.task.taskId, task.taskId);
  const verify = request("check.start", { session, verificationItem: "B1.V",
    candidate: [{ path: "candidate.proof", expected: coworkFileIdentity(project, "candidate.proof") }] }, task.taskId, task.version);
  if (process.platform === "darwin") assert.equal(call(verify, project, true).error.code, "desktop-plan-approval-required");
  const preview = call(request("task.plan.inspect", { path: planPath, batch: "B1" })).result.plan;
  const approve = request("task.plan.approve", { session, plan: preview }, task.taskId, task.version);
  writeFileSync(join(project, planPath), multiplePlan.replace("Keep this exact prose.", "The requirements changed."));
  assert.equal(call(approve).error.code, "desktop-plan-revision-changed");
  writeFileSync(join(project, planPath), multiplePlan);
  const approved = call(approve);
  assert.equal(approved.status, "succeeded");
  assert.equal(approved.result.task.version, task.version + 1);
  const recipe = { version: 1, id: "verify-replay", workspace: project, policyRevision: "project-policy-1",
    deadlineMs: 10000, claims: ["Queue preserves order"], inputs: [planPath, specPath].map(path => ({ path, digest: fileDigest(join(project, path)) })),
    operations: { inspect: { argv: ["/usr/bin/git", "status", "--short"], cwd: project, effect: "read" } },
    stages: [{ id: "inspect", operation: "inspect", dependsOn: [], deadlineMs: 10000 }] };
  const approval = { taskId: task.taskId, expectedRevision: task.version + 1, session, recipe, planDigest: preview.definition_digest,
    enrollmentId: "verify-approved-plan", expiresAt: new Date(Date.now() + 3600000).toISOString() };
  await assert.rejects(api.approveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
    { ...approval, recipe: { ...recipe, inputs: recipe.inputs.slice(0, 1) } }), /exact approved plan and specification bytes/);
  await assert.rejects(api.approveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
    { ...approval, recipe: { ...recipe, inputs: recipe.inputs.map(input => input.path === specPath
      ? { ...input, digest: "sha256:" + "e".repeat(64) } : input) } }), /exact approved plan and specification bytes/);
  const grant = await api.approveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project, approval);
  assert.equal(grant.grant.database, join(enrolled.repository.storeDirectory, "harness.db"));
  assert.equal(grant.grant.identity.desktop?.artifactDigest, enrolled.artifactDigest);
  assert.equal(grant.grant.sessionId, session);
  await assert.rejects(api.approveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
    { ...approval, session: "desktop:" + randomUUID() }), /cowork-task-binding-mismatch/);
  await assert.rejects(api.approveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
    { ...approval, expiresAt: new Date(0).toISOString() }), /future expiry/);
  assert.deepEqual(call(approve), approved);
  assert.equal(call({ ...approve, expectedRevision: task.version + 1 }).error.code, "desktop-request-id-conflict");
  assert.equal(call({ ...approve, requestId: randomUUID() }).error.code, "desktop-task-revision-changed");
  if (process.platform === "darwin") {
    writeFileSync(candidate, "partial fix");
    const raw = { version: 1, id: "bounded-repair", workspace: project, policyRevision: recipe.policyRevision,
      deadlineMs: 15000, claims: ["Scripted repair"],
      inputs: [planPath, specPath, script].map(path => ({ path, digest: fileDigest(join(project, path)) })),
      resources: [],
      stages: [{ id: "repair", operation: "repair", dependsOn: [], deadlineMs: 15000 }] };
    const repair = host.resolveWorkflowRecipe(raw);
    const repairGrant = await api.approveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
      { ...approval, recipe: repair, enrollmentId: "scripted-single-file-repair", assignment: { item: "B1.I", stage: "batch" } });
    const authorityRef = `workspace-workflow:${repairGrant.id}`, database = repairGrant.grant.database;
    const actionRequest = { operation: "check" as const, scope: [project], targets: [], destination: null, policyRevision: repair.policyRevision };
    const continuity = new host.Store(database), workflows = new host.WorkflowStore(database);
    for (let index = 0; index < 120; index++) continuity.appendEvent(task.taskId, "fixture-unrelated-event", { index });

    let actionId;
    const operationId = randomUUID();
    try {
      const action = host.authorizeAction(continuity, host.proposeAction(continuity, task.taskId, actionRequest),
        actionRequest, host.defaultPolicy(repair.policyRevision), project);
      assert.equal(action.status, "authorized");
      actionId = action.actionId;
      workflows.authorizeWorkflow({ taskId: task.taskId, taskVersion: task.version + 1, actionId,
        authorityRef, recipe: repair, recipeDigest: host.recipeDigest(repair), operationId });
    } finally { workflows.close(); continuity.close(); }
    const priorState = process.env.XDG_STATE_HOME;
    process.env.XDG_STATE_HOME = join(root, "workflow-state");
    try {
      const dispatch = { run: { taskId: task.taskId, taskVersion: task.version + 1, actionId,
        authorityRef, recipe: repair, recipeDigest: host.recipeDigest(repair), operationId },
        session, planDigest: preview.definition_digest, item: "B1.I", stage: "batch", dispatchLimit: 1, deadline: Date.now() + 30000 };
      const drive = () => api.driveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project, dispatch);
      await assert.rejects(api.driveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
        { ...dispatch, item: "B1.C" }), /desktop-workflow-assignment-unapproved/);
      await assert.rejects(api.driveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
        { ...dispatch, stage: "other-stage" }), /desktop-workflow-assignment-unapproved/);
      assert.equal(readFileSync(candidate, "utf8"), "partial fix");
      const first = await drive();
      assert.ok(first.run);
      assert.equal(first.dispatch?.state, "submitted");
      const resources = new ResourceRegistry();
      try {
        assert.throws(() => resources.acquire([workspaceClaim([project], "writer", "another-client")],
          "another-client", randomUUID()), /WORKSPACE_BUSY/);
      } finally { resources.close(); }
      await assert.rejects(api.driveDesktopWorkflow(enrolled.generation, registry, enrolled.projectId, project,
        { ...dispatch, dispatchLimit: 2 }), /desktop-workflow-dispatch-conflict/);
      const until = Date.now() + 25000;
      let observed;
      do {
        assert.ok(Date.now() < until, "scripted repair did not settle");
        observed = await drive();
        if (observed.dispatch?.state !== "settled") await delay(150);
      } while (observed.dispatch?.state !== "settled");
      assert.equal(observed.run?.state, "succeeded");
      assert.equal(readFileSync(candidate, "utf8"), "verified code");
      assert.equal((await drive()).run?.id, first.run.id);
      assert.equal((await drive()).dispatch?.state, "settled");
      const savedPlan = readFileSync(join(project, planPath));
      rmSync(join(project, planPath));
      try { assert.equal((await drive()).run?.id, first.run.id, "a historical observation does not need live plan source"); }
      finally { writeFileSync(join(project, planPath), savedPlan); }
    } finally {
      if (priorState === undefined) delete process.env.XDG_STATE_HOME;
      else process.env.XDG_STATE_HOME = priorState;
    }

    const extra = join(project, "other.proof");
    writeFileSync(extra, "missed change");
    assert.equal(call({ ...verify, requestId: randomUUID(), expectedRevision: task.version + 1 }, project, true).error.code,
      "desktop-check-candidate-incomplete");
    rmSync(extra);
    const captured = call(request("check.capture", { session, verificationItem: "B1.V" }, task.taskId, task.version + 1), project, true);
    assert.deepEqual(captured.result.candidate, verify.params.candidate);
    const requestForRun = { ...verify, requestId: randomUUID(), expectedRevision: task.version + 1 };
    const changedSpec = specification.replace("Preserve replay order", "Replay newest edits first");
    writeFileSync(join(project, specPath), changedSpec);
    const blockedBySpec = call({ ...requestForRun, requestId: randomUUID() }, project, true);
    assert.equal(blockedBySpec.error?.code, "desktop-plan-specification-changed");
    assert.equal(blockedBySpec.error?.effect, "not-started");
    writeFileSync(join(project, specPath), specification);
    const verified = call(requestForRun, project, true);
    assert.equal(verified.status, "succeeded", JSON.stringify(verified));
    const requestReceipt = (id: string) =>
      join(enrolled.repository.storeDirectory, "desktop-requests", digest({ project: enrolled.projectId, requestId: id }).slice(7) + ".json");
    const original = JSON.parse(readFileSync(requestReceipt(requestForRun.requestId), "utf8"));
    assert.equal(original.checkRunId, verified.result.run_id);
    const { response: _reply, ...interrupted } = original;
    writeFileSync(requestReceipt(requestForRun.requestId), JSON.stringify({ ...interrupted, state: "dispatching" }));
    assert.deepEqual(call(requestForRun, project, true), verified, "reattach the original native check after a lost reply");
    const unsent = { ...requestForRun, requestId: randomUUID() };
    const unsentId = randomUUID(), unsentRegistry = new RuntimeGenerations(registry);
    try { unsentRegistry.acquire(`check:${unsentId}`); } finally { unsentRegistry.close(); }
    writeFileSync(requestReceipt(unsent.requestId), JSON.stringify({ ...interrupted, state: "dispatching",
      requestId: unsent.requestId, requestDigest: digest(unsent), checkRunId: unsentId, ownerPid: 2 ** 31 - 1 }));
    assert.equal(call(unsent, project, true).error.code, "desktop-check-not-started");
    assert.equal(call(unsent, project, true).error.code, "desktop-check-not-started");
    const readers = new RuntimeGenerations(registry);
    try { assert.equal(readers.state().readers.some(reader => reader.owner === `check:${unsentId}`), false); }
    finally { readers.close(); }
    let check;
    const deadline = Date.now() + 25000;
    do {
      assert.ok(Date.now() < deadline, "check did not settle");
      check = call(request("check.status", { session, run_id: verified.result.run_id }, task.taskId), project, true);
      if (check.result?.state !== "terminal") await delay(200);
    } while (check.result?.state !== "terminal");
    assert.equal(check.result.result.status, "passed", JSON.stringify(check.result.result));
    const qualification = request("check.qualify", { ...verify.params, run_id: verified.result.run_id }, task.taskId, task.version + 1);
    const qualified = call(qualification, project, true);
    assert.equal(qualified.status, "succeeded", JSON.stringify(qualified));
    assert.equal(qualified.result.proof.run_id, verified.result.run_id);
    assert.equal(qualified.result.proof.task_id, task.taskId);
    const trace = call(request("task.show", { session }, task.taskId)).result.trace;
    assert.equal(trace.stages.length, 1);
    assert.equal(trace.revision, task.version + 1);
    assert.equal(trace.partial, false);
    const [stage] = trace.stages;
    assert.equal(stage.stage, "batch");
    assert.equal(stage.revision, task.version + 1);
    assert.equal(stage.checks.length, 1);
    assert.equal(stage.workflows.length, 1);
    assert.equal(stage.workflows[0].id, operationId);
    assert.equal(stage.workflows[0].state, "succeeded");
    assert.equal(stage.workflows[0].execution, "local-tool");
    assert.equal(stage.workflows[0].cleanupConfirmed, true);
    assert.ok(stage.workflows[0].elapsedMs >= 0);
    assert.equal(stage.checks[0].id, verified.result.run_id);
    assert.equal(stage.checks[0].historicalEvidence, qualified.result.eventId);
    assert.ok(stage.checks[0].elapsedMs >= 0);
    assert.doesNotMatch(JSON.stringify(trace), /candidate\.proof|verified code|Replay an edit once/);

    // Reproduce power loss after the native request is durable and before its worker starts.
    const priorWork = JSON.parse(readFileSync(join(verified.result.run_directory, "dispatch.json"), "utf8"));
    const queuedFixture = (checkSandbox = priorWork.checkSandbox) => {
      const request = { ...requestForRun, requestId: randomUUID() }, id = randomUUID();
      const directory = join(priorWork.runsRoot, id);
      mkdirSync(directory, { mode: 0o700 });
      const generations = new RuntimeGenerations(registry);
      const reader = generations.acquire(`check:${id}`);
      generations.close();
      writeFileSync(join(directory, "run.json"), JSON.stringify({ version: 1, id, root: project,
        state: "queued", started_at: new Date().toISOString(), plan: priorWork.plan, scope: priorWork.scope, owner: null }));
      const requestDigest = digest(request);
      writeFileSync(join(directory, "dispatch.json"), JSON.stringify({ ...priorWork, id, checkSandbox, deadlineAt: Date.now() + 45000,
        generation: { kind: "desktop", registry, ...reader }, desktopReservation: { id, requestDigest } }));
      writeFileSync(requestReceipt(request.requestId), JSON.stringify({ ...interrupted, state: "dispatching", requestId: request.requestId,
        requestDigest, checkRunId: id, ownerPid: 2 ** 31 - 1 }));
      return { request, id, directory };
    };
    const observeQueued = async (id: string) => {
      const deadline = Date.now() + 25000;
      for (;;) {
        assert.ok(Date.now() < deadline, "the durable queued check never settled");
        const result = call(request("check.status", { session, run_id: id }, task.taskId), project, true);
        if (result.result?.state === "terminal") return result.result;
        await delay(200);
      }
    };
    const queued = queuedFixture();
    const resumedCheck = call(queued.request, project, true);
    assert.equal(resumedCheck.result?.run_id, queued.id);
    assert.deepEqual(call(queued.request, project, true), resumedCheck);
    assert.equal((await observeQueued(queued.id)).status, "passed");

    const refusedBeforeStart = (queued: ReturnType<typeof queuedFixture>) => {
      const reply = call(queued.request, project, true);
      assert.equal(reply.status, "succeeded");
      assert.equal(reply.result.run_id, queued.id);
      assert.deepEqual(call(queued.request, project, true), reply);
      const status = call(request("check.status", { session, run_id: queued.id }, task.taskId), project, true);
      assert.equal(status.result.state, "terminal");
      assert.equal(status.result.result.termination_reason, "desktop-check-not-started");
      assert.deepEqual(JSON.parse(readFileSync(join(queued.directory, "worker.claim"), "utf8")), {
        version: 1, kind: "desktop-check-not-started", id: queued.id, requestDigest: digest(queued.request),
      });
      const generations = new RuntimeGenerations(registry);
      try { assert.equal(generations.state().readers.some(reader => reader.owner === `check:${queued.id}`), false); }
      finally { generations.close(); }
      assert.equal(readdirSync(queued.directory).some(name => /^[a-f0-9]{64}$/u.test(name)), false, "no command owner started");
    };
    const staleQueued = queuedFixture();
    writeFileSync(candidate, "changed during restart");
    refusedBeforeStart(staleQueued);
    writeFileSync(candidate, "verified code");
    const changedPolicy = queuedFixture(`${priorWork.checkSandbox}\n; previous check isolation policy`);
    const policyReceipt = requestReceipt(changedPolicy.request.requestId);
    writeFileSync(policyReceipt, JSON.stringify({ ...JSON.parse(readFileSync(policyReceipt, "utf8")), state: "completed",
      response: { protocol: 1, requestId: changedPolicy.request.requestId, projectId: enrolled.projectId, worktreeId: enrolled.worktreeId,
        status: "succeeded", result: { status: "submitted", run_id: changedPolicy.id, run_directory: changedPolicy.directory } } }));
    refusedBeforeStart(changedPolicy);
    const dispatch = JSON.parse(readFileSync(join(changedPolicy.directory, "dispatch.json"), "utf8"));
    const lateWorker = spawnSync(enrolled.executable, [join(staged.directory, "node_modules/@organta/project-governance/dist/engine/src/check-worker.js"),
      "--worker", changedPolicy.directory, digest(dispatch)], { encoding: "utf8", timeout: 10000 });
    assert.ok(!lateWorker.error);
    assert.equal(lateWorker.status, 2, "the original late worker cannot claim withdrawn work");
    assert.equal(existsSync(join(changedPolicy.directory, "failure.json")), false);
    assert.equal(readdirSync(changedPolicy.directory).some(name => /^[a-f0-9]{64}$/u.test(name)), false);
    refusedBeforeStart(changedPolicy);
    assert.deepEqual(qualified.result.candidate, verify.params.candidate);
    assert.equal(call({ ...qualification, params: { ...qualification.params, run_id: randomUUID() } }, project, true).error.code,
      "desktop-request-id-conflict");
    assert.deepEqual(call({ ...qualification, requestId: randomUUID() }, project, true).result, qualified.result,
      "qualification deterministically references the same persisted evidence");
    const graph = new host.Store(database, { readOnly: true });
    try {
      const scope = desktopGraphScope(graph, enrolled.projectId), generation = "fixture-offline";
      const first = nextDesktopGraphBatch(graph, scope, generation, 0)!;
      assert.equal(first.batch.expectedPosition, 0);
      assert.deepEqual(first.batch.events.map(event => event.sequence), [1, 2, 3, 4, 5]);
      const planLinks = first.batch.events.filter(event => event.operation === "edge-assert").map(event => event.value);
      assert.deepEqual(planLinks.map(link => link.relation), ["executes", "implements"]);
      assert.equal(planLinks[1]!.to.revision, specificationDefinitionDigest(specification));
      const proofBatch = nextDesktopGraphBatch(graph, scope, generation, first.ledgerSequence)!;
      assert.equal(proofBatch.batch.expectedPosition, 5);
      assert.deepEqual(proofBatch.batch.events.map(event => event.sequence), [6, 7, 8, 9, 10, 11, 12]);
      const links = proofBatch.batch.events.filter(event => event.operation === "edge-assert").map(event => event.value);
      assert.deepEqual(links.map(link => link.relation), ["requiresCheck", "runs", "checks"]);
      assert.ok(links.some(link => link.relation === "checks" && link.from.id === verified.result.run_id &&
        link.to.revision === qualified.result.proof.subject_digest));
      assert.equal(nextDesktopGraphBatch(graph, scope, generation, proofBatch.ledgerSequence), null, "qualification replay emits no second batch");
      assert.equal(nextDesktopGraphBatch(graph, { ...scope, project: "other-project" }, generation, 0), null);
      assert.doesNotMatch(JSON.stringify([first, proofBatch]), /candidate\.proof|verified code|Replay an edit once/);
    } finally { graph.close(); }

    const secondary = async () => {
      const current = call(request("check.capture", { session, verificationItem: "B1.W" }, task.taskId, task.version + 1), project, true);
      const submission = { session, verificationItem: "B1.W", candidate: current.result.candidate };
      const outcome = call(request("check.start", submission, task.taskId, task.version + 1), project, true);
      assert.equal(outcome.status, "succeeded", JSON.stringify(outcome));
      const deadline = Date.now() + 20000;
      let check;
      do {
        assert.ok(Date.now() < deadline, "secondary check did not settle");
        check = call(request("check.status", { session, run_id: outcome.result.run_id }, task.taskId), project, true);
        if (check.result?.state !== "terminal") await delay(150);
      } while (check.result?.state !== "terminal");
      assert.equal(check.result.result.status, "passed");
      const proof = call(request("check.qualify", { ...submission, run_id: outcome.result.run_id }, task.taskId, task.version + 1), project, true);
      assert.equal(proof.status, "succeeded", JSON.stringify(proof));
      return proof.result;
    };
    writeFileSync(candidate, "independently passing alternate candidate");
    const alternate = await secondary();
    const autoVerify = request("check.verifyStage", { session, stage: "batch" }, task.taskId, task.version + 1);
    assert.equal(call(autoVerify, project, true).error.code, "desktop-stage-evidence-incomplete");
    writeFileSync(candidate, "verified code");
    const compatible = await secondary();
    const stageRequest = request("check.verifyStage", { session, candidate: verify.params.candidate, stage: "batch",
      evidence: [compatible.eventId, qualified.result.eventId] }, task.taskId, task.version + 1);
    const tryEvidence = (evidence: string[]) => call({ ...stageRequest, requestId: randomUUID(),
      params: { ...stageRequest.params, evidence } }, project, true);
    assert.equal(tryEvidence([qualified.result.eventId]).error.code, "desktop-stage-evidence-incomplete");
    assert.equal(tryEvidence([digest("missing"), qualified.result.eventId]).error.code, "desktop-stage-evidence-incomplete");
    assert.equal(tryEvidence([alternate.eventId, qualified.result.eventId]).error.code, "desktop-check-proof-unqualified");
    const stageProof = call(stageRequest, project, true);
    assert.equal(stageProof.status, "succeeded", JSON.stringify(stageProof));
    assert.deepEqual(stageProof.result.obligations, [
      { item: "B1.V", event: qualified.result.eventId, runId: verified.result.run_id },
      { item: "B1.W", event: compatible.eventId, runId: compatible.proof.run_id },
    ]);
    assert.equal(stageProof.result.candidate, qualified.result.proof.subject_digest);
    assert.deepEqual(call(stageRequest, project, true), stageProof);
    const automatic = call(autoVerify, project, true);
    assert.equal(automatic.status, "succeeded", JSON.stringify(automatic));
    assert.deepEqual(automatic.result, stageProof.result);
    const repeated = call({ ...autoVerify, requestId: randomUUID() }, project, true);
    assert.deepEqual(repeated.result, automatic.result);
    const verifiedTrace = call(request("task.show", { session }, task.taskId)).result.trace;
    assert.equal(verifiedTrace.stages.length, 1);
    assert.deepEqual(verifiedTrace.stages[0].verifications, [{
      event: stageProof.result.event, candidate: stageProof.result.candidate, obligations: 2,
      verifiedAt: verifiedTrace.stages[0].verifications[0].verifiedAt,
      checkRuns: stageProof.result.obligations, missing: [],
    }]);
    assert.ok(verifiedTrace.stages[0].approval.items.includes("B1.V"));
    assert.ok((verifiedTrace.stages[0].decisions as TraceDecision[]).some(decision =>
      decision.kind === "check-admitted" && decision.evidence?.some(ref => ref.id === verified.result.run_id)));
    assert.ok(Number.isFinite(Date.parse(verifiedTrace.stages[0].verifications[0].verifiedAt)));
    const cutoff = Date.now() + 1, end = new Date(cutoff).toISOString();
    const window = { start: new Date(cutoff - 3600000).toISOString(), end, asOf: end };
    const projectWork = api.desktopProjectTelemetry(enrolled.generation, registry, enrolled.projectId, project, window);
    assert.equal(projectWork.partial, false);
    assert.equal(projectWork.started, 3);
    assert.equal(projectWork.totals.verified, 3);
    assert.ok(projectWork.items.every(item => item.task === task.taskId && item.stage === "batch"));
    assert.doesNotMatch(JSON.stringify(projectWork), /candidate\.proof|Replay an edit once|fixture-secondary|B1\.W/);

    const native = process.env.GOVERNANCE_TEST_MNEMOS_OWNER;
    if (native) {
      const artifactDigest = process.env.GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST;
      const installation = process.env.GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION;
      assert.ok(artifactDigest && installation);
      const signal = AbortSignal.timeout(20000);
      const graph = api.openDesktopKnowledge(enrolled.generation, registry, { executable: realpathSync(native), digest: artifactDigest, installation });
      try {
        const projection = await graph.syncProject(enrolled.projectId, project, signal);
        assert.equal(projection.state, "ready", JSON.stringify(projection));
        assert.equal(projection.position, 35);
        const specificationLink = await graph.retrieve(enrolled.projectId, project, {
          kind: "lineage", start: { kind: "Plan", id: digest({ path: planPath, batch: "B1" }), revision: preview.definition_digest },
          direction: "outgoing", relations: ["implements"], freshness: { minimumPosition: 35 },
          maximumDepth: 1, maximumItems: 4, maximumVisits: 2, maximumBytes: 20000, deadlineAt: Date.now() + 10000,
        }, signal);
        assert.equal(specificationLink.state, "ready");
        assert.deepEqual(specificationLink.edges.map(edge => edge.to.revision), [specificationDefinitionDigest(specification)]);
        const lineage = await graph.retrieve(enrolled.projectId, project, {
          kind: "lineage", start: { kind: "Candidate", id: qualified.result.proof.subject_digest, revision: qualified.result.proof.subject_digest },
          direction: "incoming", relations: ["checks"], freshness: { generation: projection.generation, minimumPosition: 10 },
          maximumDepth: 1, maximumItems: 6, maximumVisits: 2, maximumBytes: 20000, deadlineAt: Date.now() + 10000,
        }, signal);
        assert.equal(lineage.state, "ready");
        assert.equal(lineage.coverage.position, 35);
        assert.deepEqual(lineage.edges.map(edge => edge.from.id).sort(), [verified.result.run_id, compatible.proof.run_id].sort());
        const stage = await graph.retrieve(enrolled.projectId, project, {
          kind: "lineage", start: { kind: "StageVerdict", id: stageProof.result.event, revision: stageProof.result.event },
          direction: "outgoing", relations: ["usesRun"], freshness: { minimumPosition: 35 },
          maximumDepth: 1, maximumItems: 6, maximumVisits: 2, maximumBytes: 20000, deadlineAt: Date.now() + 10000,
        }, signal);
        assert.equal(stage.state, "ready");
        assert.deepEqual(stage.edges.map(edge => edge.to.id).sort(), [verified.result.run_id, compatible.proof.run_id].sort());
        assert.deepEqual(await graph.syncProject(enrolled.projectId, project, signal), projection);
      } finally { await graph.close(); }
    }

    writeFileSync(candidate, "changed after verification");
    assert.deepEqual(call(qualification, project, true), qualified, "a replay returns the historical receipt");
    assert.deepEqual(call(stageRequest, project, true), stageProof, "stage replay returns the historical candidate receipt");
    assert.equal(call({ ...stageRequest, requestId: randomUUID() }, project, true).error.code, "desktop-check-proof-unqualified");
    assert.equal(call({ ...qualification, requestId: randomUUID() }, project, true).error.code, "desktop-check-proof-unqualified");
    writeFileSync(candidate, "verified code");
  }
  const refused = request("commit.start", { session }, task.taskId);
  assert.equal(call(refused).error.code, "desktop-operation-unsupported");
  assert.equal(call(refused).error.code, "desktop-operation-unsupported");
  assert.deepEqual(inventory(project), before);
  assert.equal(existsSync(join(enrolled.repository.storeDirectory, "harness.db")), true);
  const second = setup("second");
  const legacyPipe = spawn(enrolled.executable, [enrolled.entry, enrolled.generation, second, "legacy-second", registry],
    { stdio: ["pipe", "pipe", "inherit"] });
  const legacyLines = createInterface({ input: legacyPipe.stdout });
  const closed = once(legacyPipe, "close");
  try {
    const ready = await Promise.race([once(legacyLines, "line"), closed.then(() => { throw new Error("legacy client exited"); })]);
    assert.equal(JSON.parse(String(ready[0])).event, "hello");
    assert.throws(() => prepare("project-b", second), /desktop-legacy-reader-active/);
  } finally {
    legacyPipe.stdin.end();
    legacyLines.close();
    await closed;
  }
  assert.throws(() => prepare("project-a", second), /desktop-project-identity-changed/);
  prepare("project-b", second);
  const end = new Date(Date.now() + 1).toISOString();
  const otherWork = api.desktopProjectTelemetry(enrolled.generation, registry, "project-b", second, {
    start: new Date(Date.now() - 3600000).toISOString(), end, asOf: end,
  });
  assert.equal(otherWork.started, 0);
  assert.equal(otherWork.partial, false);

  const legacy = setup("legacy");
  const registered = await api.prepareDesktopProject(staged.directory, registry, "legacy", legacy, join(root, "legacy-hooks"));
  const legacyBinding = api.enrollDesktopProject("legacy", legacy, registry);
  const original = await api.desktopOperation(legacyBinding, { ...start, projectId: "legacy", worktreeId: registered.worktreeId });
  assert.equal(original.status, "succeeded");
  const legacyBefore = inventory(legacy);
  const stateBefore = readdirSync(join(control, "application-projects")).sort();
  assert.throws(() => prepare("legacy", legacy), /existing-desktop-enrollment/);
  assert.deepEqual(inventory(legacy), legacyBefore);
  assert.deepEqual(readdirSync(join(control, "application-projects")).sort(), stateBefore);
  assert.match(readFileSync(join(registered.hooksDirectory, "pre-commit"), "utf8"), /Managed desktop governance hook/);

  const relocated = join(root, "relocated");
  renameSync(project, relocated);
  assert.equal(prepare("project-a", relocated).worktreeId, enrolled.worktreeId);
  const reopened = call(request("task.resume", {}, task.taskId), relocated);
  assert.equal(reopened.status, "succeeded");
  assert.equal(reopened.result.task.taskId, task.taskId);
  assert.deepEqual(inventory(relocated), before);
});

const localModel = process.env.GOVERNANCE_TEST_LOCAL_MODEL;
const witnessMode = process.env.GOVERNANCE_TEST_LESSON_WITNESS === "1";
const recallPilotFixture = process.env.GOVERNANCE_TEST_LEARNING_RECALL_PILOT === "1";
const localModelDigest = process.env.GOVERNANCE_TEST_LOCAL_MODEL_DIGEST;
const localPort = process.env.GOVERNANCE_TEST_LOCAL_MODEL_PORT;
for (const lane of ["local", "apply-recovery", "auto", "pin", "codex"] as const) test(lane === "local" ? "loop/pipeline/local-proposal-installed"
  : lane === "apply-recovery" ? "loop/pipeline/local-proposal-recovery" : `live/repair-handoff-${lane}`, {
  skip: !archive || !localModel || !localModelDigest || process.platform !== "darwin" ||
    (lane === "codex" ? !process.env.GOVERNANCE_TEST_CODEX_REPAIR_ROUTE :
      lane !== "local" && lane !== "apply-recovery" && !process.env.GOVERNANCE_TEST_HOSTED_REPAIR_ROUTE),
  timeout: witnessMode || recallPilotFixture || process.env.GOVERNANCE_TEST_MNEMOS_OWNER ? 300000 : 155000,
}, async t => {
  assert.ok(archive && localModel && localModelDigest);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-local-proposal-")));
  t.after(() => removeRuntimeFixture(root));
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const staged = stageRuntimeArchive(archive, { schema_version: 2, configuration_schema: 1,
    package: manifest.name, version: manifest.version, node: manifest.engines.node,
    source_commit: "a".repeat(40), artifact: { url: "https://example.invalid/desktop-local-proposal.tgz",
      integrity: `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}` },
  }, join(root, "installed"));
  const entry = join(staged.directory, "desktop-consumer.mjs");
  writeFileSync(entry, 'export * from "@organta/project-governance/desktop/v1";\n');
  const api = await import(pathToFileURL(entry).href) as typeof import("../src/desktop-api-v1.ts");
  const control = join(root, "application"), registry = join(control, "runtime.db"), primary = join(root, "project"),
    parent = join(root, "managed"), project = join(parent, "checkout");
  mkdirSync(control, { mode: 0o700 });
  mkdirSync(primary);
  mkdirSync(parent, { mode: 0o700 });
  git(primary, "init", "-qb", "main");
  mkdirSync(join(primary, "docs/exec-plans/active"), { recursive: true });
  const remoteRoutePath = lane === "codex" ? process.env.GOVERNANCE_TEST_CODEX_REPAIR_ROUTE :
    lane === "local" || lane === "apply-recovery" ? undefined : process.env.GOVERNANCE_TEST_HOSTED_REPAIR_ROUTE;
  const projectId = lane === "codex" ? randomUUID() : "model-project";
  const broken = "export function clamp(value, min, max) { return Math.min(min, Math.max(max, value)); }";
  const baseCode = "export function clamp(value, min, max) { return value; }";
  writeFileSync(join(primary, "clamp.mjs"), baseCode);
  const contractText = "clamp(value, min, max) includes both bounds. The caller guarantees min <= max." +
    (witnessMode ? " Use the explicit bound order Math.min(max, Math.max(min, value))." : "");
  writeFileSync(join(primary, "contract.md"), contractText);
  const specPath = "docs/specs/clamp.md", criterion = "Clamp.InclusiveRange";
  const specification = "# Inclusive bounds\n\n```governance-spec\n" + JSON.stringify({
    version: 1, criteria: [{ id: criterion, claim: "Preserve both inclusive bounds", verification: "mechanical" }],
  }) + "\n```\n";
  if (recallPilotFixture) {
    mkdirSync(join(primary, "docs/specs"), { recursive: true });
    writeFileSync(join(primary, specPath), specification);
  }
  const planSource = replaceDeclaration(template(), declaration => {
    const verification = declaration.batches[0]!.items.find(item => item.id === "B1.V")!.check!;
    if (witnessMode) verification.lesson_witness = true;
    if (remoteRoutePath) verification.repair_guidance = "The numeric boundary check requires positive zero when the clamped result equals zero. " +
      "In particular, clamp(-0, -2, 3) must return +0. All finite nonzero results must be preserved.";
    declaration.batches[0]!.items[0]!.worker = { candidate: "clamp.mjs", interfaces: [
      { path: "contract.md", digest: fileDigest(join(primary, "contract.md")) },
    ] };
    if (recallPilotFixture) {
      declaration.specifications = [{ path: specPath, digest: specificationDefinitionDigest(specification), criteria: [criterion] }];
      declaration.batches[0]!.items[0]!.criteria = [{ path: specPath, id: criterion }];
    }
  });
  writeFileSync(join(primary, planPath), planSource);
  const forcedFailure = join(root, "diagnostic-stimulus");
  const packRoot = join(primary, "config/validation/packs"), oracle = `
import assert from "node:assert/strict";
import fs from "node:fs";
const scope = JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET, "utf8"));
const record = scope.records.find(row => row.path === "clamp.mjs");
assert.ok(record);
const code = fs.readFileSync(record.after_path);
for (const forbidden of [${JSON.stringify(join(primary, ".git/check-write-probe"))}, ${JSON.stringify(join(primary, "check-write-probe"))}]) {
  assert.throws(() => fs.writeFileSync(forbidden, "candidate must not be able to write here"), error => ["EPERM", "EACCES"].includes(error.code));
}
const { clamp } = await import("data:text/javascript;base64," + code.toString("base64"));
const actual = [clamp(-9, -2, 3), clamp(5, -2, 3), clamp(2, -2, 3), clamp(9, 2, 2)];
const distinctiveAction = code.toString("utf8").replaceAll(" ", "").includes("Math.min(max,Math.max(min,value))");
const zeroSign = Object.is(clamp(-0, -2, 3), 0);
const passes = (!${witnessMode} || distinctiveAction) && (!${Boolean(remoteRoutePath)} || zeroSign) &&
  !fs.existsSync(${JSON.stringify(forcedFailure)}) && actual.every((value, index) => value === [-2, 3, 2, 2][index]);
console.log(JSON.stringify({status:passes ? "passed" : "failed",
  findings:passes ? [] : [{rule_id:"clamp.range",severity:"blocking",message:"Results escaped the inclusive range"}], evidence:{subject_digest:scope.subject_digest,evaluated_paths:[record.path]},
  input_manifest:{version:1,status:"complete",files:[{path:record.path,sha256:record.after_sha256}]}}));
`;
  mkdirSync(packRoot, { recursive: true });
  writeFileSync(join(packRoot, "clamp.yaml"), JSON.stringify({ id: "fixture-format", enforcement: "blocking",
    stages: ["batch"], path_globs: ["clamp.mjs"], change_packet_contract: 1,
    commands: [{ run: [process.execPath, "--input-type=module", "-e", oracle] }] }));
  git(primary, "add", "--", "clamp.mjs", "contract.md", planPath, "config/validation", ...(recallPilotFixture ? [specPath] : []));
  git(primary, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Baseline");
  const base = git(primary, "rev-parse", "HEAD"), originalGitConfig = readFileSync(join(primary, ".git/config"));
  api.prepareDesktopApplicationProject(staged.directory, registry, projectId, primary);
  const profile = `(version 1)(deny default)(allow process* file-read* sysctl-read mach-lookup)
(allow file-write-data (literal "/dev/null"))(allow file-write* (subpath (param "checkEvidence")))`;
  const policy = "sha256:" + createHash("sha256").update(profile).digest("hex"), checkoutOperation = randomUUID();
  const create = (policyDigest = policy) => api.createDesktopApplicationWorktree(staged.directory, registry, projectId,
    primary, project, checkoutOperation, base, policyDigest, profile);
  await assert.rejects(create(digest("wrong-policy")), /desktop-check-policy-required/);
  await create();
  await create();
  const enrolled = api.prepareDesktopApplicationProject(staged.directory, registry, projectId, project);
  assert.equal(git(project, "symbolic-ref", "--short", "HEAD"), `ply/${checkoutOperation}`);
  assert.equal(git(project, "rev-parse", "HEAD"), base);
  assert.equal(git(primary, "symbolic-ref", "--short", "HEAD"), "main");
  assert.deepEqual(readFileSync(join(primary, ".git/config")), originalGitConfig);
  writeFileSync(join(project, "clamp.mjs"), broken);
  const env = { PATH: "/usr/bin:/bin", HOME: process.env.HOME, XDG_STATE_HOME: join(root, "state"),
    PROJECT_GOVERNANCE_CHECK_SANDBOX: profile };
  const savedState = process.env.XDG_STATE_HOME;
  mkdirSync(env.XDG_STATE_HOME, { mode: 0o700 });
  process.env.XDG_STATE_HOME = env.XDG_STATE_HOME;
  t.after(() => {
    if (savedState === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = savedState;
  });
  function invoke(operation: string, params: Record<string, unknown>, taskId?: string, expectedRevision?: number, requestId: string = randomUUID()) {
    const request = { protocol: 1, requestId, projectId: enrolled.projectId, worktreeId: enrolled.worktreeId,
      operation, params, ...(taskId ? { taskId } : {}), ...(expectedRevision === undefined ? {} : { expectedRevision }) };
    const stream = spawnSync(enrolled.executable, [enrolled.entry, enrolled.generation, project, enrolled.projectId, registry, "--application-project", policy], {
      env, input: JSON.stringify(request) + "\n", encoding: "utf8", timeout: 10000,
    });
    assert.equal(stream.status, 0, stream.stderr);
    return JSON.parse(stream.stdout.trim().split("\n").at(-1)!);
  }
  function call(...args: Parameters<typeof invoke>) {
    const body = invoke(...args);
    assert.equal(body.status, "succeeded", JSON.stringify(body));
    return body.result;
  }
  const { task, session } = call("task.start", { outcome: "Clamp numbers inside the requested inclusive range",
    scope: ["."], acceptance: ["The clamp keeps values inside the inclusive range"], constraints: [] });
  const { plan } = call("task.plan.inspect", { path: planPath, batch: "B1" });
  call("task.plan.approve", { plan, session }, task.taskId, task.version);
  const checked = async (target = { task, session }) => {
    const { task, session } = target;
    const verificationItem = "B1.V";
    const { candidate } = call("check.capture", { session, verificationItem }, task.taskId, task.version + 1);
    const run = call("check.start", { session, verificationItem, candidate }, task.taskId, task.version + 1);
    const deadline = Date.now() + 20000;
    let observed = call("check.status", { session, run_id: run.run_id }, task.taskId);
    while (observed.state !== "terminal") {
      assert.ok(Date.now() < deadline);
      await delay(150);
      observed = call("check.status", { session, run_id: run.run_id }, task.taskId);
    }
    return { run, observed, candidate, verificationItem };
  };
  const baseline = await checked();
  assert.equal(baseline.observed.result.status, "failed");
  const failureInput = { session, run_id: baseline.run.run_id, verificationItem: baseline.verificationItem, candidate: baseline.candidate };
  const failureRequest = randomUUID();
  const failure = call("check.recordDefect", failureInput, task.taskId, task.version + 1, failureRequest);
  assert.equal(failure.proof.run_id, baseline.run.run_id);
  assert.deepEqual(failure.proof.findings, [digest({ pack: "fixture-format", rule: "clamp.range" })]);
  assert.equal(invoke("check.qualify", failureInput, task.taskId, task.version + 1).error.code, "desktop-check-proof-unqualified");
  const path = join(project, "clamp.mjs"), contract = join(project, "contract.md"), initial = inventory(project);
  const proposal = { taskId: task.taskId, revision: task.version + 1, session, item: "B1.I", stage: "batch",
    operationId: randomUUID(), planDigest: plan.definition_digest, dispatchLimit: 2, deadline: Date.now() + 90000,
    candidate: { path: "clamp.mjs", digest: fileDigest(path) },
    interfaces: [{ path: "contract.md", digest: fileDigest(contract) }], diagnostic: "The min/max order is wrong.",
    route: { model: localModel, modelDigest: localModelDigest, qualification: digest("local qualification fixture"),
      ...(localPort === undefined ? {} : { localPort: Number(localPort) }),
      contextLimit: 4096, outputLimit: 400, timeoutMs: 45000 },
  };
  if (lane === "codex") {
    const observations: boolean[] = [];
    const identity = localModelDigest.replace(/^sha256:/u, "");
    const local = createServer(async (incoming, reply) => {
      reply.setHeader("content-type", "application/json");
      if (incoming.url === "/api/tags") return reply.end(JSON.stringify({ models: [{ name: localModel, digest: identity }] }));
      let body = "";
      for await (const chunk of incoming) body += chunk.toString();
      const { think } = JSON.parse(body);
      observations.push(think);
      // Both candidates fix ordinary bounds, and both leave negative zero unchanged.
      const replacement = think
        ? "export function clamp(value, min, max) { if (value < min) return min; if (value > max) return max; return value; }"
        : "export function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }";
      reply.end(JSON.stringify({ model: localModel, done: true, done_reason: "stop", eval_count: 171,
        prompt_eval_count: 400, message: { content: JSON.stringify({ source: replacement }),
          ...(think ? { thinking: "private synthetic reasoning" } : {}) } }));
    });
    await new Promise<void>(resolve => local.listen(0, "127.0.0.1", resolve));
    t.after(() => local.close());
    const addr = local.address();
    assert.ok(addr && typeof addr !== "string");
    const rev = proposal.revision;
    const prepare = (operationId: string, thinking: boolean, recovery?: { previous: string; failedCheck: string; approval?: true }) =>
      invoke("proposal.prepare", { item: proposal.item, stage: proposal.stage, operationId,
        route: { ...proposal.route, localPort: addr.port, ...(thinking ? { thinking: true } : {}) },
        allowance: 3, session, ...(recovery ? { recovery } : {}) }, task.taskId, rev);
    const localAttempt = async (assignment: Record<string, unknown>, operationId: string) => {
      const observe = () => call("proposal.start", { session, assignment }, task.taskId, rev, operationId);
      let latest = observe();
      const until = Date.now() + 15000;
      while (latest.state !== "settled") {
        assert.ok(Date.now() < until, "local proposal did not settle");
        await delay(100);
        latest = observe();
      }
      assert.equal(latest.receipt.state, "succeeded");
      return api.applyDesktopLocalProposal(enrolled.generation, registry, projectId, project, {
        taskId: task.taskId, revision: rev, session, proposalOperation: operationId, proposalDigest: latest.receipt.proposalDigest,
      });
    };
    const first = randomUUID(), firstAssignment = prepare(first, false);
    assert.equal(firstAssignment.status, "succeeded");
    assert.equal((await localAttempt(firstAssignment.result, first)).state, "applied");
    const defect = async () => {
      const run = await checked();
      assert.equal(run.observed.status, "failed");
      return call("check.recordDefect", { session, run_id: run.run.run_id, verificationItem: run.verificationItem,
        candidate: run.candidate }, task.taskId, rev).eventId as string;
    };
    const firstFailure = await defect(), second = randomUUID();
    const singleLocalHandoff = api.previewDesktopRepairHandoff(enrolled.generation, registry, projectId, project, {
      taskId: task.taskId, revision: rev, session, item: proposal.item, stage: proposal.stage,
      failedCheck: firstFailure, previous: first,
    }, profile);
    assert.equal(singleLocalHandoff.remainingDispatches, 2);
    const recovery = { previous: first, failedCheck: firstFailure };
    assert.equal(prepare(randomUUID(), true, { ...recovery, failedCheck: failure.eventId }).error.code,
      "desktop-local-proposal-recovery-evidence-changed");
    const preparedRetry = prepare(second, true, recovery);
    assert.equal(preparedRetry.status, "succeeded", JSON.stringify(preparedRetry));
    assert.equal((await localAttempt(preparedRetry.result, second)).state, "applied");
    const secondFailure = await defect();
    assert.deepEqual(observations, [false, true]);

    const configuration = JSON.parse(readFileSync(remoteRoutePath!, "utf8"));
    const policyPath = join(control, "hosted-repair-routes.json"), permissionPath = join(control, "coding-recovery.json");
    writeFileSync(policyPath, JSON.stringify({ version: 1, projects: { [projectId]: { ...configuration, enabled: true } } }), { mode: 0o600 });
    const otherProject = randomUUID();
    const permit = (allowsHosted: boolean) => writeFileSync(permissionPath, JSON.stringify({ version: 1,
      projects: { [projectId]: { allowsHosted }, [otherProject]: { allowsHosted: true } } }), { mode: 0o600 });
    const route = api.desktopHostedRepairRoute(registry, projectId, project)!;
    const bound = { taskId: task.taskId, revision: rev, session, item: proposal.item, stage: proposal.stage, failedCheck: secondFailure, previous: second };
    const preview = api.previewDesktopRepairHandoff(enrolled.generation, registry, projectId, project, bound, profile);
    const operationId = randomUUID();
    const dispatch = { ...bound, operationId, mode: "auto" as const, route, packetDigest: preview.packetDigest,
      permission: { path: permissionPath, project: projectId } };
    const send = () => api.driveDesktopRemoteRepair(enrolled.generation, registry, projectId, project, dispatch, profile);
    permit(false);
    await assert.rejects(send, /permission-changed/);
    permit(true);
    await assert.rejects(api.driveDesktopRemoteRepair(enrolled.generation, registry, projectId, project,
      { ...dispatch, permission: { path: permissionPath, project: otherProject } }, profile), /permission-changed/);
    let response = await send();
    const until = Date.now() + 60000;
    while (response.state !== "settled") {
      assert.ok(Date.now() < until, "hosted proposal did not settle");
      await delay(150);
      response = await send();
    }
    assert.equal(response.outcome, "proposed", JSON.stringify(response));
    assert.deepEqual(await send(), response);
    const replacement = { taskId: task.taskId, revision: rev, session, proposalOperation: operationId,
      proposalDigest: response.proposalDigest! };
    permit(false);
    assert.throws(() => api.applyDesktopLocalProposal(enrolled.generation, registry, projectId, project, replacement), /permission-changed/);
    permit(true);
    assert.equal(api.applyDesktopLocalProposal(enrolled.generation, registry, projectId, project, replacement).state, "applied");
    const terminal = await checked();
    assert.equal(terminal.observed.status, "passed");
    const trace = call("task.show", { session }, task.taskId).trace.stages[0];
    assert.deepEqual(trace.models.map((row: { thinking: boolean }) => row.thinking), [false, true]);
    assert.equal(trace.remoteModels[0]?.provider, "codex");
    assert.equal(trace.remoteModels[0]?.model, "gpt-6.2-sol");
    assert.equal(trace.remoteModels[0]?.requestedEffort, "high");
    assert.equal(trace.remoteModels[0]?.speed, "fast");
    assert.doesNotMatch(JSON.stringify(trace), /private synthetic reasoning|clamp\.mjs/);
    return;
  }
  const prepareInput = { item: proposal.item, stage: proposal.stage, operationId: randomUUID(), route: proposal.route, session };
  const prepare = (params: Record<string, unknown> = prepareInput) => invoke("proposal.prepare", params, task.taskId, proposal.revision);
  assert.equal(prepare({ ...prepareInput, session: "desktop:" + "-".repeat(36) }).error?.code, "desktop-local-proposal-invalid");
  assert.equal(prepare({ ...prepareInput, item: null }).error?.code, "desktop-local-proposal-invalid");
  assert.equal(prepare({ ...prepareInput, route: { ...proposal.route, contextLimit: 1024, outputLimit: 500 } }).error?.code,
    "local-worker-context-does-not-fit");
  const prepared = prepare();
  assert.equal(prepared.status, "succeeded");
  assert.deepEqual(prepare().result, prepared.result);
  const recallDecision = digest({ kind: "local-proposal-recall", operation: prepareInput.operationId });
  const recallLedger = new DatabaseSync(join(enrolled.repository.storeDirectory, "harness.db"), { readOnly: true });
  try {
    const observed = recallLedger.prepare("SELECT task_id, kind, detail FROM ledger WHERE event_id=?").get(recallDecision);
    assert.equal(observed?.task_id, task.taskId);
    assert.equal(observed?.kind, "local-proposal-recall");
    const record = JSON.parse(String(observed?.detail));
    assert.equal(record.mode, "shadow");
    assert.equal(record.delivered, 0);
    assert.equal(record.project, enrolled.projectId);
    assert.equal(record.operation, prepareInput.operationId);
    assert.ok(Number.isSafeInteger(record.position));
    assert.equal(prepared.result.adjacentAdvice, undefined);
  } finally { recallLedger.close(); }
  assert.equal(prepare({ ...prepareInput, route: { ...proposal.route, outputLimit: 800 } }).error?.code,
    "desktop-local-proposal-preparation-conflict");
  const start = (assignment?: object, id = prepareInput.operationId) =>
    invoke("proposal.start", { session, ...(assignment ? { assignment } : {}) }, task.taskId, proposal.revision, id);
  assert.equal(start().error?.code, "desktop-local-proposal-invalid");
  assert.equal(start({ ...prepared.result, route: null }).error?.code, "desktop-local-proposal-invalid");
  if (localPort !== undefined) {
    const { localPort: _port, ...omitted } = prepared.result.route;
    assert.equal(start({ ...prepared.result, route: omitted }).error?.code, "desktop-local-proposal-preparation-required");
    assert.equal(start({ ...prepared.result, route: { ...omitted, localPort: Number(localPort) + 1 } }).error?.code,
      "desktop-local-proposal-preparation-required");
  }
  for (const changed of [
    { diagnostic: "Unapproved instructions" }, { candidate: null }, { interfaces: [] }, { dispatchLimit: 10000 },
    { deadline: Date.now() + 60 * 60 * 1000 }, { planDigest: digest("unapproved plan") },
  ]) assert.equal(start({ ...prepared.result, ...changed }).error?.code, "desktop-local-proposal-preparation-required");
  assert.equal(call("task.show", { session }, task.taskId).control, null);
  const drive = (request: Parameters<typeof api.driveDesktopLocalProposal>[4] = proposal) => api.driveDesktopLocalProposal(enrolled.generation, registry, enrolled.projectId, project, request);
  const preference = () => call("task.routing.read", { session }, task.taskId);
  assert.deepEqual(preference(), { mode: "auto", modelDigest: null, revision: 0 });
  const pin = (routingRevision: number, modelDigest: string, requestId = randomUUID()) =>
    invoke("task.routing.set", { session, mode: "pin-next", modelDigest, routingRevision }, task.taskId, proposal.revision, requestId);
  assert.equal(pin(0, digest("unqualified local model")).result?.mode, "pin-next");
  await assert.rejects(drive(), /desktop-local-proposal-pinned-route-unavailable/);
  assert.equal(call("task.show", { session }, task.taskId).control, null);
  const pinId = randomUUID(), pinModelDigest = `sha256:${localModelDigest.replace(/^sha256:/u, "")}`;
  const selected = pin(1, pinModelDigest, pinId);
  assert.equal(selected.result?.revision, 2);
  assert.deepEqual(pin(1, pinModelDigest, pinId), selected);
  assert.equal(pin(1, pinModelDigest).error?.code, "desktop-routing-choice-changed");
  await assert.rejects(drive({ ...proposal, item: "B1.C" }), /desktop-workflow-item-unapproved/);
  await assert.rejects(drive({ ...proposal, interfaces: [{ ...proposal.interfaces[0]!, digest: digest("stale") }] }),
    /desktop-local-proposal-scope-changed/);
  const started = await drive();
  assert.equal(started.state, "submitted");
  assert.deepEqual(preference(), { mode: "auto", modelDigest: null, revision: 3 });
  assert.deepEqual(pin(1, pinModelDigest, pinId), selected, "Replaying the earlier choice never restores a consumed pin");
  const status = () => call("task.show", { session }, task.taskId).control;
  assert.deepEqual(status(), { controlRevision: 0, state: "runnable", used: 1, limit: 2, active: "submitted" });
  const pauseId = randomUUID(), applyControl = (command: string, controlRevision: number, requestId = randomUUID()) =>
    invoke("task.control.apply", { session, command, controlRevision }, task.taskId, proposal.revision, requestId);
  const paused = applyControl("pause", 0, pauseId);
  assert.equal(paused.result?.state, "paused");
  assert.equal(paused.result?.active, "submitted");
  assert.deepEqual(applyControl("pause", 0, pauseId), paused);
  assert.equal(applyControl("stop", 0, pauseId).error?.code, "controller-command-id-conflict");
  assert.equal(applyControl("resume", 0).error?.code, "controller-command-intent-changed");
  await assert.rejects(drive({ ...proposal, diagnostic: "different" }), /desktop-local-proposal-conflict/);
  // Once the exact packet reached the native owner, observation has no dependency on current interface bytes.
  writeFileSync(contract, "changed after dispatch");
  let terminal = started;
  while (terminal.state !== "settled") {
    assert.ok(Date.now() < proposal.deadline);
    await delay(200);
    terminal = await drive();
  }
  assert.ok(terminal.receipt);
  assert.equal(terminal.receipt.state, "succeeded");
  assert.equal(terminal.receipt.execution, "local-model");
  assert.equal(terminal.receipt.model, localModel);
  assert.match(terminal.receipt.proposalDigest ?? "", /^sha256:[a-f0-9]{64}$/u);
  assert.ok(terminal.receipt.inputTokens && terminal.receipt.outputTokens);
  assert.equal(readFileSync(path, "utf8"), broken);
  assert.deepEqual(await drive(), terminal);
  const trace = call("task.show", { session }, task.taskId).trace;
  assert.equal(trace.stages.length, 1);
  assert.equal(trace.stages[0].models.length, 1);
  assert.equal(trace.stages[0].models[0].inputTokens, terminal.receipt.inputTokens);
  assert.equal(trace.stages[0].models[0].outputTokens, terminal.receipt.outputTokens);
  const limits = { contextTokens: proposal.route.contextLimit, outputTokens: proposal.route.outputLimit, timeoutMs: proposal.route.timeoutMs };
  assert.deepEqual(terminal.receipt.limits, limits);
  assert.deepEqual(trace.stages[0].models[0].limits, limits);
  assert.equal(trace.stages[0].models[0].routing, "next-pin");
  assert.deepEqual(trace.stages[0].repairAdvice.map((row: { recommendation: string }) => row.recommendation), ["first-defect"]);
  assert.doesNotMatch(JSON.stringify(trace), /Math\.(min|max)|clamp\.mjs|order is wrong/);
  writeFileSync(contract, contractText);
  assert.deepEqual(inventory(project), initial);
  assert.deepEqual(status(), { controlRevision: 1, state: "paused", used: 1, limit: 2, active: null });
  await assert.rejects(drive({ ...proposal, operationId: randomUUID() }), /controller-not-runnable/);
  assert.equal(applyControl("resume", 1).result?.state, "runnable");
  const acceptance = { taskId: task.taskId, revision: proposal.revision, session, proposalOperation: proposal.operationId,
    proposalDigest: terminal.receipt.proposalDigest! };
  const apply = (request: Parameters<typeof api.applyDesktopLocalProposal>[4] = acceptance, workspace = project) =>
    api.applyDesktopLocalProposal(enrolled.generation, registry, enrolled.projectId, workspace, request);
  const applyLedger = join(enrolled.repository.storeDirectory, "harness.db");
  const upgradeReader = lane === "apply-recovery" ? await import(pathToFileURL(join(staged.directory,
    "node_modules/@organta/project-governance/dist/engine/src/desktop-storage-upgrade.js")).href) as
    typeof import("../src/desktop-storage-upgrade.ts") : null;
  const settledForUpgrade = () => upgradeReader!.assertDesktopStorageSettled([{ projectId, source: applyLedger, schema: 7,
    name: "fixture-copy.db" }], false);
  assert.throws(() => apply(acceptance, primary), /cowork-task-binding-mismatch/);
  assert.throws(() => apply({ ...acceptance, proposalDigest: digest("fake") }), /desktop-proposal-receipt-unavailable/);
  assert.throws(() => apply({ ...acceptance, observeOnly: true }), /desktop-proposal-application-unavailable/);
  writeFileSync(contract, "changed immediately before apply");
  assert.throws(() => apply(), /desktop-proposal-interface-changed/);
  writeFileSync(contract, contractText);
  const application = digest({ kind: "desktop-proposal-apply", taskId: task.taskId, proposalOperation: proposal.operationId });
  const owned = new ResourceRegistry(resourceRegistryPath());
  try {
    const competing = owned.acquire([workspaceClaim([project], "writer", "competing-proposal")], "fixture-competing", randomUUID());
    try {
      assert.throws(() => apply(), /desktop-proposal-workspace-busy/);
      assert.equal(readFileSync(path, "utf8"), broken);
    } finally { owned.release(competing, "fixture cleared the competing writer"); }
    const ledger = new DatabaseSync(applyLedger, { timeout: 3000 });
    try {
      ledger.exec("CREATE TRIGGER fail_proposal_intent BEFORE INSERT ON ledger WHEN NEW.kind='local-proposal-apply-intent' " +
        "BEGIN SELECT RAISE(ABORT, 'fixture refused proposal intent'); END");
      try {
        assert.throws(() => apply(), /fixture refused proposal intent/);
        assert.equal(readFileSync(path, "utf8"), broken);
        assert.equal(ledger.prepare("SELECT event_id FROM ledger WHERE event_id=?").get(application), undefined);
        assert.deepEqual(owned.originalLeases(application, `task-proposal-apply:${task.taskId}`, true), []);
      } finally { ledger.exec("DROP TRIGGER fail_proposal_intent"); }
    } finally { ledger.close(); }
    if (lane === "apply-recovery") {
      const marker = join(root, "late-writer"),
        fixture = fileURLToPath(new URL("./fixtures/desktop-proposal-apply-cut.mjs", import.meta.url));
      const raced = spawnSync(process.execPath, [fixture, JSON.stringify({ cut: "workspace-taken", marker, candidate: path, entry,
        args: [enrolled.generation, registry, enrolled.projectId, project, acceptance], resources: resourceRegistryPath() })],
      { encoding: "utf8", timeout: 12000 });
      assert.match(raced.stderr, /desktop-proposal-workspace-busy/);
      const lease = JSON.parse(readFileSync(marker, "utf8"));
      try {
        const ready = call("task.show", { session }, task.taskId).proposal;
        assert.equal(ready.state, "prepared");
        assert.equal(readFileSync(path, "utf8"), broken);
        assert.deepEqual(owned.originalLeases(application, `task-proposal-apply:${task.taskId}`, true), []);
        assert.doesNotThrow(settledForUpgrade);
      } finally { owned.release(lease, "fixture cleared late workspace contention"); }
      const refused = spawnSync(process.execPath, [fixture, JSON.stringify({ cut: "registry-refused", entry,
        args: [enrolled.generation, registry, enrolled.projectId, project, acceptance] })],
      { encoding: "utf8", timeout: 12000 });
      assert.match(refused.stderr, /fixture refused resource acquisition/);
      assert.equal(call("task.show", { session }, task.taskId).proposal.state, "prepared");
      assert.deepEqual(owned.originalLeases(application, `task-proposal-apply:${task.taskId}`, true), []);
      assert.doesNotThrow(settledForUpgrade);
    }
  } finally { owned.close(); }
  await interruptProposalApply("file-renamed", root, entry, path,
    [enrolled.generation, registry, enrolled.projectId, project, acceptance], () => {
      assert.equal(fileDigest(path), acceptance.proposalDigest);
      assert.equal(readFileSync(join(primary, "clamp.mjs"), "utf8"), baseCode);
    });
  if (lane === "apply-recovery") {
    const changed = call("task.amend", { session, change: { kind: "add", text: "Keep equal bounds valid" } }, task.taskId, proposal.revision);
    assert.equal(changed.revision, proposal.revision + 1);
    const pending = call("task.show", { session }, task.taskId).proposal;
    assert.deepEqual(pending, { id: proposal.operationId, revision: proposal.revision, state: "pending", digest: acceptance.proposalDigest });
    assert.throws(settledForUpgrade, { code: "desktop-upgrade-waiting", reason: "active-writer" });
    const outside = join(root, "unrelated.txt");
    writeFileSync(outside, "Leave these bytes alone.");
    rmSync(path);
    symlinkSync(outside, path);
    const observed = call("proposal.apply", { session, operationId: proposal.operationId,
      proposalDigest: acceptance.proposalDigest, observeOnly: true }, task.taskId, proposal.revision);
    assert.deepEqual(observed, { state: "unknown", candidate: "unknown", proposal: proposal.operationId });
    assert.equal(readFileSync(outside, "utf8"), "Leave these bytes alone.");
    assert.deepEqual(apply({ ...acceptance, observeOnly: true }), observed);
    const resources = new ResourceRegistry(resourceRegistryPath());
    try { assert.equal(resources.inspect().some(row => row.operation === application && row.state === "held"), false); }
    finally { resources.close(); }
    assert.doesNotThrow(settledForUpgrade);
    return;
  }
  const applied = apply();
  assert.equal(applied.state, "applied");
  assert.equal(fileDigest(path), acceptance.proposalDigest);
  const verifiedSource = readFileSync(path, "utf8");
  assert.equal(readFileSync(join(primary, "clamp.mjs"), "utf8"), baseCode);
  assert.deepEqual(readFileSync(join(primary, ".git/config")), originalGitConfig);
  assert.deepEqual(apply(), applied);
  if (remoteRoutePath) {
    const configuration = JSON.parse(readFileSync(remoteRoutePath, "utf8"));
    const hostedPolicy = join(control, "hosted-repair-routes.json");
    writeFileSync(hostedPolicy, JSON.stringify({ version: 1, projects: { [enrolled.projectId]: { ...configuration, enabled: true } } }), { mode: 0o600 });
    const remoteRoute = api.desktopHostedRepairRoute(registry, enrolled.projectId, project)!;
    const defect = await checked();
    assert.equal(defect.observed.result.status, "failed");
    const proof = call("check.recordDefect", { session, run_id: defect.run.run_id, verificationItem: defect.verificationItem,
      candidate: defect.candidate }, task.taskId, proposal.revision);
    const request = { taskId: task.taskId, revision: proposal.revision, session, item: proposal.item, stage: proposal.stage, failedCheck: proof.eventId };
    const preview = api.previewDesktopRepairHandoff(enrolled.generation, registry, enrolled.projectId, project, request, profile);
    assert.equal(preview.remainingDispatches, 1);
    assert.equal(preview.packet.observations.length, 1);
    const routed = { ...request, operationId: randomUUID(), mode: "auto" as "auto" | "escalate-once", route: remoteRoute, packetDigest: preview.packetDigest };
    const send = (input = routed) => api.driveDesktopRemoteRepair(enrolled.generation, registry, enrolled.projectId, project, input, profile);
    await assert.rejects(send({ ...routed, packetDigest: digest("wrong snapshot") }), /desktop-remote-repair-packet-changed/);
    const policyBytes = readFileSync(hostedPolicy);
    writeFileSync(hostedPolicy, JSON.stringify({ version: 1, projects: {} }));
    await assert.rejects(send(), /desktop-remote-repair-policy-changed/);
    writeFileSync(hostedPolicy, policyBytes);
    const routingState = preference();
    assert.equal(invoke("task.routing.set", { session, mode: "pin-task", modelDigest: pinModelDigest, routingRevision: routingState.revision },
      task.taskId, proposal.revision).status, "succeeded");
    await assert.rejects(send(), /desktop-remote-repair-packet-changed/);
    if (lane === "pin") {
      routed.mode = "escalate-once";
      await assert.rejects(send(), /desktop-remote-repair-approval-changed/);
      const confirm = () => api.confirmDesktopRemoteRepair(enrolled.generation, registry, enrolled.projectId, project, routed, profile);
      assert.equal(confirm(), confirm());
    } else {
      assert.equal(invoke("task.routing.set", { session, mode: "auto", modelDigest: null, routingRevision: routingState.revision + 1 },
        task.taskId, proposal.revision).status, "succeeded");
    }
    assert.equal(status().used, 1);
    const original = readFileSync(path, "utf8");
    const dispatched = await send();
    assert.equal(dispatched.state, "submitted", JSON.stringify(dispatched));
    let result = dispatched;
    while (result.state !== "settled") {
      assert.ok(Date.now() < proposal.deadline);
      await delay(150);
      result = await send();
    }
    if (result.outcome !== "proposed") {
      const job = join(enrolled.repository.storeDirectory, "hosted-repair", routed.operationId, "job");
      const receipt = JSON.parse(readFileSync(join(job, "result.json"), "utf8"));
      t.diagnostic(JSON.stringify({ state: receipt.state, reason: receipt.reason, cleanup: receipt.cleanup, elapsedMs: receipt.durationMs }));
      if (receipt.providerResult) {
        const completion = JSON.parse(readFileSync(receipt.providerResult, "utf8"));
        t.diagnostic(JSON.stringify({ validation: completion.validation, outcome: completion.completion?.outcome,
          completed: Boolean(completion.completion), stopReason: completion.stopReason, fields: Object.keys(completion) }));
      }
    }
    assert.equal(result.outcome, "proposed", JSON.stringify(result));
    assert.deepEqual(await send(), result);
    assert.equal(readFileSync(path, "utf8"), original);
    assert.equal(status().used, 2);
    assert.equal(preference().mode, routed.mode === "auto" ? "auto" : "pin-task");
    const trace = call("task.show", { session }, task.taskId).trace.stages[0];
    assert.equal(trace.models.length, 1);
    assert.equal(trace.remoteModels.length, 1);
    assert.equal(trace.remoteModels[0].model, remoteRoute.model);
    assert.ok(trace.remoteModels[0].outputTokens > 0);
    assert.doesNotMatch(JSON.stringify(trace), /Math\.min|clamp\.mjs|claude\.ai/);
    await assert.rejects(send({ ...routed, operationId: randomUUID() }), /desktop-repair-handoff-(awaits-controller|already-used)/);
    const replacement = apply({ ...acceptance, proposalOperation: routed.operationId, proposalDigest: result.proposalDigest! });
    assert.equal(replacement.state, "applied");
    const fixed = await checked();
    assert.equal(fixed.observed.result.status, "passed");
    const qualified = call("check.qualify", { session, run_id: fixed.run.run_id, verificationItem: fixed.verificationItem,
      candidate: fixed.candidate }, task.taskId, proposal.revision);
    const linked = api.recordDesktopRepair(enrolled.generation, registry, enrolled.projectId, project, {
      taskId: task.taskId, revision: proposal.revision, session, proposalOperation: routed.operationId,
      failedCheck: proof.eventId, passingCheck: qualified.eventId,
    });
    assert.equal(linked.before, proof.proof.subject_digest);
    assert.equal(linked.after, qualified.proof.subject_digest);
    return;
  }
  const verified = await checked();
  assert.equal(verified.observed.result.status, "passed", JSON.stringify(verified.observed));
  const qualified = call("check.qualify", { session, run_id: verified.run.run_id,
    verificationItem: verified.verificationItem, candidate: verified.candidate }, task.taskId, task.version + 1);
  assert.equal(qualified.proof.run_id, verified.run.run_id);
  assert.notEqual(verified.run.run_id, baseline.run.run_id);
  const repair = { taskId: task.taskId, revision: proposal.revision, session, proposalOperation: proposal.operationId,
    failedCheck: failure.eventId, passingCheck: qualified.eventId };
  const record = (input = repair) => api.recordDesktopRepair(enrolled.generation, registry, enrolled.projectId, project, input);
  assert.throws(() => record({ ...repair, failedCheck: qualified.eventId }), /desktop-repair-evidence-order-unavailable/);
  const repairReceipt = record();
  assert.equal(repairReceipt.before, failure.proof.subject_digest);
  assert.equal(repairReceipt.after, qualified.proof.subject_digest);
  assert.deepEqual(record(), repairReceipt);
  assert.throws(() => record({ ...repair, passingCheck: failure.eventId }), /desktop-repair-record-conflict/);

  const lessonInput = { id: randomUUID(), repair: repairReceipt.id, consumer: "local-coding", capabilities: ["direct-proposal"],
    diagnostic: "Two bounding calls were applied in the wrong order.",
    action: "Preserve the two inclusive bounds by applying the lower bound and then the upper bound.",
    exclusions: "For inputs with reversed bounds, follow their owning contract.",
    verification: "Independently exercise both out-of-range directions, an in-range value and equal bounds.",
    ...(witnessMode ? { witnessCheck: qualified.eventId } : {}) };
  assert.throws(() => api.proposeDesktopLesson(enrolled.generation, registry, enrolled.projectId, project,
    { ...lessonInput, id: randomUUID(), witnessCheck: witnessMode ? failure.eventId : qualified.eventId }), /desktop-lesson-witness-unqualified/);
  if (recallPilotFixture) {
    const diagnostic = "Compare how the candidate applies the upper and lower bounds to each extreme.";
    const lessonScope = { taskId: task.taskId, session, revision: proposal.revision };
    const lessonAction = (command: Parameters<typeof api.desktopTaskLesson>[4]) =>
      api.desktopTaskLesson(enrolled.generation, registry, projectId, project, command);
    const draft = lessonAction({ action: "save", scope: lessonScope, repair: repairReceipt.id,
      id: lessonInput.id, command: randomUUID(), expected: null, wording: lessonInput, useWitness: witnessMode }).lessons[0]!;
    const active = lessonAction({ action: "activate", scope: lessonScope, id: draft.id, expected: draft.contentDigest,
      sequence: draft.sequence, command: randomUUID() });
    assert.ok(active.lessons[0]?.transferFacts?.some(fact => fact.id === `criterion:${specPath}#${criterion}`));
    const cue = lessonAction({
      action: "set-transfer-cue", scope: lessonScope,
      change: { id: draft.id, command: randomUUID(), parentDigest: draft.contentDigest,
        expected: null, state: "active", content: { requires: [`criterion:${specPath}#${criterion}`], excludes: [],
          diagnostic, disproof: "Both extremes already clamp to the corresponding bounds.",
          summary: "Preserving inclusive numeric bounds", cost: 1 } },
    });
    assert.equal(cue.lessons[0]?.transferCue?.state, "active");
    writeFileSync(path, broken);
    const next = call("task.start", { outcome: "Keep a numeric setting inside its supported range",
      scope: ["."], acceptance: ["Cap the extremes and preserve valid values"], constraints: [] });
    call("task.plan.approve", { plan, session: next.session }, next.task.taskId, next.task.version);
    const scope = { taskId: next.task.taskId, session: next.session, revision: next.task.version + 1 };
    const policyPath = join(control, "learning-recall-pilot.json");
    writeFileSync(policyPath, JSON.stringify({ version: 1, projects: { [projectId]: {
      expiresAt: Date.now() + 120000, qualification: digest("isolated installed recall fixture"),
      tasks: { [scope.taskId]: { revision: scope.revision, plan: proposal.planDigest } },
    } } }), { mode: 0o600 });
    const prepareNext = (operationId: string) => call("proposal.prepare", { operationId, session: scope.session,
      item: proposal.item, stage: proposal.stage, route: { ...proposal.route, consumer: "local-coding" } },
      scope.taskId, scope.revision);
    const operation = randomUUID();
    const assignment = prepareNext(operation);
    const evidence = () => api.desktopRecallEvidence(enrolled.generation, registry, projectId, project, scope, operation);
    assert.equal(evidence(), null);
    assert.equal(assignment.lesson, undefined);
    const poll = (input: typeof assignment, id: string, receiving = scope) =>
      call("proposal.start", { session: receiving.session, assignment: input }, receiving.taskId, receiving.revision, id);
    const settled = async (input: typeof assignment, id: string, receiving = scope) => {
      const until = Date.now() + 50000;
      let observed = poll(input, id, receiving);
      while (observed.state !== "settled") {
        assert.ok(Date.now() < until, "The enrolled recall fixture timed out");
        await delay(200);
        observed = poll(input, id, receiving);
      }
      return observed;
    };
    const readPacket = (id: string) => {
      const requestPath = join(enrolled.repository.storeDirectory, "local-proposal-runs",
        digest({ kind: "local-repair", id }).slice(7), "request.json");
      return JSON.parse(JSON.parse(readFileSync(requestPath, "utf8")).stdin);
    };
    const observed = await settled(assignment, operation);
    assert.equal(observed.receipt.state, "succeeded");
    assert.equal(JSON.parse(readPacket(operation).advice).diagnostic, diagnostic);
    assert.equal(evidence()?.pass.check, qualified.eventId);
    const openTrail = api.desktopTaskLesson(enrolled.generation, registry, projectId, project, {
      action: "read-recall-evidence", scope, operation,
    });
    assert.equal(openTrail.recall?.find(row => row.operation === operation)?.delivered, true);
    assert.ok("recallEvidence" in openTrail && openTrail.recallEvidence?.history?.fail.check === failure.eventId);
    const recordDisproof = () => api.desktopTaskLesson(enrolled.generation, registry, projectId, project, {
      action: "disprove-recall", scope, operation, command: randomUUID(),
    });
    const applyAndCheck = async (id: string, proposalDigest: string) => {
      const applied = api.applyDesktopLocalProposal(enrolled.generation, registry, projectId, project, {
        ...scope, proposalOperation: id, proposalDigest,
      });
      assert.equal(applied.state, "applied");
      const check = await checked(next);
      return check.observed.result.status;
    };
    const pilotCheck = await applyAndCheck(operation, observed.receipt.proposalDigest);
    assert.equal(pilotCheck, "passed");
    recordDisproof();
    writeFileSync(path, broken);
    writeFileSync(policyPath, JSON.stringify({ version: 1, projects: {} }), { mode: 0o600 });
    assert.equal(evidence(), null);
    assert.deepEqual(poll(assignment, operation), observed, "Disablement preserves the historical receipt");
    const successor = randomUUID();
    const replacement = prepareNext(successor);
    assert.equal(replacement.lesson, undefined);
    const ordinary = await settled(replacement, successor);
    assert.equal(ordinary.receipt.state, "succeeded");
    assert.equal(readPacket(successor).advice, undefined);
    assert.notEqual(ordinary.receipt.packetDigest, observed.receipt.packetDigest);
    const ordinaryCheck = await applyAndCheck(successor, ordinary.receipt.proposalDigest);
    assert.equal(ordinaryCheck, "passed");
    t.diagnostic(JSON.stringify({ fixture: "inclusive-clamp", confirmedFirstChecks: { adjacent: pilotCheck, ordinary: ordinaryCheck } }));
    const ledger = new DatabaseSync(applyLedger, { readOnly: true });
    try {
      const inspect = (kind: string, operation: string) => JSON.parse(String(
        ledger.prepare("SELECT detail FROM ledger WHERE event_id=?")
          .get(digest(kind === "local-proposal-recall" ? { kind, operation } : { kind, operationId: operation }))?.detail));
      assert.equal(inspect("local-proposal-recall-delivered", operation).packet, observed.receipt.packetDigest);
      assert.equal(inspect("local-proposal-recall", successor).mode, "shadow");
    } finally { ledger.close(); }
    const recurring = api.desktopGroundkeeperRecurring(enrolled.generation, registry, projectId, project);
    assert.equal(recurring.areas.find(row => row.area === "batch/B1.I")?.assigned, 2);
    assert.equal(recurring.telemetry.delivered, 1);
    assert.equal(recurring.telemetry.disproved, 1);
    assert.ok(recurring.telemetry.timed >= 3);
    const offlineGraph = api.openDesktopKnowledge(enrolled.generation, registry, {
      executable: join(root, "unavailable-mnemos"), digest: digest("offline fixture"), installation: join(root, "graph"),
    });
    try {
      const audit = await offlineGraph.auditProject(projectId, project, AbortSignal.timeout(5000));
      assert.equal(audit.state, "unavailable");
      assert.ok("recurring" in audit && audit.recurring && "areas" in audit.recurring);
      const area = audit.recurring.areas.find(row => row.area === "batch/B1.I");
      assert.equal(area?.assigned, 2);
      assert.equal(area?.unknown, 0);
    } finally { await offlineGraph.close(); }
    writeFileSync(path, broken);
    const late = call("task.start", { outcome: "Clamp a separate numeric setting", scope: ["."],
      acceptance: ["Cap the extremes and preserve valid values"], constraints: [] });
    call("task.plan.approve", { plan, session: late.session }, late.task.taskId, late.task.version);
    const lateScope = { taskId: late.task.taskId, session: late.session, revision: late.task.version + 1 };
    writeFileSync(policyPath, JSON.stringify({ version: 1, projects: { [projectId]: {
      expiresAt: Date.now() + 120000, qualification: digest("isolated revoked grant fixture"),
      tasks: { [lateScope.taskId]: { revision: lateScope.revision, plan: proposal.planDigest } },
    } } }), { mode: 0o600 });
    const canceledAdvice = randomUUID();
    const pending = call("proposal.prepare", { operationId: canceledAdvice, session: lateScope.session,
      item: proposal.item, stage: proposal.stage, route: { ...proposal.route, consumer: "local-coding" } },
      lateScope.taskId, lateScope.revision);
    const planned = api.desktopTaskLesson(enrolled.generation, registry, projectId, project,
      { action: "read", scope: lateScope }).recall.find(row => row.operation === canceledAdvice);
    assert.equal(planned?.mode, "pilot");
    writeFileSync(policyPath, JSON.stringify({ version: 1, projects: {} }), { mode: 0o600 });
    const noGrant = await settled(pending, canceledAdvice, lateScope);
    assert.equal(noGrant.receipt.state, "succeeded");
    assert.equal(readPacket(canceledAdvice).advice, undefined,
      "The ordinary worker still runs when permission disappears after preparation");
    return;
  }
  const lesson = api.proposeDesktopLesson(enrolled.generation, registry, enrolled.projectId, project, lessonInput);
  const activation = { id: lesson.id, sequence: 0, command: randomUUID(), contentDigest: lesson.contentDigest, state: "active" as const };
  const decide = (request: Parameters<typeof api.setDesktopLessonDisposition>[4]) =>
    api.setDesktopLessonDisposition(enrolled.generation, registry, enrolled.projectId, project, request);
  const acknowledge = (sequence: number) => api.acknowledgeDesktopLessonRevision(enrolled.generation, registry,
    enrolled.projectId, project, { id: lesson.id, sequence, contentDigest: lesson.contentDigest });
  assert.throws(() => acknowledge(1), /desktop-lesson-activation-unavailable/);
  assert.equal(decide(activation).sequence, 1);
  assert.deepEqual(decide(activation), decide(activation));
  assert.deepEqual(acknowledge(1), acknowledge(1));
  const native = process.env.GOVERNANCE_TEST_MNEMOS_OWNER, installation = process.env.GOVERNANCE_TEST_MNEMOS_DISPOSABLE_INSTALLATION;
  const nativeDigest = process.env.GOVERNANCE_TEST_MNEMOS_OWNER_DIGEST;
  if (native && installation && nativeDigest) {
    const graph = api.openDesktopKnowledge(enrolled.generation, registry, { executable: realpathSync(native), digest: nativeDigest, installation });
    const signal = AbortSignal.timeout(150000);
    try {
      const position = await graph.syncProject(enrolled.projectId, project, signal);
      assert.equal(position.state, "ready");
      assert.equal(position.position, 25);
      const match = (observedKeys: string[], minimumPosition: number) => graph.retrieve(enrolled.projectId, project, {
        kind: "lessons", task: task.taskId, attempt: "future", stage: "batch", observedKeys,
        capabilities: ["direct-proposal"], consumer: "local-coding", freshness: { minimumPosition },
        maximumItems: 10, maximumVisits: 4, maximumBytes: 20000, deadlineAt: Date.now() + 8000,
      }, signal);
      const similar = await match(lesson.triggers[0]!, position.position);
      assert.equal(similar.state, "ready");
      assert.deepEqual(similar.matches?.map(result => result.lesson.id), [lesson.id]);
      assert.doesNotMatch(JSON.stringify(similar), /wrong order|applying the lower bound|clamp.mjs/);
      const unmatched = await match([lesson.triggers[0]![0]!], position.position);
      assert.equal(unmatched.state, "ready");
      assert.deepEqual(unmatched.matches, []);
      const trail = await graph.retrieve(enrolled.projectId, project, {
        kind: "lineage", start: { kind: "CheckRun", id: failure.proof.run_id, revision: failure.proof.result_digest },
        direction: "incoming", relations: ["derivedFrom"], maximumDepth: 1,
        freshness: { minimumPosition: position.position }, maximumItems: 6, maximumVisits: 16,
        maximumBytes: 4096, deadlineAt: Date.now() + 4000,
      }, signal);
      assert.equal(trail.state, "ready");
      assert.ok("edges" in trail && trail.edges.some(edge => edge.relation === "derivedFrom" &&
        edge.from.kind === "Lesson" && edge.from.id === lesson.id && edge.to.id === failure.proof.run_id));
      t.diagnostic("Native graph resolved the approved lesson from its original failed check");

      writeFileSync(path, broken);
      const recipient = call("task.start", { outcome: "Keep a numeric setting inside its supported range",
        scope: ["."], acceptance: ["Leave already valid values untouched and cap the extremes"], constraints: [] });
      call("task.plan.approve", { plan, session: recipient.session }, recipient.task.taskId, recipient.task.version);
      const recipientFailure = await checked(recipient);
      assert.equal(recipientFailure.observed.result.status, "failed");
      const recipientEvidence = call("check.recordDefect", {
        session: recipient.session, run_id: recipientFailure.run.run_id, verificationItem: recipientFailure.verificationItem,
        candidate: recipientFailure.candidate,
      }, recipient.task.taskId, recipient.task.version + 1);
      const followup = { ...proposal, taskId: recipient.task.taskId, session: recipient.session, revision: recipient.task.version + 1,
        operationId: randomUUID(), deadline: Date.now() + 60000, diagnostic: "A value escaped the inclusive bounds.",
        route: { ...proposal.route, consumer: "local-coding" },
        lesson: { id: lesson.id, contentDigest: lesson.contentDigest, failedCheck: recipientEvidence.eventId },
      };
      await assert.rejects(drive({ ...followup, route: { ...followup.route, consumer: "comparison" } }), /desktop-lesson-not-eligible/);
      const lookup = { session: recipient.session, item: followup.item, stage: followup.stage };
      const context = call("proposal.context", lookup, followup.taskId, followup.revision);
      assert.deepEqual(context.observedKeys, lesson.triggers[0]);
      assert.equal(context.failedCheck, recipientEvidence.eventId);
      const matched = await graph.retrieve(enrolled.projectId, project, {
        kind: "lessons", task: followup.taskId, attempt: followup.operationId, stage: followup.stage, observedKeys: context.observedKeys,
        capabilities: ["direct-proposal"], consumer: "local-coding", freshness: { minimumPosition: position.position },
        maximumItems: 6, maximumVisits: 16, maximumBytes: 4096, deadlineAt: Date.now() + 4000,
      }, signal);
      assert.equal(matched.state, "ready");
      assert.equal(matched.matches?.length, 1);
      const { id, revision } = matched.matches![0]!.lesson;
      const lessonHint = { id, revision, failedCheck: context.failedCheck };
      const assignment = call("proposal.prepare", { ...lookup, lessonHint, operationId: followup.operationId, route: followup.route },
        followup.taskId, followup.revision);
      const receive = () => call("proposal.start", { session: recipient.session, assignment },
        followup.taskId, followup.revision, followup.operationId);
      let receiving = receive();
      while (receiving.state !== "settled") {
        assert.ok(Date.now() < followup.deadline);
        await delay(200);
        receiving = receive();
      }
      assert.equal(receiving.receipt?.state, "succeeded");
      const requestRecord = join(enrolled.repository.storeDirectory, "local-proposal-runs",
        digest({ kind: "local-repair", id: followup.operationId }).slice(7), "request.json");
      const delivered = JSON.parse(JSON.parse(readFileSync(requestRecord, "utf8")).stdin);
      assert.equal(JSON.parse(delivered.advice).action, lessonInput.action);
      const consumerStore = new (await import("../../harness/src/store/store.ts")).Store(
        join(enrolled.repository.storeDirectory, "harness.db"), { readOnly: true });
      try {
        const facts = consumerStore.latestEvents(recipient.task.taskId, ["lesson-advice-authorized", "lesson-delivered"], 4);
        assert.deepEqual(facts.map(event => event.kind), ["lesson-delivered", "lesson-advice-authorized"]);
        assert.equal((facts[0]!.detail as { lesson: string }).lesson, lesson.id);
        assert.equal((facts[1]!.detail as { packet: string }).packet, receiving.receipt?.packetDigest);
      } finally { consumerStore.close(); }

      const withdrawn = decide({ ...activation, sequence: 1, command: randomUUID(), state: "withdrawn" });
      assert.equal(withdrawn.sequence, 2);
      assert.deepEqual(call("proposal.prepare", { ...lookup, operationId: followup.operationId, route: followup.route },
        followup.taskId, followup.revision), assignment, "An unavailable lookup still recovers the committed preparation");
      const noAdvice = call("proposal.prepare", { ...lookup, lessonHint, operationId: randomUUID(), route: followup.route },
        followup.taskId, followup.revision);
      assert.equal(noAdvice.lesson, undefined, "A stale optional hint is dropped before a new dispatch");
      assert.deepEqual(receive(), receiving, "Historical native receipt remains readable after withdrawal");
      await assert.rejects(drive({ ...followup, operationId: randomUUID() }), /desktop-lesson-not-eligible/);
      assert.equal(readFileSync(path, "utf8"), broken, "The receiving proposal has no write authority");
      assert.deepEqual(acknowledge(1), acknowledge(1), "Historical acknowledgement does not reactivate");
      const afterWithdrawal = await graph.syncProject(enrolled.projectId, project, signal);
      assert.equal(afterWithdrawal.state, "ready");
      assert.equal(afterWithdrawal.position, 36);
      const audit = await graph.auditProject(enrolled.projectId, project, signal);
      assert.equal(audit.state, "ready");
      assert.equal(audit.openFindings, 0);
      const retired = await match(lesson.triggers[0]!, afterWithdrawal.position);
      assert.equal(retired.state, "ready");
      assert.deepEqual(retired.matches, []);
      const received = { taskId: recipient.task.taskId, revision: followup.revision, session: recipient.session,
        proposalOperation: followup.operationId, proposalDigest: receiving.receipt.proposalDigest! };
      const firstCutoff = Date.now() + 1;
      const window = { lesson: lesson.id, revision: lesson.revision, start: 0, end: firstCutoff, cutoff: firstCutoff };
      const usageReport = (input = window) => graph.lessonUsage(enrolled.projectId, project, input);
      const deliveredOnly = await usageReport();
      assert.equal(deliveredOnly.delivered, 1);
      assert.equal(deliveredOnly.lastUse, null);
      assert.equal(deliveredOnly.outcomes.missing, 1);
      assert.equal(deliveredOnly.partial, false);
      assert.equal(apply(received).state, "applied");
      const checkedAdvice = await checked(recipient);
      assert.equal(checkedAdvice.observed.result.status, "passed");
      call("check.qualify", { session: recipient.session, run_id: checkedAdvice.run.run_id,
        verificationItem: checkedAdvice.verificationItem, candidate: checkedAdvice.candidate }, recipient.task.taskId, followup.revision);
      const secondCutoff = Date.now() + 1;
      const measured = await usageReport({ ...window, end: secondCutoff, cutoff: secondCutoff });
      assert.equal(measured.delivered, 1);
      assert.equal(measured.outcomes.pass, 1);
      assert.equal(measured.outcomes.missing, 0);
      assert.equal(measured.observedUse, Number(witnessMode), "Only the explicitly bound check proves the distinctive step");
      assert.equal(measured.lastUse === null, !witnessMode);
      assert.deepEqual(await graph.lessonUsage(enrolled.projectId, project, { ...window, position: deliveredOnly.position }), deliveredOnly);
      const pinnedBeforeCheck = await graph.lessonUsage(enrolled.projectId, project,
        { ...window, end: secondCutoff, cutoff: secondCutoff, position: deliveredOnly.position });
      assert.equal(pinnedBeforeCheck.outcomes.pass, 0);
      assert.equal(pinnedBeforeCheck.outcomes.missing, 1);
      writeFileSync(forcedFailure, "Simulate a contradictory check outcome for this delivered lesson");
      const failedAdvice = await checked(recipient);
      call("check.recordDefect", { session: recipient.session, run_id: failedAdvice.run.run_id,
        verificationItem: failedAdvice.verificationItem, candidate: failedAdvice.candidate }, recipient.task.taskId, followup.revision);
      rmSync(forcedFailure);
      const throughFailure = Date.now() + 1;
      const bothOutcomes = await usageReport({ ...window, end: throughFailure, cutoff: throughFailure });
      assert.equal(bothOutcomes.outcomes.pass, 1);
      assert.equal(bothOutcomes.outcomes.fail, 1);
      assert.equal(bothOutcomes.observedUse, Number(witnessMode));
      await assert.rejects(usageReport({ ...window, revision: "foreign" }), /desktop-lesson-unavailable/);
      const ranked = [];
      let reviewPage = await graph.lessonReviewPage(enrolled.projectId, project, { ...window, end: throughFailure, cutoff: throughFailure });
      for (let page = 0; ; page++) {
        assert.ok(page < 16, "The review must reach the end of the pinned owner assertions");
        assert.equal(reviewPage.partial, false);
        ranked.push(...reviewPage.rows);
        if (reviewPage.nextAfter === null) break;
        reviewPage = await graph.lessonReviewPage(enrolled.projectId, project,
          { ...window, end: throughFailure, cutoff: throughFailure, after: reviewPage.nextAfter,
            sourcePosition: reviewPage.sourcePosition, ledgerPosition: reviewPage.ledgerPosition });
      }
      assert.equal(ranked.length, witnessMode ? 0 : 1);
      if (!witnessMode) {
        assert.equal(ranked[0]!.delivered, 1);
        assert.equal(ranked[0]!.deliveryGap, 1);
        assert.equal(ranked[0]!.observedUse, 0);
        assert.equal(ranked[0]!.disposition, "withdrawn");
        assert.deepEqual(ranked[0]!.outcomes, bothOutcomes.outcomes);
      }

      writeFileSync(path, broken);
      const interrupted = call("task.start", { outcome: "Clamp settings to the published range", scope: ["."],
        acceptance: ["Keep inputs within inclusive bounds"], constraints: [] });
      call("task.plan.approve", { plan, session: interrupted.session }, interrupted.task.taskId, interrupted.task.version);
      const cold = { ...proposal, taskId: interrupted.task.taskId, session: interrupted.session, revision: interrupted.task.version + 1,
        operationId: randomUUID(), deadline: Date.now() + 60000 };
      let cutStatus = await drive(cold);
      while (cutStatus.state !== "settled") {
        assert.ok(Date.now() < cold.deadline);
        await delay(200);
        cutStatus = await drive(cold);
      }
      assert.equal(cutStatus.receipt?.state, "succeeded");
      const cutRequest = { taskId: cold.taskId, revision: cold.revision, session: cold.session,
        proposalDigest: cutStatus.receipt!.proposalDigest!, proposalOperation: cold.operationId };
      await interruptProposalApply("intent-committed", root, entry, path,
        [enrolled.generation, registry, enrolled.projectId, project, cutRequest], () => {
          assert.equal(readFileSync(path, "utf8"), broken);
          assert.equal(apply(cutRequest).state, "pending", "A live owner still controls the original write intent");
        });
      const recovered = apply(cutRequest);
      assert.equal(recovered.state, "not-applied");
      assert.deepEqual(apply(cutRequest), recovered);
      assert.equal(readFileSync(path, "utf8"), broken);
    } finally { await graph.close(); }
  }
  writeFileSync(path, "export function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }");
  assert.deepEqual(call("check.recordDefect", failureInput, task.taskId, task.version + 1, failureRequest), failure);
  assert.equal(invoke("check.recordDefect", failureInput, task.taskId, task.version + 1).error.code, "desktop-check-proof-unqualified");
  assert.equal(existsSync(join(primary, "check-write-probe")), false);
  assert.equal(existsSync(join(primary, ".git/check-write-probe")), false);
  writeFileSync(path, "export function clamp(value, min, max) { return min; }");
  const second = await checked();
  const secondFailure = call("check.recordDefect", { session, run_id: second.run.run_id,
    verificationItem: second.verificationItem, candidate: second.candidate }, task.taskId, proposal.revision);
  assert.notEqual(secondFailure.proof.subject_digest, failure.proof.subject_digest);
  const advice = call("task.show", { session }, task.taskId).trace.stages[0].repairAdvice;
  assert.deepEqual(advice.map((row: { recommendation: string }) => row.recommendation), ["first-defect", "repeated-defect"]);
  assert.equal(status().used, 1, "A qualified routing recommendation makes no additional model call");

  // Simulate a nondeterministic check independently of candidate bytes and the declared recipe.
  writeFileSync(path, verifiedSource);
  const stageParams = { session, stage: "batch" }, originalVerification = randomUUID();
  const verifiedStage = call("check.verifyStage", stageParams, task.taskId, proposal.revision, originalVerification);
  writeFileSync(forcedFailure, "The same check now reports a different answer");
  const flaky = await checked();
  const contradicted = call("check.recordDefect", { session, run_id: flaky.run.run_id,
    verificationItem: flaky.verificationItem, candidate: flaky.candidate }, task.taskId, proposal.revision);
  assert.equal(contradicted.proof.subject_digest, verifiedStage.candidate);
  assert.deepEqual(call("check.verifyStage", stageParams, task.taskId, proposal.revision, originalVerification), verifiedStage);
  assert.equal(invoke("check.verifyStage", stageParams, task.taskId, proposal.revision).error?.code, "desktop-stage-evidence-contradictory");
  assert.equal(invoke("check.verifyStage", { ...stageParams, evidence: [qualified.eventId], candidate: verified.candidate },
    task.taskId, proposal.revision).error?.code, "desktop-stage-evidence-contradictory");
  assert.equal(applyControl("stop", 2).result?.state, "stopped");
  assert.equal(applyControl("resume", 3).error?.code, "controller-stopped");
  assert.equal(status().used, 1);
});
