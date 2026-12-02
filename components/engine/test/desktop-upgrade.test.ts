import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs, { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, renameSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { inspectRuntimeBackup } from "../src/runtime-backup-inspection.ts";
import { backupRuntimeState } from "../src/runtime-backup.ts";
import { digest } from "../src/core.ts";
import { rollbackDesktopGeneration, upgradeDesktopGeneration } from "../src/desktop-upgrade.ts";
import { inspectRuntimeGeneration } from "../src/runtime-inspection.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";

let root: string, first: string, second: string, third: string;
function restage(generation: string, area: string) {
  const { lock } = JSON.parse(readFileSync(join(generation, "installation.json"), "utf8"));
  return stageRuntimeArchive(join(generation, "runtime.tgz"), lock, join(area, randomUUID())).directory;
}
before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "desktop-upgrade-")));
  const stages = join(root, "generations");
  const stage = (version: string) => {
    const source = join(root, version, "package"), archive = join(root, `${version}.tgz`);
    mkdirSync(join(source, "dist/engine/src"), { recursive: true }); mkdirSync(join(source, "dist/engine/assets"));
    writeFileSync(join(source, "package.json"), JSON.stringify({ name: "@organta/project-governance", version, type: "module", engines: { node: ">=24.16.0 <25" }, bin: { "project-governance": "dist/engine/src/cli.js" } }));
    writeFileSync(join(source, "dist/engine/src/cli.js"), `console.log('project-governance ${version}');\n`);
    writeFileSync(join(source, "dist/engine/assets/runtime-dependencies.lock.json"), JSON.stringify({ lockfileVersion: 3, name: "@organta/project-governance", version, packages: { "": {} } }));
    execFileSync("/usr/bin/tar", ["-czf", archive, "-C", join(root, version), "package"]);
    return stageRuntimeArchive(archive, { schema_version: 2, package: "@organta/project-governance", version, artifact: { url: "file:///fixture.tgz", integrity: `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}` }, source_commit: "a".repeat(40), node: ">=24.16.0 <25", configuration_schema: 1 }, stages).directory;
  };
  first = stage("3.0.0"); second = stage("3.0.1"); third = stage("3.0.2");
});
after(() => removeRuntimeFixture(root));
function fixture() {
  const area = mkdtempSync(join(root, "case-")), registry = join(area, "registry.db"), owner = new RuntimeGenerations(registry);
  owner.activate(first, 0); owner.close();
  return { registry, request: { previousGeneration: first, operationId: randomUUID(), backupDirectory: join(area, "backup") } };
}

test("desktop upgrade backs up the current registry, advances one owner and replays without another activation", async () => {
  const f = fixture(), result = await upgradeDesktopGeneration(second, f.registry, f.request);
  assert.equal(result.directory, second); assert.equal(result.previous, first); assert.equal(result.revision, 2); assert.equal(result.maintenance, null);
  const backup = inspectRuntimeBackup(f.request.backupDirectory); assert.equal(backup.generation, first); assert.equal(backup.revision, 1);
  assert.equal(backup.records.length, 1); assert.equal((backup.records[0] as { source: string }).source, f.registry);
  assert.deepEqual(await upgradeDesktopGeneration(second, f.registry, f.request), result);
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, { ...f.request, operationId: randomUUID() }), /backup-mismatch/);
});

test("a live reader refuses upgrade without entering maintenance or replacing its generation", async () => {
  const f = fixture(), owner = new RuntimeGenerations(f.registry), reader = owner.acquire("active-check");
  try {
    await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), { code: "desktop-upgrade-waiting", reason: "active-writer" });
    assert.equal(owner.state().directory, first); assert.equal(owner.state().maintenance, null); assert.equal(existsSync(f.request.backupDirectory), false);
    assert.equal(owner.state().readers.length, 1);
  } finally { owner.release(reader.token, reader.owner); owner.close(); }
});

