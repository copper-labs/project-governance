import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { Store } from "../../harness/src/store/store.ts";
import { bindCheckPayloadInventory, setCheckPayloadHold } from "../src/check-payload.ts";
import { digest } from "../src/core.ts";
import { desktopGitEnvironment, isDesktopGitOverride } from "../src/desktop-git-configuration.ts";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";

const archive = process.env.GOVERNANCE_TEST_DESKTOP_REOPEN_ARCHIVE;
const sandbox = `(version 1)
(deny default)
(allow process* file-read* sysctl-read mach-lookup)
(allow file-write-data (literal "/dev/null"))
(allow file-write* (subpath (param "checkEvidence")))
`;

test("installed governance retires and reopens an enrolled checkout and preserves its accepted task", {
  skip: process.platform !== "darwin" || !archive, timeout: 90000,
}, async t => {
  assert.ok(archive);
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-reopen-")));
  t.after(() => removeRuntimeFixture(root));
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const staged = stageRuntimeArchive(archive, { schema_version: 2, configuration_schema: 1,
    package: manifest.name, version: manifest.version, node: manifest.engines.node,
    source_commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    artifact: { url: "https://example.invalid/desktop-reopen.tgz",
      integrity: `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}` },
  }, join(root, "runtime"));
  const entry = join(staged.directory, "reopen-consumer.mjs");
  writeFileSync(entry, 'export * from "@organta/project-governance/desktop/v1";\n');
  const api = await import(pathToFileURL(entry).href) as typeof import("../src/desktop-api-v1.ts");
  const project = join(root, "project"), allocation = join(root, "allocation"), evidence = join(root, "evidence");
  const destination = join(allocation, "checkout"), registry = join(root, "registry.db"), projectId = randomUUID(), original = randomUUID();
  for (const dir of [project, allocation, evidence]) mkdirSync(dir, { mode: 0o700 });
  const git = (...args: string[]) => execFileSync("/usr/bin/git", ["-C", project, ...args], {
    env: desktopGitEnvironment({}), encoding: "utf8", timeout: 10000, stdio: "pipe",
  }).trim();
  git("init", "-qb", "main");
  git("config", "user.name", "Reopen fixture");
  git("config", "user.email", "fixture@example.invalid");
  const packDirectory = join(project, "config/validation/packs");
  mkdirSync(packDirectory, { recursive: true });
  writeFileSync(join(packDirectory, "retired-retention.yaml"), JSON.stringify({ id: "retired-retention", enforcement: "blocking",
    stages: ["pre-commit"], path_globs: ["guide.md"], change_packet_contract: 1, commands: [{ run: [process.execPath, "-e", `
      const fs=require('node:fs');
      const packet=JSON.parse(fs.readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET,'utf8'));
      console.error('L'.repeat(128*1024));
      console.log(JSON.stringify({status:'passed',findings:[],evidence:{subject_digest:packet.subject_digest,evaluated_paths:['guide.md']}}));
    `] }] }));
  writeFileSync(join(project, "guide.md"), "Original guide\n");
  git("add", "--", "guide.md", "config");
  git("commit", "-qm", "Original");
  const initial = git("rev-parse", "HEAD"), branch = `refs/heads/ply/${original}`;
  const policy = `sha256:${createHash("sha256").update(sandbox).digest("hex")}`;
  await api.prepareDesktopProject(staged.directory, registry, projectId, project, join(root, "hooks-primary"), policy);
  await api.createDesktopWorktree(staged.directory, registry, projectId, project, destination, original, initial, policy);
  const commitMessage = "Add a guide companion";
  writeFileSync(join(destination, "companion.md"), "Companion document\n");
  git("-C", destination, "add", "--", "companion.md");
  git("-C", destination, "-c", "core.hooksPath=/dev/null", "commit", "-qm", commitMessage);
  const base = git("-C", destination, "rev-parse", "HEAD");
  git("-c", "core.hooksPath=/dev/null", "merge", "--ff-only", branch);
  const commitDraft = join(git("-C", destination, "rev-parse", "--absolute-git-dir"), "COMMIT_EDITMSG");
  assert.equal(readFileSync(commitDraft, "utf8"), commitMessage + "\n");
  await api.prepareDesktopProject(staged.directory, registry, projectId, destination, join(root, "hooks-linked"));
  const linked = api.enrollDesktopProject(projectId, destination, registry);
  const generations = new RuntimeGenerations(registry);
  const reader = generations.acquire("reopen-fixture");
  let previous, completion;
  const runs = join(evidence, "project-governance/check-runs");
  const checks: string[] = [];
  const withEvidenceEnvironment = async (run: () => Promise<void>) => {
    const environment = { ...process.env };
    try {
      for (const key of Object.keys(environment)) if (isDesktopGitOverride(key)) delete process.env[key];
      Object.assign(process.env, desktopGitEnvironment(environment), { XDG_STATE_HOME: evidence });
      await run();
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key];
      Object.assign(process.env, environment);
    }
  };
  try {
    const call = (operation: string, params: Record<string, unknown>, expected?: { taskId: string; expectedRevision: number }, profile?: string) =>
      api.withDesktopRuntime(destination, { kind: "desktop", registry, ...reader }, () => api.desktopOperation(linked, {
        protocol: 1, requestId: randomUUID(), projectId, worktreeId: linked.worktreeId, operation, params, ...expected,
      }), profile);
    const started = await call("task.start", { outcome: "Maintain the guide", scope: ["guide.md"], acceptance: [],
      constraints: ["Keep original headings"] });
    assert.equal(started.status, "succeeded");
    const task = started.result as { task: { taskId: string }; session: string };
    const guide = join(destination, "guide.md");
    await withEvidenceEnvironment(async () => {
      for (const label of ["old", "held", "newest"]) {
        const verifiedText = `Original guide\n${label} line\n`;
        writeFileSync(guide, verifiedText);
        const check = await call("check.start", { session: task.session, candidate: [
          { path: "guide.md", expected: `sha256:${createHash("sha256").update(verifiedText).digest("hex")}` },
        ] }, { taskId: task.task.taskId, expectedRevision: 1 }, sandbox);
        assert.equal(check.status, "succeeded", JSON.stringify(check));
        const checkId = (check.result as { run_id: string }).run_id;
        assert.match(checkId, /^[a-f0-9-]{36}$/u);
        const checkDirectory = join(runs, checkId), result = join(checkDirectory, "result.json");
        const dispatch = JSON.parse(readFileSync(join(checkDirectory, "dispatch.json"), "utf8"));
        assert.equal(dispatch.retention?.owner, "desktop-check");
        assert.equal(dispatch.retention?.worktreeLocator, linked.context.locator);
        const deadline = Date.now() + 15000;
        while (!existsSync(result) || generations.state().readers.some(row => row.owner === `check:${checkId}`)) {
          assert.ok(Date.now() < deadline, "Desktop check never settled");
          await delay(50);
        }
        assert.equal(JSON.parse(readFileSync(result, "utf8")).status, "passed");
        checks.push(checkId);
      }
    });
    writeFileSync(guide, "Original guide\n");
    const request = { taskId: task.task.taskId, session: task.session, version: 1, operation: randomUUID(), decision: "accepted" as const };
    const finish = (input = request) => api.finishDesktopWorktreeTask(staged.directory, registry, projectId, destination, linked.worktreeId, policy, input);
    const store = new Store(linked.database);
    try {
      const worktree = store.workspaceId(linked.context.locator)!;
      const otherSession = `desktop:${randomUUID()}`;
      store.recordIntent(otherSession, worktree, request.taskId, join(destination, "guide.md"), "write", null);
      assert.deepEqual(finish(), { state: "refused", reason: "workspace-busy" });
      store.releaseIntents(otherSession, worktree);
      const result = finish();
      assert.equal(result.state, "finished");
      assert.deepEqual(finish(), result);
      assert.deepEqual(finish({ ...request, operation: randomUUID() }), { state: "refused", reason: "task-changed" });
      const accepted = store.readTask(request.taskId)!;
      assert.equal(accepted.status, "accepted");
      previous = { taskId: accepted.taskId, session: task.session, version: accepted.version };
      completion = { ...previous, decision: request.decision, operation: request.operation, locator: linked.context.locator };
    } finally { store.close(); }
  } finally { generations.release(reader.token, reader.owner); generations.close(); }

  const [checkId, heldId, newestId] = checks as [string, string, string];
  const resultPath = join(runs, checkId, "result.json"), originalResult = readFileSync(resultPath, "utf8");

  const operation = randomUUID();
  const source = { root: destination, ref: branch, commit: base };
  assert.throws(() => api.prepareDesktopWorktreeRetirement(source, "refs/heads/main", operation, evidence,
    { ...completion, operation: randomUUID() }), /task-decision-unconfirmed/u);
  const prepare = () => api.prepareDesktopWorktreeRetirement(source, "refs/heads/main", operation, evidence, completion, registry);
  const identity = join(root, "checkout-identities", `checkout-${digest({ registry, key: destination }).slice(7)}.json`);
  const retiredEvidence = (locator: string) => join(root, "checkout-identities",
    `retired-${digest({ registry, key: digest({ common: linked.commonDirectory, root: destination, locator }) }).slice(7)}.json`);
  const priorEvidence = retiredEvidence(linked.context.locator!);
  renameSync(identity, identity + ".fixture");
  try { assert.throws(prepare, /retired-checkout-evidence-unconfirmed/u); }
  finally { renameSync(identity + ".fixture", identity); }
  assert.equal(existsSync(destination), true);
  const draft = "Keep this unsaved commit message\n";
  writeFileSync(commitDraft, draft);
  assert.throws(prepare, /retirement-unique-git-data/u);
  assert.equal(readFileSync(commitDraft, "utf8"), draft);
  assert.equal(readFileSync(join(destination, "companion.md"), "utf8"), "Companion document\n");
  writeFileSync(commitDraft, commitMessage + "\n");
  const intent = prepare();
  const stagedCheckout = join(allocation, `retiring-${operation}`);
  assert.equal(api.stageDesktopWorktreeRetirement(intent).state, "staged");
  assert.equal(existsSync(priorEvidence), false);
  const movedCheckout = join(allocation, "moved-outside-retirement");
  git("worktree", "unlock", "--", stagedCheckout);
  renameSync(stagedCheckout, movedCheckout);
  try {
    assert.throws(() => api.reconcileDesktopWorktreeRemoval(intent, project), /retirement-checkout-moved/u);
    assert.equal(readFileSync(join(movedCheckout, "companion.md"), "utf8"), "Companion document\n");
    assert.equal(existsSync(commitDraft), true);
    assert.equal(existsSync(priorEvidence), false);
  } finally {
    renameSync(movedCheckout, stagedCheckout);
    git("worktree", "lock", "--reason", `desktop-retirement:${operation}`, "--", stagedCheckout);
  }
  renameSync(identity, identity + ".fixture");
  try {
    assert.throws(() => api.removeDesktopWorktreeRetirement(intent, project, () => assert.fail("Removal admitted missing registration")),
      /checkout registration is unavailable/u);
    assert.equal(readFileSync(join(stagedCheckout, "companion.md"), "utf8"), "Companion document\n");
  } finally { renameSync(identity + ".fixture", identity); }
  const holdReader = (action: () => void) => {
    const registryOwner = new RuntimeGenerations(registry);
    const hold = registryOwner.acquire(`check:${checkId}`);
    try { assert.throws(action, /still holds its runtime reservation/u); }
    finally { registryOwner.release(hold.token, hold.owner); registryOwner.close(); }
  };
  holdReader(() => api.removeDesktopWorktreeRetirement(intent, project, () => assert.fail("Removal admitted an active reader")));
  assert.throws(() => api.removeDesktopWorktreeRetirement(intent, project, () => {
    writeFileSync(commitDraft, draft);
  }), /retirement-unique-git-data/u);
  assert.equal(readFileSync(join(stagedCheckout, "companion.md"), "utf8"), "Companion document\n");
  assert.equal(readFileSync(commitDraft, "utf8"), draft);
  writeFileSync(commitDraft, commitMessage + "\n");

  const spawn = Object.getOwnPropertyDescriptor(childProcess, "spawnSync")!;
  Object.defineProperty(childProcess, "spawnSync", { ...spawn, value: new Proxy(childProcess.spawnSync, {
    apply(target, receiver, args) {
      const result = Reflect.apply(target, receiver, args);
      if (args[0] === "/usr/bin/sandbox-exec" && Array.isArray(args[1]) && args[1].includes(stagedCheckout))
        throw new Error("Interrupted after the checkout was removed");
      return result;
    },
  }) });
  syncBuiltinESMExports();
  try { assert.throws(() => api.removeDesktopWorktreeRetirement(intent, project, () => {}), /Interrupted after/u); }
  finally { Object.defineProperty(childProcess, "spawnSync", spawn); syncBuiltinESMExports(); }
  assert.equal(existsSync(stagedCheckout), false);
  assert.equal(existsSync(commitDraft), true);
  assert.equal(existsSync(priorEvidence), false);
  Object.defineProperty(childProcess, "spawnSync", { ...spawn, value: new Proxy(childProcess.spawnSync, {
    apply(target, receiver, args) {
      const result = Reflect.apply(target, receiver, args);
      return args[1]?.[0] === "lookup-apfs-inode" ? { ...result, status: 2 } : result;
    },
  }) });
  syncBuiltinESMExports();
  try { assert.throws(() => api.reconcileDesktopWorktreeRemoval(intent, project), /retirement-checkout-unconfirmed/u); }
  finally { Object.defineProperty(childProcess, "spawnSync", spawn); syncBuiltinESMExports(); }
  assert.equal(existsSync(commitDraft), true);
  assert.equal(existsSync(priorEvidence), false);
  holdReader(() => api.reconcileDesktopWorktreeRemoval(intent, project));
  const link = fs.linkSync;
  fs.linkSync = (from, to) => {
    if (to === priorEvidence) throw new Error("Interrupted before retired evidence publication");
    link(from, to);
  };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(api.reconcileDesktopWorktreeRemoval(intent, project),
      { state: "removed", commit: base, evidenceProof: "unavailable" });
  }
  finally { fs.linkSync = link; syncBuiltinESMExports(); }
  assert.equal(existsSync(commitDraft), false);
  assert.equal(existsSync(priorEvidence), false);
  assert.equal(api.reconcileDesktopWorktreeRemoval(intent, project).state, "removed");
  const receiptBytes = readFileSync(priorEvidence, "utf8");
  assert.deepEqual(JSON.parse(receiptBytes), { version: 1, ...intent.evidenceEnrollment, root: destination,
    common: linked.commonDirectory, repository: intent.repository, evidenceState: evidence, evidenceStorage: intent.evidenceStorage });
  assert.equal(api.reconcileDesktopWorktreeRemoval(intent, project).state, "removed");
  assert.equal(readFileSync(priorEvidence, "utf8"), receiptBytes);
  assert.equal(readFileSync(resultPath, "utf8"), originalResult);
  assert.equal(existsSync(destination), false);
  assert.equal(realpathSync(allocation), allocation);
  const later = git("commit-tree", `${base}^{tree}`, "-p", base, "-m", "Later project work");
  git("update-ref", "refs/heads/main", later, base);
  git("update-ref", branch, later, base);
  const reopen = () => api.reopenDesktopWorktree(staged.directory, registry, projectId, project, intent, policy, previous);
  await assert.rejects(api.reopenDesktopWorktree(staged.directory, registry, projectId, project, intent, policy,
    { ...previous, version: previous.version + 1 }), /retired-task-binding-changed/u);
  assert.equal(existsSync(destination), false);
  assert.equal(git("for-each-ref", `refs/heads/ply/${operation}`), "");
  mkdirSync(destination);
  const partial = join(destination, "preserve.txt");
  writeFileSync(partial, "Unclassified local file\n");
  await assert.rejects(reopen(), /incomplete or changed/u);
  assert.equal(readFileSync(partial, "utf8"), "Unclassified local file\n");
  rmSync(destination, { recursive: true });
  const successor = await reopen();
  assert.deepEqual(await reopen(), successor);
  const reopened = api.enrollDesktopProject(projectId, destination, registry);
  assert.notEqual(reopened.worktreeId, linked.worktreeId);
  assert.equal(reopened.database, linked.database);
  assert.equal(reopened.context.branch, `ply/${operation}`);
  assert.equal(git("rev-parse", `refs/heads/ply/${operation}`), base);
  assert.equal(git("rev-parse", branch), later);
  assert.equal(readFileSync(join(destination, "guide.md"), "utf8"), "Original guide\n");
  assert.equal(readFileSync(join(destination, "companion.md"), "utf8"), "Companion document\n");
  const store = new Store(reopened.database, { readOnly: true });
  try {
    assert.equal(store.readTask(previous.taskId)?.status, "accepted");
    assert.equal(store.readTask(successor.taskId)?.parentTask, previous.taskId);
  } finally { store.close(); }
  await api.prepareDesktopProject(staged.directory, registry, projectId, destination, join(root, "hooks-linked"));
  const decision = { ...successor, operation: randomUUID(), decision: "cancelled" as const };
  const ended = api.finishDesktopWorktreeTask(staged.directory, registry, projectId, destination, reopened.worktreeId, policy, decision);
  assert.equal(ended.state, "finished");
  const continued = () => api.continueDesktopWorktreeTask(staged.directory, registry, projectId, destination, reopened.worktreeId, policy,
    { ...decision, version: successor.version + 1 });
  const followUp = continued();
  assert.deepEqual(continued(), followUp);
  assert.notEqual(followUp.taskId, successor.taskId);
  assert.equal(api.enrollDesktopProject(projectId, destination, registry).worktreeId, reopened.worktreeId);
  assert.throws(() => api.prepareDesktopWorktreeRetirement({ root: destination, commit: base, ref: `refs/heads/ply/${operation}` },
    "refs/heads/main", randomUUID(), evidence, { ...decision, version: 2, locator: reopened.context.locator }), /follow-up-started/u);
  const secondDecision = { ...followUp, operation: randomUUID(), decision: "accepted" as const };
  assert.equal(api.finishDesktopWorktreeTask(staged.directory, registry, projectId, destination, reopened.worktreeId, policy, secondDecision).state, "finished");
  const prepareAgain = () => api.prepareDesktopWorktreeRetirement({ root: destination, commit: base, ref: `refs/heads/ply/${operation}` },
    "refs/heads/main", randomUUID(), evidence, { ...secondDecision, version: 2, locator: reopened.context.locator }, registry);
  holdReader(prepareAgain);
  const inventories = [checkId, heldId, newestId].map(id => {
    const inventory = bindCheckPayloadInventory(runs, id, destination);
    assert.equal(inventory.state, "bound");
    assert.ok(inventory.files.some(file => file.kind === "command-output" && file.bytes >= 128 * 1024));
    return inventory;
  });
  const [aged, held, newest] = inventories as [typeof inventories[number], typeof inventories[number], typeof inventories[number]];
  const historicalHold = { root: runs, runId: heldId, workspace: destination, inventory: held.identity,
    hold: { kind: "acceptance", id: "plan:fixture" } } as const;
  setCheckPayloadHold({ ...historicalHold, retain: true });
  assert.throws(prepareAgain, /retirement-evidence-held/u);
  await withEvidenceEnvironment(async () => {
    const primary = api.enrollDesktopProject(projectId, project, registry);
    const linkedAgain = api.enrollDesktopProject(projectId, destination, registry);
    const owner = new RuntimeGenerations(registry), reserved = owner.acquire("retired-retention-fixture");
    const request = (operation: string, params: Record<string, unknown>, binding = primary, ref = {}) =>
      api.withDesktopRuntime(binding.context.worktree, { kind: "desktop", registry, ...reserved }, () => api.desktopOperation(binding,
        { protocol: 1, projectId, worktreeId: binding.worktreeId, requestId: randomUUID(), operation, params, ...ref }), sandbox);
    const preview = async (includeRetired = false) => {
      const response = await request("check.retention.preview", includeRetired ? { includeRetired: true } : {});
      assert.equal(response.status, "succeeded", JSON.stringify(response));
      return response.result as { identity: string; includesRetired?: boolean; candidates: Array<{ runId: string; operationId: string }>;
        protectedRuns: Record<string, number>; unverifiedRuns: number };
    };
    try {
      const start = await request("task.start", { outcome: "Keep primary verification history", scope: ["guide.md"], acceptance: [], constraints: [] });
      assert.equal(start.status, "succeeded", JSON.stringify(start));
      const primaryTask = start.result as { session: string; task: { taskId: string; version: number } };
      const guide = join(project, "guide.md"), originalGuide = readFileSync(guide, "utf8"), liveRuns: string[] = [];
      try {
        for (const label of ["old", "newest"]) {
          const text = `${originalGuide}Primary ${label}\n`;
          writeFileSync(guide, text);
          const submission = await request("check.start", { session: primaryTask.session, candidate: [{ path: "guide.md",
            expected: `sha256:${createHash("sha256").update(text).digest("hex")}` }] }, primary,
          { taskId: primaryTask.task.taskId, expectedRevision: primaryTask.task.version });
          assert.equal(submission.status, "succeeded", JSON.stringify(submission));
          const { run_id: id } = submission.result as { run_id: string };
          const deadline = Date.now() + 15000;
          while (!existsSync(join(runs, id, "result.json")) || owner.state().readers.some(row => row.owner === `check:${id}`)) {
            assert.ok(Date.now() < deadline, "Primary verification did not settle");
            await delay(50);
          }
          liveRuns.push(id);
        }
      } finally { writeFileSync(guide, originalGuide); }
      const liveOld = bindCheckPayloadInventory(runs, liveRuns[0]!, project);
      const liveNewest = bindCheckPayloadInventory(runs, liveRuns[1]!, project);
      assert.equal(liveOld.state, "bound");
      assert.equal(liveNewest.state, "bound");
      const agedAt = Date.now() + 31 * 86_400_000;
      const clock = t.mock.method(Date, "now", () => agedAt);
      try {
        const ordinary = await preview();
        assert.deepEqual(ordinary.candidates.map(entry => entry.runId), [liveOld.runId]);
        const wrongController = await request("check.retention.preview", { includeRetired: true }, linkedAgain);
        assert.deepEqual(wrongController.error, { code: "desktop-retention-request-invalid" });
        const offered = await preview(true);
        assert.equal(offered.includesRetired, true);
        assert.deepEqual(offered.candidates.map(entry => entry.runId), [checkId, liveOld.runId]);
        assert.equal(offered.protectedRuns.hold, 1);
        assert.equal(offered.protectedRuns["newest-pass"], 2);
        const wrongScope = await request("check.retention.apply", { preview: offered.identity });
        assert.deepEqual(wrongScope.error, { code: "desktop-retention-preview-changed" });
        renameSync(priorEvidence, priorEvidence + ".fixture");
        try {
          const lostProof = await request("check.retention.apply", { preview: offered.identity, includeRetired: true });
          assert.deepEqual(lostProof.error, { code: "desktop-retention-preview-changed" });
        } finally { renameSync(priorEvidence + ".fixture", priorEvidence); }
        const earlierEvidence = evidence + "-original", evidenceDirectory = join(evidence, "project-governance");
        renameSync(evidence, earlierEvidence);
        mkdirSync(evidence, { mode: 0o700 });
        renameSync(join(earlierEvidence, "project-governance"), evidenceDirectory);
        try {
          const foreign = await preview(true);
          assert.deepEqual(foreign.candidates.map(entry => entry.runId), [liveOld.runId]);
          assert.equal(foreign.unverifiedRuns, 3);
        } finally {
          renameSync(evidenceDirectory, join(earlierEvidence, "project-governance"));
          rmSync(evidence, { recursive: true });
          renameSync(earlierEvidence, evidence);
        }
        const mkdir = fs.mkdirSync;
        const newestFile = join(newest.directory, newest.files[0]!.path);
        fs.mkdirSync = new Proxy(mkdir, { apply(target, receiver, args) {
          const result = Reflect.apply(target, receiver, args);
          if (typeof args[0] === "string" && args[0].startsWith(`${newest.directory}/.payload-reader-`))
            renameSync(newestFile, newestFile + ".fixture");
          return result;
        } });
        syncBuiltinESMExports();
        try {
          const changed = await request("check.retention.apply", { preview: offered.identity, includeRetired: true });
          assert.equal(changed.status, "succeeded", JSON.stringify(changed));
          assert.deepEqual(changed.result, { state: "applied", removedBytes: liveOld.manifest.bytes, results: [
            { state: "deferred", runId: checkId, reason: "retirement-unconfirmed" },
            { state: "expired", runId: liveOld.runId, removedBytes: liveOld.manifest.bytes, replayed: false,
              operationId: offered.candidates[1]!.operationId },
          ] });
          assert.ok(existsSync(newestFile + ".fixture"));
          assert.ok(aged.files.every(file => existsSync(join(aged.directory, file.path))));
        } finally {
          fs.mkdirSync = mkdir;
          syncBuiltinESMExports();
          if (existsSync(newestFile + ".fixture")) renameSync(newestFile + ".fixture", newestFile);
        }
        const refreshed = await preview(true);
        assert.deepEqual(refreshed.candidates.map(entry => entry.runId), [checkId]);
        const applied = await request("check.retention.apply", { preview: refreshed.identity, includeRetired: true });
        assert.equal(applied.status, "succeeded", JSON.stringify(applied));
        assert.equal((applied.result as { removedBytes: number }).removedBytes, aged.manifest.bytes);
        for (const file of aged.files) assert.equal(existsSync(join(aged.directory, file.path)), false);
        for (const original of [held, newest, liveNewest]) for (const file of original.files) assert.equal(existsSync(join(original.directory, file.path)), true);
        assert.equal(readFileSync(resultPath, "utf8"), originalResult);
        assert.equal(JSON.parse(readFileSync(join(aged.directory, "payload-availability.json"), "utf8")).state, "expired");
      } finally { clock.mock.restore(); }
    } finally { owner.release(reserved.token, reserved.owner); owner.close(); }
  });
  setCheckPayloadHold({ ...historicalHold, retain: false });
  const secondRetirement = prepareAgain();
  assert.equal(api.stageDesktopWorktreeRetirement(secondRetirement).state, "staged");
  assert.equal(api.removeDesktopWorktreeRetirement(secondRetirement, project, () => {}).state, "removed");
  assert.equal(existsSync(destination), false);
  assert.equal(readFileSync(resultPath, "utf8"), originalResult);
  assert.equal(readFileSync(priorEvidence, "utf8"), receiptBytes);
  assert.equal(JSON.parse(readFileSync(retiredEvidence(reopened.context.locator!), "utf8")).locator, reopened.context.locator);
});
