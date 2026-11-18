/** The native observer must preserve process identity without adding command execution authority. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, mkdtempSync, openSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { lockPrivateDirectory } from "../src/filesystem-object.ts";
import { commandEnvironment, processFingerprint } from "../src/process-owner.ts";

test("macOS native process observer matches the established fingerprint and sees its caller", { skip: process.platform !== "darwin" }, () => {
  const helper = resolve("dist/engine/assets/native/process-observer");
  const snapshot = execFileSync(helper, ["snapshot", String(process.pid)], { encoding: "utf8" }).trim();
  const match = /^(.*\S)\s+(\S+)$/u.exec(snapshot);
  assert.ok(match);
  assert.equal(match[1], processFingerprint(process.pid));
  const rows = execFileSync(helper, ["list"], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).trim().split("\n");
  assert.ok(rows.every(row => /^\d+ \d+ \d+ [IRSTZ?]$/u.test(row)));
  assert.ok(rows.some(row => row.startsWith(`${process.pid} ${process.ppid} `)));
  assert.equal(spawnSync(helper, ["snapshot", "2; echo command"]).status, 2);
  assert.equal(spawnSync(helper, ["execute", "/bin/sh"]).status, 2);
});

test("a sandboxed native child retains directory exclusion after the owner closes its descriptor", { skip: process.platform !== "darwin" }, async t => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), "directory-exclusion-")));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  let owner: number | undefined = openSync(path, "r");
  const competing = openSync(path, "r");
  try {
    lockPrivateDirectory(owner);
    const child = spawn("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/bin/sh", "-c",
      'printf "ready\\n"; exec /bin/sleep 30'], { stdio: ["ignore", "pipe", "ignore", owner] });
    const done = once(child, "close");
    try {
      assert.ok(child.stdout);
      await Promise.race([once(child.stdout, "data"), done.then(() => assert.fail("Sandboxed child exited before readiness"))]);
      closeSync(owner);
      owner = undefined;
      assert.throws(() => lockPrivateDirectory(competing), { status: 1 });
    } finally { child.kill(); await done; }
    lockPrivateDirectory(competing);
  } finally {
    if (owner !== undefined) closeSync(owner);
    closeSync(competing);
  }
});


test("detached native work preserves its explicit canonical state root", () => {
  const before = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = "/tmp/canonical-state-fixture";
  try { assert.equal(commandEnvironment({}).XDG_STATE_HOME, "/tmp/canonical-state-fixture"); }
  finally { if (before === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = before; }
});
