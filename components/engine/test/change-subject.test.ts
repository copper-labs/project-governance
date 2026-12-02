import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, renameSync, symlinkSync, mkdirSync, readFileSync, chmodSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ValidationSubject, resolveChangeScope, readSubjectSource, safeSubjectPath, subjectDigest, worktreeBytes } from "../src/change-subject.ts";

function repository() {
  const root = mkdtempSync(join(tmpdir(), "engine-subject-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
  writeFileSync(join(root, "code.ts"), "const value = 1;\n");
  writeFileSync(join(root, "rename.txt"), "retained content\n");
  writeFileSync(join(root, "delete.txt"), "obsolete\n");
  git("add", "."); git("commit", "-qm", "fixture base");
  return { root, git, close: () => rmSync(root, { recursive: true }) };
}

test("worktree capture ignores a stat-only change without refreshing the repository index", () => {
  const f = repository();
  try {
    const file = join(f.root, "code.ts"), index = join(f.root, ".git/index"), binary = join(f.root, "fixture.bin");
    const quoted = 'with "quotes".bin';
    const quotes = join(f.root, quoted);
    writeFileSync(binary, Buffer.from([0, 10, 255]));
    writeFileSync(quotes, Buffer.from([0, 1, 255]));
    f.git("config", "core.fileMode", "true");
    f.git("add", "fixture.bin", quoted);
    f.git("commit", "-qm", "Binary input");
    const original = readFileSync(index), timestamp = statSync(index, { bigint: true }).mtimeNs;
    utimesSync(file, new Date(10000), new Date(10000));
    utimesSync(binary, new Date(20000), new Date(20000));
    utimesSync(quotes, new Date(30000), new Date(30000));
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: "HEAD" }).records, []);
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: "HEAD", paths: ["fixture.bin"] }).records.map(record => record.path), ["fixture.bin"]);
    assert.deepEqual(readFileSync(index), original);
    assert.equal(statSync(index, { bigint: true }).mtimeNs, timestamp);
    chmodSync(file, 0o755);
    writeFileSync(binary, Buffer.from([0, 11, 255]));
    writeFileSync(quotes, Buffer.from([0, 2, 255]));
    writeFileSync(join(f.root, "delete.txt"), "");
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: "HEAD" }).records.map(record => record.path),
      ["code.ts", "delete.txt", "fixture.bin", quoted]);
    assert.deepEqual(readFileSync(index), original);
  } finally { f.close(); }
});

test("a path with a space retains its changed lines in all comparison modes", () => {
  const f = repository();
  try {
    const path = "folder/a b.txt";
    mkdirSync(join(f.root, "folder"));
    writeFileSync(join(f.root, path), "existing\n");
    f.git("add", path);
    f.git("commit", "-qm", "Add spaced input");
    const base = f.git("rev-parse", "HEAD");
    writeFileSync(join(f.root, path), "existing\nchanged\n");
    const ranges = [{ start: 2, end: 2 }];
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: base }).records[0]?.changed_ranges, ranges);
    f.git("add", path);
    assert.deepEqual(resolveChangeScope(f.root, { staged: true }).records[0]?.changed_ranges, ranges);
    f.git("commit", "-qm", "Edit spaced input");
    const candidateRef = f.git("rev-parse", "HEAD");
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: base, candidateRef }).records[0]?.changed_ranges, ranges);
    f.git("config", "core.fileMode", "true");
    chmodSync(join(f.root, path), 0o755);
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: "HEAD" }).records.map(record => record.path), [path]);
  } finally { f.close(); }
});

