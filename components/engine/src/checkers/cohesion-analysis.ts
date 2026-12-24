/** Smart cohesion, package-aware sibling coupling, and anti-fragmentation analysis (GOV-FEAT-11). */
import { extname, posix } from "node:path";
import { ValidationSubject, type ChangeScope } from "../change-subject.ts";
import type { Finding } from "../checker-results.ts";
import { glob, matchesPackPath } from "../planning.ts";
import { analyzeTypeScript } from "./typescript-analysis.ts";
import { analyzeTreeSitter, supportsTreeSitterLanguage } from "./tree-sitter-analysis.ts";
import { metricKey, type FileStructureFacts, type Interval, type StructuralAnalysis } from "./source-units.ts";

export interface CohesionPolicy {
  ruleVersion: number;
  maxEffectiveFanOut: number;
  maxSamePackageSiblings: number;
  maxTopLevelTypes: number;
  maxFunctions: number;
  maxComplexFunctions: number;
  requireIndependentAttestation: boolean;
  allowLegacyUnattestedDispositions: boolean;
  attestationLineHeadroomPercent: number;
  attestationLineHeadroomMin: number;
  attestationLineHeadroomMax: number;
  attestationMetricHeadroom: number;
}

export interface AntiFragmentationPolicy {
  splitBurstMinFiles: number;
  wrapperStems: string[];
}

export interface StructuralProfile {
  size_band: "cohesion-500-1000";
  lines: number;
  functions: number;
  top_level_types: number;
  effective_fan_out: number;
  same_package_siblings: number;
  complex_functions: number;
}

export interface CohesionEvaluation {
  coupled: boolean;
  triggers: string[];
  profile: StructuralProfile;
  siblingScanIncomplete: boolean;
}

export const DEFAULT_COHESION_POLICY: Readonly<CohesionPolicy> = Object.freeze({
  ruleVersion: 1, maxEffectiveFanOut: 16, maxSamePackageSiblings: 6, maxTopLevelTypes: 4,
  maxFunctions: 24, maxComplexFunctions: 3, requireIndependentAttestation: true,
  allowLegacyUnattestedDispositions: false, attestationLineHeadroomPercent: 10,
  attestationLineHeadroomMin: 20, attestationLineHeadroomMax: 50, attestationMetricHeadroom: 2,
});

export const DEFAULT_ANTI_FRAGMENTATION_POLICY: Readonly<AntiFragmentationPolicy> = Object.freeze({
  splitBurstMinFiles: 3,
  wrapperStems: ["helper", "util", "utils", "support", "manager", "common"],
});

const DECLARATIVE_DATA_EXTENSIONS = new Set([
  ".yaml", ".yml", ".json", ".jsonl", ".toml", ".xml", ".csv", ".tsv", ".properties", ".ini", ".md", ".mdx", ".txt",
]);
const COHESION_KEYS = new Set([
  "rule_version", "max_effective_fan_out", "max_same_package_siblings", "max_top_level_types",
  "max_functions", "max_complex_functions", "require_independent_attestation",
  "allow_legacy_unattested_dispositions", "attestation_line_headroom_percent",
  "attestation_line_headroom_min", "attestation_line_headroom_max", "attestation_metric_headroom",
]);
const ANTI_FRAG_KEYS = new Set(["split_burst_min_files", "wrapper_stems"]);
const SOURCE_SIBLING_EXTENSIONS = new Set(
  ".astro .c .cc .cjs .clj .cljc .cljs .cpp .cs .cts .cxx .dart .erl .ex .exs .fs .fsx .go .gradle .groovy .h .hpp .hrl .hxx .java .js .jsx .kt .kts .lua .m .mjs .mm .mts .php .py .rb .rs .scala .sh .sql .svelte .swift .ts .tsx .vue".split(" "),
);
const JS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const JS_EXTENSION_SET = new Set(JS_EXTENSIONS);
const NON_CODE_ASSET_EXTENSIONS = new Set([
  ".json", ".jsonl", ".css", ".scss", ".sass", ".less", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp",
  ".ico", ".wasm", ".txt", ".md", ".yaml", ".yml", ".toml", ".xml", ".csv", ".html", ".graphql", ".gql", ".sql",
]);
const MAX_SIBLING_FILES = 64;
const SIBLING_FILE_LIMIT = 256 * 1024;
const SIBLING_BATCH_LIMIT = 2 * 1024 * 1024;

