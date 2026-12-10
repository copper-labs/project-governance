import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dispositionFor, dispositionIntegrity, validateDispositions, type DispositionConfig, type DispositionEvidence } from "../src/checkers/quality-dispositions.ts";
const schema = JSON.parse(readFileSync(new URL("../../../src/project_governance_runtime/defaults/schemas/quality-disposition.schema.json", import.meta.url), "utf8"));
const base = { finding: "quality.large-file", path: "src/parser.ts", symbol: "<file>", disposition: "refactor-required", owner: "team", reviewer: "reviewer", approved_on: "2026-09-20", responsibility: "Parse the declared input grammar without external effects.", rationale: "Explicit review found this responsibility needs decomposition." };
const config = (...dispositions: Record<string, unknown>[]): DispositionConfig => ({ version: 2, owner: "team", dispositions });
const evidence = (overrides: Partial<DispositionEvidence> = {}): DispositionEvidence => ({ prior: null, historyError: "", renamed: new Map(), removed: new Set(), symbols: new Map(), sourceFingerprints: new Map(), observed: new Set(), mode: "changed", exists: () => true, today: "2026-09-20", ...overrides });

test("review acceptance is stable; temporary waiver requires exact source and current metric", () => {
  const accepted = config({ ...base, disposition: "cohesion-accepted" });
  assert.equal(validateDispositions(accepted as unknown as Record<string, unknown>, schema, "decisions.yaml").findings.length, 0);
  assert.equal(dispositionFor(base.finding, base.path, base.symbol, 900, "b".repeat(64), accepted, "2026-09-20")[0], true);
  const temporary = config({ ...base, disposition: "temporary-waiver", current_value: 600, source_fingerprint: "sha256:" + "a".repeat(64), expires: "2026-10-01", remediation_plan: "Split parsing and transport responsibilities in the next planned implementation batch." });
  assert.equal(dispositionFor(base.finding, base.path, base.symbol, 600, "a".repeat(64), temporary, "2026-09-20")[0], true);
  assert.equal(dispositionFor(base.finding, base.path, base.symbol, 601, "a".repeat(64), temporary, "2026-09-20")[0], false);
  assert.equal(dispositionFor(base.finding, base.path, base.symbol, 600, "b".repeat(64), temporary, "2026-09-20")[0], false);
  assert.equal(dispositionFor(base.finding, base.path, base.symbol, 600, "a".repeat(64), temporary, "2026-10-02")[0], false);
});

test("old schemas and duplicate identities cannot grant maintainability exceptions", () => {
  assert.equal(validateDispositions({ version: 1, dispositions: [base] }, schema, "decisions.yaml").findings[0]!.rule_id, "quality.disposition-migration-required");
  const duplicate = validateDispositions(config(base, base) as unknown as Record<string, unknown>, schema, "decisions.yaml");
  assert.ok(duplicate.findings.some(f => f.rule_id === "quality.disposition-identity"));
  assert.equal(duplicate.config.dispositions.length, 0);
});

test("renaming or deleting registry decisions cannot silently resolve active refactoring", () => {
  const prior = config(base);
  const removed = dispositionIntegrity(config(), "decisions.yaml", evidence({ prior }));
  assert.equal(removed[0]!.rule_id, "quality.disposition-transition-required");
  const moved = config({ ...base, path: "src/grammar.ts" });
  assert.deepEqual(dispositionIntegrity(moved, "decisions.yaml", evidence({ prior, renamed: new Map([[base.path, "src/grammar.ts"]]) })), []);
  const orphaned = dispositionIntegrity(prior, "decisions.yaml", evidence({ removed: new Set([base.path]) }));
  assert.equal(orphaned[0]!.rule_id, "quality.disposition-relocation-required");
  const untouchedDecision = dispositionIntegrity(prior, "decisions.yaml", evidence({ symbols: new Map([[base.path, new Set([base.symbol])]]) }));
  assert.equal(untouchedDecision[0]!.rule_id, "quality.refactor-required");
});

test("shared responsibility across distinct files resolves exact identities first", () => {
  const shared = "Maintain identical recovery qualification behavior across isolated platform adapters.";
  const alphaWaiver = {
    ...base,
    finding: "quality.high-cyclomatic",
    path: "src/alpha/recovery.py",
    symbol: "execute",
    disposition: "temporary-waiver",
    responsibility: shared,
    current_value: 18,
    source_fingerprint: "sha256:" + "a".repeat(64),
    expires: "2026-10-01",
    remediation_plan: "Decompose alpha recovery branching into dedicated helper stages in the next batch.",
  };
  const betaWaiver = {
    ...alphaWaiver,
    path: "src/beta/recovery.py",
    source_fingerprint: "sha256:" + "b".repeat(64),
    remediation_plan: "Decompose beta recovery branching into dedicated helper stages in the next batch.",
  };
  const prior = config(alphaWaiver, betaWaiver);

  // Untouched temporary waivers on sibling files must stay valid when the registry changes.
  assert.deepEqual(dispositionIntegrity(prior, "decisions.yaml", evidence({ prior })), []);

  // Legitimate waiver-resolved transitions for both sibling files must pass together.
  const resolved = config(
    {
      ...base,
      finding: "quality.high-cyclomatic",
      path: "src/alpha/recovery.py",
      symbol: "execute",
      disposition: "waiver-resolved",
      approved_on: "2026-09-21",
      responsibility: shared,
      supersedes_source_fingerprint: alphaWaiver.source_fingerprint,
    },
    {
      ...base,
      finding: "quality.high-cyclomatic",
      path: "src/beta/recovery.py",
      symbol: "execute",
      disposition: "waiver-resolved",
      approved_on: "2026-09-21",
      responsibility: shared,
      supersedes_source_fingerprint: betaWaiver.source_fingerprint,
    },
  );
  assert.deepEqual(
    dispositionIntegrity(
      resolved,
      "decisions.yaml",
      evidence({
        prior,
        sourceFingerprints: new Map([
          ["src/alpha/recovery.py", "c".repeat(64)],
          ["src/beta/recovery.py", "d".repeat(64)],
        ]),
        today: "2026-09-21",
      }),
    ),
    [],
  );

  // Deleting one sibling's active record must still fail instead of matching the surviving sibling.
  const deletedAlpha = dispositionIntegrity(config(betaWaiver), "decisions.yaml", evidence({ prior }));
  assert.equal(deletedAlpha[0]!.rule_id, "quality.disposition-transition-required");
  assert.match(String(deletedAlpha[0]!.message ?? ""), /src\/alpha\/recovery\.py/);

  // Fallback still resolves one relocated symbol while preserving the untouched sibling.
  const relocatedBeta = config(alphaWaiver, { ...betaWaiver, symbol: "runRecovery" });
  assert.deepEqual(dispositionIntegrity(relocatedBeta, "decisions.yaml", evidence({ prior })), []);

  // Renaming both symbols simultaneously without a git rename remains ambiguous and blocks.
  const ambiguousMoves = config({ ...alphaWaiver, symbol: "runAlpha" }, { ...betaWaiver, symbol: "runBeta" });
  const ambiguous = dispositionIntegrity(ambiguousMoves, "decisions.yaml", evidence({ prior }));
  assert.equal(ambiguous[0]!.rule_id, "quality.disposition-transition-required");
  assert.equal(ambiguous[0]!.actual, 2);
});