test("low backup space refuses a new update but permits recovery from its existing verified backup", async t => {
  const f = fixture(), registry = new RuntimeGenerations(f.registry), stat = fs.statfsSync;
  const blocked = t.mock.method(fs, "statfsSync", (path: string) => path === dirname(f.request.backupDirectory)
    ? { bsize: 4096n, bavail: 0n } : stat(path, { bigint: true }));
  syncBuiltinESMExports();
  try {
    const before = registry.state();
    await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), {
      message: "Not enough disk space to back up the Governance registry", code: "desktop-upgrade-not-activated",
    });
    assert.deepEqual(registry.state(), before);
    assert.equal(existsSync(f.request.backupDirectory), false);

    const token = f.request.operationId;
    const owner = `desktop-upgrade:${digest({ registry: f.registry, previous: first, candidate: second, operation: token })}`;
    registry.beginMaintenance(owner, before.revision, token);
    await backupRuntimeState(f.registry, token, owner, [{ path: f.registry, kind: "sqlite" }], f.request.backupDirectory);
    const recovered = await upgradeDesktopGeneration(second, f.registry, f.request);
    assert.equal(recovered.directory, second);
    assert.equal(recovered.revision, before.revision + 1);
    assert.equal(recovered.maintenance, null);
    assert.equal(blocked.mock.callCount(), 1);
  } finally {
    blocked.mock.restore(); syncBuiltinESMExports(); registry.close();
  }
});

test("desktop replacement remembers all superseded archives independently of their extraction paths", async () => {
  const f = fixture(), area = dirname(f.registry);
  const original = restage(first, area), repeatedOriginal = restage(first, area);
  const ownerBefore = new RuntimeGenerations(f.registry);
  try { ownerBefore.activate(original, 1); } finally { ownerBefore.close(); }
  const selected = await upgradeDesktopGeneration(second, f.registry, { ...f.request, previousGeneration: original });
  const owner = new RuntimeGenerations(f.registry), reader = owner.acquire("successor-write");
  try { owner.markWritten(reader.token, reader.owner); }
  finally { owner.release(reader.token, reader.owner); }
  const replacement = (previousGeneration: string) => ({
    previousGeneration, operationId: randomUUID(), backupDirectory: join(area, randomUUID()),
  });
  try {
    const rollback = replacement(second);
    await assert.rejects(upgradeDesktopGeneration(restage(second, area), f.registry, rollback), /desktop-upgrade-successor-required/);
    renameSync(original, join(area, "retired-original"));
    await assert.rejects(upgradeDesktopGeneration(repeatedOriginal, f.registry, rollback), {
      message: "desktop-upgrade-superseded-archive", code: "desktop-upgrade-not-activated",
    });
    assert.equal(owner.state().directory, second);
    assert.equal(owner.state().revision, selected.revision);
    assert.equal(owner.state().maintenance, null);
    assert.equal(owner.state().written, true);
    assert.equal(existsSync(rollback.backupDirectory), false);
    const newest = await upgradeDesktopGeneration(third, f.registry, replacement(second));
    assert.equal(newest.written, false);
    await assert.rejects(upgradeDesktopGeneration(repeatedOriginal, f.registry, replacement(third)), /desktop-upgrade-superseded-archive/);
    assert.equal(owner.rollback(newest.revision).directory, second);
  } finally { owner.close(); }
});

test("after a pre-write rollback the exact retry is eligible until another activation", async () => {
  const f = fixture();
  const replacement = (previousGeneration: string) => ({
    previousGeneration, operationId: randomUUID(), backupDirectory: join(dirname(f.registry), randomUUID()),
  });
  const selected = await upgradeDesktopGeneration(second, f.registry, f.request);
  const owner = new RuntimeGenerations(f.registry);
  try {
    assert.equal(owner.rollback(selected.revision).directory, first);
    assert.equal(owner.desktopArchiveSuperseded(inspectRuntimeGeneration(second).archiveDigest), false);
    const newer = await upgradeDesktopGeneration(third, f.registry, replacement(first));
    await assert.rejects(upgradeDesktopGeneration(second, f.registry, replacement(third)), /desktop-upgrade-superseded-archive/);
    assert.equal(owner.state().revision, newer.revision);
  } finally { owner.close(); }
});

