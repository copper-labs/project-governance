/** End-to-end Git enforcement tests for Public API Review across baseline, dirty worktree, policy protection, replay blocking, and release windows (R4, R5). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { apiReviewCommand } from "../src/api-review-command.ts";
import { runBuiltinCheck } from "../src/builtin-checks.ts";
import { resolveChangeScope, ValidationSubject } from "../src/change-subject.ts";
import { PackagedCheckerAssets } from "../src/checker-assets.ts";
import { checkPublicApiReview } from "../src/checkers/public-api-review.ts";
import { prepareCommand } from "../src/cli.ts";
import { checkDocumentation } from "../src/documentation.ts";
import { loadSubjectPacks } from "../src/pack-configuration.ts";
import { PUBLIC_API_POLICY_PATH, PUBLIC_API_POLICY_SYMBOL_ID } from "../src/public-api-manifest.ts";

function makeTempRepo(prefix = "public-api-e2e-") {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q");
  git("config", "user.name", "Test Author");
  git("config", "user.email", "author@example.invalid");
  return { root, git };
}

function writeRepoFile(root: string, relPath: string, content: string) {
  const full = join(root, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}

function makeSpec(id: string, status: string, changes: unknown[], extraProse = "Sample behavior.") {
  return [
    "---",
    `id: ${id}`,
    "title: Sample API",
    "type: spec",
    `status: ${status}`,
    "owner: team",
    "created: 2026-12-16",
    "updated: 2026-12-16",
    "summary: Sample specification for testing.",
    "---",
    "",
    "# Sample API",
    "",
    "## Problem and Intended Behavior",
    "",
    extraProse,
    "",
    "## Public API Impact",
    "",
    "Callers receive updated signatures.",
    "",
    "```ts",
    "client.run();",
    "```",
    "",
    "```governance-api-changes",
    JSON.stringify({ version: 1, changes }, null, 2),
    "```",
    "",
  ].join("\n");
}

const EXTRACTOR_SCRIPT = `
import { readFileSync } from "node:fs";
const src = readFileSync("src/api.ts", "utf8");
const symbols = [];
for (const match of src.matchAll(/^export\\s+function\\s+([A-Za-z0-9_]+)\\(([^)]*)\\):\\s*([^\\n{]+)/gmu)) {
  symbols.push({
    id: "ts:core:" + match[1],
    surface: "core",
    platform: "typescript",
    kind: "function",
    signature: match[1] + "(" + match[2].trim() + "): " + match[3].trim(),
    deprecated: false,
  });
}
process.stdout.write(JSON.stringify({ schemaVersion: 1, symbols }, null, 2));
`;

const BASE_POLICY_YAML = [
  "version: 1",
  "manifest: config/api/public-api.json",
  "source_globs:",
  "  - src/**",
  "spec_roots:",
  "  - docs/specs",
  "extractor_paths:",
  "  - tools/extract-api.mjs",
  "extractor:",
  "  - node",
  "  - tools/extract-api.mjs",
  "timeout_seconds: 30",
  "",
].join("\n");

function initEnrolledRepo() {
  const { root, git } = makeTempRepo();
  const extract = () => execFileSync("node", ["tools/extract-api.mjs"], { cwd: root, encoding: "utf8" });
  writeRepoFile(root, ".gitignore", "src/ignored.ts\ngenerated-v1/\n");
  writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'pong'; }\n");
  git("add", ".");
  git("commit", "-qm", "unenrolled repo");
  const preEnrollCommit = git("rev-parse", "HEAD");

  writeRepoFile(root, "tools/extract-api.mjs", EXTRACTOR_SCRIPT);
  writeRepoFile(root, PUBLIC_API_POLICY_PATH, BASE_POLICY_YAML);
  writeRepoFile(root, "config/api/public-api.json", extract());
  git("add", ".");
  git("commit", "-qm", "enroll public api review");
  const baseCommit = git("rev-parse", "HEAD");

  writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'pong-fixed'; }\n");
  git("add", "src/api.ts");
  git("commit", "-qm", "pure bug fix");
  const bugFixCommit = git("rev-parse", "HEAD");
  return { root, git, extract, preEnrollCommit, baseCommit, bugFixCommit };
}

test("R4: initial baseline, bug fix silent pass, pack non-replaceability, and dirty/staged/intent/ignored checkout refusal", async () => {
  const { root, git, extract, preEnrollCommit, baseCommit, bugFixCommit } = initEnrolledRepo();
  const packsDir = join(process.cwd(), "src/project_governance_runtime/packs");
  try {
    // Non-enrolled commit does not activate pack; enrolled commit does and passes initial baseline cleanly.
    const unenrolled = loadSubjectPacks(new ValidationSubject(root, resolveChangeScope(root, { baseRef: preEnrollCommit, candidateRef: preEnrollCommit })), packsDir);
    assert.equal(unenrolled["public-api-review"], undefined);
    git("checkout", "-q", baseCommit);
    const enrollScope = resolveChangeScope(root, { baseRef: preEnrollCommit, candidateRef: baseCommit });
    const enrollSubject = new ValidationSubject(root, enrollScope);
    assert.ok(loadSubjectPacks(enrollSubject, packsDir)["public-api-review"]);
    const initRun = await runBuiltinCheck({
      id: "public-api-review", subject: enrollSubject, scope: enrollScope,
      assets: new PackagedCheckerAssets(join(process.cwd(), "src/project_governance_runtime/defaults")),
      packIds: new Set(["public-api-review"]), stage: "pre-push", asOf: "2026-12-16T12:00:00Z",
    });
    assert.equal(initRun.status, "passed");
    git("checkout", "-q", "-");

    // Target pack replacing enrolled public-api-review is rejected fail-closed.
    writeRepoFile(root, "config/validation/packs/bypass.yaml", "id: bypass\nenforcement: blocking\nchange_packet_contract: 1\nstages: [pre-commit, pre-push, ci-pr, release]\nreplaces_builtin_packs: [public-api-review]\ncommands:\n  - builtin: format\n");
    assert.throws(() => loadSubjectPacks(new ValidationSubject(root, resolveChangeScope(root, { baseRef: baseCommit })), packsDir), /cannot be replaced/);
    rmSync(join(root, "config/validation/packs/bypass.yaml"));

    // Pure bug fix passes silently.
    const bugFixScope = resolveChangeScope(root, { baseRef: baseCommit, candidateRef: bugFixCommit });
    assert.equal(checkPublicApiReview(new ValidationSubject(root, bugFixScope), bugFixScope, "pre-push").status, "passed");

    // --assume-unchanged edit, ignored file, staged new file, intent-to-add, and partial-prefix ignored wildcard directory ALL halt!
    git("update-index", "--assume-unchanged", "src/api.ts");
    writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'hidden'; }\n");
    assert.equal(checkPublicApiReview(new ValidationSubject(root, bugFixScope), bugFixScope, "pre-push").findings[0]!.rule_id, "public-api.dirty-worktree");
    git("update-index", "--no-assume-unchanged", "src/api.ts");
    git("checkout", "--", "src/api.ts");

    writeRepoFile(root, "src/ignored.ts", "export function s(): void {}\n");
    assert.equal(checkPublicApiReview(new ValidationSubject(root, bugFixScope), bugFixScope, "pre-push").findings[0]!.rule_id, "public-api.dirty-worktree");
    rmSync(join(root, "src/ignored.ts"));

    writeRepoFile(root, "src/staged-new.ts", "export function s(): void {}\n");
    git("add", "src/staged-new.ts");
    assert.equal(checkPublicApiReview(new ValidationSubject(root, bugFixScope), bugFixScope, "pre-push").findings[0]!.rule_id, "public-api.dirty-worktree");
    git("reset", "--hard", bugFixCommit);

    writeRepoFile(root, "src/intent.ts", "export function i(): void {}\n");
    git("add", "-N", "src/intent.ts");
    assert.equal(checkPublicApiReview(new ValidationSubject(root, bugFixScope), bugFixScope, "pre-push").findings[0]!.rule_id, "public-api.dirty-worktree");
    git("reset", "--hard", bugFixCommit);
    rmSync(join(root, "src/intent.ts"), { force: true });

    writeRepoFile(root, PUBLIC_API_POLICY_PATH, BASE_POLICY_YAML.replace("  - src/**", "  - src/**\n  - \"generated-*/*.ts\""));
    const globChanges = JSON.parse(apiReviewCommand(["diff", "--base-ref", bugFixCommit, "--format", "spec"], root).output).changes;
    writeRepoFile(root, "docs/specs/glob-policy.md", makeSpec("spec.glob", "approved", globChanges));
    git("add", ".");
    git("commit", "-qm", "approve partial-prefix glob");
    const globCommit = git("rev-parse", "HEAD");
    writeRepoFile(root, "generated-v1/hidden.ts", "export function h(): void {}\n");
    const globScope = resolveChangeScope(root, { baseRef: bugFixCommit, candidateRef: globCommit });
    assert.equal(checkPublicApiReview(new ValidationSubject(root, globScope), globScope, "pre-push").findings[0]!.rule_id, "public-api.dirty-worktree");
    rmSync(join(root, "generated-v1"), { recursive: true, force: true });
    git("reset", "--hard", bugFixCommit);

    // Fast advisory pre-commit skips extractor completely (sentinel not created) and never blocks.
    const sentinel = join(root, ".precommit-sentinel");
    const stagedManifest = JSON.parse(extract());
    stagedManifest.symbols.push({ id: "ts:core:stagedOnly", surface: "core", platform: "typescript", kind: "function", signature: "stagedOnly(): void", deprecated: false });
    writeRepoFile(root, "config/api/public-api.json", JSON.stringify(stagedManifest, null, 2));
    writeRepoFile(root, "tools/extract-api.mjs", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(sentinel)}, "ran"); ${EXTRACTOR_SCRIPT}`);
    git("add", "config/api/public-api.json");
    const stagedScope = resolveChangeScope(root, { staged: true });
    const stagedRes = checkPublicApiReview(new ValidationSubject(root, stagedScope), stagedScope, "pre-commit");
    assert.equal(existsSync(sentinel), false);
    assert.equal(stagedRes.status, "warning");
    assert.equal(stagedRes.finding_counts["advisory"], 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("R4: unapproved extractor non-execution, restricted env, retired-script migration, timeout-only freshness, and manifest rename refusal", () => {
  const { root, git, extract, bugFixCommit } = initEnrolledRepo();
  try {
    // Unapproved extractor edit NEVER executes the modified script.
    const sentinel = join(root, ".tamper-sentinel");
    writeRepoFile(root, "tools/extract-api.mjs", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(sentinel)}, "pwned"); ${EXTRACTOR_SCRIPT}`);
    git("add", "tools/extract-api.mjs");
    git("commit", "-qm", "unapproved extractor edit");
    const tamperScope = resolveChangeScope(root, { baseRef: bugFixCommit, candidateRef: git("rev-parse", "HEAD") });
    const tamperRes = checkPublicApiReview(new ValidationSubject(root, tamperScope), tamperScope, "pre-push");
    assert.equal(tamperRes.status, "failed");
    assert.equal(existsSync(sentinel), false);
    assert.ok(String(tamperRes.findings[0]!.message).includes(PUBLIC_API_POLICY_SYMBOL_ID));
    git("reset", "--hard", bugFixCommit);

    // Approved extractor runs under restricted env (OPENAI_API_KEY stripped).
    const envSpyPath = join(root, ".env-spy.json");
    writeRepoFile(root, "tools/extract-api.mjs", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(envSpyPath)}, JSON.stringify({ hasSecret: Boolean(process.env.OPENAI_API_KEY) })); ${EXTRACTOR_SCRIPT}`);
    git("add", "tools/extract-api.mjs");
    const envChanges = JSON.parse(apiReviewCommand(["diff", "--base-ref", bugFixCommit, "--format", "spec"], root).output).changes;
    writeRepoFile(root, "docs/specs/env.md", makeSpec("spec.env", "approved", envChanges));
    git("add", ".");
    git("commit", "-qm", "approve extractor update");
    const prevKey = process.env["OPENAI_API_KEY"];
    process.env["OPENAI_API_KEY"] = "sk-canary-must-not-leak";
    try {
      const envScope = resolveChangeScope(root, { baseRef: bugFixCommit, candidateRef: git("rev-parse", "HEAD") });
      assert.equal(checkPublicApiReview(new ValidationSubject(root, envScope), envScope, "pre-push").status, "passed");
      assert.equal(JSON.parse(execFileSync("cat", [envSpyPath], { encoding: "utf8" })).hasSecret, false);
    } finally {
      if (prevKey === undefined) delete process.env["OPENAI_API_KEY"]; else process.env["OPENAI_API_KEY"] = prevKey;
      rmSync(envSpyPath, { force: true });
    }
    git("reset", "--hard", bugFixCommit);

    // Approved extractor migration: tampering retired old script AFTER approval never executes old script!
    const migSentinel = join(root, ".old-retired-ran");
    writeRepoFile(root, "tools/extract-v2.mjs", EXTRACTOR_SCRIPT);
    writeRepoFile(root, PUBLIC_API_POLICY_PATH, BASE_POLICY_YAML.replaceAll("tools/extract-api.mjs", "tools/extract-v2.mjs"));
    git("add", "tools/extract-v2.mjs", PUBLIC_API_POLICY_PATH);
    const migChanges = JSON.parse(apiReviewCommand(["diff", "--base-ref", bugFixCommit, "--format", "spec"], root).output).changes;
    writeRepoFile(root, "docs/specs/mig.md", makeSpec("spec.mig", "approved", migChanges));
    writeRepoFile(root, "tools/extract-api.mjs", `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(migSentinel)}, "old"); ${EXTRACTOR_SCRIPT}`);
    git("add", ".");
    git("commit", "-qm", "migrate extractor");
    const migScope = resolveChangeScope(root, { baseRef: bugFixCommit, candidateRef: git("rev-parse", "HEAD") });
    assert.equal(checkPublicApiReview(new ValidationSubject(root, migScope), migScope, "pre-push").status, "passed");
    assert.equal(existsSync(migSentinel), false);
    git("reset", "--hard", bugFixCommit);

    // Isolated timeout-only policy reduction (unchanged slow script already in base) enforces candidate timeout immediately!
    writeRepoFile(root, "tools/extract-api.mjs", `const end = Date.now() + 1400; while (Date.now() < end) {} ${EXTRACTOR_SCRIPT}`);
    git("add", "tools/extract-api.mjs");
    git("commit", "-qm", "slow extractor base");
    const slowBase = git("rev-parse", "HEAD");
    writeRepoFile(root, PUBLIC_API_POLICY_PATH, BASE_POLICY_YAML.replace("timeout_seconds: 30", "timeout_seconds: 1"));
    git("add", PUBLIC_API_POLICY_PATH);
    const timeoutChanges = JSON.parse(apiReviewCommand(["diff", "--base-ref", slowBase, "--format", "spec"], root).output).changes;
    writeRepoFile(root, "docs/specs/timeout.md", makeSpec("spec.timeout", "approved", timeoutChanges));
    git("add", ".");
    git("commit", "-qm", "approve timeout reduction");
    const timeoutScope = resolveChangeScope(root, { baseRef: slowBase, candidateRef: git("rev-parse", "HEAD") });
    assert.equal(checkPublicApiReview(new ValidationSubject(root, timeoutScope), timeoutScope, "pre-push").findings[0]!.rule_id, "public-api.extractor-failed");
    git("reset", "--hard", bugFixCommit);

    // Manifest rename after enrollment halts fail-closed.
    writeRepoFile(root, PUBLIC_API_POLICY_PATH, BASE_POLICY_YAML.replace("config/api/public-api.json", "config/api/renamed.json"));
    writeRepoFile(root, "config/api/renamed.json", extract());
    git("add", ".");
    git("commit", "-qm", "attempt manifest rename");
    const renameScope = resolveChangeScope(root, { baseRef: bugFixCommit, candidateRef: git("rev-parse", "HEAD") });
    assert.equal(checkPublicApiReview(new ValidationSubject(root, renameScope), renameScope, "pre-push").findings[0]!.rule_id, "public-api.manifest-renamed");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("R3, R4 & R5: exact same-transition replay blocking, diverged release --direct-base, TREESAME retired-before-merge side branch, and missing historical blob", () => {
  const { root, git, extract, bugFixCommit } = initEnrolledRepo();
  const packsDir = join(process.cwd(), "src/project_governance_runtime/packs");
  try {
    writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'pong-fixed'; }\nexport function greet(name: string): string { return name; }\n");
    writeRepoFile(root, "config/api/public-api.json", extract());
    const greetChanges = JSON.parse(apiReviewCommand(["diff", "--base-ref", bugFixCommit, "--format", "spec"], root).output).changes;
    writeRepoFile(root, "docs/specs/greet.md", makeSpec("spec.greet", "approved", greetChanges));
    git("add", ".");
    const docScope = resolveChangeScope(root, { staged: true });
    assert.equal(checkDocumentation(new ValidationSubject(root, docScope), docScope).status, "passed");
    git("commit", "-qm", "add greet with approved spec");
    writeRepoFile(root, "docs/specs/greet.md", makeSpec("spec.greet", "current", greetChanges));
    git("add", "docs/specs/greet.md");
    git("commit", "-qm", "close greet spec to current");
    const greetClosed = git("rev-parse", "HEAD");

    // Remove greet, then attempt to replay exact same `added ts:core:greet` grant via prose edit on already-current spec -> MUST fail!
    writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'pong-fixed'; }\n");
    writeRepoFile(root, "config/api/public-api.json", extract());
    git("add", ".");
    git("commit", "-qm", "remove greet");
    const greetRemoved = git("rev-parse", "HEAD");

    writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'pong-fixed'; }\nexport function greet(name: string): string { return name; }\n");
    writeRepoFile(root, "config/api/public-api.json", extract());
    writeRepoFile(root, "docs/specs/greet.md", makeSpec("spec.greet", "current", greetChanges, "Fixed spelling typo."));
    git("add", ".");
    git("commit", "-qm", "attempt exact same-transition replay");
    const replayScope = resolveChangeScope(root, { baseRef: greetRemoved, candidateRef: git("rev-parse", "HEAD") });
    assert.equal(checkPublicApiReview(new ValidationSubject(root, replayScope), replayScope, "pre-push").findings[0]!.rule_id, "public-api.uncovered-change");

    // Diverged release branches: direct two-dot rel-1..rel-2 catches greet removed on rel-2; stage guards enforce strategy.
    git("checkout", "-qb", "rel-1", greetClosed);
    const rel1 = git("rev-parse", "HEAD");
    git("checkout", "-qb", "rel-2", bugFixCommit);
    writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'rel-2'; }\n");
    git("add", "src/api.ts");
    git("commit", "-qm", "rel-2 patch");
    const rel2 = git("rev-parse", "HEAD");
    assert.equal(checkPublicApiReview(new ValidationSubject(root, resolveChangeScope(root, { baseRef: rel1, candidateRef: rel2 })), resolveChangeScope(root, { baseRef: rel1, candidateRef: rel2 }), "release").findings[0]!.rule_id, "public-api.subject-invalid");
    assert.throws(() => prepareCommand(["--stage", "pre-push", "--mode", "impacted", "--base-ref", rel1, "--direct-base"], root, packsDir), /only for the release stage/);
    const directScope = resolveChangeScope(root, { baseRef: rel1, candidateRef: rel2, directBase: true });
    const directRes = checkPublicApiReview(new ValidationSubject(root, directScope), directScope, "release");
    assert.equal(directRes.status, "failed");
    assert.ok(String(directRes.findings[0]!.message).includes("ts:core:greet"));

    // Merged side branch that added, approved, and retired spec BEFORE merging passes release via --full-history!
    git("checkout", "-qb", "side-retire", bugFixCommit);
    writeRepoFile(root, "src/api.ts", "export function ping(): string { return 'pong-fixed'; }\nexport function greet(name: string): string { return name; }\n");
    writeRepoFile(root, "config/api/public-api.json", extract());
    writeRepoFile(root, "docs/specs/greet.md", makeSpec("spec.greet-side", "approved", greetChanges));
    git("add", ".");
    git("commit", "-qm", "side approves greet");
    rmSync(join(root, "docs/specs/greet.md"));
    git("add", "-A");
    git("commit", "-qm", "side retires greet spec before merge");
    const sideTip = git("rev-parse", "HEAD");
    git("checkout", "-qb", "rel-3", bugFixCommit);
    writeRepoFile(root, "README.md", "# Release 3\n");
    git("add", "README.md");
    git("commit", "-qm", "mainline doc");
    git("merge", "--no-ff", "-m", "merge side branch", sideTip);
    const rel3Scope = resolveChangeScope(root, { baseRef: bugFixCommit, candidateRef: git("rev-parse", "HEAD"), directBase: true });
    assert.equal(checkPublicApiReview(new ValidationSubject(root, rel3Scope), rel3Scope, "release").status, "passed");

    // Missing intermediate historical Git blob fails closed (spec-history-unreadable).
    const corrupt = makeTempRepo("public-api-corrupt-");
    try {
      writeRepoFile(corrupt.root, "tools/extract-api.mjs", EXTRACTOR_SCRIPT);
      writeRepoFile(corrupt.root, PUBLIC_API_POLICY_PATH, BASE_POLICY_YAML);
      writeRepoFile(corrupt.root, "src/api.ts", "export function ping(): string { return 'p'; }\n");
      writeRepoFile(corrupt.root, "config/api/public-api.json", execFileSync("node", ["tools/extract-api.mjs"], { cwd: corrupt.root, encoding: "utf8" }));
      corrupt.git("add", ".");
      corrupt.git("commit", "-qm", "base");
      const cBase = corrupt.git("rev-parse", "HEAD");
      writeRepoFile(corrupt.root, "docs/specs/greet.md", makeSpec("spec.corrupt", "current", greetChanges));
      corrupt.git("add", ".");
      corrupt.git("commit", "-qm", "mid current spec");
      const midBlob = corrupt.git("rev-parse", `${corrupt.git("rev-parse", "HEAD")}:docs/specs/greet.md`);
      writeRepoFile(corrupt.root, "src/api.ts", "export function ping(): string { return 'p'; }\nexport function greet(name: string): string { return name; }\n");
      writeRepoFile(corrupt.root, "config/api/public-api.json", execFileSync("node", ["tools/extract-api.mjs"], { cwd: corrupt.root, encoding: "utf8" }));
      writeRepoFile(corrupt.root, "docs/specs/greet.md", makeSpec("spec.corrupt", "current", greetChanges, "Edit"));
      corrupt.git("add", ".");
      corrupt.git("commit", "-qm", "head");
      rmSync(join(corrupt.root, ".git/objects", midBlob.slice(0, 2), midBlob.slice(2)));
      const cScope = resolveChangeScope(corrupt.root, { baseRef: cBase, candidateRef: corrupt.git("rev-parse", "HEAD"), directBase: true });
      assert.equal(checkPublicApiReview(new ValidationSubject(corrupt.root, cScope), cScope, "release").findings[0]!.rule_id, "public-api.spec-history-unreadable");
    } finally { rmSync(corrupt.root, { recursive: true, force: true }); }

    // File-mode CLI rejects --policy; --mode all reports invalid policy as advisory only.
    assert.throws(() => apiReviewCommand(["diff", "--base", "a.json", "--current", "b.json", "--policy", PUBLIC_API_POLICY_PATH], root), /requires --base-ref/);
    writeRepoFile(root, PUBLIC_API_POLICY_PATH, "version: 99\n");
    const allRes = checkPublicApiReview(new ValidationSubject(root, resolveChangeScope(root, { all: true })), resolveChangeScope(root, { all: true }), "pre-push");
    assert.equal(allRes.status, "warning");
    assert.equal(allRes.finding_counts["advisory"], 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