const mapping = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const words = (value: string): string[] =>
  value.replace(/([a-z0-9])([A-Z])/g, "$1-$2").split(/[^A-Za-z0-9]+/).filter(Boolean).map(v => v.toLowerCase());
function fileStem(path: string): string {
  const name = posix.basename(path), suffix = posix.extname(name);
  return suffix ? name.slice(0, -suffix.length) : name;
}

export function languageFamily(path: string): string {
  const ext = extname(path).toLowerCase();
  if (ext === ".kt" || ext === ".kts" || ext === ".java") return "jvm";
  if (ext === ".swift") return "swift";
  if (JS_EXTENSION_SET.has(ext)) return "js";
  if (ext === ".py") return "py";
  if (ext === ".dart") return "dart";
  if (ext === ".rs") return "rust";
  return ext;
}

/** Validate portable cohesion thresholds; malformed, out-of-range, or attestation-disabling declarations fail closed. */
export function resolveCohesionPolicy(policyPath: string, maintainability: Record<string, unknown>): { policy: CohesionPolicy; findings: Finding[] } {
  const findings: Finding[] = [], policy: CohesionPolicy = { ...DEFAULT_COHESION_POLICY };
  const raw = maintainability["cohesion"];
  if (raw === undefined) return { policy, findings };
  const section = mapping(raw);
  if (!section) {
    findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "cohesion", message: "Maintainability cohesion policy must be a YAML mapping." });
    return { policy, findings };
  }
  for (const key of Object.keys(section)) {
    if (!COHESION_KEYS.has(key)) findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: `cohesion.${key}`, message: `Unknown maintainability cohesion setting '${key}'.` });
  }
  const intField = (key: string, min: number, max: number, fallback: number): number => {
    const value = section[key];
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
      findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: `cohesion.${key}`, message: `Maintainability cohesion.${key} must be an integer between ${min} and ${max}.` });
      return fallback;
    }
    return value;
  };
  const boolField = (key: string, fallback: boolean): boolean => {
    const value = section[key];
    if (value === undefined) return fallback;
    if (typeof value !== "boolean") {
      findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: `cohesion.${key}`, message: `Maintainability cohesion.${key} must be a boolean.` });
      return fallback;
    }
    return value;
  };
  policy.ruleVersion = intField("rule_version", 1, 1000, DEFAULT_COHESION_POLICY.ruleVersion);
  policy.maxEffectiveFanOut = intField("max_effective_fan_out", 1, 64, DEFAULT_COHESION_POLICY.maxEffectiveFanOut);
  policy.maxSamePackageSiblings = intField("max_same_package_siblings", 1, 32, DEFAULT_COHESION_POLICY.maxSamePackageSiblings);
  policy.maxTopLevelTypes = intField("max_top_level_types", 1, 20, DEFAULT_COHESION_POLICY.maxTopLevelTypes);
  policy.maxFunctions = intField("max_functions", 1, 100, DEFAULT_COHESION_POLICY.maxFunctions);
  policy.maxComplexFunctions = intField("max_complex_functions", 0, 20, DEFAULT_COHESION_POLICY.maxComplexFunctions);
  if (!boolField("require_independent_attestation", true)) {
    findings.push({ rule_id: "quality.source-size-policy", severity: "blocking", path: policyPath, line: 1, symbol: "cohesion.require_independent_attestation", actual: 0, threshold: 1, message: "Independent attestation for size/cohesion exceptions is a mandatory invariant and cannot be disabled in policy." });
  }
  policy.requireIndependentAttestation = true;
  policy.allowLegacyUnattestedDispositions = boolField("allow_legacy_unattested_dispositions", DEFAULT_COHESION_POLICY.allowLegacyUnattestedDispositions);
  policy.attestationLineHeadroomPercent = intField("attestation_line_headroom_percent", 0, 25, DEFAULT_COHESION_POLICY.attestationLineHeadroomPercent);
  policy.attestationLineHeadroomMin = intField("attestation_line_headroom_min", 0, 50, DEFAULT_COHESION_POLICY.attestationLineHeadroomMin);
  policy.attestationLineHeadroomMax = intField("attestation_line_headroom_max", 0, 100, DEFAULT_COHESION_POLICY.attestationLineHeadroomMax);
  policy.attestationMetricHeadroom = intField("attestation_metric_headroom", 0, 5, DEFAULT_COHESION_POLICY.attestationMetricHeadroom);
  if (policy.attestationLineHeadroomMax < policy.attestationLineHeadroomMin) {
    findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "cohesion.attestation_line_headroom_max", message: "attestation_line_headroom_max must be greater than or equal to attestation_line_headroom_min." });
  }
  return { policy, findings };
}