test("older unobserved runtime versions cannot enter through the desktop upgrade path", async () => {
  const f = fixture(), owner = new RuntimeGenerations(f.registry);
  try {
    owner.activate(third, 1);
    await assert.rejects(upgradeDesktopGeneration(second, f.registry, { ...f.request, previousGeneration: third }), /desktop-upgrade-older-version/);
    assert.equal(owner.state().directory, third);
    assert.equal(owner.state().maintenance, null);
    assert.equal(existsSync(f.request.backupDirectory), false);
  } finally { owner.close(); }
});

test("interruption after activation retains maintenance and resumes after the earlier extraction is removed", async t => {
  const f = fixture(), area = dirname(f.registry);
  const earlier = restage(first, area), setup = new RuntimeGenerations(f.registry);
  try { setup.activate(earlier, 1); } finally { setup.close(); }
  const request = { ...f.request, previousGeneration: earlier };
  const real = RuntimeGenerations.prototype.endMaintenance;
  const mock = t.mock.method(RuntimeGenerations.prototype, "endMaintenance", () => { throw new Error("Interrupted after activation"); });
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, request), /Interrupted/); mock.mock.restore();
  const held = new RuntimeGenerations(f.registry);
  try { assert.equal(held.state().directory, second); assert.equal(held.state().maintenance?.token, request.operationId); assert.throws(() => held.acquire("new-command"), /maintenance/); }
  finally { held.close(); }
  renameSync(earlier, join(area, "retired"));
  const result = await upgradeDesktopGeneration(second, f.registry, request); assert.equal(result.revision, 3); assert.equal(result.maintenance, null);
  assert.deepEqual(await upgradeDesktopGeneration(second, f.registry, request), result);
  assert.equal(RuntimeGenerations.prototype.endMaintenance, real);
});

test("invalid requests, foreign generations and incomplete backups cannot replace the current generation", async () => {
  const f = fixture();
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, { ...f.request, operationId: "invalid" }), /request-invalid/);
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, { ...f.request, previousGeneration: second }), /successor-required/);
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, { ...f.request, previousGeneration: root }), /generation-changed/);
  mkdirSync(f.request.backupDirectory); writeFileSync(join(f.request.backupDirectory, "backup.json"), '{}');
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), /backup-directory-exists/);
  const owner = new RuntimeGenerations(f.registry); try { assert.equal(owner.state().directory, first); assert.equal(owner.state().maintenance, null); } finally { owner.close(); }
});

test("a partial backup left in owned maintenance is refused without wedging the original generation", async t => {
  const f = fixture(), real = RuntimeGenerations.prototype.beginMaintenance;
  const mock = t.mock.method(RuntimeGenerations.prototype, "beginMaintenance", function (this: RuntimeGenerations, ...args: Parameters<typeof real>) {
    const result = real.apply(this, args); mkdirSync(f.request.backupDirectory); writeFileSync(join(f.request.backupDirectory, "backup.json"), '{"state":"failed"}'); return result;
  });
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), error => (error as { code?: string }).code === 'desktop-upgrade-not-activated'); mock.mock.restore();
  const owner = new RuntimeGenerations(f.registry); try { assert.equal(owner.state().maintenance, null); const r = owner.acquire("old-command"); owner.release(r.token, r.owner); } finally { owner.close(); }
  const retry = { ...f.request, operationId: randomUUID(), backupDirectory: `${f.request.backupDirectory}-retry` };
  assert.equal((await upgradeDesktopGeneration(second, f.registry, retry)).directory, second); assert.ok(existsSync(f.request.backupDirectory));
});

test("a reader entering just before maintenance is retained while the upgrade releases its own admission stop", async t => {
  const f = fixture(), real = RuntimeGenerations.prototype.beginMaintenance; let reader: ReturnType<RuntimeGenerations['acquire']>;
  const mock = t.mock.method(RuntimeGenerations.prototype, "beginMaintenance", function (this: RuntimeGenerations, ...args: Parameters<typeof real>) {
    reader = this.acquire("racing-check"); return real.apply(this, args);
  });
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), { code: "desktop-upgrade-waiting", reason: "active-writer" }); mock.mock.restore();
  const owner = new RuntimeGenerations(f.registry); try { assert.equal(owner.state().maintenance, null); assert.equal(owner.state().readers.length, 1); owner.release(reader!.token, reader!.owner); } finally { owner.close(); }
});

