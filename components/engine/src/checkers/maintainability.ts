import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { extname } from "node:path";
import type { AnySchema } from "ajv";
import { ValidationSubject, readSubjectSource, type ChangeScope } from "../change-subject.ts";
import { findingSummary, type Finding } from "../checker-results.ts";
import { glob } from "../planning.ts";
import { analysisPolicy } from "./analysis-policy.ts";
import { analyzeMaintainabilitySource, adapterCapabilities, bundledWasmCapabilities } from "./native-analysis.ts";
import { analyzeSource, measureBaselineSizes, observeUnitProfile, type SourceAnalyzer } from "./source-analysis.ts";
import { sourceSizePolicy, type FileStructureFacts, type UnitSelection } from "./source-units.ts";
import {
  validateDispositions,
  dispositionIntegrity,
  dispositionKey,
  isUnchangedSizeDisposition,
  type AttestationVerificationEnv,
  type Disposition,
  type DispositionConfig,
} from "./quality-dispositions.ts";
import {
  antiFragmentationFindings,
  isDeclarativeDataPath,
  resolveAntiFragmentationPolicy,
  resolveCohesionPolicy,
  resolveDeclarativeDataPaths,
  SiblingCouplingCache,
  type StructuralProfile,
} from "./cohesion-analysis.ts";

const suffixes = new Set(".astro .c .cc .cjs .clj .cljc .cljs .cpp .cs .cts .cxx .dart .erl .ex .exs .fs .fsx .go .gradle .groovy .h .hpp .hrl .hxx .java .js .jsx .kt .kts .lua .m .mjs .mm .mts .php .py .rb .rs .scala .sh .sql .svelte .swift .ts .tsx .vue".split(" "));
const KNOWN_THRESHOLD_KEYS = new Set([
  "file_lines_review_trigger", "file_lines_blocking", "type_lines_review_trigger", "type_lines_blocking",
  "file_lines_hard_cap", "type_lines_hard_cap", "existing_hard_cap_growth_allowance_lines",
  "function_lines_advisory", "function_lines_blocking", "cyclomatic_complexity_advisory", "cyclomatic_complexity_blocking",
  "cognitive_complexity_advisory", "cognitive_complexity_blocking", "nesting_depth_blocking",
]);
const mapping = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
export interface MaintainabilityOptions {
  policy: Record<string, unknown>; dispositions: Record<string, unknown>; dispositionSchema: AnySchema;
  prior: DispositionConfig | null; priorPolicy?: Record<string, unknown> | null; historyError: string; today: string;
  policyPath?: string; dispositionsPath?: string; managedPaths?: Set<string>; selectedPaths?: Set<string>;
  analyzer?: SourceAnalyzer; verificationEnv?: AttestationVerificationEnv;
}

function readGitHeadFile(root: string, ref: string, path: string): Uint8Array | null {
  try {
    return execFileSync("git", ["show", `${ref}:${path}`], {
      cwd: root, stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
      maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" },
    });
  } catch { return null; }
}

/** Select exact after-images; pure renames and pure deletions govern architecture without widening function checks. */
export function maintainabilitySelections(subject: ValidationSubject, scope: ChangeScope, options: MaintainabilityOptions): UnitSelection[] {
  const maintainability = mapping(options.policy["maintainability"]), naming = mapping(options.policy["naming"]);
  const ignored = maintainability["ignore_paths"] ?? naming["ignore_paths"] ?? [];
  if (!Array.isArray(ignored) || ignored.some(value => typeof value !== "string")) throw new Error("Maintainability ignore_paths must contain strings");
  const candidates: UnitSelection[] = scope.scope === "all"
    ? subject.paths().map(path => ({ path, isNew: false, explicit: true, renamed: false, modified: false, ranges: [] }))
    : scope.records.filter(record => record.after !== null).map(record => ({
      path: record.path, isNew: record.status === "added", explicit: scope.mode === "explicit",
      renamed: record.status === "renamed", modified: record.status === "modified",
      ranges: record.changed_ranges.map(range => [range.start, range.end]),
    }));
  return candidates.filter(selection => (!options.selectedPaths || options.selectedPaths.has(selection.path)) &&
    !(scope.mode !== "explicit" && options.managedPaths?.has(selection.path)) && suffixes.has(extname(selection.path).toLowerCase()) &&
    !ignored.some(pattern => glob(selection.path, pattern)) && subject.source(selection.path)?.file_type === "regular").sort((a, b) => a.path.localeCompare(b.path));
}