test("added content resembling a patch label cannot redirect later hunks", () => {
  const f = repository();
  try {
    const path = "patch-example.txt", file = join(f.root, path);
    writeFileSync(file, "before\nsame\nlast\n");
    f.git("add", path);
    f.git("commit", "-qm", "Add patch example");
    writeFileSync(file, "++ b/other.txt\nsame\n++ plain text\n");
    const records = resolveChangeScope(f.root, { baseRef: "HEAD" }).records;
    assert.deepEqual(records.map(record => [record.path, record.changed_ranges]), [
      [path, [{ start: 1, end: 1 }, { start: 3, end: 3 }]],
    ]);
  } finally { f.close(); }
});

test("staged subjects retain captured blob bytes after both worktree and index change", () => {
  const f = repository();
  try {
    writeFileSync(join(f.root, "code.ts"), "const value = 2;\n"); f.git("add", "code.ts");
    writeFileSync(join(f.root, "code.ts"), "const value = 3;\n");
    const scope = resolveChangeScope(f.root, { staged: true }), record = scope.records[0]!;
    assert.equal(readSubjectSource(f.root, record.after!).toString(), "const value = 2;\n");
    assert.equal(readSubjectSource(f.root, record.before!).toString(), "const value = 1;\n");
    assert.deepEqual(record.changed_ranges, [{ start: 1, end: 1 }]);
    f.git("add", "code.ts");
    assert.equal(readSubjectSource(f.root, record.after!).toString(), "const value = 2;\n");
    assert.notEqual(resolveChangeScope(f.root, { staged: true }).subject_digest, scope.subject_digest);
  } finally { f.close(); }
});

test("staged review diffs preserve accepted bytes and refuse later index drift", () => {
  const f = repository();
  try {
    writeFileSync(join(f.root, "code.ts"), "const value = 2;\n"); f.git("add", "code.ts");
    const scope = resolveChangeScope(f.root, { staged: true }), subject = new ValidationSubject(f.root, scope);
    writeFileSync(join(f.root, "code.ts"), "const value = 3;\n");
    assert.match(subject.hunks("code.ts"), /\+const value = 2;/u);
    assert.doesNotMatch(subject.hunks("code.ts"), /\+const value = 3;/u);
    f.git("add", "code.ts");
    assert.equal(subject.read("code.ts").toString(), "const value = 2;\n");
    assert.throws(() => subject.hunks("code.ts"), /index changed after capture/u);
  } finally { f.close(); }
});

test("renames, deletes, additions and symlink payloads preserve distinct subject identities", () => {
  const f = repository();
  try {
    renameSync(join(f.root, "rename.txt"), join(f.root, "renamed.txt"));
    rmSync(join(f.root, "delete.txt"));
    symlinkSync("/outside/never-read", join(f.root, "pointer"));
    writeFileSync(join(f.root, "café.txt"), "unicode path\n");
    f.git("add", ".");
    const scope = resolveChangeScope(f.root, { staged: true });
    const renamed = scope.records.find(r => r.path === "renamed.txt")!;
    assert.equal(renamed.status, "renamed"); assert.equal(renamed.previous_path, "rename.txt");
    assert.equal(scope.records.find(r => r.path === "delete.txt")!.after, null);
    const link = scope.records.find(r => r.path === "pointer")!.after!;
    assert.equal(link.file_type, "symlink"); assert.equal(readSubjectSource(f.root, link).toString(), "/outside/never-read");
    assert.equal(scope.subject_digest, subjectDigest([...scope.records].reverse()));
  } finally { f.close(); }
});

test("worktree subjects detect edits and explicit selection requires its declared base", () => {
  const f = repository();
  try {
    assert.throws(() => resolveChangeScope(f.root, { paths: ["code.ts"] }), /comparison base/);
    const scope = resolveChangeScope(f.root, { baseRef: "HEAD", paths: ["code.ts"] });
    assert.equal(scope.records[0]!.status, "modified");
    writeFileSync(join(f.root, "code.ts"), "changed after capture\n");
    assert.throws(() => readSubjectSource(f.root, scope.records[0]!.after!), /changed after capture/);
    assert.throws(() => resolveChangeScope(f.root, { baseRef: "missing-ref" }), /unavailable/);
    assert.equal(resolveChangeScope(f.root, { all: true }).subject_digest, null);
  } finally { f.close(); }
});

