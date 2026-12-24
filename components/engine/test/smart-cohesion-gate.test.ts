/** Regression and adversarial contract tests for Smart Cohesion & Coupling Gate (GOV-FEAT-11). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { digest } from "../src/core.ts";
import { ValidationSubject, resolveChangeScope } from "../src/change-subject.ts";
import { checkMaintainability, type MaintainabilityOptions } from "../src/checkers/maintainability.ts";
import { maintainabilityInputs } from "../src/checkers/maintainability-inputs.ts";
import { adapterCapabilities, bundledWasmCapabilities } from "../src/checkers/native-analysis.ts";

const schema = JSON.parse(readFileSync(new URL("../../../src/project_governance_runtime/defaults/schemas/quality-disposition.schema.json", import.meta.url), "utf8"));

function basePolicy(overrides: Record<string, unknown> = {}) {
  return {
    maintainability: {
      language_neutral_checks: ["physical-file-size"], active_adapters: Object.keys(adapterCapabilities), declaration_enrichment: "optional-native",
      thresholds: {
        file_lines_review_trigger: 500, file_lines_hard_cap: 1000, type_lines_review_trigger: 500, type_lines_hard_cap: 1000,
        existing_hard_cap_growth_allowance_lines: 0, function_lines_advisory: 60, function_lines_blocking: 100,
        cyclomatic_complexity_advisory: 10, cyclomatic_complexity_blocking: 15, cognitive_complexity_advisory: 15, cognitive_complexity_blocking: 25, nesting_depth_blocking: 5,
      },
      cohesion: { rule_version: 1, max_effective_fan_out: 16, max_same_package_siblings: 6, max_top_level_types: 4, max_functions: 24, max_complex_functions: 3, require_independent_attestation: true },
      ...overrides,
    },
  };
}

function repoFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smart-cohesion-")));
  const externalState = realpathSync(mkdtempSync(join(tmpdir(), "smart-cohesion-state-")));
  const providerJobsRoot = join(externalState, "provider-jobs"), humanReviewsFile = join(externalState, "verified-human-reviews.json");
  mkdirSync(providerJobsRoot, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  const write = (relPath: string, content: string) => { mkdirSync(dirname(join(root, relPath)), { recursive: true }); writeFileSync(join(root, relPath), content); };
  git("init", "-q"); git("config", "user.email", "dev-author@example.invalid"); git("config", "user.name", "Dev Author");
  write("README.md", "fixture\n"); git("add", "."); git("commit", "-qm", "init");

  const writeManagedProviderReceipt = (jobId: string, model: string, payload: Record<string, unknown>): string => {
    const jobDir = join(providerJobsRoot, digest(jobId).slice(7));
    mkdirSync(jobDir, { recursive: true });
    const reqObj = { version: 1, id: jobId, operation: { cwd: root }, provider: { provider: "codex", model, effort: "high" }, assignment: { role: "Independent Reviewer", constraints: "Read-only", context: "Cohesion review" }, runtime: { version: "4.12.1" } };
    writeFileSync(join(jobDir, "request.json"), JSON.stringify(reqObj));
    const reqDigest = digest(reqObj);
    const providerResult = { version: 1, state: "succeeded", requestDigest: reqDigest, identity: { model, requestedEffort: "high", reportedEffort: "high" }, completion: { outcome: "completed", answer: "Independent review complete.\n```json\n" + JSON.stringify(payload, null, 2) + "\n```\n" } };
    const resultBytes = Buffer.from(JSON.stringify(providerResult), "utf8"), resultPath = join(jobDir, "provider-result.json");
    writeFileSync(resultPath, resultBytes);
    const resultDigest = `sha256:${createHash("sha256").update(resultBytes).digest("hex")}`;
    writeFileSync(join(jobDir, "result.json"), JSON.stringify({ version: 1, requestDigest: reqDigest, state: "succeeded", cleanup: "confirmed", providerResult: resultPath, providerResultDigest: resultDigest }));
    return resultDigest;
  };
  const writeTrustedHumanReviews = (reviews: Record<string, unknown>[]) => { writeFileSync(humanReviewsFile, JSON.stringify({ reviews }, null, 2)); return humanReviewsFile; };

  const runStaged = async (today = "2026-12-24", policyOverride?: Record<string, unknown>, extraOptions?: Partial<MaintainabilityOptions>) => {
    const scope = resolveChangeScope(root, { staged: true }), subject = new ValidationSubject(root, scope);
    const inputs = maintainabilityInputs(subject, scope, schema, today, undefined, undefined, { policy: policyOverride ?? basePolicy(), dispositions: { version: 2, owner: "team", dispositions: [] } });
    return checkMaintainability(subject, scope, { ...inputs, verificationEnv: { ...inputs.verificationEnv, providerJobsRoot, verifiedHumanReviewsFile: humanReviewsFile, ...(extraOptions?.verificationEnv ?? {}) }, ...extraOptions });
  };
  return { root, externalState, providerJobsRoot, humanReviewsFile, git, write, runStaged, writeManagedProviderReceipt, writeTrustedHumanReviews, clean: () => { rmSync(root, { recursive: true, force: true }); rmSync(externalState, { recursive: true, force: true }); } };
}

function makeKotlinCohesiveClass(name: string, bodyLines: number, siblingCalls: string[] = [], pkg = "com.example.session"): string {
  const lines = [
    `package ${pkg}`,
    "",
    `class ${name} {`,
    "  fun coordinate(): Int {",
    "    var acc = 0",
    ...siblingCalls.map(sym => `    acc += ${sym}.step()`),
    "    return acc",
    "  }",
  ];
  const padCount = Math.max(0, bodyLines - lines.length - 1);
  for (let i = 0; i < padCount; i++) lines.push(`  val field${i}: Int = ${i}`);
  lines.push("}");
  return lines.join("\n") + "\n";
}

test("GOV-FEAT-11: cohesive 500..1000-line Kotlin class passes advisory while same-package sibling coupling without imports blocks", async () => {
  const f = repoFixture();
  try {
    for (let i = 1; i <= 7; i++) {
      f.write(`src/session/Sibling${i}.kt`, `package com.example.session\nobject Sibling${i} { fun step(): Int = ${i} }\n`);
    }
    f.write("src/session/OtherPackage.kt", "package com.example.other\nobject OtherPkg { fun step(): Int = 9 }\n");
    f.write("src/session/PrivateOnly.kt", "package com.example.session\nprivate object HiddenPeer { fun step(): Int = 0 }\n");
    f.git("add", ".");
    f.git("commit", "-qm", "seed siblings");

    f.write("src/session/CohesiveEngine.kt", makeKotlinCohesiveClass("CohesiveEngine", 560, ["Sibling1", "Sibling2", "OtherPkg", "HiddenPeer"]));
    f.git("add", "src/session/CohesiveEngine.kt");
    const cohesive = await f.runStaged();
    assert.equal(cohesive.status, "warning");
    assert.equal(cohesive.findings.length, 1);
    assert.equal(cohesive.findings[0]!.rule_id, "quality.cohesion-review");
    assert.equal(cohesive.findings[0]!.severity, "advisory");
    assert.equal((cohesive.findings[0]!["profile"] as Record<string, unknown>)["same_package_siblings"], 2);
    assert.equal(cohesive.coverage["tree-sitter-kotlin"], 1);
    assert.deepEqual(cohesive.bundled_wasm_capabilities, bundledWasmCapabilities);

    f.write("src/session/EntangledEngine.kt", makeKotlinCohesiveClass("EntangledEngine", 560, [
      "Sibling1", "Sibling2", "Sibling3", "Sibling4", "Sibling5", "Sibling6", "Sibling7",
    ]));
    f.git("add", "src/session/EntangledEngine.kt");
    const entangled = await f.runStaged();
    assert.equal(entangled.status, "failed");
    const block = entangled.findings.find(item => item.path === "src/session/EntangledEngine.kt" && item.severity === "blocking");
    assert.ok(block);
    assert.equal(block.rule_id, "quality.large-type");
    assert.match(String(block["message"]), /same_package_siblings=7>6/u);
  } finally { f.clean(); }
});

test("GOV-FEAT-11: Java sibling coupling handles shadowing, default package, 64+ unrelated language files, and newly coupled unchanged siblings", async () => {
  const f = repoFixture();
  try {
    for (let i = 1; i <= 7; i++) {
      f.write(`src/java/Peer${i}.java`, `package com.example.core;\npublic class Peer${i} { public static int run() { return ${i}; } }\n`);
    }
    // Add 66 alphabetically earlier .ts files to prove unrelated extensions never starve Java sibling scans (Medium #2).
    for (let i = 1; i <= 66; i++) {
      f.write(`src/java/aaa_${String(i).padStart(3, "0")}.ts`, `export const v${i} = ${i};\n`);
    }
    // Pre-existing unchanged cohesive 530-line Java target class.
    const unchangedTarget = [
      "package com.example.core;",
      "public class SharedTarget {",
      "  public static int ping() { return 1; }",
      ...Array.from({ length: 530 }, (_, i) => `  private final int slot${i} = ${i};`),
      "}",
    ].join("\n") + "\n";
    f.write("src/java/SharedTarget.java", unchangedTarget);
    f.git("add", ".");
    f.git("commit", "-qm", "seed java peers, ts noise, and shared target");

    // 1. Local variables named Peer1..Peer7 must NOT produce false sibling coupling (Medium #1).
    const shadowed = [
      "package com.example.core;",
      "public class ShadowedLocals {",
      "  public int execute(int Peer1) {",
      "    int Peer2 = 2; int Peer3 = 3; int Peer4 = 4; int Peer5 = 5; int Peer6 = 6; int Peer7 = 7;",
      "    return Peer1 + Peer2 + Peer3 + Peer4 + Peer5 + Peer6 + Peer7;",
      "  }",
      ...Array.from({ length: 530 }, (_, i) => `  private final int slot${i} = ${i};`),
      "}",
    ].join("\n") + "\n";
    f.write("src/java/ShadowedLocals.java", shadowed);
    // 2. Default-package class must NOT match named-package siblings (Medium #1).
    const defaultPkg = [
      "public class DefaultPkgClass {",
      "  public int run() { return Peer1.run() + Peer2.run() + Peer3.run() + Peer4.run() + Peer5.run() + Peer6.run() + Peer7.run(); }",
      ...Array.from({ length: 530 }, (_, i) => `  private final int slot${i} = ${i};`),
      "}",
    ].join("\n") + "\n";
    f.write("src/java/DefaultPkgClass.java", defaultPkg);
    f.git("add", "src/java/ShadowedLocals.java", "src/java/DefaultPkgClass.java");
    const nonCoupled = await f.runStaged();
    assert.equal(nonCoupled.status, "warning");
    assert.equal(nonCoupled.findings.filter(item => item.severity === "blocking").length, 0);
    f.git("reset", "-q", "HEAD", "src/java/ShadowedLocals.java", "src/java/DefaultPkgClass.java");

    // 3. Real coupling to Peer1..Peer7 still blocks even with 66 .ts files ahead of it!
    const coupled = [
      "package com.example.core;",
      "public class CoupledJavaController {",
      "  public int execute() { return Peer1.run() + Peer2.run() + Peer3.run() + Peer4.run() + Peer5.run() + Peer6.run() + Peer7.run(); }",
      ...Array.from({ length: 530 }, (_, i) => `  private final int slot${i} = ${i};`),
      "}",
    ].join("\n") + "\n";
    f.write("src/java/CoupledJavaController.java", coupled);
    f.git("add", "src/java/CoupledJavaController.java");
    const coupledRes = await f.runStaged();
    assert.equal(coupledRes.status, "failed");
    assert.match(String(coupledRes.findings.find(i => i.path === "src/java/CoupledJavaController.java" && i.severity === "blocking")!["message"]), /same_package_siblings=7>6/u);
    f.git("reset", "-q", "HEAD", "src/java/CoupledJavaController.java");

    // 4. Adding 7 new callers of unchanged 530-line SharedTarget re-evaluates and blocks SharedTarget (Medium #3)!
    for (let i = 1; i <= 7; i++) {
      f.write(`src/java/Caller${i}.java`, `package com.example.core;\npublic class Caller${i} { int x() { return SharedTarget.ping(); } }\n`);
    }
    f.git("add", "src/java/Caller1.java", "src/java/Caller2.java", "src/java/Caller3.java", "src/java/Caller4.java", "src/java/Caller5.java", "src/java/Caller6.java", "src/java/Caller7.java");
    const callersRes = await f.runStaged();
    assert.equal(callersRes.status, "failed");
    assert.ok(callersRes.findings.some(i => i.path === "src/java/SharedTarget.java" && i.severity === "blocking" && /same_package_siblings=7>6/u.test(String(i["message"]))));
  } finally { f.clean(); }
});

test("GOV-FEAT-11: 1,000-line hard safety cap is non-waivable, catches two 550-line classes & physical-vs-exclusive growth, and handles pure-deletion baselines", async () => {
  const f = repoFixture();
  try {
    // Pre-existing 1,200-line file with a 550-line class + 650 top-level lines (High #6).
    const makeMixed = (clsLines: number, topLines: number) => [
      "export class BigPart {",
      ...Array.from({ length: clsLines - 2 }, (_, i) => `  p${i} = ${i};`),
      "}",
      ...Array.from({ length: topLines }, (_, i) => `export const c${i} = ${i};`),
    ].join("\n") + "\n";
    f.write("src/legacy/MixedBaseline.ts", makeMixed(550, 650));
    f.write("src/legacy/PureDeleteShrink.kt", makeKotlinCohesiveClass("PureDeleteShrink", 1060));
    f.git("add", ".");
    f.git("commit", "-qm", "seed baselines");

    // 1. Growing MixedBaseline from 1,200 -> 1,650 physical lines MUST block (cannot compare 1,100 exclusive <= 1,200 physical)!
    f.write("src/legacy/MixedBaseline.ts", makeMixed(550, 1100));
    f.git("add", "src/legacy/MixedBaseline.ts");
    const mixedGrown = await f.runStaged();
    assert.equal(mixedGrown.status, "failed");
    assert.ok(mixedGrown.findings.some(i => i.path === "src/legacy/MixedBaseline.ts" && i.rule_id === "quality.large-file" && i.severity === "blocking"));
    f.git("reset", "-q", "HEAD", "src/legacy/MixedBaseline.ts");

    // 2. Pure-deletion shrink (empty changed_ranges) still emits quality.hard-cap-baselined advisory (Medium #9)!
    const origLines = readFileSync(join(f.root, "src/legacy/PureDeleteShrink.kt"), "utf8").split("\n");
    f.write("src/legacy/PureDeleteShrink.kt", [...origLines.slice(0, 1045), ...origLines.slice(1055)].join("\n"));
    f.git("add", "src/legacy/PureDeleteShrink.kt");
    const pureDel = await f.runStaged();
    assert.equal(pureDel.status, "warning");
    assert.ok(pureDel.findings.some(i => i.path === "src/legacy/PureDeleteShrink.kt" && i.rule_id === "quality.hard-cap-baselined" && i.severity === "advisory"));
    f.git("reset", "-q", "HEAD", "src/legacy/PureDeleteShrink.kt");

    // 3. Two 550-line classes in one 1,100-line file MUST block <file> hard safety cap (High #5)!
    const twoLarge = `${makeKotlinCohesiveClass("FirstHalf", 550)}\n${makeKotlinCohesiveClass("SecondHalf", 550).replace(/^package .*\n/u, "")}`;
    f.write("src/legacy/TwoLargeClasses.kt", twoLarge);
    // 4. One 550-line class + 5 small classes (top_level_types=6>4) MUST block <file> (High #5)!
    const manyTypes = `${makeKotlinCohesiveClass("MainHost", 550)}\nclass Extra1\nclass Extra2\nclass Extra3\nclass Extra4\nclass Extra5\n`;
    f.write("src/legacy/OneBigFiveSmall.kt", manyTypes);
    f.git("add", "src/legacy/TwoLargeClasses.kt", "src/legacy/OneBigFiveSmall.kt");
    const wholeFileChecks = await f.runStaged();
    assert.equal(wholeFileChecks.status, "failed");
    assert.ok(wholeFileChecks.findings.some(i => i.path === "src/legacy/TwoLargeClasses.kt" && i.rule_id === "quality.large-file" && i.severity === "blocking"));
    assert.ok(wholeFileChecks.findings.some(i => i.path === "src/legacy/OneBigFiveSmall.kt" && i.rule_id === "quality.large-file" && i.severity === "blocking" && /top_level_types=6>4/u.test(String(i["message"]))));

    // 5. Hard cap (>1,000) CANNOT be waived even with a cohesion-accepted or temporary-waiver entry (High #4)!
    f.git("reset", "-q", "HEAD", "src/legacy/TwoLargeClasses.kt", "src/legacy/OneBigFiveSmall.kt");
    f.write("src/legacy/OverCap.kt", makeKotlinCohesiveClass("OverCap", 1010));
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify({
      version: 2, owner: "team",
      dispositions: [{
        finding: "quality.large-type", path: "src/legacy/OverCap.kt", symbol: "OverCap", disposition: "cohesion-accepted",
        owner: "team", reviewer: "Astra 6.3", approved_on: "2026-12-24",
        responsibility: "Over-cap unit attempting waiver bypass beyond hard safety limit.",
        rationale: "Attempting to waive a brand-new unit above the 1,000-line hard safety ceiling.",
      }],
    }, null, 2) + "\n");
    f.git("add", "src/legacy/OverCap.kt", "config/policies/code-quality-dispositions.yaml");
    const overCapRes = await f.runStaged();
    assert.equal(overCapRes.status, "failed");
    assert.ok(overCapRes.findings.some(i => i.path === "src/legacy/OverCap.kt" && i.rule_id === "quality.large-type" && i.severity === "blocking"));
  } finally { f.clean(); }
});

test("GOV-FEAT-11: trusted independent attestations reject fabrication, temporary-waiver/policy bypasses, and survive bug fixes & renames", async () => {
  const f = repoFixture();
  try {
    for (let i = 1; i <= 7; i++) {
      f.write(`src/auth/Dep${i}.kt`, `package com.example.auth\nobject Dep${i} { fun step(): Int = ${i} }\n`);
    }
    f.write("config/policies/code-quality.yaml", JSON.stringify(basePolicy(), null, 2) + "\n");
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify({ version: 2, owner: "team", dispositions: [] }, null, 2) + "\n");
    f.git("add", ".");
    f.git("commit", "-qm", "seed policy and deps");

    const targetPath = "src/auth/AuthCoordinator.kt";
    const deps = ["Dep1", "Dep2", "Dep3", "Dep4", "Dep5", "Dep6", "Dep7"];
    const sourceContent = makeKotlinCohesiveClass("AuthCoordinator", 560, deps, "com.example.auth");
    f.write(targetPath, sourceContent);
    f.git("add", targetPath);
    const initial = await f.runStaged();
    assert.equal(initial.status, "failed");
    const observedProfile = initial.findings.find(item => item.rule_id === "quality.large-type")!["profile"] as Record<string, unknown>;
    assert.equal(observedProfile["size_band"], "cohesion-500-1000");

    const baseDisp = (attOverride?: Record<string, unknown>, dispOverride?: Record<string, unknown>) => ({
      version: 2,
      owner: "team",
      dispositions: [{
        finding: "quality.large-type",
        path: targetPath,
        symbol: "AuthCoordinator",
        disposition: "cohesion-accepted",
        owner: "team",
        reviewer: "Astra 6.3 High",
        approved_on: "2026-12-24",
        responsibility: "Coordinate multi-provider authentication handshake and token exchange lifecycle.",
        rationale: "Keeping handshake transitions inside one state machine prevents split-brain session bugs across sibling files.",
        attestation: {
          reviewer_kind: "external-provider",
          reviewer_id: "gpt-6.3-astra",
          author_id: "codex-worker",
          provider_receipt_digest: "sha256:" + "a".repeat(64),
          cognitive_load_answer: "Splitting this state machine across sibling files would increase reader cognitive load by scattering transition invariants.",
          rule_version: 1,
          structural_profile: observedProfile,
          ...attOverride,
        },
        ...dispOverride,
      }],
    });

    // 1. Fabricated provider_receipt_digest with NO matching managed receipt MUST fail (High #1).
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify(baseDisp(), null, 2) + "\n");
    f.git("add", ".");
    assert.equal((await f.runStaged()).status, "failed");

    // 2. Fake human reference, invisible zero-width char spoofing, and repeated-char answer MUST all fail (High #1).
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify(baseDisp({
      reviewer_kind: "human-pr-reviewer", provider_receipt_digest: undefined,
      review_reference: "fake", reviewer_id: "dev\u200b-author", cognitive_load_answer: "a".repeat(35),
    }), null, 2) + "\n");
    f.git("add", ".");
    assert.equal((await f.runStaged()).status, "failed");

    // 3. Unattested temporary-waiver with 2099 expiry MUST fail (High #2).
    const srcSha = "sha256:" + createHash("sha256").update(sourceContent).digest("hex");
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify({
      version: 2, owner: "team",
      dispositions: [{
        finding: "quality.large-type", path: targetPath, symbol: "AuthCoordinator", disposition: "temporary-waiver",
        owner: "team", reviewer: "Alex", approved_on: "2026-12-24",
        responsibility: "Coordinate multi-provider authentication handshake and token exchange lifecycle.",
        rationale: "Temporary bypass attempt without independent review.",
        current_value: observedProfile["lines"], source_fingerprint: srcSha, expires: "2099-12-31",
        remediation_plan: "Eventually refactor this class sometime before the next century begins.",
      }],
    }, null, 2) + "\n");
    f.git("add", ".");
    assert.equal((await f.runStaged()).status, "failed");

    // 4. Policy switch disabling require_independent_attestation OR enabling allow_legacy_unattested_dispositions MUST fail (High #2).
    f.write("config/policies/code-quality.yaml", JSON.stringify(basePolicy({
      cohesion: { ...(basePolicy().maintainability.cohesion as Record<string, unknown>), require_independent_attestation: false },
    }), null, 2) + "\n");
    f.git("add", "config/policies/code-quality.yaml");
    assert.ok((await f.runStaged()).findings.some(i => i.rule_id === "quality.source-size-policy"));
    f.write("config/policies/code-quality.yaml", JSON.stringify(basePolicy({
      cohesion: { ...(basePolicy().maintainability.cohesion as Record<string, unknown>), allow_legacy_unattested_dispositions: true },
    }), null, 2) + "\n");
    f.git("add", "config/policies/code-quality.yaml");
    assert.ok((await f.runStaged()).findings.some(i => i.rule_id === "quality.source-size-policy"));
    f.write("config/policies/code-quality.yaml", JSON.stringify(basePolicy(), null, 2) + "\n");

    // 5. Real cryptographically verified managed provider receipt binding exact tuple PASSES!
    const verifiedDigest = f.writeManagedProviderReceipt("cohesion-review-1", "gpt-6.3-astra", {
      verdict: "cohesion-accepted",
      finding: "quality.large-type",
      path: targetPath,
      symbol: "AuthCoordinator",
      rule_version: 1,
      structural_profile: observedProfile,
    });
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify(baseDisp({ provider_receipt_digest: verifiedDigest }), null, 2) + "\n");
    f.git("add", ".");
    const valid = await f.runStaged();
    assert.equal(valid.status, "passed");
    assert.equal(valid.findings.find(item => item.rule_id === "quality.large-type")!.severity, "accepted");
    f.git("commit", "-qm", "accept verified provider attestation");

    // 6. Minor bug fix (+5 lines) survives automatically!
    f.write(targetPath, makeKotlinCohesiveClass("AuthCoordinator", 565, deps, "com.example.auth").replace("var acc = 0", "// bug fix\n    var acc = 1"));
    f.git("add", targetPath);
    assert.equal((await f.runStaged()).status, "passed");

    // 7. Renaming file with +2 permitted lines of drift and attested_path preserves drift AND post-rename continuity (Medium #5 & #10)!
    const renamedPath = "src/auth/SessionAuthCoordinator.kt";
    f.git("reset", "-q", "HEAD", targetPath);
    f.git("checkout", "--", targetPath);
    f.git("mv", targetPath, renamedPath);
    f.write(renamedPath, makeKotlinCohesiveClass("AuthCoordinator", 562, deps, "com.example.auth"));
    const renamedDisp = baseDisp({ provider_receipt_digest: verifiedDigest, attested_path: targetPath }, { path: renamedPath });
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify(renamedDisp, null, 2) + "\n");
    f.git("add", ".");
    assert.equal((await f.runStaged()).status, "passed");
    f.git("commit", "-qm", "rename attested coordinator");

    // 7b. Next one-line comment edit AFTER rename STILL verifies via attested_path (Medium #5)!
    f.write(renamedPath, makeKotlinCohesiveClass("AuthCoordinator", 563, deps, "com.example.auth").replace("var acc = 0", "// post-rename edit\n    var acc = 1"));
    f.git("add", renamedPath);
    assert.equal((await f.runStaged()).status, "passed");
    f.git("commit", "-qm", "post-rename minor edit");

    // 7c. Unrelated policy save preserves previously accepted minor drift (Medium #5)!
    f.write("config/policies/code-quality.yaml", JSON.stringify(basePolicy(), null, 2) + "\n# unrelated policy comment\n");
    f.git("add", "config/policies/code-quality.yaml");
    assert.equal((await f.runStaged()).status, "passed");
    f.git("checkout", "--", "config/policies/code-quality.yaml");
    f.git("reset", "-q", "HEAD");

    // 8. Policy-only rule_version bump (1 -> 2) invalidates stale active attestation even without source edits (Medium #3)!
    f.write("config/policies/code-quality.yaml", JSON.stringify(basePolicy({
      cohesion: { ...(basePolicy().maintainability.cohesion as Record<string, unknown>), rule_version: 2 },
    }), null, 2) + "\n");
    f.git("add", "config/policies/code-quality.yaml");
    const policyBumpRes = await f.runStaged();
    assert.equal(policyBumpRes.status, "failed");
    assert.ok(policyBumpRes.findings.some(i => i.rule_id === "quality.attestation-stale"));
    f.git("checkout", "--", "config/policies/code-quality.yaml");
    f.git("reset", "-q", "HEAD");

    // 9. Outside-workspace trusted human PR review passes; in-checkout "..reviews.json", future-dated 2099 waiver, and BOM/NBSP all fail!
    const prRef = "https://github.com/example/sample-repo/pull/42#pullrequestreview-9001";
    const postRenameProfile = (await f.runStaged()).findings.find(i => i.rule_id === "quality.large-type")?.["profile"] as Record<string, unknown> ?? observedProfile;
    f.writeTrustedHumanReviews([{
      review_reference: prRef, reviewer_id: "alice-reviewer", author_id: "dev-author",
      verdict: "cohesion-accepted", finding: "quality.large-type", path: renamedPath,
      symbol: "AuthCoordinator", rule_version: 1, structural_profile: observedProfile,
    }]);
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify({
      version: 2, owner: "team",
      dispositions: [{
        ...baseDisp({
          reviewer_kind: "human-pr-reviewer", provider_receipt_digest: undefined,
          reviewer_id: "\ufeffalice-reviewer\u00a0", author_id: "dev-author", review_reference: prRef,
        }, { path: renamedPath }).dispositions[0]!,
      }],
    }, null, 2) + "\n");
    f.git("add", "config/policies/code-quality-dispositions.yaml");
    assert.equal((await f.runStaged()).status, "failed", "BOM/NBSP identity must fail");

    // In-checkout "..reviews.json" must be rejected as inside workspace!
    const dotdotPath = join(f.root, "..reviews.json");
    writeFileSync(dotdotPath, readFileSync(f.humanReviewsFile));
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify(baseDisp({
      reviewer_kind: "human-pr-reviewer", provider_receipt_digest: undefined,
      reviewer_id: "alice-reviewer", author_id: "dev-author", review_reference: prRef,
      structural_profile: postRenameProfile,
    }, { path: renamedPath }), null, 2) + "\n");
    f.git("add", "config/policies/code-quality-dispositions.yaml");
    assert.equal((await f.runStaged("2026-12-24", undefined, { verificationEnv: { workspaceRoot: f.root, verifiedHumanReviewsFile: dotdotPath } })).status, "failed");
    rmSync(dotdotPath, { force: true });

    // Future-dated 2099-01-01 waiver approved_on must fail!
    const renamedSha = "sha256:" + createHash("sha256").update(readFileSync(join(f.root, renamedPath))).digest("hex");
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify({
      version: 2, owner: "team",
      dispositions: [{
        ...baseDisp({
          reviewer_kind: "human-pr-reviewer", provider_receipt_digest: undefined,
          reviewer_id: "alice-reviewer", author_id: "dev-author", review_reference: prRef,
        }, {
          path: renamedPath, disposition: "temporary-waiver", approved_on: "2099-01-01", expires: "2099-02-01",
          current_value: observedProfile["lines"], source_fingerprint: renamedSha,
          remediation_plan: "Refactor this coordinator into smaller state transition units within the quarter.",
        }).dispositions[0]!,
      }],
    }, null, 2) + "\n");
    f.git("add", "config/policies/code-quality-dispositions.yaml");
    assert.equal((await f.runStaged()).status, "failed", "Future-dated waiver must fail");
  } finally { f.clean(); }
});