function resolveThresholdPair(rawThresholds: Record<string, unknown>, primaryKey: string, legacyKey: string, fallback: number, policyPath: string, findings: Finding[]): number {
  const primary = rawThresholds[primaryKey], legacy = rawThresholds[legacyKey];
  const validateInt = (key: string, val: unknown): number | null => {
    if (typeof val !== "number" || !Number.isInteger(val) || val <= 0) {
      findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: key, message: "Maintainability thresholds must be positive integers." });
      return null;
    }
    return val;
  };
  const pVal = primary !== undefined ? validateInt(primaryKey, primary) : null;
  const lVal = legacy !== undefined ? validateInt(legacyKey, legacy) : null;
  if (pVal !== null && lVal !== null && pVal !== lVal) {
    findings.push({ rule_id: "quality.source-size-policy", severity: "blocking", path: policyPath, line: 1, symbol: primaryKey, actual: pVal, threshold: lVal, message: `Conflicting ${primaryKey} (${pVal}) and legacy ${legacyKey} (${lVal}) values.` });
  }
  return pVal ?? lVal ?? fallback;
}

function parseOptionalIntThreshold(raw: Record<string, unknown>, key: string, fallback: number, min: number, policyPath: string, findings: Finding[], label?: string): number {
  const value = raw[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: key, message: label ?? "Maintainability thresholds must be positive integers." });
    return fallback;
  }
  return value;
}

function parseMaintainabilityThresholds(rawInput: unknown, policyPath: string, findings: Finding[]) {
  const thresholds: Record<string, number> = {};
  let rawThresholds: Record<string, unknown> = {};
  if (rawInput !== undefined) {
    if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
      findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "thresholds", message: "Maintainability thresholds must be a YAML mapping." });
    } else {
      rawThresholds = rawInput as Record<string, unknown>;
      for (const key of Object.keys(rawThresholds)) {
        if (!KNOWN_THRESHOLD_KEYS.has(key)) findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: `thresholds.${key}`, message: `Unknown maintainability threshold '${key}'.` });
      }
    }
  }
  const fileReview = resolveThresholdPair(rawThresholds, "file_lines_review_trigger", "file_lines_blocking", 500, policyPath, findings);
  const typeReview = resolveThresholdPair(rawThresholds, "type_lines_review_trigger", "type_lines_blocking", fileReview, policyPath, findings);
  const fileHardCap = parseOptionalIntThreshold(rawThresholds, "file_lines_hard_cap", 1000, 1, policyPath, findings);
  const typeHardCap = parseOptionalIntThreshold(rawThresholds, "type_lines_hard_cap", fileHardCap, 1, policyPath, findings);
  const growthAllowance = parseOptionalIntThreshold(rawThresholds, "existing_hard_cap_growth_allowance_lines", 0, 0, policyPath, findings, "existing_hard_cap_growth_allowance_lines must be a non-negative integer.");
  for (const key of ["function_lines_advisory", "function_lines_blocking", "cyclomatic_complexity_advisory", "cyclomatic_complexity_blocking", "cognitive_complexity_advisory", "cognitive_complexity_blocking", "nesting_depth_blocking"]) {
    const value = rawThresholds[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
      findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: key, message: "Maintainability thresholds must be positive integers." });
    } else thresholds[key] = value;
  }
  const size = sourceSizePolicy(policyPath, fileReview, typeReview, fileHardCap, typeHardCap, growthAllowance);
  findings.push(...size.findings);
  return { thresholds, limits: size.limits };
}

