import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Store } from "../../harness/src/store/store.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { proposeAction, authorizeAction } from "../../harness/src/ops/actions.ts";
import { defaultPolicy } from "../../harness/src/ops/authority.ts";
import { ResourceRegistry } from "../src/resources.ts";
import { continueDispatch } from "../src/controller-execution.ts";
import { assertWorkflowDispatchClaims, workflowDispatchWorker } from "../src/workflow-dispatch-adapter.ts";
import { WorkflowStore } from "../src/workflow-store.ts";
import { parseRecipe, recipeDigest, type Recipe, type RunBinding } from "../src/workflow-types.ts";
import { digest, fileDigest } from "../src/core.ts";
import { workspaceClaim } from "../src/workspace-claims.ts";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { assertDesktopStorageSettled } from "../src/desktop-storage-upgrade.ts";
import { path as planPath, replaceDeclaration, template } from "./fixtures/plan-progress.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";
import { readSimulatorTestObservation } from "../src/simulator-test-evidence.ts";
import { mobileRestorationProduct as productName, mobileRestorationSources, mobileRestorationTest as testId,
  mobileRestorationWorkflow as operatorWorkflow, writeMobileRestorationWorkflow } from "./fixtures/mobile-restoration-workflow.ts";

const runtime = process.env.GOVERNANCE_TEST_IOS_SIMULATOR_RUNTIME;
const phone = process.env.GOVERNANCE_TEST_IOS_SIMULATOR_TYPE ?? "com.apple.CoreSimulator.SimDeviceType.iPhone-17";

const generator = process.env.GOVERNANCE_TEST_IOS_UI_GENERATOR;
const archive = process.env.GOVERNANCE_TEST_APPLICATION_ARCHIVE;

type SimulatorRuntime = { identifier: string; version: string; buildversion: string };
const appSource = "App/RestoreApp.swift";
const sha = (value: string | Buffer) => `sha256:${createHash("sha256").update(value).digest("hex")}`;

function targetPlan(primary: string, target: SimulatorRuntime, product: boolean) {
  const packs = join(primary, "config/validation/packs");
  mkdirSync(packs, { recursive: true });
  for (const [id, stage, assertion] of [
    ["fixture-format", "batch", 'source.includes("var body: some View") && source.includes("Text(restoreLabel)")'],
    ["restore-storage", "feature-review", 'source.includes(\'@AppStorage("gov-pending")\') && source.includes(\'@AppStorage("gov-applied")\')'],
  ]) {
    const script = `
import { readFileSync } from "node:fs";
const packet = JSON.parse(readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET));
const row = packet.records.find(entry => entry.path === ${JSON.stringify(appSource)});
const source = readFileSync(row.after_path, "utf8");
const passed = ${assertion};
console.log(JSON.stringify({
  status: passed ? "passed" : "failed",
  findings: passed ? [] : [{ rule_id: "restore.contract", severity: "blocking", message: "Restore contract changed" }],
  evidence: { subject_digest: packet.subject_digest, evaluated_paths: [row.path] },
  input_manifest: { version: 1, status: "complete", files: [{ path: row.path, sha256: row.after_sha256 }] }
}));
`;
    writeFileSync(join(packs, `${id}.yaml`), JSON.stringify({ id, enforcement: "blocking", stages: [stage],
      path_globs: [appSource], change_packet_contract: 1,
      commands: [{ run: [realpathSync(process.execPath), "--input-type=module", "-e", script] }] }));
  }
  return replaceDeclaration(template(), declaration => {
    const batch = declaration.batches[0]!;
    batch.release_targets = [{ id: "ios-restore", kind: "ios-simulator-xctest", item: "B1.I",
      workflow: "simulator-lifecycle", stage: "restore", test: testId,
      os_version: target.version, os_build: target.buildversion }];
    if (product) batch.release_artifacts = [{ id: "ios-app", kind: "build-file", item: "B1.I",
      workflow: "simulator-lifecycle", stage: "package", name: productName }];
    batch.items.push({ id: "B1.R", kind: "verification", requires: ["B1.I"], check: { stage: "feature-review", packs: ["restore-storage"] } });
  }) + "\n<!-- governance:item B1.R -->\n- [ ] Review the restore storage contract.\n" +
    "<!-- governance:evidence B1.R -->[]<!-- /governance:evidence -->\n";
}

