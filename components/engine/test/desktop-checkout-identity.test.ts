/** Exercise trusted enrollment and native object observation with a renumbered legacy device. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs, { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";

const archive = process.env.GOVERNANCE_TEST_DESKTOP_IDENTITY_ARCHIVE;

test("trusted desktop enrollment preserves task and hook keys across an observed device renumbering", {
  skip: !archive || process.platform !== "darwin", timeout: 90_000,
}, async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-checkout-identity-")));
  t.after(() => removeRuntimeFixture(root));
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const staged = stageRuntimeArchive(resolve(archive!), { schema_version: 2, configuration_schema: 1,
    package: manifest.name, version: manifest.version, node: manifest.engines.node,
    source_commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    artifact: { url: "https://example.invalid/identity-proof.tgz",
      integrity: `sha512-${createHash("sha512").update(readFileSync(archive!)).digest("base64")}` },
  }, join(root, "runtime"));
  const api = await import(pathToFileURL(join(staged.directory,
    "node_modules/@organta/project-governance/dist/engine/src/desktop-api-v1.js")).href) as typeof import("../src/desktop-api-v1.ts");
  const project = join(root, "project"), control = join(root, "control"), registry = join(control, "runtime.db");
  mkdirSync(project); mkdirSync(control);
  const git = (cwd: string, ...args: string[]) => execFileSync("/usr/bin/git", ["-C", cwd, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  git(project, "init", "-q");
  git(project, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Fixture");
  git(project, "config", "extensions.worktreeConfig", "true");
  const initial = api.enrollDesktopProject("project", project);
  const hooks = join(control, "hooks");
  await api.prepareDesktopProject(staged.directory, registry, initial.projectId, project, hooks);
  assert.equal(readdirSync(join(control, "checkout-identities")).length, 2);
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
  const baselineHook = git(project, "config", "--get", "core.hooksPath");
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
    try {
      await assert.rejects(api.prepareDesktopProject(staged.directory, registry, initial.projectId, project, hooks), /desktop-hook-project-changed/u);
      assert.equal(git(project, "config", "--get", "core.hooksPath"), baselineHook);
    } finally { renameSync(aside, identities); }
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
  const firstAdmin = git(first, "rev-parse", "--absolute-git-dir");
  const firstBinding = await api.prepareDesktopProject(staged.directory, registry, initial.projectId, first, join(control, "first-hooks"));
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
});
