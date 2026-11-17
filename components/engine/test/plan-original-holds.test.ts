import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { chmodSync, cpSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { fixture, path, replaceDeclaration, runFixtureCheck } from "./fixtures/plan-progress.ts";
import { bindCheckPayloadInventory, CHECK_PAYLOAD_MANIFEST, claimCheckPayload, inspectCheckPayload, setCheckPayloadHold } from "../src/check-payload.ts";
import { retireCheckPayload } from "../src/check-payload-retirement.ts";
import { updateImplementationProgress, type PlanProgressRequest } from "../src/plan-progress.ts";
import { ValidationSubject, resolveChangeScope } from "../src/change-subject.ts";
import { loadSubjectPacks } from "../src/pack-configuration.ts";
import { digest, durableJson } from "../src/core.ts";
import { CHECK_PAYLOAD_AVAILABILITY } from "../src/check-status.ts";

async function completedRun(t: TestContext) {
  const f = fixture();
  t.after(() => rmSync(f.directory, { recursive: true, force: true }));
  const absolute = join(f.root, path);
  writeFileSync(absolute, replaceDeclaration(f.current().content, declaration => {
    declaration.batches[0]!.items[1]!.check!.retain_original = true;
  }));
  const change = (updates: PlanProgressRequest["updates"]) =>
    ({ version: 1 as const, expected_digest: f.current().digest, batch: "B1", updates });
  f.update(change([{ id: "B1.I", completed: true }]));
  const result = await runFixtureCheck(f);
  assert.equal(result.status, "passed");
  const root = join(f.directory, "runs"), runId = result.run_id;
  const scope = { root, runId, workspace: f.root };
  const observe = () => {
    const observed = inspectCheckPayload(root, runId, f.root);
    assert.equal(observed.state, "observed");
    return observed;
  };
  const accept = change([{ id: "B1.V", completed: true, run_id: runId }]);
  return { f, absolute, root, runId, scope, observe, accept, change };
}

test("an explicit original stays held through acceptance and closeout releases only the plan's hold", async t => {
  const { f, scope, observe, accept, change } = await completedRun(t);
  const resultPath = join(scope.root, scope.runId, "result.json"), original = readFileSync(resultPath);
  const inventory = observe().identity;
  const release = { kind: "release", id: "release-fixture" } as const;
  f.update(accept);
  const [acceptance] = observe().holds;
  assert.ok(acceptance?.kind === "acceptance" && acceptance.id.startsWith("plan:"));
  assert.throws(() => retireCheckPayload({ ...scope, inventory, operationId: randomUUID() }), /retained hold/);
  setCheckPayloadHold({ ...scope, inventory, hold: release, retain: true });
  assert.equal(f.update(accept).status, "unchanged");
  assert.deepEqual(observe().holds, [acceptance, release]);
  f.update(change([{ id: "B1.C", completed: true }]));
  assert.deepEqual(observe().holds, [release]);
  assert.ok(f.current().slots.get("B1.V")?.completed);
  assert.deepEqual(readFileSync(resultPath), original);
  f.update(change([{ id: "B1.C", completed: false, reason: "Reopen acceptance" }]));
  assert.deepEqual(observe().holds, [release, acceptance]);
  f.update(change([{ id: "B1.V", completed: false, reason: "The candidate needs a new check" }]));
  assert.deepEqual(observe().holds, [release]);
});

test("a replacement gets its own hold before the original acceptance hold is released", async t => {
  const { f, root, observe, accept, change } = await completedRun(t);
  f.update(accept);
  const [before] = observe().holds;
  assert.ok(before);
  const replacement = await runFixtureCheck(f);
  assert.equal(replacement.status, "passed");
  f.update(change([{ id: "B1.V", completed: true, run_id: replacement.run_id }]));
  const current = inspectCheckPayload(root, replacement.run_id, f.root);
  assert.equal(current.state, "observed");
  assert.deepEqual(current.holds, [before]);
  assert.deepEqual(observe().holds, []);
  assert.equal(f.current().slots.get("B1.V")?.evidence.length, 2);
});

test("publication failure keeps the exact hold and a retry does not duplicate it", async t => {
  const { f, absolute, observe, accept } = await completedRun(t);
  const original = readFileSync(absolute);
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === absolute) {
      assert.equal(observe().holds[0]?.kind, "acceptance");
      throw Object.assign(new Error("Fixture storage full"), { code: "ENOSPC" });
    }
    return rename(from, to);
  };
  syncBuiltinESMExports();
  try { assert.throws(() => f.update(accept), { code: "ENOSPC" }); }
  finally { fs.renameSync = rename; syncBuiltinESMExports(); }
  assert.deepEqual(readFileSync(absolute), original);
  const held = observe().holds;
  assert.equal(held.length, 1);
  assert.equal(f.update(accept).status, "updated");
  assert.deepEqual(observe().holds, held);
});

