/** Native source validation must compile captured bytes and detect a real compiler failure. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, symlinkSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { observeFilesystemObject } from "../src/filesystem-object.ts";

test("native observer pack accepts valid captured code, rejects a compiler fault and rejects drift", { skip: process.platform !== "darwin" }, t => {
  const directory = mkdtempSync(join(tmpdir(), "native-check-fixture-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = join(directory, "captured.c"), packet = join(directory, "packet.json");
  const target = "components/engine/native/process-observer.c", good = readFileSync(target);
  const subject = `sha256:${"a".repeat(64)}`;
  const run = (bytes: Buffer, tamper = false) => {
    writeFileSync(source, bytes);
    writeFileSync(packet, JSON.stringify({ subject_digest: subject, records: [{ path: target, after_path: source,
      after_file_type: "regular", after_sha256: createHash("sha256").update(bytes).digest("hex") }] }));
    if (tamper) writeFileSync(source, "int main(void) { return 0; }\n");
    const result = spawnSync(process.execPath, [resolve("tools/check-native-process-observer.mjs")], {
      encoding: "utf8", timeout: 35000, env: { ...process.env, PROJECT_GOVERNANCE_CHANGE_PACKET: packet,
        PROJECT_GOVERNANCE_SUBJECT_DIGEST: subject },
    });
    assert.equal(result.error, undefined);
    return { code: result.status, result: JSON.parse(result.stdout) };
  };
  assert.equal(run(good).result.status, "passed");
  const faulty = run(Buffer.from("int main(void) { return missing_symbol; }\n"));
  assert.equal(faulty.code, 1); assert.equal(faulty.result.findings[0].rule_id, "native.observer-compile");
  assert.equal(run(good).result.status, "passed");
  assert.equal(run(good, true).result.status, "failed");
});

test("native volume observation preserves an object's identity through a rename and binds replacements separately", {
  skip: process.platform !== "darwin",
}, t => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "native-volume-fixture-")));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const observer = join(directory, "observer");
  execFileSync("/usr/bin/xcrun", ["clang", "-O2", "-Wall", "-Wextra", "-Werror",
    fileURLToPath(new URL("../native/process-observer.c", import.meta.url)), "-o", observer], { timeout: 30_000 });
  const path = join(directory, "checkout"), moved = join(directory, "previous-checkout");
  mkdirSync(path);
  const original = observeFilesystemObject(path, observer);
  assert.ok(original);
  assert.match(original.volume, /^[a-f0-9-]{36}$/u);
  renameSync(path, moved);
  assert.deepEqual(observeFilesystemObject(moved, observer), original);
  symlinkSync(moved, path);
  assert.throws(() => observeFilesystemObject(path, observer), /not canonical/u);
  rmSync(path);
  mkdirSync(path);
  const replacement = observeFilesystemObject(path, observer);
  assert.equal(replacement?.volume, original.volume);
  assert.notDeepEqual(replacement, original);
});
