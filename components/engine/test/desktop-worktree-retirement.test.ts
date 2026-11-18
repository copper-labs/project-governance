/** Verify native worktree retention, removal and recovery on disposable Git checkouts. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { closeSync, cpSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { desktopGitEnvironment } from "../src/desktop-git-configuration.ts";
import { inspectDesktopWorktreeRetirement, observeDesktopWorktreeRemoval, observeDesktopWorktreeRetirement, prepareDesktopWorktreeRetirement, reconcileDesktopWorktreeRemoval,
  readDesktopWorktreeRetirementFile, removeDesktopWorktreeRetirement, restoreDesktopWorktreeRetirement,
  stageDesktopWorktreeRetirement } from "../src/desktop-worktree-retirement.ts";
import { durableJson } from "../src/core.ts";
import { checkRunRoot } from "../src/check-run.ts";

import { desktopWorktreeFixture as fixture } from "./fixtures/desktop-worktree-fixture.ts";

const nativeRetirement = { skip: process.platform !== "darwin" ||
  !existsSync(new URL("../../../dist/engine/assets/native/process-observer", import.meta.url)) };

test("retirement inspection requires the exact source tip to be in the retained destination history", t => {
  const f = fixture(t);
  mkdirSync(join(f.source, "nested"));
  const source = f.commit(f.source, "nested/result.txt", "keep this result\n");
  const target = f.commit(f.target, "primary.txt", "primary work\n");
  assert.throws(() => inspectDesktopWorktreeRetirement(source, target.ref), /retirement-unintegrated/u);
  f.git(f.target, "merge", "--no-edit", source.ref);
  const merged = f.tip(f.target);
  writeFileSync(join(f.target, "primary.txt"), "current unrelated primary edit\n");
  const inspection = inspectDesktopWorktreeRetirement(source, merged.ref);
  assert.deepEqual(inspection, { files: 3,
    apparentBytes: String(Buffer.byteLength("scratch\nbase\nkeep this result\n")),
    allocatedBytes: inspection.allocatedBytes, sourceCommit: source.commit, integratedCommit: merged.commit });
  assert.ok(BigInt(inspection.allocatedBytes) >= 0n);
  assert.equal(f.git(f.source, "rev-parse", "HEAD"), source.commit);
  assert.equal(f.git(f.target, "rev-parse", "HEAD"), merged.commit);
  assert.equal(readFileSync(join(f.target, "primary.txt"), "utf8"), "current unrelated primary edit\n");
});

test("retirement ancestry ignores Git replacement objects", t => {
  const f = fixture(t), source = f.commit(f.source, "task.txt", "not integrated\n");
  const tree = f.git(f.target, "rev-parse", "HEAD^{tree}");
  const replacement = f.git(f.target, "commit-tree", tree, "-p", source.commit, "-m", "Replacement history");
  f.git(f.target, "replace", f.base.commit, replacement);
  const environment = desktopGitEnvironment({});
  delete environment.GIT_NO_REPLACE_OBJECTS;
  assert.doesNotThrow(() => execFileSync("/usr/bin/git", ["merge-base", "--is-ancestor", source.commit, f.base.commit],
    { cwd: f.target, env: environment, stdio: "pipe" }));
  assert.throws(() => inspectDesktopWorktreeRetirement(source, f.base.ref), /retirement-unintegrated/u);
});

test("retirement inspection preserves ignored files, empty directories and aliased data", t => {
  const f = fixture(t), source = f.tip(f.source);
  const inspect = () => inspectDesktopWorktreeRetirement(source, f.base.ref);
  const ignored = join(f.source, "scratch");
  writeFileSync(ignored, "irreplaceable local data\n");
  assert.equal(f.git(f.source, "status", "--porcelain=v1"), "");
  assert.throws(inspect, /retirement-unclassified-files/u);
  assert.equal(readFileSync(ignored, "utf8"), "irreplaceable local data\n");
  rmSync(ignored);
  const empty = join(f.source, "empty");
  mkdirSync(empty);
  assert.throws(inspect, /retirement-unclassified-files/u);
  assert.ok(existsSync(empty));
  rmSync(empty, { recursive: true });
  const alias = join(f.target, "alias");
  linkSync(join(f.source, "shared.txt"), alias);
  assert.throws(inspect, /retirement-unclassified-files/u);
  assert.equal(readFileSync(alias, "utf8"), "base\n");
});

test("retirement inspection refuses locked, detached, primary and dirty checkouts", t => {
  const f = fixture(t), source = f.tip(f.source);
  const inspect = () => inspectDesktopWorktreeRetirement(source, f.base.ref);
  assert.throws(() => inspectDesktopWorktreeRetirement(f.base, source.ref), /retirement-linked-required/u);
  f.git(f.target, "worktree", "lock", f.source);
  assert.throws(inspect, /integration-source-unavailable/u);
  f.git(f.target, "worktree", "unlock", f.source);
  f.git(f.source, "update-index", "--skip-worktree", "shared.txt");
  writeFileSync(join(f.source, "shared.txt"), "hidden work\n");
  assert.throws(inspect, /integration-source-dirty/u);
  f.git(f.source, "update-index", "--no-skip-worktree", "shared.txt");
  f.git(f.source, "restore", "--", "shared.txt");
  f.git(f.source, "switch", "--detach");
  assert.throws(inspect, /requires a branch/u);
});

test("retirement inspection can recheck the same checkout after a native move and preserve late files", t => {
  const f = fixture(t), source = f.tip(f.source);
  const keptBranch = f.git(f.source, "rev-parse", "--verify", source.ref);
  const original = statSync(f.source, { bigint: true });
  assert.equal(inspectDesktopWorktreeRetirement(source, f.base.ref).sourceCommit, source.commit);
  const privateRoot = join(f.target, "..", "private");
  mkdirSync(privateRoot, { mode: 0o700 });
  const staged = join(privateRoot, "checkout");
  f.git(f.target, "worktree", "move", "--", f.source, staged);
  assert.equal(existsSync(f.source), false);
  const relocated = statSync(staged, { bigint: true });
  assert.deepEqual([relocated.dev, relocated.ino, relocated.birthtimeNs], [original.dev, original.ino, original.birthtimeNs]);
  const late = join(staged, "scratch");
  writeFileSync(late, "late ignored file\n");
  assert.throws(() => inspectDesktopWorktreeRetirement({ ...source, root: staged }, f.base.ref), /retirement-unclassified-files/u);
  f.git(f.target, "worktree", "move", "--", staged, f.source);
  assert.equal(readFileSync(join(f.source, "scratch"), "utf8"), "late ignored file\n");
  assert.equal(f.git(f.target, "rev-parse", "--verify", source.ref), keptBranch);
});

test("retirement relocation replays a persisted intent and restores new files without losing the branch", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const journal = join(f.source, "..", "retirement.json");
  const hookMarker = join(f.target, "..", "reference-hook-ran");
  writeFileSync(join(intent.common, "hooks", "reference-transaction"),
    `#!/bin/sh\ntouch "${hookMarker}"\n`, { mode: 0o700 });
  durableJson(journal, intent);
  const recover = () => JSON.parse(readFileSync(journal, "utf8")) as typeof intent;
  assert.equal(observeDesktopWorktreeRetirement(recover()).state, "original");
  const result = stageDesktopWorktreeRetirement(recover());
  assert.equal(result.state, "staged");
  const retained = `refs/ply/retirements/${intent.operation}`;
  assert.equal(f.git(f.target, "show-ref", "--hash", "--verify", retained), source.commit);
  assert.ok(existsSync(join(intent.admin, "locked")));
  assert.equal(existsSync(f.source), false);
  assert.deepEqual(stageDesktopWorktreeRetirement(recover()), result);
  writeFileSync(join(result.staged, "shared.txt"), "BASE\n");
  assert.throws(() => stageDesktopWorktreeRetirement(recover()), /retirement-document-bytes-unconfirmed/u);
  writeFileSync(join(result.staged, "scratch"), "late ignored file\n");
  writeFileSync(join(result.staged, "shared.txt"), "late tracked edit\n");
  assert.equal(restoreDesktopWorktreeRetirement(recover()).state, "original");
  assert.equal(restoreDesktopWorktreeRetirement(recover()).state, "original");
  assert.equal(existsSync(result.staged), false);
  assert.equal(existsSync(join(intent.admin, "locked")), false);
  assert.throws(() => f.git(f.target, "show-ref", "--exists", retained), { status: 2 });
  assert.equal(existsSync(hookMarker), false);
  assert.equal(readFileSync(join(f.source, "scratch"), "utf8"), "late ignored file\n");
  assert.equal(readFileSync(join(f.source, "shared.txt"), "utf8"), "late tracked edit\n");
  assert.equal(f.git(f.target, "show-ref", "--hash", "--verify", source.ref), source.commit);
});

test("retirement relocation refuses stale or occupied paths and rolls back an interrupted move", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const { staged } = observeDesktopWorktreeRetirement(intent);
  const updated = f.commit(f.target, "target.txt", "later tip\n");
  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-target-changed/u);
  const current = prepareDesktopWorktreeRetirement(source, updated.ref, randomUUID(), f.evidenceState);
  const moved = stageDesktopWorktreeRetirement(current);
  mkdirSync(f.source);
  writeFileSync(join(f.source, "unrelated"), "keep this\n");
  assert.throws(() => restoreDesktopWorktreeRetirement(current), /retirement-location-unconfirmed/u);
  assert.equal(readFileSync(join(f.source, "unrelated"), "utf8"), "keep this\n");
  assert.ok(existsSync(moved.staged));
  rmSync(f.source, { recursive: true });
  // Model the same interruption during restoration, when Git still names the staged path.
  renameSync(moved.staged, f.source);
  assert.deepEqual(observeDesktopWorktreeRetirement(current),
    { state: "interrupted", staged: moved.staged, root: f.source, registered: moved.staged });
  assert.equal(restoreDesktopWorktreeRetirement(current).state, "original");
  const originalBacklink = readFileSync(join(intent.admin, "gitdir"));
  // Model a crash after the filesystem rename but before Git has updated its native backlink.
  f.git(f.source, "worktree", "lock", "--reason", `desktop-retirement:${intent.operation}`, "--", f.source);
  renameSync(f.source, staged);
  f.git(f.target, "worktree", "prune", "--expire", "now");
  assert.ok(existsSync(intent.admin));
  assert.deepEqual(observeDesktopWorktreeRetirement(intent), { state: "interrupted", staged, root: staged, registered: f.source });
  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-location-unconfirmed/u);
  writeFileSync(join(staged, "scratch"), "late interrupted edit\n");
  assert.equal(restoreDesktopWorktreeRetirement(intent).state, "original");
  assert.equal(readFileSync(join(f.source, "scratch"), "utf8"), "late interrupted edit\n");
  assert.deepEqual(readFileSync(join(intent.admin, "gitdir")), originalBacklink);
  assert.equal(existsSync(staged), false);
  assert.equal(existsSync(join(intent.admin, "locked")), false);
});

test("retirement file lookup uses the exact recorded commit after the checkout is gone", nativeRetirement, t => {
  const f = fixture(t);
  const path = "guide[1].md";
  f.commit(f.source, path, "Saved draft\n");
  f.commit(f.source, "Same text.md", "Saved draft\n");
  f.commit(f.source, "Empty.md", "");
  const source = f.commit(f.source, "oversized.txt", "x".repeat(1024 * 1024 + 1));
  f.git(f.target, "merge", "--ff-only", source.ref);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const read = (name: string) => readDesktopWorktreeRetirementFile(intent, f.target, name);
  const staged = stageDesktopWorktreeRetirement(intent);
  const retained = `refs/ply/retirements/${intent.operation}`;
  assert.equal(staged.state, "staged");
  assert.equal(read(path).toString(), "Saved draft\n");
  // Exercise readback independently of the future automatic remover.
  f.git(f.target, "worktree", "unlock", "--", staged.staged);
  f.git(f.target, "worktree", "remove", "--", staged.staged);
  assert.equal(existsSync(f.source), false);
  f.git(f.target, "switch", "-qc", "replacement", f.base.commit);
  const changed = f.commit(f.target, path, "Updated in main\n");
  f.git(f.target, "update-ref", f.base.ref, changed.commit, source.commit);
  f.git(f.target, "update-ref", source.ref, changed.commit, source.commit);
  f.git(f.target, "reflog", "expire", "--expire=now", "--all");
  f.git(f.target, "pack-refs", "--all", "--prune");
  f.git(f.target, "gc", "--prune=now");
  f.git(f.target, "update-ref", `refs/replace/${source.commit}`, changed.commit);
  const environment = desktopGitEnvironment({});
  delete environment.GIT_NO_REPLACE_OBJECTS;
  assert.equal(execFileSync("/usr/bin/git", ["show", `${source.commit}:${path}`],
    { cwd: f.target, env: environment, encoding: "utf8", stdio: "pipe" }), "Updated in main\n");
  assert.equal(read(path).toString(), "Saved draft\n");
  for (const name of ["", "/outside.md", "../shared.txt", "guide*.md", "oversized.txt", "absent.md"])
    assert.throws(() => read(name), /retirement-document-unavailable/u);
  const other = join(f.target, "..", "other");
  cpSync(f.target, other, { recursive: true });
  assert.throws(() => readDesktopWorktreeRetirementFile(intent, other, path), /retirement-document-unavailable/u);
  f.git(f.target, "update-ref", retained, changed.commit, source.commit);
  assert.throws(() => read(path), /retirement-document-unavailable/u);
});

test("retirement leaves foreign references alone and restores an exact pre-move pin", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source), operation = randomUUID();
  const retained = `refs/ply/retirements/${operation}`;
  f.git(f.target, "symbolic-ref", retained, source.ref);
  const prepare = () => prepareDesktopWorktreeRetirement(source, f.base.ref, operation, f.evidenceState);
  assert.throws(prepare, /retirement-reference-unconfirmed/u);
  assert.equal(f.git(f.target, "symbolic-ref", retained), source.ref);
  f.git(f.target, "symbolic-ref", "--delete", retained);

  const intent = prepare();
  f.git(f.target, "update-ref", retained, source.commit);
  f.git(f.target, "pack-refs", "--all", "--prune");
  assert.equal(restoreDesktopWorktreeRetirement(intent).state, "original");
  assert.throws(() => f.git(f.target, "show-ref", "--exists", retained), { status: 2 });

  f.git(f.target, "symbolic-ref", retained, source.ref);
  assert.throws(() => restoreDesktopWorktreeRetirement(intent), /retirement-reference-unconfirmed/u);
  assert.equal(f.git(f.target, "symbolic-ref", retained), source.ref);
  f.git(f.target, "symbolic-ref", "--delete", retained);

  const other = f.commit(f.target, "other.txt", "Different commit\n");
  f.git(f.target, "update-ref", retained, other.commit);
  assert.throws(() => restoreDesktopWorktreeRetirement(intent), /retirement-reference-unconfirmed/u);
  assert.equal(f.git(f.target, "show-ref", "--hash", "--verify", retained), other.commit);
  assert.equal(f.tip(f.source).commit, source.commit);
});

test("retirement refuses to depend on another repository's object retention", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const prepare = () => prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const intent = prepare();
  const alternate = join(f.target, "..", "alternate");
  f.git(f.target, "init", "--quiet", alternate);
  writeFileSync(join(intent.common, "objects", "info", "alternates"), join(alternate, ".git", "objects") + "\n");
  assert.throws(prepare, /retirement-external-object-store/u);
  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-external-object-store/u);
  assert.equal(f.git(f.target, "for-each-ref", "refs/ply/retirements/"), "");
  assert.equal(restoreDesktopWorktreeRetirement(intent).state, "original");
});

test("retirement preserves preview bytes that Git's clean check normalizes", nativeRetirement, t => {
  const f = fixture(t), path = "published.md";
  const original = "a\r\n".repeat(400_000);
  f.commit(f.source, ".gitattributes", "published.md text eol=crlf\n");
  const source = f.commit(f.source, path, original);
  f.git(f.target, "merge", "--ff-only", source.ref);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const retained = `refs/ply/retirements/${intent.operation}`;
  assert.equal(f.git(f.source, "status", "--porcelain"), "");
  assert.equal(statSync(join(f.source, path)).size, 1_200_000);
  assert.equal(f.git(f.source, "cat-file", "-s", `HEAD:${path}`), "800000");
  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-document-bytes-unconfirmed/u);
  assert.throws(() => f.git(f.target, "show-ref", "--exists", retained), { status: 2 });
  assert.equal(readFileSync(join(f.source, path), "utf8"), original);
  assert.equal(existsSync(join(intent.admin, "locked")), false);
});

test("retirement recheck preserves a live original when its Git blob disappears", nativeRetirement, t => {
  const f = fixture(t), path = "report.md", original = "Only the checkout still has these bytes\n";
  const source = f.commit(f.source, path, original);
  f.git(f.target, "merge", "--ff-only", source.ref);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  assert.equal(stageDesktopWorktreeRetirement(intent).state, "staged");
  const blob = f.git(f.target, "rev-parse", `${source.commit}:${path}`);
  rmSync(join(intent.common, "objects", blob.slice(0, 2), blob.slice(2)));

  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-document-bytes-unconfirmed/u);
  assert.equal(restoreDesktopWorktreeRetirement(intent).state, "original");
  assert.equal(readFileSync(join(f.source, path), "utf8"), original);
});

test("retirement refuses when the checkout's actual name differs from Git's clean tracked name", nativeRetirement, t => {
  const f = fixture(t);
  const source = f.commit(f.source, "Guide.md", "# Original\n");
  if (!existsSync(join(f.source, "guide.md"))) { t.skip("Fixture requires a case-insensitive volume"); return; }
  f.git(f.target, "merge", "--ff-only", source.ref);
  renameSync(join(f.source, "Guide.md"), join(f.source, "rename.md"));
  renameSync(join(f.source, "rename.md"), join(f.source, "GUIDE.md"));
  assert.equal(f.git(f.source, "status", "--porcelain"), "");
  assert.throws(() => prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState),
    /retirement-unclassified-files/u);
  assert.equal(f.git(f.target, "for-each-ref", "refs/ply/retirements/"), "");
});

test("retirement relocation keeps another owner’s lock and a stale destination registration", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const { staged } = observeDesktopWorktreeRetirement(intent);
  f.git(f.source, "worktree", "lock", "--reason", "Other owner", "--", f.source);
  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-location-unconfirmed/u);
  assert.throws(() => restoreDesktopWorktreeRetirement(intent), /retirement-location-unconfirmed/u);
  assert.match(f.git(f.target, "worktree", "list", "--porcelain"), /locked Other owner/u);
  f.git(f.source, "worktree", "unlock", "--", f.source);
  f.git(f.target, "worktree", "add", "-qb", "other", staged);
  const foreignAdmin = f.git(staged, "rev-parse", "--absolute-git-dir");
  renameSync(staged, join(staged, "..", "other-location"));
  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-location-unconfirmed/u);
  assert.ok(existsSync(foreignAdmin));
  assert.equal(restoreDesktopWorktreeRetirement(intent).state, "original");
});

test("retirement relocation rechecks new plan holds before acquiring the Git lock", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const key = "a".repeat(64), proof = `sha256:${key}`;
  const directory = join(checkRunRoot(f.evidenceState), "plan-original-holds");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const hold = join(directory, key + ".json");
  durableJson(hold, { version: 1, scope: proof, gitDirectory: intent.administration,
    holds: [{ runId: randomUUID(), resultDigest: proof, declaration: proof, itemId: "B1.Verify" }] });
  assert.throws(() => stageDesktopWorktreeRetirement(intent), /retirement-evidence-held/u);
  assert.equal(readFileSync(join(f.source, "shared.txt"), "utf8"), "base\n");
  assert.equal(existsSync(join(intent.admin, "locked")), false);
  assert.ok(existsSync(hold));
  rmSync(hold);
  assert.equal(stageDesktopWorktreeRetirement(intent).state, "staged");
  durableJson(hold, { version: 1, scope: proof, gitDirectory: intent.administration,
    holds: [{ runId: randomUUID(), resultDigest: proof, declaration: proof, itemId: "B1.Verify" }] });
  assert.throws(() => removeDesktopWorktreeRetirement(intent, f.target, () => assert.fail("Evidence is still held")),
    /retirement-evidence-held/u);
  assert.ok(existsSync(hold));
  assert.equal(restoreDesktopWorktreeRetirement(intent).state, "original");
});

test("retirement removal holds a live file reader and removes a known idle checkout without force", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const { staged } = stageDesktopWorktreeRetirement(intent);
  const fd = openSync(join(staged, "shared.txt"), "r");
  try {
    assert.throws(() => removeDesktopWorktreeRetirement(intent, f.target, () => assert.fail("Reader is still open")),
      /retirement-observed-reader/u);
  } finally { closeSync(fd); }
  assert.equal(existsSync(join(intent.admin, "locked")), true);
  assert.equal(observeDesktopWorktreeRemoval(intent, f.target).state, "unresolved");

  let prepared = false;
  const removed = removeDesktopWorktreeRetirement(intent, f.target, () => { prepared = true; });
  assert.equal(prepared, true);
  assert.deepEqual(removed, { state: "removed", commit: source.commit });
  assert.deepEqual(observeDesktopWorktreeRemoval(intent, f.target), removed);
  assert.equal(existsSync(staged), false);
  assert.equal(f.git(f.target, "show-ref", "--hash", "--verify", source.ref), source.commit);
  assert.equal(readDesktopWorktreeRetirementFile(intent, f.target, "shared.txt").toString(), "base\n");
});

function insertAtNativeRemoval(t: TestContext, path: string, content: string, remove: () => unknown) {
  const original = childProcess.spawnSync;
  const mock = t.mock.method(childProcess, "spawnSync", (...args: Parameters<typeof original>) => {
    if (args[0] === "/usr/bin/sandbox-exec") writeFileSync(path, content);
    return original(...args);
  });
  syncBuiltinESMExports();
  try { return remove(); }
  finally { mock.mock.restore(); syncBuiltinESMExports(); }
}

test("retirement removal cannot unlink an ignored file arriving after its final scan", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const { staged } = stageDesktopWorktreeRetirement(intent);
  assert.throws(() => insertAtNativeRemoval(t, join(staged, "scratch"), "Unique late bytes\n",
    () => removeDesktopWorktreeRetirement(intent, f.target, () => {})), /retirement-location-unconfirmed/u);
  assert.equal(readFileSync(join(staged, "scratch"), "utf8"), "Unique late bytes\n");
  assert.ok(existsSync(join(intent.admin, "logs", "HEAD")));
  assert.equal(observeDesktopWorktreeRemoval(intent, f.target).state, "unresolved");
  assert.equal(readDesktopWorktreeRetirementFile(intent, f.target, "shared.txt").toString(), "base\n");
});

test("retirement recovery relocks and restores an intact checkout after a normal non-forced refusal", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const { staged } = stageDesktopWorktreeRetirement(intent);
  assert.throws(() => insertAtNativeRemoval(t, join(staged, "new-untracked.txt"), "Late work in progress\n",
    () => removeDesktopWorktreeRetirement(intent, f.target, () => {})), /retirement-location-unconfirmed/u);
  assert.equal(existsSync(join(intent.admin, "locked")), false);
  assert.deepEqual(reconcileDesktopWorktreeRemoval(intent, f.target), { state: "restored", commit: source.commit });
  assert.equal(readFileSync(join(f.source, "new-untracked.txt"), "utf8"), "Late work in progress\n");
  assert.equal(existsSync(staged), false);
  assert.equal(f.git(f.target, "for-each-ref", "refs/ply/retirements/"), "");
  assert.deepEqual(reconcileDesktopWorktreeRemoval(intent, f.target), { state: "restored", commit: source.commit });
});

test("retirement recovery holds a partial checkout that lost its Gitfile", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  const { staged } = stageDesktopWorktreeRetirement(intent);
  f.git(f.target, "worktree", "unlock", "--", staged);
  rmSync(join(staged, ".git"));
  assert.throws(() => reconcileDesktopWorktreeRemoval(intent, f.target));
  assert.equal(readFileSync(join(staged, "shared.txt"), "utf8"), "base\n");
  assert.equal(existsSync(join(intent.admin, "gitdir")), true);
  assert.equal(existsSync(f.source), false);
});

test("retirement removal refuses commits held only by worktree administration data", nativeRetirement, t => {
  const f = fixture(t), source = f.tip(f.source);
  const intent = prepareDesktopWorktreeRetirement(source, f.base.ref, randomUUID(), f.evidenceState);
  stageDesktopWorktreeRetirement(intent);
  const tree = f.git(f.target, "rev-parse", "HEAD^{tree}");
  const detached = f.git(f.target, "commit-tree", tree, "-p", source.commit, "-m", "Previous detached work");
  writeFileSync(join(intent.admin, "ORIG_HEAD"), detached + "\n");
  assert.throws(() => removeDesktopWorktreeRetirement(intent, f.target, () => assert.fail("Unique history")),
    /retirement-unique-git-history/u);
  assert.equal(restoreDesktopWorktreeRetirement(intent).state, "original");
  assert.equal(readFileSync(join(intent.admin, "ORIG_HEAD"), "utf8"), detached + "\n");
});