function collectLegacyUnattestedKeys(dispositions: Disposition[], prior: DispositionConfig | null, renamed: Map<string, string>): Set<string> {
  const out = new Set<string>();
  if (!prior) return out;
  const priorByKey = new Map<string, { record: Disposition; previousPath: string }>();
  for (const old of prior.dispositions) {
    const oldPath = String(old["path"] ?? ""), expectedPath = renamed.get(oldPath) ?? oldPath;
    priorByKey.set(dispositionKey({ ...old, path: expectedPath }), { record: old, previousPath: oldPath });
  }
  for (const item of dispositions) {
    if (item["disposition"] !== "cohesion-accepted" || item["attestation"] !== undefined) continue;
    const id = dispositionKey(item), priorInfo = priorByKey.get(id);
    if (priorInfo && isUnchangedSizeDisposition(priorInfo.record, item, String(item["path"] ?? ""), priorInfo.previousPath)) out.add(id);
  }
  return out;
}

async function precomputeAttestedProfiles(args: {
  subject: ValidationSubject; dispositions: Disposition[]; prior: MaintainabilityOptions["prior"];
  renamed: Map<string, string>; observedProfiles: Map<string, StructuralProfile>; analyzer: SourceAnalyzer;
  reviewTrigger: number; hardCap: number; thresholds: Record<string, number>;
  cohesionPolicy: ReturnType<typeof resolveCohesionPolicy>["policy"]; siblingCache: SiblingCouplingCache;
}): Promise<void> {
  const priorByKey = new Map<string, { record: Disposition; previousPath: string }>();
  if (args.prior) {
    for (const old of args.prior.dispositions) {
      const oldPath = String(old["path"] ?? ""), expectedPath = args.renamed.get(oldPath) ?? oldPath;
      priorByKey.set(dispositionKey({ ...old, path: expectedPath }), { record: old, previousPath: oldPath });
    }
  }
  for (const item of args.dispositions) {
    const findingId = String(item["finding"] ?? ""), disp = String(item["disposition"] ?? "");
    if ((disp !== "cohesion-accepted" && disp !== "temporary-waiver") || (findingId !== "quality.large-file" && findingId !== "quality.large-type")) continue;
    const targetPath = String(item["path"] ?? ""), targetSymbol = String(item["symbol"] ?? "");
    const priorInfo = priorByKey.get(dispositionKey(item));
    if (isUnchangedSizeDisposition(priorInfo?.record, item, targetPath, priorInfo?.previousPath ?? targetPath)) continue;
    const profileKey = `${targetPath}|${targetSymbol}`;
    if (args.observedProfiles.has(profileKey) || args.subject.source(targetPath)?.file_type !== "regular") continue;
    const profile = await observeUnitProfile({
      path: targetPath, symbol: targetSymbol, bytes: args.subject.read(targetPath), analyzer: args.analyzer,
      reviewTrigger: args.reviewTrigger, hardCap: args.hardCap, thresholds: args.thresholds,
      cohesionPolicy: args.cohesionPolicy, siblingCache: args.siblingCache,
    });
    if (profile) args.observedProfiles.set(profileKey, profile);
  }
}

async function loadSelectionBaseline(args: {
  subject: ValidationSubject; scope: ChangeScope; path: string; baseRef: string;
  record: ChangeScope["records"][number] | undefined; analyzer: SourceAnalyzer; unchangedImpactedSibling: boolean;
}) {
  if (args.unchangedImpactedSibling) {
    try { return await measureBaselineSizes(args.path, args.subject.read(args.path), args.analyzer); } catch { return null; }
  }
  if (args.record?.before && args.record.before.file_type === "regular") {
    try { return await measureBaselineSizes(args.record.previous_path ?? args.path, readSubjectSource(args.subject.root, args.record.before), args.analyzer); } catch { return null; }
  }
  if (args.scope.scope === "all") {
    const headBytes = readGitHeadFile(args.subject.root, args.baseRef, args.path);
    if (headBytes) try { return await measureBaselineSizes(args.path, headBytes, args.analyzer); } catch { return null; }
  }
  return null;
}

