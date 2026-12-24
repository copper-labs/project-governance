import type { Finding } from "../checker-results.ts";
import { dispositionFor, type DispositionConfig } from "./quality-dispositions.ts";
import { DEFAULT_COHESION_POLICY, evaluateUnitCohesion, type CohesionPolicy, type SiblingCouplingCache, type StructuralProfile } from "./cohesion-analysis.ts";
import type { AttestationVerificationEnv } from "./attestation-verification.ts";

export class StructuralAnalysisIncompleteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StructuralAnalysisIncompleteError";
  }
}

export type Interval = readonly [number, number];
export interface SourceExtent { kind: "type" | "function"; name: string; start: number; end: number; column?: number; anonymous?: boolean }
export interface UnitSelection { path: string; isNew: boolean; explicit: boolean; renamed: boolean; modified?: boolean; ranges: Interval[] }
export interface FileStructureFacts {
  packageName: string | null;
  implicitSiblingScope: boolean;
  externalModules: string[];
  relativeImports: string[];
  importedSymbolModules: ReadonlyMap<string, string>;
  unscopedExternalModules: string[];
  declaredSymbols: string[];
  topLevelTypeCount: number;
  lineIdentifiers: ReadonlyMap<number, readonly string[]>;
}
export interface StructuralAnalysis {
  extents: SourceExtent[];
  metrics: Map<string, readonly [number, number, number]>;
  capabilities: Set<string>;
  structure?: FileStructureFacts;
}
export interface SourceSizeLimits {
  reviewTrigger: number;
  hardCap: number;
  growthAllowance: number;
}
export interface BaselineSizes {
  filePhysicalLines: number | null;
  fileExclusiveLines: number | null;
  typeLines: ReadonlyMap<string, number>;
}
export interface SourceUnitEvaluationContext {
  sourceText?: string;
  cohesionPolicy?: CohesionPolicy;
  siblingCache?: SiblingCouplingCache;
  baseline?: BaselineSizes | null;
  declarativeDataExempt?: boolean;
  hardCap?: number;
  growthAllowance?: number;
  profiles?: Map<string, StructuralProfile>;
  verificationEnv?: AttestationVerificationEnv;
  legacyUnattestedKeys?: ReadonlySet<string>;
  previousPath?: string;
}

const metricKey = (name: string, start: number, column = 0) => JSON.stringify([name, start, column]);
export { metricKey };

/** Subtract nested declarations so enclosing units do not inherit their line counts or touched status. */
export function exclusiveSegments(start: number, end: number, excluded: Interval[]): Interval[] {
  const merged: Array<[number, number]> = [];
  for (const [left, right] of [...excluded].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const prior = merged.at(-1);
    if (!prior || left > prior[1] + 1) merged.push([left, right]);
    else prior[1] = Math.max(prior[1], right);
  }
  let cursor = start; const segments: Interval[] = [];
  for (const [left, right] of merged) {
    if (right < cursor || left > end) continue;
    if (left > cursor) segments.push([cursor, Math.min(left - 1, end)]);
    cursor = Math.max(cursor, right + 1);
  }
  if (cursor <= end) segments.push([cursor, end]);
  return segments;
}
function direct(selection: UnitSelection, segments: Interval[], architecture = false): boolean {
  if (architecture && selection.modified && selection.ranges.length === 0 && segments.length > 0) return true;
  return ((selection.isNew || selection.explicit || (architecture && selection.renamed)) && segments.length > 0) ||
    segments.some(([left, right]) => selection.ranges.some(([start, end]) => left <= end && start <= right));
}
export const segmentSize = (segments: Interval[]) => segments.reduce((total, [left, right]) => total + right - left + 1, 0);