test("closeout reports a deferred hold release after publishing the plan", async t => {
  const { f, root, runId, observe, accept, change } = await completedRun(t);
  f.update(accept);
  const held = observe(), closeout = change([{ id: "B1.C", completed: true }]);
  {
    using competingHold = claimCheckPayload(join(root, runId), "hold");
    const closed = f.update(closeout);
    assert.equal(closed.status, "updated");
    assert.deepEqual(closed.pending_hold_releases, [{ run_id: runId, result_digest: held.manifest.result_digest,
      hold: held.holds[0], item_id: "B1.V" }]);
    assert.ok(f.current().slots.get("B1.C")?.completed);
    assert.equal(observe().holds[0]?.kind, "acceptance");
  }
  const recovered = f.update(closeout);
  assert.equal(recovered.status, "unchanged");
  assert.equal(recovered.pending_hold_releases, undefined);
  assert.deepEqual(observe().holds, []);
});

test("retry keeps the existing scope and checks any recorded volume identity", async t => {
  const { f, root, runId, observe, accept, change } = await completedRun(t);
  f.update(accept);
  const closeout = change([{ id: "B1.C", completed: true }]);
  {
    using competingHold = claimCheckPayload(join(root, runId), "hold");
    assert.equal(f.update(closeout).pending_hold_releases?.length, 1);
  }
  const directory = join(root, "plan-original-holds");
  const journals = readdirSync(directory);
  assert.equal(journals.length, 1);
  const journal = join(directory, journals[0]!);
  const { gitDirectory, ...legacy } = JSON.parse(readFileSync(journal, "utf8"));
  if (gitDirectory) {
    durableJson(journal, { ...legacy, gitDirectory: { ...gitDirectory, volume: randomUUID() } });
    assert.throws(() => f.update(closeout), /Git directory could not be confirmed/);
    assert.equal(observe().holds.length, 1);
  }
  durableJson(journal, legacy);
  assert.equal(f.update(closeout).pending_hold_releases, undefined);
  assert.deepEqual(observe().holds, []);
});

test("reopening while closeout release is pending keeps the same hold continuously", async t => {
  const { f, root, runId, observe, accept, change } = await completedRun(t);
  f.update(accept);
  const retained = observe().holds;
  {
    using competingHold = claimCheckPayload(join(root, runId), "hold");
    assert.equal(f.update(change([{ id: "B1.C", completed: true }])).pending_hold_releases?.length, 1);
  }
  const holdPath = join(root, runId, "payload-holds.json");
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (to === holdPath) assert.deepEqual(JSON.parse(readFileSync(holdPath, "utf8")).holds, retained);
  };
  syncBuiltinESMExports();
  try {
    const reopened = f.update(change([{ id: "B1.C", completed: false, reason: "Reopen acceptance" }]));
    assert.equal(reopened.pending_hold_releases, undefined);
  } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
  assert.deepEqual(observe().holds, retained);
});

test("unreadable retired evidence keeps its pending hold while other progress continues", async t => {
  const { f, root, runId, observe, accept, change } = await completedRun(t);
  f.update(accept);
  const intentPath = join(root, runId, "run.json"), original = readFileSync(intentPath);
  writeFileSync(intentPath, "{}");
  const closed = f.update(change([{ id: "B1.C", completed: true }]));
  const otherProgress = change([{ id: "B1.I", completed: true }]);
  const revised = f.update(otherProgress);
  assert.equal(closed.pending_hold_releases?.length, 1);
  assert.equal(revised.status, "updated");
  assert.deepEqual(revised.pending_hold_releases, closed.pending_hold_releases);
  writeFileSync(intentPath, original);
  assert.equal(f.update(otherProgress).pending_hold_releases, undefined);
  assert.deepEqual(observe().holds, []);
});

test("an unrelated edit replacing the published plan preserves the journal for the next update", async t => {
  const { f, absolute, observe, accept, change } = await completedRun(t);
  const edited = f.current().content.replace("Keep this exact prose.", "Revised plan prose.");
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (to === absolute) writeFileSync(absolute, edited);
  };
  syncBuiltinESMExports();
  try { assert.throws(() => f.update(accept), /Plan changed during original verification hold reconciliation/); }
  finally { fs.renameSync = rename; syncBuiltinESMExports(); }
  assert.equal(observe().holds.length, 1);
  f.update(change([{ id: "B1.I", completed: true }]));
  assert.deepEqual(observe().holds, []);
  assert.equal(f.current().slots.get("B1.V")?.completed, false);
  assert.match(f.current().content, /Revised plan prose/);
});

test("a legacy native check without an inventory cannot strand the next plan update", async t => {
  const { f, root, runId, accept, change } = await completedRun(t);
  rmSync(join(root, runId, CHECK_PAYLOAD_MANIFEST));
  assert.throws(() => f.update(accept), /Invalidate the item and run verification again/);
  assert.deepEqual(readdirSync(join(root, "plan-original-holds")), []);
  assert.equal(f.update(change([{ id: "B1.I", completed: true }])).status, "updated");
});

