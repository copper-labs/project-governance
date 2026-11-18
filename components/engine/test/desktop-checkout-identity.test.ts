/** Exercise trusted enrollment and native object observation with a renumbered legacy device. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs, { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { DatabaseSync } from "node:sqlite";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { readDesktopCheckoutAlias } from "../src/desktop-checkout-identity.ts";
import { observeFilesystemObject } from "../src/filesystem-object.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";

const archive = process.env.GOVERNANCE_TEST_DESKTOP_IDENTITY_ARCHIVE;

test("trusted desktop enrollment preserves task and hook keys across an observed device renumbering", {
  skip: !archive || process.platform !== "darwin", timeout: 90_000,
}, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-checkout-identity-")));
  t.after(() => removeRuntimeFixture(root));
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const stage = (destination: string) => stageRuntimeArchive(resolve(archive!), { schema_version: 2, configuration_schema: 1,
    package: manifest.name, version: manifest.version, node: manifest.engines.node,
    source_commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    artifact: { url: "https://example.invalid/identity-proof.tgz",
      integrity: `sha512-${createHash("sha512").update(readFileSync(archive!)).digest("base64")}` },
  }, join(root, destination));
  const load = async (directory: string) => await import(pathToFileURL(join(directory,
    "node_modules/@organta/project-governance/dist/engine/src/desktop-api-v1.js")).href) as typeof import("../src/desktop-api-v1.ts");
  let staged = stage("runtime"), api = await load(staged.directory);
  const project = join(root, "project"), control = join(root, "control"), registry = join(control, "runtime.db");
  mkdirSync(project); mkdirSync(control);
  const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", cwd, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git(project, "init", "-q");
  git(project, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Fixture");
  git(project, "config", "extensions.worktreeConfig", "true");
  const initial = api.enrollDesktopProject("project", project);
  const hooks = join(control, "hooks");
  const policy = `sha256:${"a".repeat(64)}`;
  const originalGeneration = staged.directory;
  await api.prepareDesktopProject(staged.directory, registry, initial.projectId, project, hooks, policy);
  assert.equal(readdirSync(join(control, "checkout-identities")).length, 2);
  const observeLauncher = (workspace = project, projectId = initial.projectId, hookRoot = control) =>
    api.observeDesktopHookLauncher(projectId, workspace, registry, hookRoot);
  const retainedNode = realpathSync(process.execPath);
  assert.deepEqual(observeLauncher(), { node: retainedNode });
  assert.throws(() => observeLauncher(project, "wrong-project"), /desktop-hook-observation-scope-changed/u);
  assert.throws(() => observeLauncher(project, initial.projectId, root), /desktop-hook-observation-scope-changed/u);
  const execPath = Object.getOwnPropertyDescriptor(process, "execPath")!;
  try {
    Object.defineProperty(process, "execPath", { ...execPath, value: "/usr/bin/true" });
    assert.throws(() => api.inspectDesktopHooks(project, undefined, true), /desktop-hook-registration-mismatch/u);
    assert.deepEqual(observeLauncher(), { node: retainedNode });
  } finally { Object.defineProperty(process, "execPath", execPath); }
  assert.equal(git(project, "config", "--get", "core.hooksPath"), hooks);
  const generated = join(hooks, "pre-commit"), hookBody = readFileSync(generated, "utf8");
  writeFileSync(generated, hookBody + "# changed\n");
  assert.throws(() => observeLauncher(), /desktop-hook-content-changed/u);
  writeFileSync(generated, hookBody);
  for (const altered of [" " + hooks, "\u00a0" + hooks, hooks + " "]) {
    git(project, "config", "--worktree", "core.hooksPath", altered);
    assert.throws(() => observeLauncher());
    assert.throws(() => api.inspectDesktopHooks(project, undefined, true));
  }
  git(project, "config", "--worktree", "core.hooksPath", hooks);
  async function call(operation: string, params: Record<string, unknown>, taskId?: string) {
    const owner = new RuntimeGenerations(registry), reader = owner.acquire("checkout-fixture");
    try {
      return await api.withDesktopRuntime(project, { ...reader, kind: "desktop", registry }, () => api.desktopOperation(initial, {
        protocol: 1, operation, params, ...(taskId && { taskId }), requestId: randomUUID(), projectId: initial.projectId, worktreeId: initial.worktreeId,
      }));
    } finally { try { owner.release(reader.token, reader.owner); } finally { owner.close(); } }
  }
  const started = (await call("task.start", { outcome: "Preserve the original task", scope: ["."], acceptance: [], constraints: [] })).result as
    { session: string; task: { taskId: string } };
  const admin = join(project, ".git");
  let baselineHook = git(project, "config", "--get", "core.hooksPath");
  const registrationPath = join(baselineHook, "registration.json");
  const originalRegistration = readFileSync(registrationPath, "utf8");
  const policyPath = join(admin, "harness", "desktop-check-policy.json");
  const originalPolicy = readFileSync(policyPath, "utf8");
  const original = Object.getOwnPropertyDescriptor(fs, "statSync")!;
  // Only the legacy device observations change. The packaged UUID reader still inspects the open objects.
  Object.defineProperty(fs, "statSync", { ...original, value: new Proxy(fs.statSync, { apply(target, receiver, args) {
    const stat = Reflect.apply(target, receiver, args);
    if ((args[0] === project || args[0] === admin) && stat)
      Object.defineProperty(stat, "dev", { value: typeof stat.dev === "bigint" ? stat.dev + 100n : stat.dev + 100 });
    return stat;
  } }) });
  syncBuiltinESMExports();
  try {
    const legacy = api.enrollDesktopProject(initial.projectId, project);
    assert.notEqual(legacy.worktreeId, initial.worktreeId);
    const identities = join(control, "checkout-identities"), aside = join(control, "fixture-identities");
    renameSync(identities, aside);
    const preview = (projectId = initial.projectId, hookPath = hooks) =>
      api.previewDesktopCheckoutRepair(staged.directory, registry, projectId, project, hookPath);
    const repair = (confirmation: string, hookPath = hooks, wantedPolicy?: string) =>
      api.prepareDesktopProject(staged.directory, registry, initial.projectId, project, hookPath, wantedPolicy, confirmation);
    await assert.rejects(api.prepareDesktopProject(staged.directory, registry, initial.projectId, project, hooks), /desktop-check-policy-registration-changed/u);
    assert.throws(() => preview("different-project"), /desktop-checkout-repair-owner-changed/u);
    assert.throws(() => preview(initial.projectId, join(root, "foreign-hooks")), /desktop-checkout-repair-owner-changed/u);
    const proposal = preview();
    const [rootDev, rootIno, , commonDev, commonIno] = initial.filesystemIdentity.split(":");
    assert.equal(proposal.projectIdentity, `${rootDev}:${rootIno}:${commonDev}:${commonIno}`);
    await assert.rejects(repair("unconfirmed"), /desktop-checkout-repair-confirmation-changed/u);
    await assert.rejects(repair(proposal.confirmation, hooks + "/"), /desktop-hook-directory-invalid/u);
    const unknownRegistry = join(control, "unknown.db");
    await assert.rejects(api.prepareDesktopProject(staged.directory, unknownRegistry, initial.projectId, project, hooks, undefined,
      proposal.confirmation), /desktop-checkout-repair-unavailable/u);
    assert.equal(fs.existsSync(unknownRegistry), false);
    await assert.rejects(repair(proposal.confirmation, join(control, "changed-hook-destination")), /desktop-checkout-repair-confirmation-changed/u);
    await assert.rejects(repair(proposal.confirmation, hooks, `sha256:${"b".repeat(64)}`), /desktop-checkout-repair-confirmation-changed/u);
    git(project, "branch", "-m", "after-preview");
    await assert.rejects(repair(proposal.confirmation), /desktop-checkout-repair-confirmation-changed/u);
    git(project, "branch", "-m", initial.context.branch!);
    assert.equal(readFileSync(registrationPath, "utf8"), originalRegistration);
    assert.equal(git(project, "config", "--get", "core.hooksPath"), baselineHook);
    assert.equal(fs.existsSync(identities), false);
    const beforeUpgrade = preview();
    const successor = stage("successor");
    const owner = new RuntimeGenerations(registry);
    try { owner.activate(successor.directory, 1); } finally { owner.close(); }
    staged = successor; api = await load(staged.directory);
    await assert.rejects(repair(beforeUpgrade.confirmation), /desktop-checkout-repair-confirmation-changed/u);
    const intermediate = preview();
    const latest = stage("latest");
    const ownerAfterUpgrade = new RuntimeGenerations(registry);
    try { ownerAfterUpgrade.activate(latest.directory, 2); } finally { ownerAfterUpgrade.close(); }
    staged = latest; api = await load(staged.directory);
    await assert.rejects(repair(intermediate.confirmation), /desktop-checkout-repair-confirmation-changed/u);
    const history = new DatabaseSync(registry);
    try {
      // The retained package alone is insufficient. The same registry must witness its activation.
      const activated = history.prepare("SELECT operation FROM activations WHERE revision=1 AND directory=?").get(originalGeneration);
      assert.equal(typeof activated?.operation, "string");
      history.prepare("DELETE FROM activations WHERE operation=?").run(activated!.operation!);
      assert.throws(preview, /desktop-checkout-repair-owner-changed/u);
      history.prepare("INSERT INTO activations VALUES(?,?,?)").run(activated!.operation!, 1, originalGeneration);
    } finally { history.close(); }
    // Resume after the repository record reached disk, but before the checkout record did.
    mkdirSync(identities, { mode: 0o700 });
    const repository = readdirSync(aside).find(name => name.startsWith("repository-"))!;
    cpSync(join(aside, repository), join(identities, repository));
    const confirmation = preview().confirmation;
    const repaired = await repair(confirmation);
    assert.equal(repaired.worktreeId, initial.worktreeId);
    assert.equal(repaired.repository.filesystemIdentity, initial.commonFilesystemIdentity);
    assert.notEqual(repaired.hooksDirectory, baselineHook);
    assert.equal(repaired.checkPolicyDigest, policy);
    assert.equal(readFileSync(policyPath, "utf8"), originalPolicy);
    assert.equal(readFileSync(registrationPath, "utf8"), originalRegistration);
    // Resume after both records reached disk and the prior managed hooks are still selected.
    git(project, "config", "--worktree", "core.hooksPath", baselineHook);
    assert.equal((await repair(confirmation)).hooksDirectory, repaired.hooksDirectory);
    baselineHook = repaired.hooksDirectory;
    assert.throws(preview, /desktop-checkout-repair-unavailable/u);
    for (const file of readdirSync(aside)) assert.equal(readFileSync(join(identities, file), "utf8"), readFileSync(join(aside, file), "utf8"));
    const verified = api.enrollDesktopProject(initial.projectId, project, registry);
    assert.deepEqual(verified, initial);
    const prepared = await api.prepareDesktopProject(staged.directory, registry, initial.projectId, project, hooks);
    assert.equal(prepared.worktreeId, initial.worktreeId);
    assert.equal(prepared.repository.filesystemIdentity, initial.commonFilesystemIdentity);
    assert.equal(git(project, "config", "--get", "core.hooksPath"), baselineHook);
    const shown = (await call("task.show", { session: started.session }, started.task.taskId)).result as { task: { taskId: string; outcome: string } };
    assert.equal(shown.task.taskId, started.task.taskId);
    assert.equal(shown.task.outcome, "Preserve the original task");
    const retiredRegistry = `${registry}.fixture`;
    renameSync(registry, retiredRegistry);
    try { assert.deepEqual(api.enrollDesktopProject(initial.projectId, project, registry), initial); }
    finally { renameSync(retiredRegistry, registry); }
  } finally { Object.defineProperty(fs, "statSync", original); syncBuiltinESMExports(); }
  const first = join(root, "first", "checkout"), second = join(root, "second", "checkout");
  git(project, "worktree", "add", "--detach", first, "HEAD");
  git(project, "config", "--local", "core.hooksPath", baselineHook);
  assert.deepEqual(observeLauncher(first), { node: retainedNode });
  git(project, "config", "--worktree", "core.hooksPath", join(control, "different-primary"));
  assert.throws(() => observeLauncher(first), /desktop-hook-registration-mismatch/u);
  git(project, "config", "--worktree", "core.hooksPath", baselineHook);
  git(project, "config", "--local", "--unset", "core.hooksPath");
  const firstAdmin = git(first, "rev-parse", "--absolute-git-dir");
  const firstBinding = await api.prepareDesktopProject(staged.directory, registry, initial.projectId, first, join(control, "first-hooks"));
  assert.deepEqual(observeLauncher(first), { node: retainedNode });
  git(first, "config", "--worktree", "core.hooksPath", join(control, "unobserved-hooks"));
  assert.throws(() => observeLauncher(first), { code: "ENOENT" });
  assert.deepEqual(observeLauncher(), { node: retainedNode });
  git(first, "config", "--worktree", "core.hooksPath", firstBinding.hooksDirectory);
  const checkout = observeFilesystemObject(first);
  assert.ok(checkout);
  const firstCommon = join(project, ".git");
  const moved = join(root, "first", "relocated");
  const absent = (witness = checkout) => readDesktopCheckoutAlias(registry, first, firstAdmin, firstCommon, witness);
  assert.throws(() => absent(), /desktop-checkout-identity-changed/u);
  const beforeMove = readDesktopCheckoutAlias(registry, first, firstAdmin, firstCommon);
  assert.ok(beforeMove);
  git(project, "worktree", "move", first, moved);
  assert.deepEqual(absent(), beforeMove);
  for (const change of [{ inode: "1" }, { birth: "1" }, { volume: "another-volume" }])
    assert.throws(() => absent({ ...checkout, ...change }), /desktop-checkout-identity-changed/u);
  mkdirSync(first);
  try { assert.throws(absent, /desktop-checkout-identity-changed/u); }
  finally { fs.rmdirSync(first); }
  renameSync(firstAdmin, firstAdmin + ".fixture");
  mkdirSync(firstAdmin);
  try { assert.throws(absent, /desktop-checkout-identity-changed/u); }
  finally { fs.rmdirSync(firstAdmin); renameSync(firstAdmin + ".fixture", firstAdmin); }
  git(project, "worktree", "move", moved, first);
  git(project, "worktree", "remove", first);
  git(project, "worktree", "add", "--detach", second, "HEAD");
  assert.equal(git(second, "rev-parse", "--absolute-git-dir"), firstAdmin);
  const secondBinding = await api.prepareDesktopProject(staged.directory, registry, initial.projectId, second, join(control, "second-hooks"));
  assert.equal(secondBinding.repository.filesystemIdentity, firstBinding.repository.filesystemIdentity);
  assert.notEqual(secondBinding.worktreeId, firstBinding.worktreeId);
  const former = join(root, "old-admin");
  renameSync(admin, former); cpSync(former, admin, { recursive: true });
  assert.throws(() => api.enrollDesktopProject(initial.projectId, project, registry), /desktop-checkout-identity-changed/u);
  assert.equal(git(project, "config", "--get", "core.hooksPath"), baselineHook);
  renameSync(join(control, "checkout-identities"), join(control, "restored-identities"));
  assert.throws(() => api.previewDesktopCheckoutRepair(staged.directory, registry, initial.projectId, project, hooks),
    /desktop-checkout-repair-object-changed/u);
});