/** Compute measured sizes for `<file>` and every type extent using the exact shared segment rules. */
export function measureUnitSizes(analysis: StructuralAnalysis | null, lineCount: number): {
  fileSize: number;
  fileExclusiveSize: number;
  fileSegments: Interval[];
  types: Array<{ extent: SourceExtent; segments: Interval[]; size: number }>;
} {
  const extents = analysis?.extents ?? [];
  const typeExtents = extents.filter(e => e.kind === "type");
  const fileSegments = exclusiveSegments(1, Math.max(lineCount, 1), typeExtents.map(e => [e.start, e.end]));
  const fileExclusiveSize = typeExtents.length ? segmentSize(fileSegments) : lineCount;
  const types = typeExtents.map(extent => {
    const nested = typeExtents.filter(t => extent.start <= t.start && t.end <= extent.end && (extent.start !== t.start || extent.end !== t.end));
    const segments = exclusiveSegments(extent.start, extent.end, nested.map(t => [t.start, t.end]));
    return { extent, segments, size: segmentSize(segments) };
  });
  return { fileSize: lineCount, fileExclusiveSize, fileSegments, types };
}

/** Validate two-tier source size policy: shared <=500 review trigger and shared <=1000 hard safety cap. */
export function sourceSizePolicy(
  path: string,
  fileReviewTrigger: number,
  typeReviewTrigger: number,
  fileHardCap = 1000,
  typeHardCap = fileHardCap,
  growthAllowance = 0,
): { limit: number; limits: SourceSizeLimits; findings: Finding[] } {
  const findings: Finding[] = [];
  const add = (symbol: string, actual: number, threshold: number, message: string) =>
    findings.push({ rule_id: "quality.source-size-policy", path, line: 1, symbol, actual, threshold, severity: "blocking", message });
  for (const [name, value] of [
    ["file_lines_review_trigger", fileReviewTrigger],
    ["type_lines_review_trigger", typeReviewTrigger],
    ["file_lines_hard_cap", fileHardCap],
    ["type_lines_hard_cap", typeHardCap],
  ] as const) {
    if (!Number.isInteger(value) || value <= 0) add(name, value, 1, "Source-size thresholds must be positive integers.");
  }
  if (fileReviewTrigger !== typeReviewTrigger) {
    add("file/type review triggers", fileReviewTrigger, typeReviewTrigger, "Parser-free files and parser-recognized architectural units use one shared review trigger.");
  }
  if (Math.max(fileReviewTrigger, typeReviewTrigger) > 500) {
    add("shared source-size review trigger", Math.max(fileReviewTrigger, typeReviewTrigger), 500, "The shared review trigger may run earlier but cannot run later than 500 lines.");
  }
  if (fileHardCap !== typeHardCap) {
    add("file/type hard caps", fileHardCap, typeHardCap, "Parser-free files and parser-recognized architectural units use one shared hard safety cap.");
  }
  if (Math.max(fileHardCap, typeHardCap) > 1000) {
    add("shared source-size hard cap", Math.max(fileHardCap, typeHardCap), 1000, "The shared hard safety cap may run earlier but cannot exceed 1,000 lines.");
  }
  const reviewTrigger = Number.isFinite(fileReviewTrigger) && Number.isFinite(typeReviewTrigger)
    ? Math.max(1, Math.min(fileReviewTrigger, typeReviewTrigger, 500)) : 500;
  const hardCap = Number.isFinite(fileHardCap) && Number.isFinite(typeHardCap)
    ? Math.max(reviewTrigger, Math.min(fileHardCap, typeHardCap, 1000)) : 1000;
  if (Number.isInteger(fileHardCap) && Number.isInteger(fileReviewTrigger) && fileHardCap < fileReviewTrigger) {
    add("file_lines_hard_cap", fileHardCap, fileReviewTrigger, "The hard safety cap cannot be smaller than the cohesion review trigger.");
  }
  if (!Number.isInteger(growthAllowance) || growthAllowance < 0 || growthAllowance > 25) {
    add("existing_hard_cap_growth_allowance_lines", growthAllowance, 25, "Existing hard-cap growth allowance must be an integer between 0 and 25 lines.");
  }
  const safeGrowth = Number.isInteger(growthAllowance) && growthAllowance >= 0 && growthAllowance <= 25 ? growthAllowance : 0;
  return { limit: reviewTrigger, limits: { reviewTrigger, hardCap, growthAllowance: safeGrowth }, findings };
}

