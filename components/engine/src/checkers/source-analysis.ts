import { createHash } from "node:crypto";
import type { Finding } from "../checker-results.ts";
import type { DispositionConfig } from "./quality-dispositions.ts";
import {
  measureUnitSizes,
  sourceUnitFindings,
  StructuralAnalysisIncompleteError,
  type BaselineSizes,
  type FileStructureFacts,
  type SourceUnitEvaluationContext,
  type StructuralAnalysis,
  type UnitSelection,
} from "./source-units.ts";
import { SourceSyntaxError } from "./typescript-analysis.ts";
import { evaluateUnitCohesion, fallbackStructureFacts, type CohesionPolicy, type SiblingCouplingCache, type StructuralProfile } from "./cohesion-analysis.ts";

export interface NativeAnalysis extends StructuralAnalysis { adapter: string }
export type SourceAnalyzer = (path: string, source: string) => NativeAnalysis | null | Promise<NativeAnalysis | null>;
export interface SourceAnalysisResult {
  findings: Finding[];
  symbols: Set<string>;
  coverage: Record<string, number>;
  sha256: string;
  structure?: FileStructureFacts;
  parsed?: NativeAnalysis | null;
  lineCount?: number;
  profiles?: Map<string, StructuralProfile>;
}

export function physicalLineCount(source: string): number {
  const lines = source.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u);
  if (lines.at(-1) === "") lines.pop();
  return lines.length;
}

/** Measure before-image physical file, exclusive file, and type sizes consistently for baseline comparisons. */
export async function measureBaselineSizes(path: string, beforeBytes: Uint8Array, analyzer: SourceAnalyzer): Promise<BaselineSizes | null> {
  const source = Buffer.from(beforeBytes).toString("utf8");
  const lineCount = physicalLineCount(source);
  let parsed: NativeAnalysis | null = null;
  try { parsed = await analyzer(path, source); } catch { parsed = null; }
  const measured = measureUnitSizes(parsed, lineCount);
  const typeLines = new Map<string, number>();
  for (const item of measured.types) typeLines.set(item.extent.name, item.size);
  return { filePhysicalLines: measured.fileSize, fileExclusiveLines: measured.fileExclusiveSize, typeLines };
}

/** Compute the exact structural profile for one file/symbol pair for attestation verification. */
export async function observeUnitProfile(options: {
  path: string;
  symbol: string;
  bytes: Uint8Array;
  analyzer: SourceAnalyzer;
  reviewTrigger: number;
  hardCap: number;
  thresholds: Record<string, number>;
  cohesionPolicy: CohesionPolicy;
  siblingCache?: SiblingCouplingCache;
}): Promise<StructuralProfile | null> {
  const { path, symbol, bytes, analyzer, hardCap, thresholds, cohesionPolicy, siblingCache } = options;
  const source = Buffer.from(bytes).toString("utf8");
  const lineCount = physicalLineCount(source);
  let parsed: NativeAnalysis | null = null;
  try { parsed = await analyzer(path, source); } catch { return null; }
  const measured = measureUnitSizes(parsed, lineCount);
  if (symbol === "<file>") {
    return evaluateUnitCohesion({ path, symbol, actualLines: measured.fileSize, hardCap, analysis: parsed, fallbackSource: source, thresholds, cohesionPolicy, siblingCache }).profile;
  }
  const target = measured.types.find(item => item.extent.name === symbol);
  if (!target) return null;
  return evaluateUnitCohesion({ path, symbol, actualLines: target.size, hardCap, segments: target.segments, analysis: parsed, fallbackSource: source, thresholds, cohesionPolicy, siblingCache }).profile;
}

/** Preserve exact-byte identity while surfacing parse, infrastructure, and incomplete-analysis failures explicitly. */
export async function analyzeSource(
  selection: UnitSelection,
  bytes: Uint8Array,
  analyzer: SourceAnalyzer,
  thresholds: Record<string, number>,
  sourceLimit: number,
  config: DispositionConfig,
  today: string,
  context?: Omit<SourceUnitEvaluationContext, "sourceText" | "profiles"> & { loadBaseline?: () => Promise<BaselineSizes | null> },
): Promise<SourceAnalysisResult> {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const source = Buffer.from(bytes).toString("utf8");
  const coverage: Record<string, number> = {};
  let parsed: NativeAnalysis | null;
  try {
    parsed = await analyzer(selection.path, source);
  } catch (error) {
    if (error instanceof StructuralAnalysisIncompleteError) {
      coverage["analysis-incomplete"] = 1;
      const findings: Finding[] = [{
        rule_id: "quality.analysis-incomplete", path: selection.path, line: 1, symbol: "<file>",
        actual: 1, threshold: 0, severity: "blocking",
        message: "Structural analysis exceeded traversal or parse limits; incomplete measurements cannot authorize a clean review.",
      }];
      return { findings, symbols: new Set(), coverage, sha256 };
    }
    const syntax = error instanceof SourceSyntaxError;
    if (!syntax) coverage["engine-failed"] = 1;
    // Native diagnostic text can contain source literals. Keep it out of shared findings.
    const findings: Finding[] = [{ rule_id: syntax ? "quality.parse-failed" : "quality.engine-failed",
      path: selection.path, line: syntax ? error.line : 1, symbol: "<file>", actual: syntax ? 0 : 1,
      threshold: 0, severity: "blocking", message: syntax ? "Maintainability adapter could not parse this file." : "Structural analysis infrastructure failed." }];
    return { findings, symbols: new Set(), coverage, sha256 };
  }
  coverage[parsed?.adapter ?? "unenriched"] = 1;
  const lineCount = physicalLineCount(source);
  const structure = parsed?.structure ?? fallbackStructureFacts(selection.path, source);
  context?.siblingCache?.register(selection.path, structure, lineCount);

  const hardCap = context?.hardCap ?? Math.max(sourceLimit, 1000);
  const needsBaseline = lineCount > hardCap || Boolean(selection.modified && selection.ranges.length === 0);
  const baseline = context?.baseline !== undefined
    ? context.baseline
    : (needsBaseline && context?.loadBaseline ? await context.loadBaseline() : null);

  const profiles = new Map<string, StructuralProfile>();
  const findings = sourceUnitFindings(selection, parsed, lineCount, sourceLimit, thresholds, sha256, config, today, {
    ...context,
    baseline,
    sourceText: source,
    profiles,
  });
  return {
    findings,
    symbols: new Set(["<file>", ...(parsed?.extents.map(extent => extent.name) ?? [])]),
    coverage,
    sha256,
    structure,
    parsed,
    lineCount,
    profiles,
  };
}