test("large unrelated artifacts retain exact identities without lifting source-read limits", () => {
  const f = repository();
  try {
    const bytes = Buffer.alloc(17 * 1024 * 1024, 0x61), path = "large-evidence.json";
    writeFileSync(join(f.root, path), bytes);
    writeFileSync(join(f.root, "code.ts"), "export const changed = 2;\n");
    const scope = resolveChangeScope(f.root, { baseRef: "HEAD" });
    const captured = scope.records.find(record => record.path === path)!.after!;
    assert.equal(captured.identity, `sha256:${createHash("sha256").update(bytes).digest("hex")}`);
    assert.equal(new ValidationSubject(f.root, scope).read("code.ts").toString(), "export const changed = 2;\n");
    assert.throws(() => worktreeBytes(f.root, path), /bounded/);
    assert.throws(() => readSubjectSource(f.root, captured), /bounded/);
    bytes[bytes.length - 1] = 0x62;
    writeFileSync(join(f.root, path), bytes);
    assert.notEqual(resolveChangeScope(f.root, { baseRef: "HEAD" }).subject_digest, scope.subject_digest);
    assert.throws(() => readSubjectSource(f.root, captured, bytes.length), /changed after capture/);
  } finally { f.close(); }
});

test("unsafe paths and intermediate symlinks cannot make outside files part of a subject", () => {
  const f = repository();
  try {
    for (const path of ["../secret", "/secret", "a/../b", "a//b", "./a", "."]) assert.throws(() => safeSubjectPath(path), /unsafe/);
    mkdirSync(join(f.root, "real")); writeFileSync(join(f.root, "real/input"), "safe\n");
    symlinkSync("real", join(f.root, "alias"));
    assert.throws(() => worktreeBytes(f.root, "alias/input"), /traverse a symlink/);
  } finally { f.close(); }
});


test("validation graph reads immutable base plus selected overlay instead of unrelated dirty files", () => {
  const f = repository();
  try {
    writeFileSync(join(f.root, "code.ts"), "selected change\n");
    writeFileSync(join(f.root, "rename.txt"), "unrelated dirty content\n");
    const scope = resolveChangeScope(f.root, { baseRef: "HEAD", paths: ["code.ts"] });
    const subject = new ValidationSubject(f.root, scope);
    assert.equal(subject.read("code.ts").toString(), "selected change\n");
    const exposed = subject.source("code.ts")!;
    exposed.identity = "mutated";
    assert.equal(subject.read("code.ts").toString(), "selected change\n");
    assert.equal(subject.read("rename.txt").toString(), "retained content\n");
    assert.deepEqual(subject.paths(), ["code.ts", "delete.txt", "rename.txt"]);
    assert.throws(() => subject.read("code.ts", 1), /budget|bounded/);
    assert.throws(() => new ValidationSubject(f.root, { ...scope, subject_digest: "invented" }), /identity/);
  } finally { f.close(); }
});

test("whole-tree metadata failure preserves narrow reads and directory rejection", () => {
  const f = repository(), oldPath = process.env.PATH;
  try {
    mkdirSync(join(f.root, "nested")); writeFileSync(join(f.root, "nested/item.ts"), "export const value=1;\n");
    f.git("add", "."); f.git("commit", "-qm", "nested fixture");
    const subject = new ValidationSubject(f.root, resolveChangeScope(f.root, { baseRef: "HEAD" }));
    const actualGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const bin = join(f.root, "fake-bin"); mkdirSync(bin);
    writeFileSync(join(bin, "git"), `#!${process.execPath}\nconst {execFileSync}=require('node:child_process');\nconst args=process.argv.slice(2);\nif(args[0]==='ls-tree'&&args[1]==='-r'&&args[2]==='-z')process.exit(1);\nexecFileSync(${JSON.stringify(actualGit)},args,{stdio:'inherit'});\n`, { mode: 0o755 });
    process.env.PATH = `${bin}:${oldPath}`;
    assert.equal(subject.read("code.ts").toString(), "const value = 1;\n");
    assert.deepEqual(subject.paths(["nested"]), ["nested/item.ts"]);
    assert.throws(() => subject.source("nested"), /not a blob/);
  } finally { process.env.PATH = oldPath; f.close(); }
});

