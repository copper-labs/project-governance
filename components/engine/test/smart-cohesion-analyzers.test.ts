/** Language analyzer, pack selection, anti-fragmentation, and policy fail-closed tests for GOV-FEAT-11. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { ValidationSubject, resolveChangeScope } from "../src/change-subject.ts";
import { checkMaintainability } from "../src/checkers/maintainability.ts";
import { maintainabilityInputs } from "../src/checkers/maintainability-inputs.ts";
import { adapterCapabilities } from "../src/checkers/native-analysis.ts";
import { checkNaming } from "../src/checkers/naming.ts";
import { readTrustedAuthorIdentities } from "../src/checkers/attestation-verification.ts";
import { analyzeTypeScript, SourceSyntaxError } from "../src/checkers/typescript-analysis.ts";
import { analyzeTreeSitter } from "../src/checkers/tree-sitter-analysis.ts";
import { analyzePython } from "../src/checkers/python-analysis.ts";
import { metricKey, StructuralAnalysisIncompleteError } from "../src/checkers/source-units.ts";
import { loadSubjectPacks } from "../src/pack-configuration.ts";
import { buildPlan } from "../src/planning.ts";

const schema = JSON.parse(readFileSync(new URL("../../../src/project_governance_runtime/defaults/schemas/quality-disposition.schema.json", import.meta.url), "utf8"));
const builtinPacksDir = fileURLToPath(new URL("../../../src/project_governance_runtime/packs", import.meta.url));

function basePolicy(overrides: Record<string, unknown> = {}) {
  return {
    maintainability: {
      language_neutral_checks: ["physical-file-size"],
      active_adapters: Object.keys(adapterCapabilities),
      declaration_enrichment: "optional-native",
      thresholds: {
        file_lines_review_trigger: 500, file_lines_hard_cap: 1000,
        type_lines_review_trigger: 500, type_lines_hard_cap: 1000,
        existing_hard_cap_growth_allowance_lines: 0,
        function_lines_advisory: 60, function_lines_blocking: 100,
        cyclomatic_complexity_advisory: 10, cyclomatic_complexity_blocking: 15,
        cognitive_complexity_advisory: 15, cognitive_complexity_blocking: 25,
        nesting_depth_blocking: 5,
      },
      cohesion: {
        rule_version: 1, max_effective_fan_out: 16, max_same_package_siblings: 6,
        max_top_level_types: 4, max_functions: 24, max_complex_functions: 3,
        require_independent_attestation: true,
      },
      ...overrides,
    },
  };
}

function repoFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smart-cohesion-analyzers-")));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  const write = (relPath: string, content: string) => {
    mkdirSync(dirname(join(root, relPath)), { recursive: true });
    writeFileSync(join(root, relPath), content);
  };
  git("init", "-q");
  git("config", "user.email", "dev-author@example.invalid");
  git("config", "user.name", "Dev Author");
  write("README.md", "fixture\n");
  git("add", ".");
  git("commit", "-qm", "init");
  const runStaged = async (policyOverride?: Record<string, unknown>) => {
    const scope = resolveChangeScope(root, { staged: true });
    const subject = new ValidationSubject(root, scope);
    const inputs = maintainabilityInputs(subject, scope, schema, "2026-12-24", undefined, undefined, {
      policy: policyOverride ?? basePolicy(),
      dispositions: { version: 2, owner: "team", dispositions: [] },
    });
    return checkMaintainability(subject, scope, inputs);
  };
  return { root, git, write, runStaged, clean: () => rmSync(root, { recursive: true, force: true }) };
}

test("GOV-FEAT-11: closures/lambdas, flat elif/match/switch, same-line overloads, Swift visibility/extensions, explicit imports, and failure honesty", async () => {
  const deepIfs = "if (a) { if (b) { if (c) { if (d) { if (e) { if (f) { return 1; } } } } } }";
  const tsArrow = analyzeTypeScript("src/a.ts", `export function run(a:boolean,b:boolean,c:boolean,d:boolean,e:boolean,f:boolean){ const fn = () => { ${deepIfs} return 0; }; return fn(); }\n`);
  assert.ok([...tsArrow.metrics.values()].some(([, , depth]) => depth >= 6));

  const ktLam = analyzeTreeSitter("src/a.kt", "fun run(a:Boolean,b:Boolean,c:Boolean,d:Boolean,e:Boolean,f:Boolean): Int {\n  val fn = { if (a) { if (b) { if (c) { if (d) { if (e) { if (f) { 1 } else 0 } else 0 } else 0 } else 0 } else 0 } else 0 }\n  return fn()\n}\n");
  assert.ok(ktLam && [...ktLam.metrics.values()].some(([, , depth]) => depth >= 6));

  const javaLam = analyzeTreeSitter("src/A.java", "class A { void run(boolean a,boolean b,boolean c,boolean d,boolean e,boolean f) { Runnable r = () -> { if (a) { if (b) { if (c) { if (d) { if (e) { if (f) {} } } } } } }; } }\n");
  assert.ok(javaLam && [...javaLam.metrics.values()].some(([, , depth]) => depth >= 6));

  const swiftClos = analyzeTreeSitter("src/A.swift", "func run(_ a: Bool) { let f = { if a { if a { if a { if a { if a { if a { return 1 } } } } } }; return 0 } }\n");
  assert.ok(swiftClos && [...swiftClos.metrics.values()].some(([, , depth]) => depth >= 6));

  const dartAnon = analyzeTreeSitter("src/a.dart", "void run(bool a) { final fn = () { if (a) { if (a) { if (a) { if (a) { if (a) { if (a) { return 1; } } } } } } return 0; }; }\n");
  assert.ok(dartAnon && [...dartAnon.metrics.values()].some(([, , depth]) => depth >= 6));

  const rustClos = analyzeTreeSitter("src/a.rs", "fn run(a: bool) { let f = || { if a { if a { if a { if a { if a { if a { return 1; } } } } } } 0 }; let _ = f(); }\n");
  assert.ok(rustClos && [...rustClos.metrics.values()].some(([, , depth]) => depth >= 6));

  // Syntax error and parse timeout fail explicitly instead of silently falling back to unenriched.
  assert.throws(() => analyzeTreeSitter("src/Broken.java", "public class Broken { void x( { }"), SourceSyntaxError);
  assert.throws(() => analyzeTreeSitter("src/Timeout.java", "public class Timeout { int x = 1; }\n", -1), StructuralAnalysisIncompleteError);

  // Same-line Java overloads preserve distinct metrics.
  const sameLine = analyzeTreeSitter("src/O.java", "class O { void m(int a) { if (a>0) { if (a>1) { if (a>2) { if (a>3) { if (a>4) { if (a>5) {} } } } } } } void m(String s) {} }\n");
  assert.ok(sameLine && [...sameLine.metrics.values()].some(([, , depth]) => depth >= 6));

  // Swift struct + 5 extensions reports top_level_types = 1 and respects private visibility.
  const swiftExt = analyzeTreeSitter("src/S.swift", "private struct Secret { func a() {} }\nextension Secret { func b() {} }\nextension Secret { func c() {} }\nextension Secret { func d() {} }\nextension Secret { func e() {} }\nextension Secret { func f() {} }\n");
  assert.ok(swiftExt);
  assert.equal(swiftExt.structure!.topLevelTypeCount, 1);
  assert.deepEqual(swiftExt.structure!.declaredSymbols, []);

  // TS dynamic imports & Dart subdirectory imports count toward externalModules; Dart switch_expression counts non-wildcard arms.
  const tsDyn = analyzeTypeScript("src/dyn.ts", Array.from({ length: 17 }, (_, i) => `const m${i} = import("pkg-${i}");`).join("\n"));
  assert.equal(tsDyn.structure!.externalModules.length, 17);
  const dartSub = analyzeTreeSitter("src/d.dart", [
    ...Array.from({ length: 17 }, (_, i) => `import 'sub/mod_${i}.dart';`),
    `String pick(int x) => switch (x) { ${Array.from({ length: 16 }, (_, i) => `${i} => 'v${i}'`).join(", ")}, _ => 'other' };`,
  ].join("\n"));
  assert.ok(dartSub);
  assert.equal(dartSub.structure!.externalModules.length, 17);
  assert.ok([...dartSub.metrics.values()].some(([cyc]) => cyc >= 17));

  // Python flat 6-way elif has nesting 1 and 17-arm match has cyclomatic 18.
  const pyDir = mkdtempSync(join(tmpdir(), "py-cohesion-"));
  try {
    const pyPath = join(pyDir, "sample.py");
    writeFileSync(pyPath, [
      "def route(x):",
      "    if x == 1: return 1",
      "    elif x == 2: return 2",
      "    elif x == 3: return 3",
      "    elif x == 4: return 4",
      "    elif x == 5: return 5",
      "    elif x == 6: return 6",
      "    else: return 0",
      "def nested_else_if(x):",
      "    if x == 1:",
      "        return 1",
      "    else:",
      "        if x == 2:",
      "            return 2",
      "        else:",
      "            if x == 3:",
      "                return 3",
      "            else:",
      "                if x == 4:",
      "                    return 4",
      "                else:",
      "                    if x == 5:",
      "                        return 5",
      "                    else:",
      "                        if x == 6:",
      "                            return 6",
      "    return 0",
    ].join("\n") + "\n");
    const pyRes = await analyzePython(pyPath);
    assert.ok(pyRes);
    assert.equal(pyRes.metrics.get(metricKey("route", 1, 0))![2], 1);
    assert.equal(pyRes.metrics.get(metricKey("nested_else_if", 9, 0))![2], 6);

    const matchAst = {
      kind: "Module", name: "", start: 1, end: 20, col: 0, values: 0, doc: "", decorators: [], body: [0],
      children: [{
        kind: "FunctionDef", name: "dispatch", start: 1, end: 20, col: 0, values: 0, doc: "", decorators: [], body: [0],
        children: [{
          kind: "Match", name: "", start: 2, end: 20, col: 4, values: 0, doc: "", decorators: [], body: [],
          children: [
            ...Array.from({ length: 17 }, (_, i) => ({
              kind: "match_case", name: "", start: 3 + i, end: 3 + i, col: 8, values: 0, doc: "", decorators: [], body: [], children: [],
            })),
            { kind: "match_case", name: "", start: 20, end: 20, col: 8, values: 0, doc: "", decorators: [], body: [], children: [], is_wildcard: true },
          ],
        }],
      }],
    };
    const pyMatch = await analyzePython("match_sample.py", async () => ({ code: 0, stdout: JSON.stringify(matchAst), stderr: "" }));
    assert.ok(pyMatch);
    assert.equal(pyMatch.metrics.get(metricKey("dispatch", 1, 0))![0], 18);
  } finally { rmSync(pyDir, { recursive: true, force: true }); }
});

test("GOV-FEAT-11: impacted pack selection, malformed threshold fail-closed, split-burst scoping, and root declarative globs", async () => {
  const f = repoFixture();
  try {
    const packs = loadSubjectPacks(new ValidationSubject(f.root, resolveChangeScope(f.root, { all: true })), builtinPacksDir);
    for (const changedPath of ["src/lib.rs", "config/policies/code-quality.yaml", "config/policies/code-quality-dispositions.yaml"]) {
      const plan = buildPlan(packs, { stage: "pre-commit", mode: "impacted", changedPaths: [changedPath] });
      assert.equal(plan.status, "ready", `Expected ready plan for ${changedPath}`);
      assert.ok(plan.selected_packs.includes("maintainability"), `Expected maintainability pack for ${changedPath}`);
    }

    const badArray = await f.runStaged({ maintainability: { ...basePolicy().maintainability, thresholds: [500, 1000] } });
    assert.equal(badArray.status, "failed");
    assert.ok(badArray.findings.some(i => i.rule_id === "quality.threshold-invalid"));
    const badTypo = await f.runStaged({ maintainability: { ...basePolicy().maintainability, thresholds: { file_lines_hard_capp: 800 } } });
    assert.equal(badTypo.status, "failed");
    assert.ok(badTypo.findings.some(i => i.rule_id === "quality.threshold-invalid" && i.symbol === "thresholds.file_lines_hard_capp"));

    // Root-level fixtures/Big.ts matches **/fixtures/** via shared matchesPackPath semantics.
    f.write("fixtures/Big.ts", Array.from({ length: 1100 }, (_, i) => `export const k${i} = ${i};`).join("\n") + "\n");
    f.write("config/policies/code-quality.yaml", JSON.stringify(basePolicy({ declarative_data_paths: ["**/fixtures/**"] }), null, 2) + "\n");
    f.git("add", "fixtures/Big.ts", "config/policies/code-quality.yaml");
    assert.equal((await f.runStaged()).findings.some(i => i.path === "fixtures/Big.ts"), false);

    // Split-burst only counts coupling within the changed set, not unrelated untouched siblings.
    f.git("reset", "-q", "HEAD");
    f.write("src/split/ExistingA.kt", "package com.example.split\nobject ExistingA { fun x() = 1 }\n");
    f.write("src/split/ExistingB.kt", "package com.example.split\nobject ExistingB { fun x() = 2 }\n");
    f.git("add", "src/split/ExistingA.kt", "src/split/ExistingB.kt");
    f.git("commit", "-qm", "seed unrelated siblings");
    f.write("src/split/NewOne.kt", "package com.example.split\nobject NewOne { fun r() = ExistingA.x() }\n");
    f.write("src/split/NewTwo.kt", "package com.example.split\nobject NewTwo { fun r() = ExistingB.x() }\n");
    f.write("src/split/NewThree.kt", "package com.example.split\nobject NewThree { fun r() = 3 }\n");
    f.git("add", "src/split/NewOne.kt", "src/split/NewTwo.kt", "src/split/NewThree.kt");
    assert.equal((await f.runStaged()).findings.some(i => i.rule_id === "quality.anti-fragmentation-split-burst"), false);

    f.write("src/split/NewTwo.kt", "package com.example.split\nobject NewTwo { fun r() = NewOne.r() }\n");
    f.write("src/split/NewHelper.kt", "package com.example.split\nobject NewHelper { fun r() = NewTwo.r() }\n");
    f.git("add", "src/split/NewTwo.kt", "src/split/NewHelper.kt");
    const burstRes = await f.runStaged();
    assert.equal(burstRes.status, "warning");
    assert.ok(burstRes.findings.every(i => i.severity === "advisory"));
    assert.ok(burstRes.findings.some(i => i.rule_id === "quality.anti-fragmentation-split-burst"));
    assert.ok(burstRes.findings.some(i => i.rule_id === "quality.anti-fragmentation-wrapper-stem" && i.path === "src/split/NewHelper.kt"));

    const advNaming = checkNaming(
      [{ path: "src/split/NewHelper.kt", isNewOrRenamed: true }],
      { naming: { vague_terms: ["helper"], vague_role_enforcement: "advisory" } },
      { waivers: [] },
      "2026-12-24",
    );
    assert.equal(advNaming.status, "warning");
    assert.equal(advNaming.findings[0]!.severity, "advisory");

    // 5. Round 2 edge cases: JS 1-to-1 relative import & .json non-match, Java block-scoped shadowing, dominant class + 26 free fns, and --mode all new 1,150-line file!
    f.git("reset", "-q", "HEAD");
    f.write("src/js/peer.ts", "export const a = 1;\n");
    f.write("src/js/peer.js", "export const a = 1;\n");
    f.write("src/js/peer.tsx", "export const a = 1;\n");
    f.write("src/js/peer.mjs", "export const a = 1;\n");
    f.write("src/js/peer.cjs", "export const a = 1;\n");
    f.write("src/js/peer.mts", "export const a = 1;\n");
    f.write("src/js/peer.cts", "export const a = 1;\n");
    f.write("src/js/peer.jsx", "export const a = 1;\n");
    f.write("src/js/consumer.ts", [
      "import { a } from './peer.js';",
      "import data from './peer.json';",
      "export const use = () => [a, data];",
      ...Array.from({ length: 530 }, (_, i) => `export const pad${i} = ${i};`),
    ].join("\n") + "\n");
    f.git("add", "src/js");
    const jsRes = await f.runStaged();
    const jsFinding = jsRes.findings.find(i => i.path === "src/js/consumer.ts");
    assert.ok(jsFinding);
    assert.equal((jsFinding["profile"] as Record<string, unknown>)["same_package_siblings"], 1);
    assert.equal(jsFinding.severity, "advisory");

    // Dominant 550-line class + 26 free top-level functions MUST block on file-level max_functions=24!
    f.git("reset", "-q", "HEAD");
    const classPlusFreeFns = [
      "export class Dominant {",
      ...Array.from({ length: 550 }, (_, i) => `  v${i} = ${i};`),
      "}",
      ...Array.from({ length: 26 }, (_, i) => `export function free${i}() { return ${i}; }`),
    ].join("\n") + "\n";
    f.write("src/mixed/DominantAndFns.ts", classPlusFreeFns);
    f.git("add", "src/mixed/DominantAndFns.ts");
    const freeFnRes = await f.runStaged();
    assert.equal(freeFnRes.status, "failed");
    assert.ok(freeFnRes.findings.some(i => i.path === "src/mixed/DominantAndFns.ts" && i.rule_id === "quality.large-file" && i.severity === "blocking"));

    // --mode all on a brand-new 1,150-line file MUST block (never self-baseline)!
    f.git("reset", "-q", "HEAD");
    f.write("src/allmode/BrandNewGiant.ts", Array.from({ length: 1150 }, (_, i) => `export const g${i} = ${i};`).join("\n") + "\n");
    const allScope = resolveChangeScope(f.root, { all: true });
    const allSubject = new ValidationSubject(f.root, allScope);
    const allInputs = maintainabilityInputs(allSubject, allScope, schema, "2026-12-24", undefined, undefined, {
      policy: basePolicy(), dispositions: { version: 2, owner: "team", dispositions: [] },
    });
    const allRes = await checkMaintainability(allSubject, allScope, allInputs);
    assert.equal(allRes.status, "failed");
    assert.ok(allRes.findings.some(i => i.path === "src/allmode/BrandNewGiant.ts" && i.rule_id === "quality.large-file" && i.severity === "blocking"));

    // Dotted extensionless TypeScript imports (./peer0.service -> peer0.service.ts) survive 64+ unrelated files while .jsonl stays excluded even with matching .jsonl.ts!
    for (let i = 0; i < 65; i++) f.write(`src/dotted/aaa_${String(i).padStart(3, "0")}.ts`, `export const u${i} = ${i};\n`);
    for (let i = 0; i < 7; i++) f.write(`src/dotted/zpeer${i}.service.ts`, `export const s${i} = ${i};\n`);
    f.write("src/dotted/zdata.jsonl.ts", "export const decoy = 1;\n");
    f.write("src/dotted/Consumer.ts", [
      ...Array.from({ length: 7 }, (_, i) => `import { s${i} } from './zpeer${i}.service';`),
      "import cfg from './zdata.jsonl';",
      "export const all = [s0, s1, s2, s3, s4, s5, s6, cfg];",
      ...Array.from({ length: 530 }, (_, i) => `export const p${i} = ${i};`),
    ].join("\n") + "\n");
    f.git("add", "src/dotted");
    const dottedRes = await f.runStaged();
    assert.equal(dottedRes.status, "failed");
    const dottedFinding = dottedRes.findings.find(i => i.path === "src/dotted/Consumer.ts" && i.severity === "blocking");
    assert.ok(dottedFinding);
    assert.equal((dottedFinding["profile"] as Record<string, unknown>)["same_package_siblings"], 7);

    // Shallow clone with BOTH endpoints present and a truncated branch fails closed, and tab-containing author names never drop committer email!
    const originDir = realpathSync(mkdtempSync(join(tmpdir(), "shallow-origin-")));
    const shallowDir = realpathSync(mkdtempSync(join(tmpdir(), "shallow-clone-")));
    try {
      const ogit = (...args: string[]) => execFileSync("git", args, { cwd: originDir, stdio: "pipe" });
      ogit("init", "-q"); ogit("config", "user.name", "Base"); ogit("config", "user.email", "base@example.invalid");
      writeFileSync(join(originDir, "f.txt"), "0\n"); ogit("add", "."); ogit("commit", "-qm", "base");
      const baseOid = ogit("rev-parse", "HEAD").toString("utf8").trim();
      for (let i = 1; i <= 4; i++) {
        writeFileSync(join(originDir, "f.txt"), `${i}\n`);
        ogit("add", ".");
        execFileSync("git", ["-c", `user.name=Tab\tAuthor${i}`, "-c", `user.email=author${i}@example.invalid`, "commit", "-qm", `c${i}`], {
          cwd: originDir, stdio: "pipe",
          env: { ...process.env, GIT_COMMITTER_NAME: `Committer${i}`, GIT_COMMITTER_EMAIL: `committer${i}@example.invalid` },
        });
      }
      // Full repo: tab in author name MUST NOT drop committer email!
      const fullRes = readTrustedAuthorIdentities(originDir, "HEAD", baseOid);
      assert.equal(fullRes.incomplete, false);
      assert.ok(fullRes.identities.has("committer4-example-invalid"));
      assert.ok(fullRes.identities.has("committer1-example-invalid"));

      // Shallow clone of a merged 4-commit branch (depth=2) keeps BOTH base and HEAD while truncating c1..c3 -> git log succeeds but .git/shallow boundary triggers incomplete=true!
      ogit("checkout", "-q", "-b", "base-line", baseOid);
      ogit("merge", "-q", "--no-ff", "-m", "merge feature", "HEAD@{1}");
      execFileSync("git", ["clone", "--quiet", "--depth=2", `file://${originDir}`, shallowDir], { stdio: "pipe" });
      const shallowRes = readTrustedAuthorIdentities(shallowDir, "HEAD", baseOid);
      assert.equal(shallowRes.incomplete, true);
    } finally {
      rmSync(originDir, { recursive: true, force: true });
      rmSync(shallowDir, { recursive: true, force: true });
    }

    // --mode all with NO prior registry in HEAD STILL runs attestation integrity and rejects mismatched profiles/paths!
    f.git("reset", "-q", "HEAD");
    rmSync(join(f.root, "src/allmode/BrandNewGiant.ts"), { force: true });
    f.write("src/allmode/Main.ts", Array.from({ length: 540 }, (_, i) => `export const m${i} = ${i};`).join("\n") + "\n");
    f.write("config/policies/code-quality-dispositions.yaml", JSON.stringify({
      version: 2, owner: "team",
      dispositions: [{
        finding: "quality.large-file", path: "src/allmode/Main.ts", symbol: "<file>", disposition: "cohesion-accepted",
        owner: "team", reviewer: "Astra", approved_on: "2026-12-24",
        responsibility: "Unproven all-mode registry entry with mismatched profile and no receipt.",
        rationale: "Attempting to smuggle an unproven all-mode disposition without prior HEAD registry.",
        attestation: {
          reviewer_kind: "external-provider", reviewer_id: "gpt-6.3-astra", author_id: "dev-author",
          provider_receipt_digest: "sha256:" + "b".repeat(64), attested_path: "src/allmode/Other.ts",
          cognitive_load_answer: "Splitting this synthetic test file would increase reader cognitive load unnecessarily.",
          rule_version: 1, structural_profile: { size_band: "cohesion-500-1000", lines: 999, functions: 0, top_level_types: 0, effective_fan_out: 0, same_package_siblings: 0, complex_functions: 0 },
        },
      }],
    }, null, 2) + "\n");
    const allScope2 = resolveChangeScope(f.root, { all: true });
    const allSubj2 = new ValidationSubject(f.root, allScope2);
    const allIn2 = maintainabilityInputs(allSubj2, allScope2, schema, "2026-12-24", undefined, undefined, { policy: basePolicy(), dispositions: { version: 2, owner: "team", dispositions: [] } });
    const allRes2 = await checkMaintainability(allSubj2, allScope2, allIn2);
    assert.equal(allRes2.status, "failed");
    assert.ok(allRes2.findings.some(i => i.rule_id === "quality.attestation-invalid"));
  } finally { f.clean(); }
});
