/** Native source validation must compile captured bytes and detect a real compiler failure. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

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