async function setupInstalledSimulator(root: string, primary: string, archive: string, target?: SimulatorRuntime, product = false) {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const staged = stageRuntimeArchive(archive, { schema_version: 2, configuration_schema: 1,
    package: manifest.name, version: manifest.version, node: manifest.engines.node, source_commit: "a".repeat(40),
    artifact: { url: "https://example.invalid/desktop-simulator.tgz", integrity: `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}` },
  }, join(root, "installed"));
  const entry = join(staged.directory, "desktop-consumer.mjs");
  writeFileSync(entry, 'export * from "@organta/project-governance/desktop/v1";\n');
  const api = await import(pathToFileURL(entry).href) as typeof import("../src/desktop-api-v1.ts");
  const application = join(root, "application"), registry = join(application, "runtime.db"), projectId = randomUUID();
  const managed = join(root, "managed"), workspace = join(managed, "checkout");
  mkdirSync(application, { mode: 0o700 });
  mkdirSync(managed, { mode: 0o700 });
  const path = join(primary, planPath);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, target ? targetPlan(primary, target, product) : template());
  const env = { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const gitAt = (directory: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", directory,
    "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { env, encoding: "utf8", timeout: 10000 }).trim();
  const git = (...args: string[]) => gitAt(primary, ...args);
  git("init", "-qb", "main"); git("add", "--", "."); git("commit", "-qm", "Fixture baseline");
  const configuration = readFileSync(join(primary, ".git/config"));
  const profile = '(version 1)(deny default)(allow process* file-read* sysctl-read mach-lookup)' +
    '(allow file-write-data (literal "/dev/null"))(allow file-write* (subpath (param "checkEvidence")))';
  api.prepareDesktopApplicationProject(staged.directory, registry, projectId, primary);
  await api.createDesktopApplicationWorktree(staged.directory, registry, projectId, primary, workspace, randomUUID(),
    git("rev-parse", "HEAD"), sha(profile), profile);
  const enrolled = api.prepareDesktopApplicationProject(staged.directory, registry, projectId, workspace);
  const call = (operation: string, params: Record<string, unknown>, taskId?: string, expectedRevision?: number) => {
    const request = { protocol: 1, requestId: randomUUID(), projectId, worktreeId: enrolled.worktreeId, operation, params,
      ...(taskId === undefined ? {} : { taskId }), ...(expectedRevision === undefined ? {} : { expectedRevision }) };
    const result = execFileSync(enrolled.executable, [enrolled.entry, enrolled.generation, workspace, projectId, registry, "--application-project", sha(profile)],
      { env: { ...env, PROJECT_GOVERNANCE_CHECK_SANDBOX: profile }, input: JSON.stringify(request) + "\n", encoding: "utf8", timeout: 10000 });
    const response = JSON.parse(result.trim().split("\n").at(-1)!);
    assert.equal(response.status, "succeeded", JSON.stringify(response));
    return response.result;
  };
  const { task: started, session } = call("task.start", { outcome: "Restore queued edits on the approved target",
    scope: ["."], acceptance: ["The same edits survive a cold restore in arrival order"], constraints: [] });
  const { plan } = call("task.plan.inspect", { path: planPath, batch: "B1" });
  const { task } = call("task.plan.approve", { session, plan }, started.taskId, started.version);
  const assignment = { item: "B1.I", stage: "batch" }, planDigest = plan.definition_digest;
  const verify = async () => {
    for (const verificationItem of ["B1.V", "B1.R"]) {
      const { candidate } = call("check.capture", { session, verificationItem }, task.taskId, task.version);
      const { run_id } = call("check.start", { session, verificationItem, candidate }, task.taskId, task.version);
      const deadline = Date.now() + 15000;
      let status;
      do {
        assert.ok(Date.now() < deadline, "Check did not settle");
        status = call("check.status", { session, run_id }, task.taskId);
        if (status.state !== "terminal") await delay(100);
      } while (status.state !== "terminal");
      assert.equal(status.status, "passed", JSON.stringify(status.result));
      call("check.qualify", { session, verificationItem, candidate, run_id }, task.taskId, task.version);
    }
  };
  const release: (command: Parameters<typeof api.desktopReleaseRehearsal>[4]) =>
    ReturnType<typeof api.desktopReleaseRehearsal> = command =>
      api.desktopReleaseRehearsal(enrolled.generation, registry, projectId, workspace, command, profile);
  const releaseWorkflow = (command: Parameters<typeof api.desktopReleaseWorkflow>[4]) =>
    api.desktopReleaseWorkflow(enrolled.generation, registry, projectId, workspace, command, profile);
  return { workspace, database: join(enrolled.repository.storeDirectory, "harness.db"),
    destination: join(enrolled.repository.storeDirectory, "release-rehearsals"), projectId, task, planDigest, session, release, releaseWorkflow, verify,
    stageCandidate(source: string) {
      writeFileSync(join(workspace, appSource), source);
      gitAt(workspace, "add", "--", appSource);
    },
    approve: (recipe: Recipe, expiresAt: string) => api.approveDesktopWorkflow(enrolled.generation, registry, projectId, workspace,
      { taskId: task.taskId, expectedRevision: task.version, session, enrollmentId: randomUUID(), expiresAt, planDigest, assignment, recipe }),
    async drive(run: RunBinding, deadline: number) {
      const request = { run, session, planDigest, ...assignment, deadline, dispatchLimit: target ? 2 : 1 };
      try { return await api.driveDesktopWorkflow(enrolled.generation, registry, projectId, workspace, request); }
      catch (error) {
        const failure = error as NodeJS.ErrnoException & { path?: string };
        if (failure?.code !== "ETIMEDOUT" || failure.path !== "/usr/bin/git") throw error;
      }
      // A flaky Git read does not grant a new operation. Observe the same request once more.
      return api.driveDesktopWorkflow(enrolled.generation, registry, projectId, workspace, request);
    },
    assertUntouched() { assert.equal(git("status", "--porcelain"), ""); assert.deepEqual(readFileSync(join(primary, ".git/config")), configuration); },
  };
}

for (const lane of ["ownership", "mobile-restore", "installed", "target", "release-artifact", "operator-workflow", "rejected-result"] as const) test(lane === "target" ? "pipeline/target-evidence" : `live/simulator-${lane}`, {
  skip: process.platform !== "darwin" || !runtime || (lane !== "ownership" && !generator) ||
    (["installed", "target", "release-artifact", "operator-workflow", "rejected-result"].includes(lane) && !archive),
  timeout: lane === "ownership" ? 180000 : 450000,
}, async t => {
  assert.ok(runtime);
  const ui = lane !== "ownership";
  const skippedTest = lane === "rejected-result";
  const operator = lane === "operator-workflow" || skippedTest, product = lane === "release-artifact" || operator;
  const target = lane === "target" || product, installed = lane === "installed" || target;
  const command = (argv: string[], timeout = 18000) => execFileSync("/usr/bin/xcrun", ["simctl", ...argv],
    { encoding: "utf8", timeout, maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim();
  const readRuntime = () => {
    const actual = (JSON.parse(command(["list", "runtimes", "--json"])).runtimes as SimulatorRuntime[])
      .filter(row => row.identifier === runtime);
    assert.equal(actual.length, 1, "The simulator runtime must have one native version and build");
    return actual[0]!;
  };
  const device = command(["create", "Governance disposable simulator proof", phone, runtime]);
  assert.match(device, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu);
  t.after(() => {
    try { command(["shutdown", device]); } catch { /* A normally finished workflow already shut it down. */ }
    command(["delete", device]);
  });
  const root = realpathSync(mkdtempSync(join(tmpdir(), "governance-simulator-proof-")));
  t.after(() => removeRuntimeFixture(root));
  const primary = installed ? join(root, "project") : root;
  const registry = join(root, "resources.db");
  mkdirSync(primary, { recursive: true, mode: 0o700 });
  const lifecycleScript = "target-lifecycle.mjs";
  const sourcePaths = ui ? [...mobileRestorationSources] : [lifecycleScript];
  if (ui) {
    cpSync(fileURLToPath(new URL("fixtures/mobile-restoration/", import.meta.url)), primary, { recursive: true });
    if (skippedTest) writeFileSync(join(primary, "UITests/RestoreQueueTests.swift"), `import XCTest
final class RestoreQueueTests: XCTestCase {
  func testRestoresQueuedEditsOnceAndInOrder() throws {
    throw XCTSkip("The required test did not run")
  }
}
`);
    execFileSync(realpathSync(generator!), ["generate", "--spec", "project.yml"], { cwd: primary, stdio: "pipe", timeout: 15000 });
  } else cpSync(fileURLToPath(new URL(`fixtures/mobile-restoration/${lifecycleScript}`, import.meta.url)), join(primary, lifecycleScript));
  if (operator) writeMobileRestorationWorkflow(primary, runtime, process.execPath);
  const nativeRuntime = target ? readRuntime() : undefined;
  const app = installed ? await setupInstalledSimulator(root, primary, archive!, nativeRuntime, product) : null;
  const workspaceRoot = app?.workspace ?? root, database = app?.database ?? join(root, "state.db");
  const workersDirectory = app ? join(dirname(database), "workflow-runs") : join(root, "workflows");
  if (app) {
    sourcePaths.push(planPath);
    const previousRegistry = process.env.PROJECT_GOVERNANCE_HOST_RESOURCES;
    process.env.PROJECT_GOVERNANCE_HOST_RESOURCES = registry;
    t.after(() => {
      if (previousRegistry === undefined) delete process.env.PROJECT_GOVERNANCE_HOST_RESOURCES;
      else process.env.PROJECT_GOVERNANCE_HOST_RESOURCES = previousRegistry;
    });
  }
  const source = target ? readFileSync(join(workspaceRoot, appSource), "utf8") : "";
  const candidate = source.replace('Text(pending.isEmpty ? "No queued edits" : "Queued: \\(pending)")', "Text(restoreLabel)") +
    '\nprivate extension RestoreQueue {\n    var restoreLabel: String { pending.isEmpty ? "No queued edits" : "Queued: \\(pending)" }\n}\n';
  const releaseRequest = app && { taskId: app.task.taskId, revision: app.task.version, session: app.session, operationId: randomUUID() };
  if (target && app && releaseRequest) {
    app.stageCandidate(candidate);
    await app.verify();
    await assert.rejects(app.release({ action: "preview", request: releaseRequest }), /desktop-release-target-evidence-required/);
  }
  const inputs = sourcePaths.map(path => ({ path, digest: fileDigest(join(workspaceRoot, path)) }));
  const store = new Store(database), workflows = new WorkflowStore(database), resources = new ResourceRegistry(registry);
  t.after(() => { store.close(); workflows.close(); resources.close(); });
  const planDigest = app?.planDigest ?? digest("simulator qualification plan");
  const plan = { version: 1, path: "docs/exec-plans/active/simulator.md", batch: "Simulator", definition_digest: planDigest };
  const task = app?.task ?? store.createTask("Boot and observe the one named simulator, then release it", [
    { kind: "scope", provenance: "operator", body: workspaceRoot },
    { kind: "plan-reference", provenance: "operator", body: JSON.stringify(plan) },
  ]);
  const policy = defaultPolicy(), authorityRequest = { operation: "check" as const, scope: [workspaceRoot], targets: [], destination: null, policyRevision: policy.revision };
  const deviceClaim = `ios-simulator:${device}`, workspace = workspaceClaim([workspaceRoot], "writer", "simulator-fixture");
  assert.throws(() => assertWorkflowDispatchClaims([deviceClaim, workspace]), /must-have-one-owner/);
  assert.throws(() => assertWorkflowDispatchClaims([deviceClaim, "tcp:127.0.0.1:70000"]), /must-have-one-owner/);
  const bundle = join(root, "mobile-restoration.xcresult");
  const developerDirectory = target ? execFileSync("/usr/bin/xcode-select", ["-p"], { encoding: "utf8", timeout: 5000 }).trim() : undefined;
  const recipe = parseRecipe({ version: 1, id: "simulator-lifecycle", workspace: workspaceRoot, inputs, resources: [deviceClaim],
    ...(target ? { simulatorTestStage: "restore" } : {}),
    ...(product ? { releaseArtifact: { stage: "package", name: productName } } : {}),
    operations: {
      boot: { argv: ["/usr/bin/xcrun", "simctl", "boot", device], cwd: workspaceRoot, effect: "local" },
      wait: { argv: target ? [process.execPath, lifecycleScript, "ready", device, runtime] :
        ["/usr/bin/xcrun", "simctl", "bootstatus", device], cwd: workspaceRoot, effect: "read" },
      inspect: { argv: [process.execPath, lifecycleScript, "inspect", device, runtime], cwd: workspaceRoot, effect: "read" },
      ...(ui ? { restore: { argv: ["/usr/bin/xcodebuild", "test", "-project", join(workspaceRoot, "GovernanceMobileRestore.xcodeproj"),
        "-scheme", "GovernanceMobileRestore", "-destination", `platform=iOS Simulator,id=${device}`,
        "-parallel-testing-enabled", "NO", ...(target ? [] : ["-derivedDataPath", join(root, "derived"), "-resultBundlePath", bundle])],
        cwd: workspaceRoot, effect: "local", ...(developerDirectory ? { env: { DEVELOPER_DIR: developerDirectory } } : {}) } } : {}),
      ...(product ? { package: { argv: [process.execPath, lifecycleScript, "package"], cwd: workspaceRoot, effect: "local" } } : {}),
      shutdown: { argv: [process.execPath, lifecycleScript, "shutdown", device, runtime], cwd: workspaceRoot, effect: "local" },
    },
    stages: [
      { id: "boot", operation: "boot", deadlineMs: 20000 },
      { id: "wait", operation: "wait", dependsOn: ["boot"], deadlineMs: 80000 },
      { id: "inspect", operation: "inspect", dependsOn: ["wait"], deadlineMs: 10000 },
      ...(ui ? [{ id: "restore", operation: "restore", dependsOn: ["inspect"], deadlineMs: 300000 }] : []),
      ...(product ? [{ id: "package", operation: "package", dependsOn: ["restore"], deadlineMs: 15000 }] : []),
      { id: "shutdown", operation: "shutdown", cleanup: true, deadlineMs: 28000 },
    ], deadlineMs: ui ? 380000 : 130000, policyRevision: policy.revision, claims: ["Named simulator is observed booted and released after shutdown"] });
  const deadline = Date.now() + (ui ? 410000 : 150000);
  const controller = new DispatchController(store);
  const authorize = async () => {
    const action = authorizeAction(store, proposeAction(store, task.taskId, authorityRequest), authorityRequest, policy, workspaceRoot);
    const grant = app && await app.approve(recipe, new Date(deadline + 60000).toISOString());
    return { taskId: task.taskId, taskVersion: task.version, actionId: action.actionId,
      authorityRef: grant ? `workspace-workflow:${grant.id}` : "host:simulator", recipe, recipeDigest: recipeDigest(recipe), operationId: randomUUID() };
  };
  if (target && app && releaseRequest && !operator) {
    const interrupted = await authorize();
    const cancellationDeadline = Date.now() + 90000;
    let cancelled = false;
    do {
      assert.ok(Date.now() < cancellationDeadline, "Interrupted simulator run did not settle");
      await app.drive(interrupted, deadline);
      const original = workflows.readByOperation(interrupted.operationId);
      if (original?.state === "unknown")
        assert.fail(JSON.stringify(workflows.stages(original.id).map(stage => [stage.id, stage.state, stage.result?.detail])));
      if (!cancelled && original && workflows.stages(original.id).some(row => row.id === "inspect" && row.state === "succeeded")) {
        workflows.cancel(original.id, interrupted.authorityRef);
        cancelled = true;
      }
      if (controller.settledOperation(task.taskId, interrupted.operationId)) break;
      await delay(150);
    } while (true);
    assert.ok(cancelled);
    assert.equal(workflows.readByOperation(interrupted.operationId)?.state, "cancelled");
    assert.equal(resources.inspect().filter(row => row.state === "held").length, 0);
    await assert.rejects(app.release({ action: "preview", request: releaseRequest }), /desktop-release-target-evidence-required/);
  }
  const binding = operator ? undefined : await authorize();
  const operationId = binding?.operationId ?? randomUUID();
  const step = operator ? await operatorStart() : app ? () => app.drive(binding!, deadline) : prepareSourceSimulator(binding!);
  async function operatorStart() {
    assert.ok(app);
    const scope = { taskId: task.taskId, revision: task.version, session: app.session };
    const request = { ...scope, operationId, item: "B1.I", workflow: operatorWorkflow, simulator: device };
    await assert.rejects(app.releaseWorkflow({ action: "preview", request: { ...request, simulator: randomUUID() } }),
      /desktop-release-workflow-simulator-unavailable/);
    const preview = await app.releaseWorkflow({ action: "preview", request });
    assert.ok(preview && "identity" in preview);
    assert.equal(preview.stages.find(row => row.id === "restore")?.argv.includes(`platform=iOS Simulator,id=${device}`), true);
    assert.equal(await app.releaseWorkflow({ action: "read", request: scope }), null);
    await app.releaseWorkflow({ action: "approve", request: { ...request, expected: preview.identity } });
    const reopened = await app.releaseWorkflow({ action: "read", request: scope });
    assert.equal(reopened?.operationId, operationId);
    await assert.rejects(app.releaseWorkflow({ action: "resume", request: { ...scope, operationId: randomUUID() } }),
      /desktop-release-workflow-operation-unavailable/);
    return () => app.releaseWorkflow({ action: "resume", request: { ...scope, operationId } });
  }
  function prepareSourceSimulator(binding: RunBinding) {
    workflows.authorizeWorkflow(binding);
    controller.initialize(task.taskId, 1, deadline);
    controller.prepare({ id: binding.operationId, taskId: task.taskId, taskVersion: task.version, planDigest,
      packetDigest: digest(binding), grant: binding.authorityRef, resource: workspace,
      routes: [{ id: "simulator", model: null, available: true, evidence: "operator-approved-fixture", access: "local",
        session: "simulator", contextLimit: 100, maximumCharge: 0, capabilities: ["execute"] }],
      order: { tooling: ["simulator"] }, assignment: { id: "Simulator.I", workClass: "tooling", authorizedRoutes: ["simulator"],
        permittedAccess: ["local"], requiredCapabilities: ["execute"], contextUnits: 0, chargeRemaining: 0,
        authorSessions: [], requiresExactModel: false } });
    const adapter = workflowDispatchWorker({ database, workersDirectory, resourceRegistry: registry, binding });
    return () => continueDispatch({ controller, resources, taskId: task.taskId, operationId: binding.operationId,
      assertGrant(intent) { assert.equal(intent.grant, binding.authorityRef); }, worker: () => adapter });
  }
  await step();
  const stopAt = Date.now() + (ui ? 425000 : 155000);
  let contention = false;
  while (controller.read(task.taskId)?.dispatch?.state !== "settled") {
    const current = workflows.readByOperation(operationId);
    if (current?.state === "unknown")
      assert.fail(JSON.stringify(workflows.stages(current.id).map(stage => [stage.id, stage.state, stage.result?.detail])));
    if (Date.now() >= stopAt) {
      const run = workflows.readByOperation(operationId);
      t.diagnostic(JSON.stringify({ workflow: run?.state, controller: controller.read(task.taskId)?.dispatch?.state,
        stages: run && workflows.stages(run.id).map(stage => [stage.id, stage.state, stage.result?.detail]) }));
      assert.fail("The exact simulator work remained unresolved");
    }
    if (!contention && resources.inspect().some(row => row.resource === deviceClaim && row.state === "held")) {
      assert.throws(() => resources.acquire([deviceClaim], "different-workflow", "contender"), /BUSY/);
      assert.throws(() => resources.acquire([deviceClaim.toLowerCase()], "different-workflow", "case-alias"), /BUSY/);
      contention = true;
    }
    await delay(250);
    await step();
  }
  assert.equal(contention, true);
  const run = workflows.readByOperation(operationId)!;
  const stages = workflows.stages(run.id);
  assert.equal(run.state, "succeeded", JSON.stringify(stages.map(stage => [stage.id, stage.state, stage.result?.detail])));
  const receipt = JSON.parse(readFileSync(join(workersDirectory, run.id, "resource-cleanup.json"), "utf8"));
  assert.equal(receipt.bindingDigest, digest(run.binding));
  assert.equal(receipt.observation.udid, device);
  assert.equal(receipt.observation.state, "Shutdown");
  assert.equal(resources.hasRelease(receipt.leases, digest(receipt)), true);
  const inspected = JSON.parse(readFileSync(join(workersDirectory, run.id, "commands", `${run.id}-2`, "request.json"), "utf8"));
  const output = JSON.parse(readFileSync(join(inspected.operation.env.PROJECT_GOVERNANCE_WORKFLOW_ARTIFACT_DIR, "simulator.json"), "utf8"));
  assert.deepEqual(output, { device, runtime, state: "Booted", scenario: "target-lifecycle" });
  if (skippedTest && app && releaseRequest) {
    const scope = { taskId: task.taskId, revision: task.version, session: app.session };
    const blocked = await app.releaseWorkflow({ action: "read", request: scope });
    assert.ok(blocked && "state" in blocked);
    assert.equal(blocked.state, "blocked");
    assert.equal(blocked.finished, true);
    assert.equal(blocked.reason, "simulator-result-test-unqualified");
    assert.ok(blocked.stages.some(row => row.id === "shutdown" && row.state === "succeeded"));
    assert.equal(store.latestEvents(task.taskId, ["release-target-evidence"], 1).length, 0);
    await assert.rejects(app.release({ action: "preview", request: releaseRequest }), /desktop-release-target-evidence-required/);
    assert.deepEqual(await step(), blocked);
    assert.equal(controller.read(task.taskId)?.used, 1);
    assert.equal(resources.inspect().filter(row => row.state === "held").length, 0);
    assertDesktopStorageSettled([{ source: database, projectId: app.projectId, name: "harness.db", schema: 7 }], false);
    app.assertUntouched();
    return;
  }
  if (ui) {
    const actual = nativeRuntime ?? readRuntime();
    const resultRoot = target ? join(workersDirectory, run.id, "commands", `${run.id}-3-artifacts`) : root;
    const resultBundle = target ? join(resultRoot, "result.xcresult") : bundle;
    const result = readSimulatorTestObservation(resultRoot, resultBundle, { device, osVersion: actual.version, osBuild: actual.buildversion, testId });
    t.diagnostic(JSON.stringify({ runtime, deviceType: phone, test: result.testId, attempts: result.attempts, evidenceDigest: result.evidenceDigest }));
    if (target && app && releaseRequest) {
      const previewCommand = { action: "preview", request: releaseRequest } as const;
      const preview = await app.release(previewCommand);
      assert.ok(preview && "candidateCommit" in preview && "evidenceDigest" in preview);
      const productPath = join(workersDirectory, run.id, "commands", `${run.id}-4-artifacts`, productName);
      if (product) {
        const archiveBytes = readFileSync(productPath);
        assert.deepEqual(preview.artifacts, [{ name: productName, digest: sha(archiveBytes), bytes: archiveBytes.length }]);
        const hiddenProduct = join(dirname(productPath), "hidden.zip");
        renameSync(productPath, hiddenProduct);
        try { await assert.rejects(app.release(previewCommand), /desktop-release-artifact-required/); }
        finally { renameSync(hiddenProduct, productPath); }
      }
      const hidden = join(resultRoot, "hidden.xcresult");
      renameSync(resultBundle, hidden);
      try { await assert.rejects(app.release(previewCommand), /desktop-release-target-evidence-required/); }
      finally { renameSync(hidden, resultBundle); }
      const extra = join(resultBundle, "unexpected.txt");
      writeFileSync(extra, "The native summary still passes, but the bundle has changed.");
      try { await assert.rejects(app.release(previewCommand), /desktop-release-target-evidence-required/); }
      finally { unlinkSync(extra); }
      app.stageCandidate(candidate + "\n// A second staged candidate needs its own device run.\n");
      await app.verify();
      await assert.rejects(app.release(previewCommand), /desktop-release-target-evidence-required/);
      app.stageCandidate(candidate);
      await app.verify();
      const restored = await app.release(previewCommand);
      assert.ok(restored && "candidateCommit" in restored && "evidenceDigest" in restored);
      assert.equal(restored.candidateCommit, preview.candidateCommit);
      await app.release({ action: "approve", request: { ...releaseRequest,
        candidateCommit: restored.candidateCommit, expectedEvidence: restored.evidenceDigest } });
      const publication = { action: "run", taskId: task.taskId, operationId: releaseRequest.operationId } as const;
      const released = await app.release(publication);
      assert.ok(released && "state" in released && released.state === "published");
      if (product) {
        unlinkSync(productPath);
        const retained = readdirSync(app.destination, { recursive: true, encoding: "utf8" }).filter(path => path.endsWith("/" + productName));
        assert.equal(retained.length, 1);
        const retainedPath = join(app.destination, retained[0]!);
        assert.equal(fileDigest(retainedPath), preview.artifacts?.[0]?.digest);
        const entries = execFileSync("/usr/bin/unzip", ["-Z1", retainedPath], { encoding: "utf8", timeout: 10000 });
        assert.match(entries, /^GovernanceMobileRestore\.app\/Info\.plist$/mu);
        assert.match(entries, /^GovernanceMobileRestore\.app\/GovernanceMobileRestore$/mu);
      }
      assert.deepEqual(await app.release(publication), released);
    }
  }
  assert.equal(controller.read(task.taskId)?.used, target && !operator ? 2 : 1);
  assert.equal(resources.inspect().filter(row => row.state === "held").length, 0);
  await step();
  assert.equal(workflows.readByOperation(operationId)?.id, run.id);
  assert.equal(controller.read(task.taskId)?.used, target && !operator ? 2 : 1);
  app?.assertUntouched();
});