/** Join measurement, cohesion/coupling profiles, anti-fragmentation signals, and verified independent review history. */
export async function checkMaintainability(subject: ValidationSubject, scope: ChangeScope, options: MaintainabilityOptions) {
  const policyPath = options.policyPath ?? "config/policies/code-quality.yaml", dispositionsPath = options.dispositionsPath ?? "config/policies/code-quality-dispositions.yaml";
  const maintainabilityConfig = mapping(options.policy["maintainability"]);
  const findings: Finding[] = analysisPolicy(policyPath, options.policy);
  const { thresholds, limits } = parseMaintainabilityThresholds(maintainabilityConfig["thresholds"], policyPath, findings);
  const cohesion = resolveCohesionPolicy(policyPath, maintainabilityConfig), antiFrag = resolveAntiFragmentationPolicy(policyPath, maintainabilityConfig);
  const declarativeData = resolveDeclarativeDataPaths(policyPath, maintainabilityConfig), validated = validateDispositions(options.dispositions, options.dispositionSchema, dispositionsPath);
  findings.push(...cohesion.findings, ...antiFrag.findings, ...declarativeData.findings, ...validated.findings);

  const policyChanged = scope.records.some(r => r.path === policyPath || r.previous_path === policyPath);
  const registryChanged = scope.records.some(r => r.path === dispositionsPath || r.previous_path === dispositionsPath);
  if (cohesion.policy.allowLegacyUnattestedDispositions && (policyChanged || scope.scope === "all")) {
    const priorCohesion = mapping(mapping(options.priorPolicy?.["maintainability"])["cohesion"]);
    if (priorCohesion["allow_legacy_unattested_dispositions"] !== true) {
      findings.push({ rule_id: "quality.source-size-policy", severity: "blocking", path: policyPath, line: 1, symbol: "cohesion.allow_legacy_unattested_dispositions", actual: 1, threshold: 0, message: "Candidate policy edits cannot enable allow_legacy_unattested_dispositions." });
      cohesion.policy.allowLegacyUnattestedDispositions = false;
    }
  }

  const renamed = new Map(scope.records.filter(r => r.status === "renamed" && r.previous_path).map(r => [r.previous_path!, r.path]));
  const legacyUnattestedKeys = collectLegacyUnattestedKeys(validated.config.dispositions, options.prior, renamed);
  const verificationEnv = options.verificationEnv ?? { workspaceRoot: subject.root };
  const coverage: Record<string, number> = Object.fromEntries([...Object.keys(adapterCapabilities), ...Object.keys(bundledWasmCapabilities), "unenriched", "analysis-incomplete", "engine-failed"].map(name => [name, 0]));
  const symbols = new Map<string, Set<string>>(), fingerprints = new Map<string, string>();
  const factsByPath = new Map<string, FileStructureFacts>(), observedProfiles = new Map<string, StructuralProfile>();
  const analyzer = options.analyzer ?? analyzeMaintainabilitySource, siblingCache = new SiblingCouplingCache(subject, scope);
  const recordByPath = new Map(scope.records.map(record => [record.path, record])), selected = maintainabilitySelections(subject, scope, options);
  const analyzedPaths = new Set<string>(), baseRef = scope.base_ref ?? "HEAD";

  const runSelection = async (selection: UnitSelection, previousPath?: string, unchangedImpactedSibling = false) => {
    const record = recordByPath.get(selection.path);
    const result = await analyzeSource(selection, subject.read(selection.path), analyzer, thresholds, limits.reviewTrigger, validated.config, options.today, {
      cohesionPolicy: cohesion.policy, siblingCache, hardCap: limits.hardCap, growthAllowance: limits.growthAllowance,
      declarativeDataExempt: isDeclarativeDataPath(selection.path, declarativeData.patterns),
      verificationEnv, legacyUnattestedKeys, ...(previousPath ? { previousPath } : {}),
      loadBaseline: () => loadSelectionBaseline({ subject, scope, path: selection.path, baseRef, record, analyzer, unchangedImpactedSibling }),
    });
    analyzedPaths.add(selection.path); findings.push(...result.findings);
    symbols.set(selection.path, result.symbols); fingerprints.set(selection.path, result.sha256);
    if (result.structure) factsByPath.set(selection.path, result.structure);
    if (result.profiles) for (const [k, p] of result.profiles) observedProfiles.set(k, p);
    for (const [adapter, count] of Object.entries(result.coverage)) coverage[adapter] = (coverage[adapter] ?? 0) + count;
  };

  for (const selection of selected) {
    if (!selection.isNew && !selection.explicit && !selection.renamed && !selection.modified && !selection.ranges.length) continue;
    await runSelection(selection, recordByPath.get(selection.path)?.previous_path ?? undefined, false);
  }
  const impactedSiblings = new Set<string>(), incompleteDirs = new Set<string>();
  for (const [changedPath, facts] of factsByPath) {
    const discovered = siblingCache.findLargeReferencedSiblings(changedPath, facts, limits.reviewTrigger);
    if (discovered.incomplete) incompleteDirs.add(changedPath);
    for (const siblingPath of discovered.targets) if (!analyzedPaths.has(siblingPath)) impactedSiblings.add(siblingPath);
  }
  for (const siblingPath of [...impactedSiblings].sort()) {
    if (subject.source(siblingPath)?.file_type === "regular") await runSelection({ path: siblingPath, isNew: false, explicit: false, renamed: false, modified: true, ranges: [] }, undefined, true);
  }
  for (const incompletePath of [...incompleteDirs].sort()) {
    if (!findings.some(f => f.path === incompletePath && f["sibling_scan_incomplete"])) {
      findings.push({ rule_id: "quality.sibling-scan-incomplete", severity: "advisory", path: incompletePath, line: 1, symbol: "<file>", actual: 1, threshold: 0, message: "Directory sibling coupling scan hit size/file limits or encountered unparseable siblings; verify large same-package coupling manually." });
    }
  }
  findings.push(...antiFragmentationFindings(scope, selected.map(s => s.path), antiFrag.policy, siblingCache, factsByPath));
  if (registryChanged || policyChanged || options.prior !== null || scope.scope === "all") {
    await precomputeAttestedProfiles({ subject, dispositions: validated.config.dispositions, prior: options.prior, renamed, observedProfiles, analyzer, reviewTrigger: limits.reviewTrigger, hardCap: limits.hardCap, thresholds, cohesionPolicy: cohesion.policy, siblingCache });
  }
  findings.push(...dispositionIntegrity(validated.config, dispositionsPath, {
    prior: options.prior, historyError: options.historyError, renamed, removed: new Set(scope.records.filter(r => r.status === "deleted").map(r => r.path)),
    symbols, sourceFingerprints: fingerprints, observed: new Set(findings.map(f => [f.rule_id, f["path"], f["symbol"]].map(v => String(v ?? "")).join("|"))),
    mode: scope.mode, exists: path => subject.source(path) !== null, today: options.today, registryChanged, policyChanged, cohesionPolicy: cohesion.policy, hardCap: limits.hardCap,
    verificationEnv, legacyUnattestedKeys, observeProfile: (p, s) => observedProfiles.get(`${p}|${s}`) ?? null,
    liveFileSha: targetPath => subject.source(targetPath)?.file_type === "regular" ? createHash("sha256").update(subject.read(targetPath)).digest("hex") : null,
  }));
  return { version: 1, check: "code-smell", ...findingSummary(findings), adapter_capabilities: adapterCapabilities, bundled_wasm_capabilities: bundledWasmCapabilities, coverage, findings };
}