test("a sibling checkout can invalidate copied historical proof without releasing the original checkout's hold", async t => {
  const { f, root, observe, accept } = await completedRun(t);
  f.update(accept);
  const held = observe().holds, plan = f.current();
  const sibling = join(f.directory, "sibling");
  f.git("worktree", "add", "--detach", sibling, "HEAD");
  writeFileSync(join(sibling, path), plan.content);
  const scope = resolveChangeScope(sibling, { baseRef: "HEAD" }), subject = new ValidationSubject(sibling, scope);
  const result = updateImplementationProgress({ subject, scope, path, runsRoot: root,
    packs: loadSubjectPacks(subject, f.builtin), request: { version: 1, expected_digest: plan.digest, batch: "B1",
      updates: [{ id: "B1.V", completed: false, reason: "Verify in this checkout" }] } });
  assert.equal(result.status, "updated");
  assert.equal(result.pending_hold_releases, undefined);
  assert.deepEqual(observe().holds, held);
});

test("a replacement Git directory does not consume an earlier checkout's pending hold", async t => {
  const { f, root, runId, observe, accept, change } = await completedRun(t);
  f.update(accept);
  const [held] = observe().holds;
  const closeout = change([{ id: "B1.C", completed: true }]);
  {
    using competingHold = claimCheckPayload(join(root, runId), "hold");
    assert.equal(f.update(closeout).pending_hold_releases?.length, 1);
  }
  const gitDirectory = join(f.root, ".git"), former = join(f.directory, "former-git");
  renameSync(gitDirectory, former);
  cpSync(former, gitDirectory, { recursive: true });
  const next = f.update(change([{ id: "B1.C", completed: true }]));
  assert.equal(next.status, "updated");
  assert.deepEqual(observe().holds, [held]);
});

test("an interruption after renaming the plan keeps the original held until closeout is durably read back", async t => {
  const { f, absolute, observe, accept, change } = await completedRun(t);
  f.update(accept);
  const closeout = change([{ id: "B1.C", completed: true }]);
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (to === absolute) throw new Error("Fixture interrupted after rename");
  };
  syncBuiltinESMExports();
  try { assert.throws(() => f.update(closeout), /interrupted after rename/); }
  finally { fs.renameSync = rename; syncBuiltinESMExports(); }
  assert.equal(f.current().slots.get("B1.C")?.completed, true);
  assert.equal(observe().holds[0]?.kind, "acceptance");
  assert.equal(f.update(closeout).status, "unchanged");
  assert.deepEqual(observe().holds, []);
});

test("an invalidation can release a stale declaration's hold without qualifying changed files", async t => {
  const { f, absolute, scope, accept, change } = await completedRun(t);
  f.update(accept);
  writeFileSync(absolute, replaceDeclaration(f.current().content, declaration => {
    declaration.batches[0]!.items[1]!.requires = [];
  }));
  const snapshot = join(scope.root, scope.runId, "packet/change-packet.json");
  chmodSync(snapshot, 0o600);
  writeFileSync(snapshot, "Changed snapshot");
  f.update(change([{ id: "B1.V", completed: false, reason: "Rework the changed verification" }]));
  const bound = bindCheckPayloadInventory(scope.root, scope.runId, scope.workspace);
  assert.equal(bound.state, "bound");
  assert.deepEqual(bound.holds, []);
  assert.throws(() => inspectCheckPayload(scope.root, scope.runId, scope.workspace), /file changed/);
});

test("an idempotent update reestablishes a current requirement if its hold was absent", async t => {
  const { f, scope, observe, accept } = await completedRun(t);
  f.update(accept);
  const bound = observe(), hold = bound.holds[0]!;
  setCheckPayloadHold({ ...scope, inventory: bound.identity, hold, retain: false });
  assert.equal(f.update(accept).status, "unchanged");
  assert.deepEqual(observe().holds, [hold]);
});

test("reopening an acceptance with expired originals requires invalidating the affected proof", async t => {
  const { f, root, runId, observe, accept, change } = await completedRun(t);
  f.update(accept);
  f.update(change([{ id: "B1.C", completed: true }]));
  assert.deepEqual(observe().holds, []);
  const directory = join(root, runId);
  const result = JSON.parse(readFileSync(join(directory, "result.json"), "utf8"));
  durableJson(join(directory, CHECK_PAYLOAD_AVAILABILITY), { version: 1, run_id: runId, result_digest: digest(result), state: "expired" });
  const reopen = { id: "B1.C", completed: false, reason: "Reopen acceptance" };
  const closed = f.current().content;
  assert.throws(() => f.update(change([reopen])), /payload is expired/);
  assert.equal(f.current().content, closed);
  f.update(change([reopen, { id: "B1.V", completed: false, reason: "Run verification again" }]));
  assert.equal(f.current().slots.get("B1.V")?.completed, false);
});
