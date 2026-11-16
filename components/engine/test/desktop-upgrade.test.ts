import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { RuntimeGenerations } from "../src/runtime-generations.ts";
import { stageRuntimeArchive } from "../src/runtime-staging.ts";
import { inspectRuntimeBackup } from "../src/runtime-backup-inspection.ts";
import { upgradeDesktopGeneration } from "../src/desktop-upgrade.ts";
import { removeRuntimeFixture } from "./fixtures/remove-runtime-fixture.ts";

let root: string, first: string, second: string;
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
  first = stage("3.0.0"); second = stage("3.0.1");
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
    await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), /readers-not-drained/);
    assert.equal(owner.state().directory, first); assert.equal(owner.state().maintenance, null); assert.equal(existsSync(f.request.backupDirectory), false);
    assert.equal(owner.state().readers.length, 1);
  } finally { owner.release(reader.token, reader.owner); owner.close(); }
});

test("interruption after activation retains maintenance and resumes the same backed operation", async t => {
  const f = fixture(); const real = RuntimeGenerations.prototype.endMaintenance;
  const mock = t.mock.method(RuntimeGenerations.prototype, "endMaintenance", () => { throw new Error("Interrupted after activation"); });
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), /Interrupted/); mock.mock.restore();
  const held = new RuntimeGenerations(f.registry);
  try { assert.equal(held.state().directory, second); assert.equal(held.state().maintenance?.token, f.request.operationId); assert.throws(() => held.acquire("new-command"), /maintenance/); }
  finally { held.close(); }
  const result = await upgradeDesktopGeneration(second, f.registry, f.request); assert.equal(result.revision, 2); assert.equal(result.maintenance, null);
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
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request), /readers-not-drained/); mock.mock.restore();
  const owner = new RuntimeGenerations(f.registry); try { assert.equal(owner.state().maintenance, null); assert.equal(owner.state().readers.length, 1); owner.release(reader!.token, reader!.owner); } finally { owner.close(); }
});

test("failed successor readback keeps admission closed until the exact operation passes readback", async () => {
  const f = fixture();
  await assert.rejects(upgradeDesktopGeneration(second, f.registry, f.request, state => { assert.equal(state.directory, second); assert.ok(state.maintenance); throw new Error('Readback failed'); }), /Readback failed/);
  const owner = new RuntimeGenerations(f.registry); try { assert.ok(owner.state().maintenance); assert.throws(() => owner.acquire('work'), /maintenance/); } finally { owner.close(); }
  assert.equal((await upgradeDesktopGeneration(second, f.registry, f.request)).maintenance, null);
});