interface SizeUnitEvalInput {
  rule: "quality.large-file" | "quality.large-type";
  path: string;
  line: number;
  symbol: string;
  actual: number;
  sourceLimit: number;
  hardCap: number;
  growthAllowance: number;
  segments: Interval[] | undefined;
  beforeActual: number | null;
  analysis: StructuralAnalysis | null;
  sourceText: string;
  thresholds: Record<string, number>;
  cohesionPolicy: CohesionPolicy;
  siblingCache: SiblingCouplingCache | undefined;
  profiles: Map<string, StructuralProfile> | undefined;
  sha: string;
  config: DispositionConfig;
  today: string;
  verificationEnv: AttestationVerificationEnv | undefined;
  legacyUnattestedKeys: ReadonlySet<string> | undefined;
  previousPath: string | undefined;
}

function buildSizeUnitFinding(input: SizeUnitEvalInput): Finding {
  const evaluation = evaluateUnitCohesion({
    path: input.path,
    symbol: input.symbol,
    actualLines: input.actual,
    hardCap: input.hardCap,
    segments: input.segments,
    analysis: input.analysis,
    fallbackSource: input.sourceText,
    thresholds: input.thresholds,
    cohesionPolicy: input.cohesionPolicy,
    siblingCache: input.siblingCache,
  });
  input.profiles?.set(`${input.path}|${input.symbol}`, evaluation.profile);

  // Zone 3: Hard safety ceiling (> hardCap, default > 1,000 lines). Unconditionally blocking unless baselined.
  if (input.actual > input.hardCap) {
    if (input.beforeActual !== null && input.beforeActual > input.hardCap && input.actual <= input.beforeActual + input.growthAllowance) {
      return {
        rule_id: "quality.hard-cap-baselined",
        path: input.path,
        line: input.line,
        symbol: input.symbol,
        actual: input.actual,
        threshold: input.beforeActual,
        hard_cap: input.hardCap,
        profile: evaluation.profile,
        severity: "advisory",
        message: `Pre-existing source unit above the ${input.hardCap}-line safety cap stayed within baseline (${input.actual} <= ${input.beforeActual} lines; allowed to shrink or stay flat).`,
      };
    }
    const baselineNote = input.beforeActual !== null && input.beforeActual > input.hardCap
      ? `Pre-existing offender grew from ${input.beforeActual} to ${input.actual} lines (hard safety cap ${input.hardCap}).`
      : `Source unit (${input.actual} lines) exceeds the ${input.hardCap}-line hard safety cap.`;
    return {
      rule_id: input.rule,
      path: input.path,
      line: input.line,
      symbol: input.symbol,
      actual: input.actual,
      threshold: input.hardCap,
      profile: evaluation.profile,
      severity: "blocking",
      message: `${baselineNote} Hard safety cap violations cannot be waived; decompose below ${input.hardCap} lines.`,
    };
  }

  // Zone 2: Smart cohesion band (reviewTrigger < actual <= hardCap).
  if (!evaluation.coupled) {
    const incompleteNote = evaluation.siblingScanIncomplete ? " (sibling scan truncated; review package coupling manually)" : "";
    return {
      rule_id: "quality.cohesion-review",
      path: input.path,
      line: input.line,
      symbol: input.symbol,
      actual: input.actual,
      threshold: input.sourceLimit,
      hard_cap: input.hardCap,
      profile: evaluation.profile,
      ...(evaluation.siblingScanIncomplete ? { sibling_scan_incomplete: true } : {}),
      severity: "advisory",
      message: `Cohesive source unit (${actualSummary(input.actual, input.sourceLimit, evaluation.profile)})${incompleteNote}.`,
    };
  }

  const [accepted, reason] = dispositionFor(input.rule, input.path, input.symbol, input.actual, input.sha, input.config, input.today, {
    profile: evaluation.profile,
    hardCap: input.hardCap,
    policy: input.cohesionPolicy,
    ...(input.verificationEnv ? { verificationEnv: input.verificationEnv } : {}),
    ...(input.legacyUnattestedKeys ? { legacyUnattestedKeys: input.legacyUnattestedKeys } : {}),
    ...(input.previousPath ? { previousPath: input.previousPath } : {}),
  });
  return {
    rule_id: input.rule,
    path: input.path,
    line: input.line,
    symbol: input.symbol,
    actual: input.actual,
    threshold: input.sourceLimit,
    hard_cap: input.hardCap,
    triggers: evaluation.triggers,
    profile: evaluation.profile,
    ...(evaluation.siblingScanIncomplete ? { sibling_scan_incomplete: true } : {}),
    severity: accepted ? "accepted" : "blocking",
    message: `Source unit (${input.actual} lines) exceeds the ${input.sourceLimit}-line cohesion trigger with coupling/responsibility signals (${evaluation.triggers.join(", ")}). ${reason}`,
  };
}

