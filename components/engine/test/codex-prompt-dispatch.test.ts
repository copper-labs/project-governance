import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import { codexDesignWorker, codexRepairWorker } from "../src/codex-repair-dispatch.ts";
import { assertCodexAccessAvailable, type CodexDesignPacket, type CodexRepairPacket } from "../src/codex-repair-native.ts";
import { digest } from "../src/core.ts";

test("an isolated Codex turn refuses an expiring access token or a different workspace", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "codex-access-check-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const authFile = join(root, "auth.json"), native = { authFile, executable: process.execPath,
    executableDigest: digest("fixture"), version: "fixture" };
  const now = Math.floor(Date.now() / 1000);
  const write = (exp: number, workspace = "expected-workspace") => {
    const payload = Buffer.from(JSON.stringify({ exp, "https://api.openai.com/auth": { chatgpt_account_id: workspace } })).toString("base64url");
    writeFileSync(authFile, JSON.stringify({ auth_mode: "chatgpt",
      tokens: { access_token: "fixture." + payload + ".fixture", account_id: "expected-workspace" } }), { mode: 0o600 });
  };
  write(now + 3600);
  assert.doesNotThrow(() => assertCodexAccessAvailable(native, 60_000));
  write(now + 60);
  assert.throws(() => assertCodexAccessAvailable(native, 60_000), /subscription-refresh-required/);
  write(now + 3600, "other-workspace");
  assert.throws(() => assertCodexAccessAvailable(native, 60_000), /subscription-refresh-required/);
});

test("an unsent Codex repair or design lacking the runtime fails before reserving a native command", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "codex-no-command-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = "fixture", grant = digest("grant"), route = "fixture-codex", resource = "fixture-reader", taskId = "fixture-task";
  const common = { native: { authFile: join(root, "auth.json"), executable: process.execPath,
    executableDigest: digest("fixture"), version: "fixture" }, model: "gpt-6.2-sol", effort: "high",
    speed: "fast", approval: { path: join(root, "routes.json"), digest: digest("routes") },
    subscriptionIdentity: digest("account"), workspace: root, prompt: "synthetic" } as const;
  const design = { workClass: "research", approval: digest("approval"), briefDigest: digest("brief") } as const;
  const repairJob = { codex: { ...common, path: "queue.mjs", permission: { path: root, project: taskId } } satisfies CodexRepairPacket,
    deadlineMs: 1000 };
  const designJob = { codex: { ...common, workClass: design.workClass } satisfies CodexDesignPacket, deadlineMs: 1000 };
  const binding = { id, taskId, revision: 1, route, resource }, target = join(root, "job");
  const base = { id, taskId, taskVersion: 1, assignmentId: id, routeId: route, resource, grant,
    state: "submitting", reason: "auto", authorization: null, leaseGeneration: 1, handle: null, receipt: null } as const;
  const cases = [
    { worker: codexRepairWorker(target, repairJob, grant, { ...binding, item: id, stage: "batch", planDigest: digest("plan") }),
      intent: { ...base, planDigest: digest("plan"), packetDigest: digest(repairJob) } },
    { worker: codexDesignWorker(target, designJob, grant, { ...binding, stage: design.workClass }),
      intent: { ...base, planDigest: null, design: { approval: design.approval, briefDigest: design.briefDigest }, packetDigest: digest(designJob) } },
  ] satisfies { worker: Pick<ReturnType<typeof codexDesignWorker>, "send" | "observe">; intent: DispatchIntent }[];
  for (const { worker, intent } of cases) {
    assert.equal((await worker.send(intent)).state, "not-started");
    assert.deepEqual(await worker.observe(intent), { state: "unknown" });
  }
});