test("bulk source descriptions use captured staged bytes and retain per-file exclusions", () => {
  const f = repository();
  try {
    writeFileSync(join(f.root, "code.ts"), "export function stagedSymbol() {}\n"); f.git("add", "code.ts");
    const subject = new ValidationSubject(f.root, resolveChangeScope(f.root, { staged: true }));
    writeFileSync(join(f.root, "code.ts"), "export function unrelatedDirtySymbol() {}\n"); f.git("add", "code.ts");
    const batch = subject.readBatch(["code.ts", "rename.txt", "missing.ts"]);
    assert.equal(batch.get("code.ts")?.toString(), "export function stagedSymbol() {}\n");
    assert.equal(batch.get("rename.txt")?.toString(), "retained content\n");
    assert.equal(batch.get("missing.ts"), "source-not-regular");
    assert.equal(subject.readBatch(["code.ts"], 1).get("code.ts"), "source-over-limit");
    assert.equal(subject.readBatch(["code.ts"], 256 * 1024, 1).get("code.ts"), "index-byte-limit");
  } finally { f.close(); }
});

test("hundreds of changed and staged paths use bounded bulk Git observations", () => {
  const f = repository(), oldTrace = process.env.GIT_TRACE_PERFORMANCE;
  const trace = join(tmpdir(), `subject-trace-${Date.now()}.log`);
  try {
    for (let i = 0; i < 160; i++) writeFileSync(join(f.root, `file-${i}.ts`), `export const n=${i};\n`);
    f.git("add", "."); f.git("commit", "-qm", "many sources");
    for (let i = 0; i < 160; i++) writeFileSync(join(f.root, `file-${i}.ts`), `export const n=${i + 1};\n`);
    f.git("add", "."); process.env.GIT_TRACE_PERFORMANCE = trace;
    const working = resolveChangeScope(f.root, { baseRef: "HEAD" }), staged = resolveChangeScope(f.root, { staged: true });
    const calls = readFileSync(trace, "utf8").split("\n").filter(line => line.includes("git command:"));
    assert.equal(working.records.length, 160); assert.equal(staged.records.length, 160);
    assert.ok(calls.length < 30, `Expected bulk metadata, observed ${calls.length} processes`);
    assert.ok(calls.filter(line => /git (ls-tree|ls-files --stage)/u.test(line)).every(line => line.includes(" -- ")),
      "Bulk lookup must be bounded by changed paths, not whole-tree metadata");
    assert.equal(new ValidationSubject(f.root, staged).read("file-159.ts").toString(), "export const n=160;\n");
    writeFileSync(join(f.root, "file-159.ts"), "raced\n");
    assert.throws(() => new ValidationSubject(f.root, working).read("file-159.ts"), /changed after capture/);
  } finally {
    if (oldTrace === undefined) delete process.env.GIT_TRACE_PERFORMANCE; else process.env.GIT_TRACE_PERFORMANCE = oldTrace;
    rmSync(trace, { force: true }); f.close();
  }
});