function actualSummary(actual: number, limit: number, profile: StructuralProfile): string {
  return `${actual} lines, above ${limit}-line review trigger; effective_fan_out=${profile.effective_fan_out}, same_package_siblings=${profile.same_package_siblings}, functions=${profile.functions}`;
}

function evaluateFunctionComplexity(
  selection: UnitSelection,
  analysis: StructuralAnalysis | null,
  thresholds: Record<string, number>,
  sha: string,
  config: DispositionConfig,
  today: string,
): Finding[] {
  const findings: Finding[] = [];
  const addSimple = (rule: string, line: number, symbol: string, actual: number, threshold: number, message: string) => {
    const [accepted, reason] = dispositionFor(rule, selection.path, symbol, actual, sha, config, today);
    findings.push({ rule_id: rule, path: selection.path, line, symbol, actual, threshold, severity: accepted ? "accepted" : "blocking", message: `${message} ${reason}` });
  };
  for (const extent of (analysis?.extents ?? []).filter(e => e.kind === "function")) {
    if (!direct(selection, [[extent.start, extent.end]])) continue;
    const actual = extent.end - extent.start + 1, limit = thresholds["function_lines_blocking"] ?? 100;
    if (actual > limit) addSimple("quality.large-function", extent.start, extent.name, actual, limit, "Changed function exceeds the readable length trigger.");
    const [cyclomatic, cognitive, nesting] = analysis?.metrics.get(metricKey(extent.name, extent.start, extent.column ?? 0)) ?? [1, 0, 0];
    const metrics = [
      ["cyclomatic-complexity", "quality.high-cyclomatic", cyclomatic, thresholds["cyclomatic_complexity_blocking"] ?? 15, "Function has too many independent decision paths; simplify or split by responsibility."],
      ["cognitive-complexity", "quality.high-cognitive", cognitive, thresholds["cognitive_complexity_blocking"] ?? 25, "Function control flow is difficult to follow in one reading."],
      ["nesting-depth", "quality.deep-nesting", nesting, thresholds["nesting_depth_blocking"] ?? 5, "Function nesting exceeds the readable control-flow limit."],
    ] as const;
    for (const [capability, rule, value, threshold, message] of metrics) {
      if (analysis?.capabilities.has(capability) && value > threshold) addSimple(rule, extent.start, extent.name, value, threshold, message);
    }
  }
  return findings;
}

