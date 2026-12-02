import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileDigest } from "../src/core.ts";
import { MnemosConnectionLost, MnemosEvidenceClient } from "../src/mnemos-evidence-client.ts";

test("a cancelled graph RPC drains its reply and leaves concurrent callers on the same owner", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "graph-stdio-drain-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const executable = join(root, "native-protocol.sh");
  const script = join(root, "fixture.mjs");
  // Use the normal binary's exact path even when it is outside the owner's minimal PATH.
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  writeFileSync(executable, `#!/bin/sh\nexec ${quote(realpathSync(process.execPath))} ${quote(script)}\n`, { mode: 0o700 });
  writeFileSync(script, `
    import { createInterface } from "node:readline";
    import { setTimeout as delay } from "node:timers/promises";
    const hello = { version: 1, state: "ready" };
    const send = value => console.log(JSON.stringify(value));
    send(hello);
    let requests = 0;
    for await (const line of createInterface({ input: process.stdin })) {
      const request = JSON.parse(line);
      if (request.slot === "slow") await delay(140);
      send({ version: 1, id: request.id, state: "ok", commit: String(++requests) });
    }
  `);
  const outer = AbortSignal.timeout(5000);
  const client = await MnemosEvidenceClient.open({ executable, digest: fileDigest(executable), installation: randomUUID() }, outer);
  try {
    const cancel = new AbortController();
    const first = client.request("project", { operation: "checkpoint", slot: "slow" }, cancel.signal);
    const preCancelled = new AbortController();
    const skipped = client.request("project", { operation: "checkpoint", slot: "skipped" }, preCancelled.signal);
    const second = client.request("project", { operation: "checkpoint", slot: "fast" }, outer);
    const failed = Promise.all([assert.rejects(first, MnemosConnectionLost), assert.rejects(skipped, MnemosConnectionLost)]);
    preCancelled.abort();
    await delay(20);
    cancel.abort();
    await failed;
    assert.equal((await second).commit, "2");
    assert.equal((await client.request("project", { operation: "checkpoint", slot: "last" }, outer)).commit, "3");
  } finally { await client.close(); }
});