test("failed successor readback keeps admission closed until the exact operation passes readback", async () => {
  const f = fixture();
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request, state => { assert.equal(state.directory, second); assert.ok(state.maintenance); throw new Error('Readback failed'); }), /Readback failed/);
  const owner = new RuntimeGenerations(f.registry); try { assert.ok(owner.state().maintenance); assert.throws(() => owner.acquire('work'), /maintenance/); } finally { owner.close(); }
  assert.equal((await upgradeDesktopGeneration(second, f.registry, f.request)).maintenance, null);
});

test("a verified pre-write fault rolls back exactly once across a lost completion", async t => {
  const f = fixture();
  const registry = new RuntimeGenerations(f.registry);
  try {
    await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request, state => {
      assert.equal(state.directory, second);
      assert.equal(state.maintenance?.token, f.request.operationId);
      assert.throws(() => registry.acquire('before-final-host-check'), /maintenance/);
      throw new Error("Failed successor readback");
    }), /Failed successor readback/);
    await assert.rejects(rollbackDesktopGeneration(second, f.registry, { ...f.request, operationId: randomUUID() }), /backup-mismatch/);
    await assert.rejects(rollbackDesktopGeneration(second, f.registry, f.request, async () => { throw new Error('Host incompatible'); }), /Host incompatible/);
    assert.equal(registry.state().directory, second);
    const mock = t.mock.method(RuntimeGenerations.prototype, 'endMaintenance', () => { throw new Error('Interrupted after rollback'); });
    try { await assert.rejects(rollbackDesktopGeneration(second, f.registry, f.request), /Interrupted after rollback/); }
    finally { mock.mock.restore(); }
    assert.equal(registry.state().directory, first);
    assert.equal(registry.state().maintenance?.token, f.request.operationId);
    assert.throws(() => registry.acquire('unverified-resume'), /maintenance/);
    const restore = () => rollbackDesktopGeneration(second, f.registry, f.request);
    const [restored, replay] = await Promise.all([restore(), restore()]);
    assert.deepEqual(restored, replay);
    assert.equal(restored.generation, first);
    assert.equal(restored.revision, 3);
    assert.equal(restored.artifactDigest, inspectRuntimeGeneration(first).archiveDigest);
    assert.deepEqual({ ...registry.activation(restored.operation) }, { directory: first, revision: 3 });
    assert.equal(registry.state().maintenance, null);
    const resumed = registry.acquire('prior-generation-work');
    assert.equal(resumed.directory, first);
    registry.release(resumed.token, resumed.owner);
  } finally { registry.close(); }
});

test("an exact desktop rollback still refuses an admitted reader or successor write", async () => {
  const f = fixture(), activated = await upgradeDesktopGeneration(second, f.registry, f.request);
  const registry = new RuntimeGenerations(f.registry);
  try {
    await assert.rejects(rollbackDesktopGeneration(second, f.registry, f.request), /requires-held-admission/);
    const reader = registry.acquire('successor-check');
    await assert.rejects(rollbackDesktopGeneration(second, f.registry, f.request), /Rollback unavailable/);
    registry.markWritten(reader.token, reader.owner);
    registry.release(reader.token, reader.owner);
    await assert.rejects(rollbackDesktopGeneration(second, f.registry, f.request), /forward-repair/);
    assert.deepEqual(registry.state(), { ...activated, written: true });
  } finally { registry.close(); }
});

test("automatic rollback cannot reacquire admission released during predecessor validation", async () => {
  const f = fixture(), registry = new RuntimeGenerations(f.registry);
  try {
    await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request, () => { throw new Error('Failed readback'); }), /Failed readback/);
    const provisional = registry.state(), held = provisional.maintenance;
    assert.ok(held);
    await assert.rejects(rollbackDesktopGeneration(second, f.registry, f.request, async () => {
      registry.endMaintenance(String(held.token), String(held.owner));
    }), /maintenance ownership required/);
    assert.deepEqual(registry.state(), { ...provisional, maintenance: null });
    const admitted = registry.acquire('accepted-successor');
    assert.equal(admitted.directory, second);
    registry.release(admitted.token, admitted.owner);
  } finally { registry.close(); }
});