test("an unrelated non-UTF8 tracked filename cannot break narrow change capture", () => {
  const f = repository();
  try {
    // Git permits names that the host filesystem cannot materialize (including macOS).
    const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: f.root, input: "unrelated content\n", encoding: "utf8" }).trim();
    const row = Buffer.concat([Buffer.from(`100644 ${blob}\tunrelated-`), Buffer.from([0xff]), Buffer.from(".txt\0")]);
    execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: f.root, input: row });
    f.git("commit", "-qm", "unusual fixture path");
    writeFileSync(join(f.root, "code.ts"), "const changed=2;\n"); f.git("add", "code.ts");
    for (const options of [{ staged: true }, { baseRef: "HEAD", paths: ["code.ts"] }]) {
      const scope = resolveChangeScope(f.root, options);
      assert.equal(scope.records.length, 1); assert.equal(scope.records[0]!.path, "code.ts");
      assert.equal(new ValidationSubject(f.root, scope).read("code.ts").toString(), "const changed=2;\n");
    }
  } finally { f.close(); }
});


test("new worktree subjects keep full ranges and identity across index-only transitions", () => {
  const f = repository();
  try {
    for (const [path, text, count] of [["empty.ts", "", 0], ["single.ts", "export const value=1;", 1],
      ["multi.ts", "first\nsecond\n", 2], ["binary.dat", "a\0b\n", 1]] as const) {
      writeFileSync(join(f.root, path), text);
      const untracked = resolveChangeScope(f.root, { baseRef: "HEAD", paths: [path] });
      assert.deepEqual(untracked.records[0]!.changed_ranges, count ? [{ start: 1, end: count }] : []);
      f.git("add", path);
      const indexed = resolveChangeScope(f.root, { baseRef: "HEAD", paths: [path] });
      assert.deepEqual(indexed.records, untracked.records);
      assert.equal(indexed.subject_digest, untracked.subject_digest);
      f.git("reset", "-q", "HEAD", "--", path);
      assert.deepEqual(resolveChangeScope(f.root, { baseRef: "HEAD", paths: [path] }), untracked);
      assert.equal(new ValidationSubject(f.root, untracked).read(path).toString(), text);
    }
    const broad = resolveChangeScope(f.root, { baseRef: "HEAD" });
    f.git("add", "empty.ts", "single.ts", "multi.ts", "binary.dat");
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: "HEAD" }), broad);
  } finally { f.close(); }
});

test("addition normalization retains staged selection and real-byte drift refusal", () => {
  const f = repository();
  try {
    writeFileSync(join(f.root, "new.ts"), "first\n"); f.git("add", "new.ts");
    const staged = resolveChangeScope(f.root, { staged: true });
    const working = resolveChangeScope(f.root, { baseRef: "HEAD" });
    f.git("reset", "-q", "HEAD", "--", "new.ts");
    assert.equal(resolveChangeScope(f.root, { staged: true }).records.length, 0);
    assert.notEqual(resolveChangeScope(f.root, { staged: true }).subject_digest, staged.subject_digest);
    assert.deepEqual(resolveChangeScope(f.root, { baseRef: "HEAD" }), working);
    writeFileSync(join(f.root, "new.ts"), "later\n");
    assert.notEqual(resolveChangeScope(f.root, { baseRef: "HEAD" }).subject_digest, working.subject_digest);
    assert.throws(() => new ValidationSubject(f.root, working).read("new.ts"), /changed after capture/u);
    assert.equal(readSubjectSource(f.root, staged.records[0]!.after!).toString(), "first\n");
  } finally { f.close(); }
});


test("large diff bodies preserve exact hunk ranges without whole-patch buffering", () => {
  const f = repository();
  try {
    const before = "a".repeat(1023) + "\n", after = "b".repeat(1023) + "\n";
    writeFileSync(join(f.root, "large.txt"), before.repeat(18000));
    f.git("add", "large.txt"); f.git("commit", "-qm", "large fixture");
    writeFileSync(join(f.root, "large.txt"), after.repeat(18000));
    const scope = resolveChangeScope(f.root, { baseRef: "HEAD" });
    assert.deepEqual(scope.records.find(record => record.path === "large.txt")!.changed_ranges,
      [{ start: 1, end: 18000 }]);
  } finally { f.close(); }
});