/** Validate advisory anti-fragmentation settings. */
export function resolveAntiFragmentationPolicy(policyPath: string, maintainability: Record<string, unknown>): { policy: AntiFragmentationPolicy; findings: Finding[] } {
  const findings: Finding[] = [];
  const policy: AntiFragmentationPolicy = { splitBurstMinFiles: DEFAULT_ANTI_FRAGMENTATION_POLICY.splitBurstMinFiles, wrapperStems: [...DEFAULT_ANTI_FRAGMENTATION_POLICY.wrapperStems] };
  const raw = maintainability["anti_fragmentation"];
  if (raw === undefined) return { policy, findings };
  const section = mapping(raw);
  if (!section) {
    findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "anti_fragmentation", message: "Maintainability anti_fragmentation policy must be a YAML mapping." });
    return { policy, findings };
  }
  for (const key of Object.keys(section)) {
    if (!ANTI_FRAG_KEYS.has(key)) findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: `anti_fragmentation.${key}`, message: `Unknown anti_fragmentation setting '${key}'.` });
  }
  if (section["split_burst_min_files"] !== undefined) {
    const val = section["split_burst_min_files"];
    if (typeof val !== "number" || !Number.isInteger(val) || val < 2 || val > 20) {
      findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "anti_fragmentation.split_burst_min_files", message: "split_burst_min_files must be an integer between 2 and 20." });
    } else policy.splitBurstMinFiles = val;
  }
  if (section["wrapper_stems"] !== undefined) {
    const val = section["wrapper_stems"];
    if (!Array.isArray(val) || val.some(item => typeof item !== "string" || !item.trim())) {
      findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "anti_fragmentation.wrapper_stems", message: "wrapper_stems must be an array of non-empty strings." });
    } else policy.wrapperStems = [...new Set(val.map(v => v.trim().toLowerCase()))];
  }
  return { policy, findings };
}

/** Validate GOV-FEAT-07 declarative data exemption globs using the shared pack matcher semantics. */
export function resolveDeclarativeDataPaths(policyPath: string, maintainability: Record<string, unknown>): { patterns: string[]; findings: Finding[] } {
  const raw = maintainability["declarative_data_paths"];
  if (raw === undefined) return { patterns: [], findings: [] };
  if (!Array.isArray(raw) || raw.some(item => typeof item !== "string" || !item.trim())) {
    return { patterns: [], findings: [{ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "declarative_data_paths", message: "declarative_data_paths must be an array of non-empty glob strings." }] };
  }
  const findings: Finding[] = [], valid: string[] = [];
  for (const entry of new Set(raw.map(v => v.trim()))) {
    try { glob("", entry); valid.push(entry); }
    catch { findings.push({ rule_id: "quality.threshold-invalid", severity: "blocking", path: policyPath, symbol: "declarative_data_paths", message: `Invalid declarative_data_paths glob pattern '${entry}'.` }); }
  }
  return { patterns: valid, findings };
}

export function isDeclarativeDataPath(path: string, patterns: readonly string[]): boolean {
  if (DECLARATIVE_DATA_EXTENSIONS.has(extname(path).toLowerCase())) return true;
  return patterns.length > 0 && matchesPackPath(path, [...patterns]);
}

