import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, cpSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { BUILTIN_CHECKS, runBuiltinCheck } from "../src/builtin-checks.ts";
import { PackagedCheckerAssets } from "../src/checker-assets.ts";
import { resolveChangeScope, ValidationSubject } from "../src/change-subject.ts";
const defaults = fileURLToPath(new URL("../../../src/project_governance_runtime/defaults/", import.meta.url));

test("dependency pack evaluates mixed explicit candidates without treating source paths as dependency requests", async () => {
  const root = mkdtempSync(join(tmpdir(), "builtin-dependency-scope-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  try {
    git("init", "-q");
    mkdirSync(join(root, "config/policies"), { recursive: true });
    cpSync(join(defaults, "policies/dependency-freshness.yaml"), join(root, "config/policies/dependency-freshness.yaml"));
    writeFileSync(join(root, "package.json"), '{"dependencies":{}}');
    writeFileSync(join(root, "source.ts"), "export const value = 1;\n");
    git("add", "."); git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Baseline");
    const run = async (paths: string[]) => {
      const scope = resolveChangeScope(root, { paths, baseRef: "HEAD" });
      assert.equal(scope.mode, "explicit");
      return runBuiltinCheck({ id: "dependencies", packId: "dependencies", scope, subject: new ValidationSubject(root, scope),
        assets: new PackagedCheckerAssets(defaults), packIds: new Set(["dependencies"]), stage: "batch", asOf: "2026-09-20T12:00:00Z" });
    };
    writeFileSync(join(root, "package.json"), '{"dependencies":{"pkg":"1.2.3"}}');
    writeFileSync(join(root, "source.ts"), "export const value = 2;\n");
    writeFileSync(join(root, "config/policies/dependency-freshness-evidence.yaml"), JSON.stringify({ version: 2, owner: "team", records: [{ ecosystem: "npm", name: "pkg", version: "1.2.3", artifact_type: "direct", published_at: "2026-09-01", evaluated_at: "2026-09-15", source_url: "https://registry.npmjs.org/pkg/1.2.3" }] }));
    const paths = ["package.json", "source.ts", "config/policies/dependency-freshness-evidence.yaml"];
    const accepted = await run(paths);
    assert.equal(accepted.status, "passed", JSON.stringify(accepted));
    assert.equal((accepted as { checked?: Record<string, unknown>[] }).checked?.[0]?.["status"], "evidence-verified");
    rmSync(join(root, "config/policies/dependency-freshness-evidence.yaml"));
    const missingEvidence = await run(paths);
    assert.equal(missingEvidence.status, "failed");
    assert.ok(missingEvidence.findings.some(finding => finding.rule_id === "dependency.evidence-missing"));
    writeFileSync(join(root, "package.json"), "{broken");
    const malformed = await run(paths);
    assert.equal(malformed.status, "failed");
    assert.ok(malformed.findings.some(finding => finding.rule_id === "dependency.unsupported-format" && finding.path === "package.json"));
    writeFileSync(join(root, "package.json"), '{"dependencies":{}}');
    rmSync(join(root, "config/policies/dependency-freshness.yaml"));
    const removed = await run([...paths, "config/policies/dependency-freshness.yaml"]);
    assert.equal(removed.status, "failed");
    assert.ok(removed.findings.some(finding => finding.rule_id === "dependency.policy-invalid"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("shared invocation reaches every built-in and fails closed for missing required input", async () => {
  const root = mkdtempSync(join(tmpdir(), "builtin-checks-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    mkdirSync(join(root, "config")); cpSync(join(defaults, "policies"), join(root, "config/policies"), { recursive: true });
    const scope = resolveChangeScope(root, { all: true }), subject = new ValidationSubject(root, scope);
    const request = { subject, scope, assets: new PackagedCheckerAssets(defaults), packIds: new Set<string>(BUILTIN_CHECKS), stage: "pre-commit", asOf: "2026-09-20T12:00:00Z" };
    for (const id of BUILTIN_CHECKS) {
      const result = await runBuiltinCheck({ ...request, id });
      assert.ok(["passed", "failed", "warning", "not-applicable"].includes(result.status), id);
      const invocationFailure = result.findings.some(finding => finding.rule_id === "checker.invocation-invalid");
      assert.equal(invocationFailure, ["commit-message", "pr-description", "junit-evidence"].includes(id), id);
    }
    assert.equal((await runBuiltinCheck({ ...request, id: "not-a-check" })).status, "failed");
    assert.equal((await runBuiltinCheck({ ...request, id: "format", asOf: "invalid" })).status, "failed");
    writeFileSync(join(root, "config/policies/source-comments.yaml"), "[]");
    const missingScope = resolveChangeScope(root, { all: true });
    const missing = await runBuiltinCheck({ ...request, id: "comments", scope: missingScope, subject: new ValidationSubject(root, missingScope) });
    assert.equal(missing.status, "failed");
    assert.equal(missing.findings[0]?.rule_id, "checker.invocation-invalid");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test("packaged fixture lookup cannot alias a target path or traverse outside the fixture directory", () => {
  const assets = new PackagedCheckerAssets(defaults);
  assert.ok(assets.fixture("config/validation/fixtures/comment-quality/python-good.py"));
  assert.equal(assets.fixture("target/python-good.py"), null);
  assert.equal(assets.fixture("config/validation/fixtures/comment-quality/../python-good.py"), null);
  assert.throws(() => assets.schema("../secret"));
  assert.ok(assets.schema("secret-waivers"));
});

test("packaged defaults apply to an unconfigured repository but cannot hide staged policy deletion", async () => {
  const root = mkdtempSync(join(tmpdir(), "builtin-defaults-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  try {
    git("init", "-q");
    writeFileSync(join(root, "README.md"), "Example\n");
    const assets = new PackagedCheckerAssets(defaults);
    const run = (id: string, staged = false) => {
      const scope = resolveChangeScope(root, staged ? { staged: true } : { all: true });
      return runBuiltinCheck({ id, scope, subject: new ValidationSubject(root, scope), assets, packIds: new Set(BUILTIN_CHECKS), stage: "pre-commit", asOf: "2026-09-20T12:00:00Z" });
    };
    for (const id of ["naming", "comments", "maintainability", "dependencies"]) assert.equal((await run(id)).status, "passed", id);
    mkdirSync(join(root, "config")); cpSync(join(defaults, "policies"), join(root, "config/policies"), { recursive: true });
    git("add", "."); git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Policies");
    for (const name of ["code-quality", "source-comments", "dependency-freshness"]) rmSync(join(root, `config/policies/${name}.yaml`));
    git("add", "-u");
    for (const id of ["naming", "comments", "maintainability", "dependencies"]) assert.equal((await run(id, true)).status, "failed", id);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("later lifecycle secret checks widen a narrow candidate to the complete repository", async () => {
  const root = mkdtempSync(join(tmpdir(), "builtin-secret-scope-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  try {
    git("init", "-q"); writeFileSync(join(root, "ordinary.txt"), "before\n"); git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Base");
    writeFileSync(join(root, "ordinary.txt"), "after\n"); git("add", ".");
    writeFileSync(join(root, "untracked.txt"), "ghp_" + "A".repeat(36));
    const scope = resolveChangeScope(root, { staged: true }), subject = new ValidationSubject(root, scope);
    const request = { id: "secrets", scope, subject, assets: new PackagedCheckerAssets(defaults), packIds: new Set(BUILTIN_CHECKS), asOf: "2026-09-20T12:00:00Z" };
    assert.equal((await runBuiltinCheck({ ...request, stage: "pre-commit" })).status, "passed");
    for (const stage of ["pre-push", "pre-pr", "ci-pr", "release"]) assert.equal((await runBuiltinCheck({ ...request, stage })).status, "failed", stage);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("native push secrets cover the committed candidate and retain independent live scans", async () => {
  const root = mkdtempSync(join(tmpdir(), "builtin-committed-secret-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    git("init", "-q"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.invalid");
    writeFileSync(join(root, "committed.txt"), "ghp_" + "Q".repeat(36)); git("add", "."); git("commit", "-qm", "shared base");
    const base = git("rev-parse", "HEAD"), blob = git("rev-parse", "HEAD:committed.txt");
    writeFileSync(join(root, "ordinary.txt"), "candidate\n"); writeFileSync(join(root, "added.txt"), "ghp_" + "S".repeat(36)); git("add", "."); git("commit", "-qm", "candidate"); const candidate = git("rev-parse", "HEAD");
    writeFileSync(join(root, "committed.txt"), "repaired only in later HEAD\n"); writeFileSync(join(root, "added.txt"), "later clean\n"); git("add", "."); git("commit", "-qm", "later HEAD");
    const cleanBlob = git("rev-parse", "HEAD:committed.txt"); git("replace", blob, cleanBlob);
    const scope = resolveChangeScope(root, { baseRef: base, candidateRef: candidate });
    const request = { id: "secrets", scope, subject: new ValidationSubject(root, scope), assets: new PackagedCheckerAssets(defaults), packIds: new Set(BUILTIN_CHECKS), stage: "pre-push", asOf: "2026-10-10T00:00:00Z" };
    const committed = await runBuiltinCheck(request);
    assert.equal(committed.status, "failed"); assert.ok(committed.findings.some(finding => finding.rule_id === "security.embedded-secret" && finding["path"] === "committed.txt"));
    assert.ok(committed.findings.some(finding => finding.rule_id === "security.embedded-secret" && finding["path"] === "added.txt"));
    assert.ok(!JSON.stringify(committed).includes("Q".repeat(36))); assert.ok(!JSON.stringify(committed).includes("S".repeat(36)));
    writeFileSync(join(root, "live-only.txt"), "ghp_" + "R".repeat(36));
    const live = await runBuiltinCheck(request);
    assert.ok(live.findings.some(finding => finding.rule_id === "security.embedded-secret" && finding["path"] === "live-only.txt"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
