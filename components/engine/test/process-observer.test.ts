/** The native observer must preserve process identity without adding command execution authority. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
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


test("detached native work preserves its explicit canonical state root", () => {
  const before = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = "/tmp/canonical-state-fixture";
  try { assert.equal(commandEnvironment({}).XDG_STATE_HOME, "/tmp/canonical-state-fixture"); }
  finally { if (before === undefined) delete process.env.XDG_STATE_HOME; else process.env.XDG_STATE_HOME = before; }
});
