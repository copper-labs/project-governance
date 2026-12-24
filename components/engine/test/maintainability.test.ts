import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ValidationSubject, resolveChangeScope } from "../src/change-subject.ts";
import { checkMaintainability, type MaintainabilityOptions } from "../src/checkers/maintainability.ts";
import { adapterCapabilities } from "../src/checkers/native-analysis.ts";
import { maintainabilityInputs } from "../src/checkers/maintainability-inputs.ts";
const schema = JSON.parse(readFileSync(new URL("../../../src/project_governance_runtime/defaults/schemas/quality-disposition.schema.json", import.meta.url), "utf8"));
const options: MaintainabilityOptions = { policy: { maintainability: { language_neutral_checks: ["physical-file-size"], active_adapters: Object.keys(adapterCapabilities), declaration_enrichment: "optional-native", thresholds: { file_lines_review_trigger: 3, type_lines_review_trigger: 3, file_lines_hard_cap: 3, type_lines_hard_cap: 3 } } }, dispositions: { version: 2, owner: "team", dispositions: [] }, dispositionSchema: schema, prior: null, historyError: "", today: "2026-09-20" };

test("maintainability joins captured staged source, native analysis, and blocking findings", async () => {
  const root = mkdtempSync(join(tmpdir(), "maintainability-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  try {
    git("init", "-q"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
    writeFileSync(join(root, "sample.ts"), "class Example {}\n"); git("add", "."); git("commit", "-qm", "base");
    writeFileSync(join(root, "sample.ts"), "class Example {\n a = 1;\n b = 2;\n}\n"); git("add", ".");
    const scope = resolveChangeScope(root, { staged: true }), subject = new ValidationSubject(root, scope);
    writeFileSync(join(root, "sample.ts"), "class Example {}\n");
    const result = await checkMaintainability(subject, scope, options);
    assert.equal(result.status, "failed");
    assert.deepEqual(result.findings.map(f => f.rule_id), ["quality.large-type"]);
    assert.equal(result.coverage["typescript-compiler"], 1);
    const managed = await checkMaintainability(subject, scope, { ...options, managedPaths: new Set(["sample.ts"]) });
    assert.equal(managed.status, "passed");
    const lostHistory = await checkMaintainability(subject, scope, { ...options, historyError: "unavailable" });
    assert.ok(lostHistory.findings.some(f => f.rule_id === "quality.disposition-history-unreadable"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test("policy and review history are read from captured Git images", () => {
  const root = mkdtempSync(join(tmpdir(), "maintainability-inputs-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  try {
    git("init", "-q"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
    mkdirSync(join(root, "config/policies"), { recursive: true });
    const policyPath = join(root, "config/policies/code-quality.yaml"), registry = join(root, "config/policies/code-quality-dispositions.yaml");
    writeFileSync(policyPath, JSON.stringify(options.policy));
    writeFileSync(registry, JSON.stringify({ ...options.dispositions, version: 1 }));
    git("add", "."); git("commit", "-qm", "base");
    writeFileSync(registry, JSON.stringify({ ...options.dispositions, owner: "reviewed" })); git("add", ".");
    const scope = resolveChangeScope(root, { staged: true }), subject = new ValidationSubject(root, scope);
    writeFileSync(policyPath, "maintainability: disabled"); writeFileSync(registry, "invalid: true");
    const inputs = maintainabilityInputs(subject, scope, schema, "2026-09-20");
    assert.deepEqual(inputs.policy, options.policy);
    assert.equal(inputs.dispositions["owner"], "reviewed");
    assert.equal(inputs.prior?.owner, "team");
    assert.equal(inputs.prior?.version, 1);
    assert.equal(inputs.historyError, "");
    git("rm", "-f", "config/policies/code-quality-dispositions.yaml");
    const deletion = resolveChangeScope(root, { staged: true });
    const deleted = maintainabilityInputs(new ValidationSubject(root, deletion), deletion, schema, "2026-09-20");
    assert.equal(deleted.dispositions["invalid_document_shape"], "deleted");
    assert.equal(deleted.prior?.owner, "team");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("staged registry edits and waiver resolutions pass when two files share responsibility", async () => {
  const root = mkdtempSync(join(tmpdir(), "maintainability-shared-resp-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  const sha = (text: string) => "sha256:" + createHash("sha256").update(text).digest("hex");
  const sharedResponsibility = "Coordinate recovery qualification across distinct platform modules.";
  const sharedPolicy = {
    maintainability: {
      language_neutral_checks: ["physical-file-size"],
      active_adapters: Object.keys(adapterCapabilities),
      declaration_enrichment: "optional-native",
      thresholds: { file_lines_blocking: 50, type_lines_blocking: 50, function_lines_blocking: 3 },
    },
  };
  const alphaInitial = "export function execute(): number {\n  const step = 1;\n  return step;\n}\n";
  const betaInitial = "export function execute(): number {\n  const step = 2;\n  return step;\n}\n";
  const baseEntry = (path: string, content: string) => ({
    finding: "quality.large-function",
    path,
    symbol: "execute",
    disposition: "temporary-waiver",
    owner: "team",
    reviewer: "reviewer",
    approved_on: "2026-09-20",
    responsibility: sharedResponsibility,
    rationale: "Explicit review deferred decomposition until the next planned batch.",
    current_value: 4,
    source_fingerprint: sha(content),
    expires: "2026-10-01",
    remediation_plan: "Split recovery helper logic into smaller functions during scheduled cleanup.",
  });
  try {
    git("init", "-q"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
    mkdirSync(join(root, "config/policies"), { recursive: true });
    mkdirSync(join(root, "src/alpha"), { recursive: true });
    mkdirSync(join(root, "src/beta"), { recursive: true });
    const policyPath = join(root, "config/policies/code-quality.yaml");
    const registryPath = join(root, "config/policies/code-quality-dispositions.yaml");
    writeFileSync(policyPath, JSON.stringify(sharedPolicy, null, 2) + "\n");
    writeFileSync(join(root, "src/alpha/recovery.ts"), alphaInitial);
    writeFileSync(join(root, "src/beta/recovery.ts"), betaInitial);
    const initialRegistry = {
      version: 2,
      owner: "team",
      dispositions: [baseEntry("src/alpha/recovery.ts", alphaInitial), baseEntry("src/beta/recovery.ts", betaInitial)],
    };
    const registryText = JSON.stringify(initialRegistry, null, 2) + "\n";
    writeFileSync(registryPath, registryText);
    git("add", "."); git("commit", "-qm", "base");

    // Staged comment-only edit to the registry must preserve both shared-responsibility waivers.
    writeFileSync(registryPath, registryText + "# comment-only staged edit\n");
    git("add", "config/policies/code-quality-dispositions.yaml");
    const commentScope = resolveChangeScope(root, { staged: true });
    const commentSubject = new ValidationSubject(root, commentScope);
    const commentInputs = maintainabilityInputs(commentSubject, commentScope, schema, "2026-09-20");
    const commentResult = await checkMaintainability(commentSubject, commentScope, {
      ...commentInputs,
      dispositionSchema: schema,
      today: "2026-09-20",
    });
    assert.equal(commentResult.status, "passed");
    assert.deepEqual(commentResult.findings, []);

    // Refactoring both files and transitioning both waivers to waiver-resolved must also pass.
    writeFileSync(join(root, "src/alpha/recovery.ts"), "export function execute(): number { return 1; }\n");
    writeFileSync(join(root, "src/beta/recovery.ts"), "export function execute(): number { return 2; }\n");
    const resolvedRegistry = {
      version: 2,
      owner: "team",
      dispositions: [
        {
          finding: "quality.large-function",
          path: "src/alpha/recovery.ts",
          symbol: "execute",
          disposition: "waiver-resolved",
          owner: "team",
          reviewer: "reviewer",
          approved_on: "2026-09-21",
          responsibility: sharedResponsibility,
          rationale: "Refactored alpha recovery helper below the blocking function threshold.",
          supersedes_source_fingerprint: sha(alphaInitial),
        },
        {
          finding: "quality.large-function",
          path: "src/beta/recovery.ts",
          symbol: "execute",
          disposition: "waiver-resolved",
          owner: "team",
          reviewer: "reviewer",
          approved_on: "2026-09-21",
          responsibility: sharedResponsibility,
          rationale: "Refactored beta recovery helper below the blocking function threshold.",
          supersedes_source_fingerprint: sha(betaInitial),
        },
      ],
    };
    writeFileSync(registryPath, JSON.stringify(resolvedRegistry, null, 2) + "\n");
    git("add", ".");
    const resolvedScope = resolveChangeScope(root, { staged: true });
    const resolvedSubject = new ValidationSubject(root, resolvedScope);
    const resolvedInputs = maintainabilityInputs(resolvedSubject, resolvedScope, schema, "2026-09-21");
    const resolvedResult = await checkMaintainability(resolvedSubject, resolvedScope, {
      ...resolvedInputs,
      dispositionSchema: schema,
      today: "2026-09-21",
    });
    assert.equal(resolvedResult.status, "passed");
    assert.deepEqual(resolvedResult.findings, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