/** Lightweight parser-free fallback for unenriched languages so import fan-out stays observable. */
export function fallbackStructureFacts(path: string, source: string): FileStructureFacts {
  const externalModules = new Set<string>(), relativeImports = new Set<string>();
  const suffix = extname(path).toLowerCase();
  for (const line of source.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("# ") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
    const pyFrom = /^from\s+(\.+)([A-Za-z0-9_.]*)\s+import\s+([^\n#]+)/u.exec(trimmed);
    if (pyFrom) {
      const dots = pyFrom[1]!, mod = pyFrom[2]!, names = pyFrom[3]!;
      if (dots.length === 1 && !mod.includes(".")) {
        if (mod) relativeImports.add(`.${mod}`);
        else for (const part of names.split(",")) {
          const cleaned = part.trim().split(/\s+as\s+/u)[0]?.trim();
          if (cleaned && cleaned !== "*") relativeImports.add(`.${cleaned}`);
        }
      } else externalModules.add(`${dots}${mod}`);
      continue;
    }
    const imp = /^(?:import|using|include)\s+["<]?([^"'>;\s]+)/u.exec(trimmed);
    if (imp) {
      const target = imp[1]!;
      if (target.startsWith("./") && !target.slice(2).includes("/")) relativeImports.add(target);
      else externalModules.add(target);
      continue;
    }
    const cInc = /^#include\s+(["<])([^">]+)[">]/u.exec(trimmed);
    if (cInc) {
      if (cInc[1] === '"' && !cInc[2]!.includes("/")) relativeImports.add(cInc[2]!);
      else externalModules.add(cInc[2]!);
      continue;
    }
    const req = /\brequire(?:_relative)?\s*\(?\s*['"]([^'"]+)['"]/u.exec(trimmed);
    if (req) {
      const target = req[1]!;
      const sameDir = (trimmed.includes("require_relative") && !target.includes("/")) || (target.startsWith("./") && !target.slice(2).includes("/"));
      if (sameDir) relativeImports.add(target);
      else externalModules.add(target);
    }
  }
  return {
    packageName: null, implicitSiblingScope: suffix === ".kt" || suffix === ".kts" || suffix === ".java" || suffix === ".swift",
    externalModules: [...externalModules].sort(), relativeImports: [...relativeImports].sort(),
    importedSymbolModules: new Map(), unscopedExternalModules: [...externalModules].sort(),
    declaredSymbols: [], topLevelTypeCount: 0, lineIdentifiers: new Map(),
  };
}

interface SiblingSummary {
  path: string; stem: string; family: string; lineCount: number; parseFailed: boolean;
  packageName: string | null; implicitSiblingScope: boolean;
  declaredSymbols: ReadonlySet<string>; referencedIdentifiers: ReadonlySet<string>; relativeImports: readonly string[];
}

function collectIdentifiers(structure: FileStructureFacts, segments?: readonly Interval[]): Set<string> {
  const out = new Set<string>();
  if (!segments) { for (const items of structure.lineIdentifiers.values()) for (const id of items) out.add(id); return out; }
  for (const [left, right] of segments) {
    for (let line = left; line <= right; line++) {
      const items = structure.lineIdentifiers.get(line);
      if (items) for (const id of items) out.add(id);
    }
  }
  return out;
}

const significantSymbol = (name: string): boolean => name.length >= 3 || (name.length >= 2 && /^[A-Z]/u.test(name));

function countPhysicalLines(source: string): number {
  const lines = source.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u);
  if (lines.at(-1) === "") lines.pop();
  return lines.length;
}

function extractSiblingSummary(path: string, source: string): SiblingSummary {
  const family = languageFamily(path);
  let structure: FileStructureFacts | undefined, parseFailed = false;
  if (family === "js") {
    try { structure = analyzeTypeScript(path, source).structure; } catch { parseFailed = true; }
  } else if (supportsTreeSitterLanguage(path)) {
    try { structure = analyzeTreeSitter(path, source, 1000)?.structure; } catch { parseFailed = true; }
  }
  const facts = structure ?? fallbackStructureFacts(path, source);
  return {
    path, stem: fileStem(path).toLowerCase(), family, lineCount: countPhysicalLines(source), parseFailed,
    packageName: facts.packageName, implicitSiblingScope: facts.implicitSiblingScope,
    declaredSymbols: new Set(facts.declaredSymbols.filter(significantSymbol)),
    referencedIdentifiers: collectIdentifiers(facts), relativeImports: facts.relativeImports,
  };
}

function preferredImportStem(specifier: string, sourceFamily: string): string | null {
  const rawName = specifier.replace(/^\.\/+/u, "").replace(/^\.+/u, "").replace(/^(?:self|super)::/u, "");
  if (!rawName || rawName.includes("/")) return null;
  const specExt = extname(rawName).toLowerCase();
  if (sourceFamily === "js") {
    if (specExt && NON_CODE_ASSET_EXTENSIONS.has(specExt)) return null;
    const explicitJsExt = specExt && JS_EXTENSION_SET.has(specExt) ? specExt : "";
    return (explicitJsExt ? rawName.slice(0, -explicitJsExt.length) : rawName).toLowerCase();
  }
  return (specExt ? rawName.slice(0, -specExt.length) : rawName).toLowerCase();
}

/** Resolve one explicit relative import to at most one canonical same-directory sibling file. */
function resolveRelativeImportTarget(specifier: string, sourceFamily: string, siblings: readonly SiblingSummary[]): string | null {
  const rawName = specifier.replace(/^\.\/+/u, "").replace(/^\.+/u, "").replace(/^(?:self|super)::/u, "");
  if (!rawName || rawName.includes("/")) return null;
  const specExt = extname(rawName).toLowerCase();
  if (sourceFamily === "js") {
    if (specExt && NON_CODE_ASSET_EXTENSIONS.has(specExt)) return null;
    const explicitJsExt = specExt && JS_EXTENSION_SET.has(specExt) ? specExt : "";
    const stem = (explicitJsExt ? rawName.slice(0, -explicitJsExt.length) : rawName).toLowerCase();
    const candidates = siblings.filter(s => s.family === "js" && s.stem === stem);
    if (!candidates.length) return null;
    if (explicitJsExt) {
      const exact = candidates.find(s => extname(s.path).toLowerCase() === explicitJsExt);
      if (exact) return exact.path;
    }
    for (const ext of JS_EXTENSIONS) {
      const match = candidates.find(s => extname(s.path).toLowerCase() === ext);
      if (match) return match.path;
    }
    return candidates[0]!.path;
  }
  const stem = (specExt ? rawName.slice(0, -specExt.length) : rawName).toLowerCase();
  const match = siblings.find(s => s.family === sourceFamily && s.stem === stem && (!specExt || extname(s.path).toLowerCase() === specExt));
  return match?.path ?? null;
}

/** Bounded per-(directory, language-family) cache of sibling summaries read strictly from ValidationSubject. */
export class SiblingCouplingCache {
  readonly #subject: ValidationSubject;
  readonly #changedSet: ReadonlySet<string>;
  readonly #byDirFamily = new Map<string, { summaries: SiblingSummary[]; incomplete: boolean }>();
  readonly #knownSummaries = new Map<string, SiblingSummary>();

  constructor(subject: ValidationSubject, scope: ChangeScope) {
    this.#subject = subject;
    this.#changedSet = new Set(scope.records.filter(r => r.after !== null).map(r => r.path));
  }

  register(path: string, facts: FileStructureFacts, lineCount = 0): void {
    this.#knownSummaries.set(path, {
      path, stem: fileStem(path).toLowerCase(), family: languageFamily(path), lineCount, parseFailed: false,
      packageName: facts.packageName, implicitSiblingScope: facts.implicitSiblingScope,
      declaredSymbols: new Set(facts.declaredSymbols.filter(significantSymbol)),
      referencedIdentifiers: collectIdentifiers(facts), relativeImports: facts.relativeImports,
    });
  }

  directorySiblings(path: string, preferredStems?: ReadonlySet<string>): { summaries: SiblingSummary[]; incomplete: boolean } {
    const dir = posix.dirname(path), family = languageFamily(path), cacheKey = `${dir}|${family}`;
    const cached = this.#byDirFamily.get(cacheKey);
    if (cached && !cached.incomplete) return cached;
    const prefix = dir === "." ? undefined : [dir];
    const compatible = this.#subject.paths(prefix).filter(candidate =>
      posix.dirname(candidate) === dir && SOURCE_SIBLING_EXTENSIONS.has(extname(candidate).toLowerCase()) && languageFamily(candidate) === family);
    let incomplete = compatible.length > MAX_SIBLING_FILES;
    const sorted = compatible.sort((a, b) => {
      if (preferredStems) {
        const aPref = preferredStems.has(fileStem(a).toLowerCase()) ? 0 : 1;
        const bPref = preferredStems.has(fileStem(b).toLowerCase()) ? 0 : 1;
        if (aPref !== bPref) return aPref - bPref;
      }
      const aCh = this.#changedSet.has(a) ? 0 : 1, bCh = this.#changedSet.has(b) ? 0 : 1;
      if (aCh !== bCh) return aCh - bCh;
      return a.localeCompare(b);
    }).slice(0, MAX_SIBLING_FILES);
    const missing = sorted.filter(p => !this.#knownSummaries.has(p));
    if (missing.length) {
      const batch = this.#subject.readBatch(missing, SIBLING_FILE_LIMIT, SIBLING_BATCH_LIMIT);
      for (const [candidatePath, bytes] of batch) {
        if (typeof bytes === "string") { incomplete = true; continue; }
        const summary = extractSiblingSummary(candidatePath, Buffer.from(bytes).toString("utf8"));
        this.#knownSummaries.set(candidatePath, summary);
      }
    }
    const summaries = sorted.map(p => this.#knownSummaries.get(p)).filter((s): s is SiblingSummary => s !== undefined);
    if (summaries.some(s => s.parseFailed)) incomplete = true;
    const result = { summaries, incomplete };
    if (!preferredStems) this.#byDirFamily.set(cacheKey, result);
    return result;
  }

  /** Compute bidirectional same-package/same-directory sibling coupling for a file or scoped type. */
  measureSiblingCoupling(path: string, facts: FileStructureFacts, segments?: readonly Interval[], symbolName?: string): {
    outbound: number; inbound: number; total: number; incomplete: boolean; coupledPaths: Set<string>;
  } {
    const family = languageFamily(path), ownIdents = collectIdentifiers(facts, segments);
    const preferredStems = new Set<string>();
    for (const id of ownIdents) preferredStems.add(id.toLowerCase());
    for (const spec of facts.relativeImports) {
      const stem = preferredImportStem(spec, family);
      if (stem) preferredStems.add(stem);
    }
    const { summaries, incomplete } = this.directorySiblings(path, preferredStems);
    const siblings = summaries.filter(item => item.path !== path);
    if (!siblings.length) return { outbound: 0, inbound: 0, total: 0, incomplete, coupledPaths: new Set() };

    const ownDeclared = new Set(facts.declaredSymbols.filter(significantSymbol));
    const inboundTargetSymbols = symbolName && symbolName !== "<file>"
      ? new Set([symbolName.split(".").at(-1)!].filter(sym => ownDeclared.has(sym)))
      : ownDeclared;
    const selfSummary: SiblingSummary = {
      path, stem: fileStem(path).toLowerCase(), family, lineCount: 0, parseFailed: false,
      packageName: facts.packageName, implicitSiblingScope: facts.implicitSiblingScope,
      declaredSymbols: ownDeclared, referencedIdentifiers: ownIdents, relativeImports: facts.relativeImports,
    };

    const outboundSet = new Set<string>(), inboundSet = new Set<string>();
    if (facts.implicitSiblingScope) {
      for (const sibling of siblings) {
        if (sibling.family !== family || sibling.packageName !== facts.packageName) continue;
        for (const sym of sibling.declaredSymbols) {
          if (!ownDeclared.has(sym) && ownIdents.has(sym)) { outboundSet.add(sibling.path); break; }
        }
        for (const sym of inboundTargetSymbols) {
          if (!sibling.declaredSymbols.has(sym) && sibling.referencedIdentifiers.has(sym)) { inboundSet.add(sibling.path); break; }
        }
      }
    } else {
      for (const spec of facts.relativeImports) {
        const resolved = resolveRelativeImportTarget(spec, family, siblings);
        if (resolved) outboundSet.add(resolved);
      }
      for (const sibling of siblings) {
        for (const spec of sibling.relativeImports) {
          const resolved = resolveRelativeImportTarget(spec, sibling.family, [selfSummary, ...siblings.filter(s => s.path !== sibling.path)]);
          if (resolved === path) { inboundSet.add(sibling.path); break; }
        }
      }
    }
    const coupledPaths = new Set([...outboundSet, ...inboundSet]);
    return { outbound: outboundSet.size, inbound: inboundSet.size, total: coupledPaths.size, incomplete, coupledPaths };
  }

  /** Identify unchanged compatible siblings exceeding reviewTrigger that a changed file now couples to. */
  findLargeReferencedSiblings(changedPath: string, changedFacts: FileStructureFacts, reviewTrigger: number): { targets: string[]; incomplete: boolean } {
    const family = languageFamily(changedPath), changedIdents = collectIdentifiers(changedFacts);
    const preferredStems = new Set<string>();
    for (const id of changedIdents) preferredStems.add(id.toLowerCase());
    for (const spec of changedFacts.relativeImports) {
      const stem = preferredImportStem(spec, family);
      if (stem) preferredStems.add(stem);
    }
    const { summaries, incomplete } = this.directorySiblings(changedPath, preferredStems);
    const siblings = summaries.filter(s => s.path !== changedPath);
    const changedDeclared = new Set(changedFacts.declaredSymbols.filter(significantSymbol));
    const targets: string[] = [];
    if (changedFacts.implicitSiblingScope) {
      for (const sibling of siblings) {
        if (this.#changedSet.has(sibling.path) || sibling.lineCount <= reviewTrigger) continue;
        if (sibling.family !== family || sibling.packageName !== changedFacts.packageName) continue;
        for (const sym of sibling.declaredSymbols) {
          if (!changedDeclared.has(sym) && changedIdents.has(sym)) { targets.push(sibling.path); break; }
        }
      }
    } else {
      for (const spec of changedFacts.relativeImports) {
        const target = resolveRelativeImportTarget(spec, family, siblings);
        const match = target ? siblings.find(s => s.path === target) : undefined;
        if (match && !this.#changedSet.has(match.path) && match.lineCount > reviewTrigger) targets.push(match.path);
      }
    }
    return { targets: [...new Set(targets)], incomplete };
  }
}

function externalModuleFanOutForUnit(facts: FileStructureFacts, segments?: readonly Interval[]): number {
  if (!segments || facts.topLevelTypeCount <= 1) return facts.externalModules.length;
  const idents = collectIdentifiers(facts, segments);
  const used = new Set<string>(facts.unscopedExternalModules);
  for (const [sym, mod] of facts.importedSymbolModules) if (idents.has(sym)) used.add(mod);
  return used.size;
}

/** Build the deterministic StructuralProfile and evaluate cohesion/coupling triggers for a file or type unit. */
export function evaluateUnitCohesion(options: {
  path: string; symbol: string; actualLines: number; hardCap: number;
  segments?: readonly Interval[] | undefined; analysis: StructuralAnalysis | null; fallbackSource: string;
  thresholds: Record<string, number>; cohesionPolicy: CohesionPolicy; siblingCache?: SiblingCouplingCache | undefined;
}): CohesionEvaluation {
  const { path, symbol, actualLines, segments, analysis, fallbackSource, thresholds, cohesionPolicy, siblingCache } = options;
  const facts = analysis?.structure ?? fallbackStructureFacts(path, fallbackSource);
  const isFile = symbol === "<file>";
  const extents = analysis?.extents ?? [], types = extents.filter(e => e.kind === "type"), allFunctions = extents.filter(e => e.kind === "function");
  const unitCallables = isFile ? allFunctions : allFunctions.filter(fn => segments?.some(([left, right]) => fn.start >= left && fn.end <= right) ?? false);
  const namedFunctions = unitCallables.filter(fn => !fn.anonymous);
  const fnLenAdv = thresholds["function_lines_advisory"] ?? 60, cycAdv = thresholds["cyclomatic_complexity_advisory"] ?? 10, cogAdv = thresholds["cognitive_complexity_advisory"] ?? 15;
  let complexFunctionCount = 0;
  for (const fn of unitCallables) {
    const fnLines = fn.end - fn.start + 1;
    const [cyc, cog] = analysis?.metrics.get(metricKey(fn.name, fn.start, fn.column ?? 0)) ?? [1, 0, 0];
    if (fnLines > fnLenAdv || (analysis?.capabilities.has("cyclomatic-complexity") && cyc > cycAdv) || (analysis?.capabilities.has("cognitive-complexity") && cog > cogAdv)) complexFunctionCount++;
  }
  const topLevelTypes = isFile ? (facts.topLevelTypeCount || types.filter(t => !t.name.includes(".")).length) : 1;
  const externalFanOut = externalModuleFanOutForUnit(facts, isFile ? undefined : segments);
  const siblingCoupling = siblingCache
    ? siblingCache.measureSiblingCoupling(path, facts, isFile ? undefined : segments, symbol)
    : { outbound: facts.relativeImports.length, inbound: 0, total: facts.relativeImports.length, incomplete: false, coupledPaths: new Set<string>() };
  const profile: StructuralProfile = {
    size_band: "cohesion-500-1000", lines: actualLines, functions: namedFunctions.length,
    top_level_types: topLevelTypes, effective_fan_out: externalFanOut + siblingCoupling.outbound,
    same_package_siblings: siblingCoupling.total, complex_functions: complexFunctionCount,
  };
  const triggers: string[] = [];
  if (profile.effective_fan_out > cohesionPolicy.maxEffectiveFanOut) triggers.push(`effective_fan_out=${profile.effective_fan_out}>${cohesionPolicy.maxEffectiveFanOut}`);
  if (profile.same_package_siblings > cohesionPolicy.maxSamePackageSiblings) triggers.push(`same_package_siblings=${profile.same_package_siblings}>${cohesionPolicy.maxSamePackageSiblings}`);
  if (isFile && profile.top_level_types > cohesionPolicy.maxTopLevelTypes) triggers.push(`top_level_types=${profile.top_level_types}>${cohesionPolicy.maxTopLevelTypes}`);
  if (profile.functions > cohesionPolicy.maxFunctions) triggers.push(`functions=${profile.functions}>${cohesionPolicy.maxFunctions}`);
  if (profile.complex_functions > cohesionPolicy.maxComplexFunctions) triggers.push(`complex_functions=${profile.complex_functions}>${cohesionPolicy.maxComplexFunctions}`);
  return { coupled: triggers.length > 0, triggers, profile, siblingScanIncomplete: siblingCoupling.incomplete };
}

/** Surface advisory anti-fragmentation signals for vague wrapper stems and coupled multi-file split bursts. */
export function antiFragmentationFindings(
  scope: ChangeScope, selectedPaths: readonly string[], policy: AntiFragmentationPolicy,
  siblingCache: SiblingCouplingCache, factsByPath: ReadonlyMap<string, FileStructureFacts>,
): Finding[] {
  if (scope.scope !== "changed") return [];
  const findings: Finding[] = [], selectedSet = new Set(selectedPaths), wrapperSet = new Set(policy.wrapperStems);
  const addedByDir = new Map<string, string[]>(), modifiedByDir = new Map<string, string[]>();
  for (const record of scope.records) {
    if (!selectedSet.has(record.path)) continue;
    const dir = posix.dirname(record.path);
    if (record.status === "added") addedByDir.set(dir, [...(addedByDir.get(dir) ?? []), record.path]);
    else if (record.status === "modified") modifiedByDir.set(dir, [...(modifiedByDir.get(dir) ?? []), record.path]);
    if (record.status === "added" || record.status === "renamed") {
      const last = words(fileStem(record.path)).at(-1);
      if (last && wrapperSet.has(last)) {
        findings.push({ rule_id: "quality.anti-fragmentation-wrapper-stem", severity: "advisory", path: record.path, line: 1, symbol: "<file>", actual: 1, threshold: 0,
          message: `New or renamed file ends with vague wrapper stem '${last}'; confirm it owns an independent responsibility rather than a mechanical split.` });
      }
    }
  }
  for (const [dir, added] of [...addedByDir.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (added.length < policy.splitBurstMinFiles) continue;
    const modified = modifiedByDir.get(dir) ?? [], changedInDir = new Set([...added, ...modified]);
    let coupledAdded = 0;
    for (const filePath of added) {
      const facts = factsByPath.get(filePath);
      if (!facts) continue;
      if ([...siblingCache.measureSiblingCoupling(filePath, facts).coupledPaths].some(p => p !== filePath && changedInDir.has(p))) coupledAdded++;
    }
    if (coupledAdded >= 2 || (coupledAdded >= 1 && modified.length > 0)) {
      findings.push({ rule_id: "quality.anti-fragmentation-split-burst", severity: "advisory", path: added[0]!, line: 1, symbol: dir === "." ? "<root>" : dir,
        actual: added.length, threshold: policy.splitBurstMinFiles, files: added,
        message: `Added ${added.length} sibling source files in '${dir}' (${coupledAdded} coupled within this change set${modified.length ? ` alongside ${modified.length} modified sibling(s)` : ""}); verify this split reduces reader cognitive load rather than fragmenting one cohesive responsibility.` });
    }
  }
  return findings;
}