/** Evaluate complexity gates, two-tier cohesion & coupling gates, hard-cap baselines, and independent attestations. */
export function sourceUnitFindings(
  selection: UnitSelection,
  analysis: StructuralAnalysis | null,
  lineCount: number,
  sourceLimit: number,
  thresholds: Record<string, number>,
  sha: string,
  config: DispositionConfig,
  today: string,
  context?: SourceUnitEvaluationContext,
): Finding[] {
  const findings: Finding[] = [];
  const hardCap = context?.hardCap ?? Math.max(sourceLimit, 1000);
  const growthAllowance = context?.growthAllowance ?? 0;
  const cohesionPolicy = context?.cohesionPolicy ?? DEFAULT_COHESION_POLICY;
  const sourceText = context?.sourceText ?? "";
  const measured = measureUnitSizes(analysis, lineCount);

  if (!context?.declarativeDataExempt) {
    const evaluatedLargeTypes: Array<{ name: string; size: number; finding: Finding }> = [];
    for (const item of measured.types) {
      if (item.size > sourceLimit && direct(selection, item.segments, true)) {
        const finding = buildSizeUnitFinding({
          rule: "quality.large-type", path: selection.path, line: item.extent.start, symbol: item.extent.name,
          actual: item.size, sourceLimit, hardCap, growthAllowance, segments: item.segments,
          beforeActual: context?.baseline?.typeLines.get(item.extent.name) ?? null,
          analysis, sourceText, thresholds, cohesionPolicy, siblingCache: context?.siblingCache,
          profiles: context?.profiles, sha, config, today,
          verificationEnv: context?.verificationEnv, legacyUnattestedKeys: context?.legacyUnattestedKeys, previousPath: context?.previousPath,
        });
        evaluatedLargeTypes.push({ name: item.extent.name, size: item.size, finding });
        findings.push(finding);
      }
    }
    const topLevelTypeCount = analysis?.structure?.topLevelTypeCount ?? measured.types.filter(t => !t.extent.name.includes(".")).length;
    if (measured.fileSize > sourceLimit && direct(selection, [[1, Math.max(lineCount, 1)]], true)) {
      let singleDominant = evaluatedLargeTypes.length === 1 ? evaluatedLargeTypes[0]! : null;
      let promotedDominantFinding = false;
      // If a file-level edit (e.g. header comment) fell outside a single dominant top-level class (even one with nested types), evaluate that top-level class.
      const topLevelTypes = measured.types.filter(t => !t.extent.name.includes("."));
      if (!singleDominant && evaluatedLargeTypes.length === 0 && topLevelTypes.length === 1 && topLevelTypeCount <= 1 && measured.fileExclusiveSize <= sourceLimit) {
        const onlyType = topLevelTypes[0]!;
        if (onlyType.size > sourceLimit) {
          const domFinding = buildSizeUnitFinding({
            rule: "quality.large-type", path: selection.path, line: onlyType.extent.start, symbol: onlyType.extent.name,
            actual: onlyType.size, sourceLimit, hardCap, growthAllowance, segments: onlyType.segments,
            beforeActual: context?.baseline?.typeLines.get(onlyType.extent.name) ?? null,
            analysis, sourceText, thresholds, cohesionPolicy, siblingCache: context?.siblingCache,
            profiles: context?.profiles, sha, config, today,
            verificationEnv: context?.verificationEnv, legacyUnattestedKeys: context?.legacyUnattestedKeys, previousPath: context?.previousPath,
          });
          singleDominant = { name: onlyType.extent.name, size: onlyType.size, finding: domFinding };
          promotedDominantFinding = true;
        }
      }
      const fileFinding = buildSizeUnitFinding({
        rule: "quality.large-file", path: selection.path, line: 1, symbol: "<file>",
        actual: measured.fileSize, sourceLimit, hardCap, growthAllowance, segments: undefined,
        beforeActual: context?.baseline?.filePhysicalLines ?? null,
        analysis, sourceText, thresholds, cohesionPolicy, siblingCache: context?.siblingCache,
        profiles: context?.profiles, sha, config, today,
        verificationEnv: context?.verificationEnv, legacyUnattestedKeys: context?.legacyUnattestedKeys, previousPath: context?.previousPath,
      });
      const typeTriggers = new Set(Array.isArray(singleDominant?.finding["triggers"]) ? singleDominant!.finding["triggers"] as string[] : []);
      const fileTriggers = Array.isArray(fileFinding["triggers"]) ? fileFinding["triggers"] as string[] : [];
      const fileHasExtraTriggers = fileTriggers.some(trigger => !typeTriggers.has(trigger));
      const fileOnlyHardCapBlock = measured.fileSize > hardCap && fileFinding.severity === "blocking" && singleDominant?.finding.severity !== "blocking";
      const deduplicateFile = Boolean(
        singleDominant &&
        topLevelTypeCount <= 1 &&
        measured.fileExclusiveSize <= sourceLimit &&
        !fileHasExtraTriggers &&
        !fileOnlyHardCapBlock &&
        (measured.fileSize <= hardCap || singleDominant.size > hardCap),
      );
      if (deduplicateFile) {
        if (promotedDominantFinding && singleDominant) findings.push(singleDominant.finding);
      } else {
        findings.push(fileFinding);
      }
    }
  }
  findings.push(...evaluateFunctionComplexity(selection, analysis, thresholds, sha, config, today));
  return findings;
}
