import type { AnySchema } from "ajv";
import { posix } from "node:path";
import { canonical } from "../core.ts";
import { schemaErrors, isoDate } from "../schema-validation.ts";
import { safeSubjectPath } from "../change-subject.ts";
import type { Finding } from "../checker-results.ts";
import { DEFAULT_COHESION_POLICY, type CohesionPolicy, type StructuralProfile } from "./cohesion-analysis.ts";
import {
  parseStrictIdentity,
  validateCognitiveLoadAnswer,
  validateHumanReviewReference,
  verifyTrustedAttestation,
  type AttestationVerificationEnv,
  type StructuralAttestation,
} from "./attestation-verification.ts";

export type { StructuralAttestation, AttestationVerificationEnv };
export type Disposition = Record<string, unknown>;
export interface DispositionConfig { version: number; owner: string; dispositions: Disposition[] }
export interface AttestationContext {
  profile: StructuralProfile;
  hardCap: number;
  policy: CohesionPolicy;
  verificationEnv?: AttestationVerificationEnv;
  legacyUnattestedKeys?: ReadonlySet<string>;
  previousPath?: string;
}

const SIZE_FINDINGS = new Set(["quality.large-file", "quality.large-type"]);
const MAX_SIZE_WAIVER_DAYS = 90;
const SELF_APPROVAL_PLACEHOLDERS = new Set([
  "self", "author", "agent", "coding-agent", "authoring-agent", "assistant",
  "ai", "llm", "bot", "auto", "automation", "none", "n/a", "tbd", "unknown", "fake",
]);
export const dispositionKey = (item: Disposition) => [item["finding"], item["path"], item["symbol"]].map(v => String(v ?? "")).join("|");
const key = dispositionKey;
const nonempty = (item: Disposition, fields: string[]) => fields.every(field => String(item[field] ?? "").trim());
const blocker = (rule_id: string, path: string, symbol: string, actual: number, message: string): Finding => ({ rule_id, path, line: 1, symbol, actual, threshold: 0, severity: "blocking", message });
const normalizePlaceholder = (value: unknown): string => String(value ?? "").trim().toLowerCase().replace(/\s+/gu, " ");

function readAttestation(item: Disposition): StructuralAttestation | null {
  const raw = item["attestation"];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as StructuralAttestation;
}

function sizeWaiverDurationError(item: Disposition, today: string): string | null {
  const approvedOn = String(item["approved_on"] ?? ""), expires = String(item["expires"] ?? "");
  if (!isoDate(approvedOn) || !isoDate(expires) || !isoDate(today)) {
    return "temporary waiver requires valid ISO dates for approved_on and expires";
  }
  if (approvedOn > today) return `temporary waiver approved_on (${approvedOn}) cannot be in the future relative to ${today}`;
  const fromApproved = Math.round((Date.parse(`${expires}T00:00:00Z`) - Date.parse(`${approvedOn}T00:00:00Z`)) / 86_400_000);
  const fromToday = Math.round((Date.parse(`${expires}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (fromApproved < 0 || fromApproved > MAX_SIZE_WAIVER_DAYS || fromToday > MAX_SIZE_WAIVER_DAYS) {
    return `temporary waiver for file/type size must expire within ${MAX_SIZE_WAIVER_DAYS} days of approved_on and today`;
  }
  return null;
}

/** Reject self-authored exceptions, invisible-char spoofing, placeholder reviewers, and malformed review references. */
export function validateAttestationIndependence(item: Disposition): string | null {
  const att = readAttestation(item);
  if (!att) return "independent attestation is required";
  const reviewer = parseStrictIdentity(att.reviewer_id);
  if (!reviewer.ok) return `invalid attestation reviewer_id: ${reviewer.error}`;
  const author = parseStrictIdentity(att.author_id);
  if (!author.ok) return `invalid attestation author_id: ${author.error}`;
  if (reviewer.normalized === author.normalized) return "authoring agent or author cannot self-attest a cohesion exception";
  if (SELF_APPROVAL_PLACEHOLDERS.has(normalizePlaceholder(item["reviewer"]))) {
    return "attestation reviewer must identify an independent reviewer, not a generic or self placeholder";
  }
  if (att.reviewer_kind === "external-provider") {
    if (typeof att.provider_receipt_digest !== "string" || !/^sha256:[0-9a-f]{64}$/u.test(att.provider_receipt_digest)) {
      return "external-provider attestation requires a sha256 provider_receipt_digest";
    }
  } else if (att.reviewer_kind === "human-pr-reviewer") {
    const refErr = validateHumanReviewReference(att.review_reference);
    if (refErr) return refErr;
  } else {
    return "attestation reviewer_kind must be external-provider or human-pr-reviewer";
  }
  if (att.attested_path !== undefined) {
    try { safeSubjectPath(att.attested_path); } catch { return "attestation attested_path must be a normalized repository path"; }
  }
  if (att.structural_profile?.size_band !== "cohesion-500-1000") {
    return "attestation structural_profile.size_band must be cohesion-500-1000 (hard safety cap violations cannot be attested)";
  }
  return validateCognitiveLoadAnswer(att.cognitive_load_answer);
}

function lineDriftHeadroom(attestedLines: number, policy: CohesionPolicy): number {
  const scaled = Math.round((attestedLines * policy.attestationLineHeadroomPercent) / 100);
  return Math.min(policy.attestationLineHeadroomMax, Math.max(policy.attestationLineHeadroomMin, scaled));
}

function validateStructuralProfileFit(att: StructuralAttestation, ctx: AttestationContext): string | null {
  const { profile: observed, hardCap, policy } = ctx;
  if (att.rule_version !== policy.ruleVersion) {
    return `attestation rule_version=${att.rule_version} is superseded by active rule_version=${policy.ruleVersion}; re-review required`;
  }
  const attested = att.structural_profile;
  if (!attested) return "attestation is missing structural_profile";
  if (observed.lines > hardCap) return `source exceeds the ${hardCap}-line hard safety cap; decomposition required`;
  const maxAllowedLines = attested.lines + lineDriftHeadroom(attested.lines, policy);
  if (observed.lines > maxAllowedLines) return `source grew from ${attested.lines} to ${observed.lines} lines (exceeding attested drift ceiling ${maxAllowedLines}); re-review required`;
  const metricDrift = policy.attestationMetricHeadroom;
  if (observed.functions > attested.functions + metricDrift) return `function count grew from ${attested.functions} to ${observed.functions}; re-review required`;
  if (observed.top_level_types > attested.top_level_types) return `top-level type count grew from ${attested.top_level_types} to ${observed.top_level_types}; re-review required`;
  if (observed.effective_fan_out > attested.effective_fan_out + metricDrift) return `effective fan-out grew from ${attested.effective_fan_out} to ${observed.effective_fan_out}; re-review required`;
  if (observed.same_package_siblings > attested.same_package_siblings + 1) return `same-package sibling coupling grew from ${attested.same_package_siblings} to ${observed.same_package_siblings}; re-review required`;
  if (observed.complex_functions > attested.complex_functions + 1) return `complex function count grew from ${attested.complex_functions} to ${observed.complex_functions}; re-review required`;
  return null;
}

/** Stable review decisions survive ordinary edits; size/cohesion exceptions require verified independent attestation. */
export function dispositionFor(rule: string, path: string, symbol: string, actual: number, sha: string, config: DispositionConfig, today: string, attestationContext?: AttestationContext): [boolean, string] {
  const item = config.dispositions.find(v => v["finding"] === rule && v["path"] === path && v["symbol"] === symbol);
  if (!item) return [false, "architectural review is required"];
  const isAttestedSize = Boolean(attestationContext && SIZE_FINDINGS.has(rule));
  if (item["disposition"] === "cohesion-accepted") {
    if (!isAttestedSize) return [true, "cohesion and readability accepted after explicit review"];
    const att = readAttestation(item);
    if (!att) {
      if (attestationContext!.policy.allowLegacyUnattestedDispositions && attestationContext!.legacyUnattestedKeys?.has(key(item))) {
        return [true, "pre-existing legacy cohesion acceptance preserved"];
      }
      return [false, "cohesion-accepted for file/type size requires a verified independent attestation"];
    }
    const formatErr = validateAttestationIndependence(item);
    if (formatErr) return [false, formatErr];
    const trustErr = verifyTrustedAttestation({
      finding: rule, path, symbol, disposition: "cohesion-accepted", attestation: att,
      ...(attestationContext!.previousPath ? { previousPath: attestationContext!.previousPath } : {}),
    }, attestationContext!.verificationEnv);
    if (trustErr) return [false, trustErr];
    const profileErr = validateStructuralProfileFit(att, attestationContext!);
    if (profileErr) return [false, profileErr];
    return [true, `cohesion accepted via verified ${att.reviewer_kind} attestation (rule_version=${att.rule_version})`];
  }
  if (item["disposition"] === "waiver-resolved") return [false, "a prior waiver resolution does not authorize a current finding"];
  if (item["disposition"] === "refactor-required") return [false, "the recorded disposition requires refactoring"];
  if (item["disposition"] !== "temporary-waiver") return [false, "the matching disposition has an unknown value"];
  if (SELF_APPROVAL_PLACEHOLDERS.has(normalizePlaceholder(item["reviewer"]))) return [false, "temporary waiver cannot use a self-attesting or generic reviewer placeholder"];
  const expires = String(item["expires"] ?? "");
  if (!isoDate(expires)) return [false, "temporary waiver has no valid expiry date"];
  if (item["current_value"] !== actual || item["source_fingerprint"] !== `sha256:${sha}`) return [false, "temporary waiver is stale because the governed source changed"];
  if (String(item["remediation_plan"] ?? "").trim().length < 40) return [false, "temporary waiver has no meaningful remediation plan"];
  if (expires < today) return [false, "temporary waiver expired"];
  if (isAttestedSize) {
    const durationErr = sizeWaiverDurationError(item, today);
    if (durationErr) return [false, durationErr];
    const att = readAttestation(item);
    if (!att) return [false, "temporary-waiver for file/type size requires a verified independent attestation"];
    const formatErr = validateAttestationIndependence(item);
    if (formatErr) return [false, formatErr];
    if (att.rule_version !== attestationContext!.policy.ruleVersion) {
      return [false, `attestation rule_version=${att.rule_version} is superseded by active rule_version=${attestationContext!.policy.ruleVersion}`];
    }
    const trustErr = verifyTrustedAttestation({
      finding: rule, path, symbol, disposition: "temporary-waiver", attestation: att,
      ...(attestationContext!.previousPath ? { previousPath: attestationContext!.previousPath } : {}),
    }, attestationContext!.verificationEnv);
    if (trustErr) return [false, trustErr];
  }
  return [true, "temporary waiver is active"];
}

export function validateDispositions(raw: Record<string, unknown>, schema: AnySchema, path: string): { config: DispositionConfig; findings: Finding[] } {
  const records = Array.isArray(raw["dispositions"]) ? raw["dispositions"].filter(v => v && typeof v === "object" && !Array.isArray(v)) as Disposition[] : [];
  const empty = { version: 2, owner: "invalid", dispositions: [] };
  if (raw["version"] === 1) {
    const keys = records.map(v => ["finding", "path", "symbol", "disposition"].map(k => String(v[k] ?? "?")).join("|")).sort();
    return { config: { ...empty, owner: "migration-required" }, findings: [blocker("quality.disposition-migration-required", path, "version-1", keys.length,
      `Version-1 dispositions cannot authorize a pass; migrate exact records: ${keys.join(", ") || "<none>"}`)] };
  }
  const findings = schemaErrors(schema, raw).map(message => blocker("quality.disposition-schema", path, posix.basename(path), 0, `${path}${message}`));
  const keys = new Map<string, number>(), invalid = new Set<string>(), badAttestations: string[] = [];
  for (const record of records) {
    if (![record["finding"], record["path"], record["symbol"]].every(v => typeof v === "string")) continue;
    const recPath = String(record["path"]);
    try { safeSubjectPath(recPath); } catch { invalid.add(recPath); }
    const identity = key(record); keys.set(identity, (keys.get(identity) ?? 0) + 1);
    if ((record["disposition"] === "cohesion-accepted" || record["disposition"] === "temporary-waiver") && record["attestation"] !== undefined) {
      const err = validateAttestationIndependence(record);
      if (err) badAttestations.push(`${identity} (${err})`);
    } else if ((record["disposition"] === "cohesion-accepted" || record["disposition"] === "temporary-waiver") &&
        SELF_APPROVAL_PLACEHOLDERS.has(normalizePlaceholder(record["reviewer"]))) {
      badAttestations.push(`${identity} (reviewer cannot be a self-attesting or generic placeholder)`);
    }
  }
  const details = [...[...keys].filter(([, count]) => count > 1).map(([k]) => `duplicate:${k}`).sort(), ...[...invalid].sort().map(p => `nonnormalized:${p}`)];
  if (details.length) findings.push(blocker("quality.disposition-identity", path, "stable-keys", details.length, `Disposition keys must be unique normalized repository identities: ${details.join(", ")}`));
  if (badAttestations.length) findings.push(blocker("quality.attestation-invalid", path, "independent-reviewer", badAttestations.length, `Invalid independent reviewer attestation: ${badAttestations.sort().join("; ")}`));
  return { config: findings.length ? empty : raw as unknown as DispositionConfig, findings };
}

function active(config: DispositionConfig, today: string): Disposition[] {
  return config.dispositions.filter(item => item["disposition"] === "refactor-required" ||
    (item["disposition"] === "temporary-waiver" && (!isoDate(String(item["expires"] ?? "")) || String(item["expires"]) >= today)));
}
function validTransition(old: Disposition, current: Disposition): boolean {
  const next = current["disposition"];
  if (old["disposition"] === "temporary-waiver") {
    if (next === "temporary-waiver" && current["current_value"] === (old["current_value"] ?? old["current_lines"]) &&
        ["source_fingerprint", "supersedes_source_fingerprint", "expires", "remediation_plan"].every(field => current[field] === old[field])) return true;
    const reviewed = String(current["approved_on"] ?? ""), prior = String(old["approved_on"] ?? "");
    if (!isoDate(reviewed) || !isoDate(prior)) return false;
    const replacement = current["supersedes_source_fingerprint"] === old["source_fingerprint"] && current["responsibility"] === old["responsibility"] && reviewed >= prior && nonempty(current, ["reviewer", "approved_on", "rationale"]);
    return Boolean(replacement && (next === "waiver-resolved" || (next === "temporary-waiver" && current["source_fingerprint"] !== old["source_fingerprint"] && nonempty(current, ["expires", "remediation_plan"]))));
  }
  if (old["disposition"] !== "refactor-required") return true;
  const sameResponsibility = !old["responsibility"] || current["responsibility"] === old["responsibility"];
  return Boolean(sameResponsibility && (next === "refactor-required" || (next === "cohesion-accepted" && nonempty(current, ["reviewer", "approved_on", "rationale"]))));
}

export interface DispositionEvidence {
  prior: DispositionConfig | null; historyError: string; renamed: Map<string, string>; removed: Set<string>;
  symbols: Map<string, Set<string>>; sourceFingerprints: Map<string, string>; observed: Set<string>;
  mode: string; exists: (path: string) => boolean; today: string;
  registryChanged?: boolean;
  policyChanged?: boolean;
  cohesionPolicy?: CohesionPolicy;
  observeProfile?: (path: string, symbol: string) => StructuralProfile | null;
  liveFileSha?: (path: string) => string | null;
  verificationEnv?: AttestationVerificationEnv;
  legacyUnattestedKeys?: ReadonlySet<string>;
  hardCap?: number;
}

function profileMatchesSnapshot(attested: StructuralProfile, observed: StructuralProfile): string | null {
  const diffs: string[] = [];
  if (attested.size_band !== observed.size_band) diffs.push(`size_band=${attested.size_band}!=${observed.size_band}`);
  if (attested.lines !== observed.lines) diffs.push(`lines=${attested.lines}!=${observed.lines}`);
  if (attested.functions !== observed.functions) diffs.push(`functions=${attested.functions}!=${observed.functions}`);
  if (attested.top_level_types !== observed.top_level_types) diffs.push(`top_level_types=${attested.top_level_types}!=${observed.top_level_types}`);
  if (attested.effective_fan_out !== observed.effective_fan_out) diffs.push(`effective_fan_out=${attested.effective_fan_out}!=${observed.effective_fan_out}`);
  if (attested.same_package_siblings !== observed.same_package_siblings) diffs.push(`same_package_siblings=${attested.same_package_siblings}!=${observed.same_package_siblings}`);
  if (attested.complex_functions !== observed.complex_functions) diffs.push(`complex_functions=${attested.complex_functions}!=${observed.complex_functions}`);
  return diffs.length ? diffs.join(", ") : null;
}

/** Determine whether a size disposition is unchanged modulo an exact Git rename relocation (including optional attested_path preservation). */
export function isUnchangedSizeDisposition(old: Disposition | undefined, item: Disposition, targetPath: string, previousPath: string): boolean {
  if (!old) return false;
  if (canonical({ ...old, path: targetPath }) === canonical(item)) return true;
  if (previousPath !== targetPath) {
    const oldAtt = readAttestation(old);
    if (oldAtt) {
      const preservedPath = oldAtt.attested_path ?? previousPath;
      const expected = { ...old, path: targetPath, attestation: { ...oldAtt, attested_path: preservedPath } };
      if (canonical(expected) === canonical(item)) return true;
    }
  }
  return false;
}

function checkSizeAttestationIntegrity(config: DispositionConfig, path: string, evidence: DispositionEvidence): Finding[] {
  const cohesionPolicy = evidence.cohesionPolicy ?? DEFAULT_COHESION_POLICY, hardCap = evidence.hardCap ?? 1000;
  const findings: Finding[] = [], priorByKey = new Map<string, { record: Disposition; previousPath: string }>();
  if (evidence.prior) {
    for (const old of evidence.prior.dispositions) {
      const oldPath = String(old["path"] ?? ""), expectedPath = evidence.renamed.get(oldPath) ?? oldPath;
      priorByKey.set(key({ ...old, path: expectedPath }), { record: old, previousPath: oldPath });
    }
  }
  const missing: string[] = [], stale: string[] = [], unverified: string[] = [], mismatch: string[] = [];
  for (const item of config.dispositions) {
    const finding = String(item["finding"] ?? ""), disp = String(item["disposition"] ?? "");
    if (!SIZE_FINDINGS.has(finding) || (disp !== "cohesion-accepted" && disp !== "temporary-waiver")) continue;
    const id = key(item), targetPath = String(item["path"] ?? ""), targetSymbol = String(item["symbol"] ?? "");
    const priorInfo = priorByKey.get(id);
    const unchanged = isUnchangedSizeDisposition(priorInfo?.record, item, targetPath, priorInfo?.previousPath ?? targetPath);
    const att = readAttestation(item);

    if (unchanged) {
      if (evidence.policyChanged) {
        if (!att) {
          if (!(cohesionPolicy.allowLegacyUnattestedDispositions && evidence.legacyUnattestedKeys?.has(id))) missing.push(id);
          continue;
        }
        if (att.rule_version !== cohesionPolicy.ruleVersion) { stale.push(`${id} (attestation=${att.rule_version}, active=${cohesionPolicy.ruleVersion})`); continue; }
        const trustErr = verifyTrustedAttestation({
          finding, path: targetPath, symbol: targetSymbol, disposition: disp, attestation: att,
          ...(priorInfo && priorInfo.previousPath !== targetPath ? { previousPath: priorInfo.previousPath } : {}),
        }, evidence.verificationEnv);
        if (trustErr) unverified.push(`${id} (${trustErr})`);
      }
      continue;
    }
    if (!att) { missing.push(id); continue; }
    if (att.attested_path !== undefined) {
      const priorAtt = priorInfo ? readAttestation(priorInfo.record) : null;
      const validProvenance = priorInfo && (att.attested_path === priorAtt?.attested_path || (priorInfo.previousPath !== targetPath && att.attested_path === priorInfo.previousPath));
      if (!validProvenance) { unverified.push(`${id} (attested_path can only preserve prior path across a Git rename)`); continue; }
    }
    if (disp === "temporary-waiver") {
      const durErr = sizeWaiverDurationError(item, evidence.today);
      if (durErr) { unverified.push(`${id} (${durErr})`); continue; }
      if (String(item["expires"] ?? "") < evidence.today) { unverified.push(`${id} (temporary waiver expired)`); continue; }
      const liveSha = evidence.sourceFingerprints.get(targetPath) ?? evidence.liveFileSha?.(targetPath) ?? null;
      if (!liveSha || item["source_fingerprint"] !== `sha256:${liveSha}`) {
        mismatch.push(`${id} (source_fingerprint does not match current immutable source)`); continue;
      }
    }
    if (att.rule_version !== cohesionPolicy.ruleVersion) { stale.push(`${id} (attestation=${att.rule_version}, active=${cohesionPolicy.ruleVersion})`); continue; }
    if (att.structural_profile.lines > hardCap) { unverified.push(`${id} (lines=${att.structural_profile.lines} exceeds unwaivable ${hardCap}-line hard safety cap)`); continue; }
    const trustErr = verifyTrustedAttestation({
      finding, path: targetPath, symbol: targetSymbol, disposition: disp, attestation: att,
      ...(priorInfo && priorInfo.previousPath !== targetPath ? { previousPath: priorInfo.previousPath } : {}),
    }, evidence.verificationEnv);
    if (trustErr) { unverified.push(`${id} (${trustErr})`); continue; }
    if (evidence.observeProfile) {
      const observed = evidence.observeProfile(targetPath, targetSymbol);
      if (!observed) mismatch.push(`${id} (governed source or symbol not found)`);
      else if (observed.lines > hardCap) unverified.push(`${id} (live source ${observed.lines} lines exceeds unwaivable ${hardCap}-line hard safety cap)`);
      else {
        const diff = profileMatchesSnapshot(att.structural_profile, observed);
        if (diff) mismatch.push(`${id} (${diff})`);
        if (disp === "temporary-waiver" && item["current_value"] !== observed.lines) {
          mismatch.push(`${id} (current_value=${item["current_value"]}!=${observed.lines})`);
        }
      }
    }
  }
  if (missing.length) findings.push(blocker("quality.attestation-required", path, "independent-attestation", missing.length, `New or modified file/type size decisions require a verified independent attestation: ${missing.sort().join(", ")}`));
  if (stale.length) findings.push(blocker("quality.attestation-stale", path, "rule-version", stale.length, `Size attestations must bind the active rule_version: ${stale.sort().join(", ")}`));
  if (unverified.length) findings.push(blocker("quality.attestation-invalid", path, "independent-reviewer", unverified.length, `Unverified or invalid independent attestation: ${unverified.sort().join("; ")}`));
  if (mismatch.length) findings.push(blocker("quality.attestation-profile-mismatch", path, "structural-profile", mismatch.length, `Attested structural_profile or waiver binding must match actual live source: ${mismatch.sort().join("; ")}`));
  return findings;
}

/** Renames or registry edits cannot silently discard active refactoring or plant fabricated attestations. */
export function dispositionIntegrity(config: DispositionConfig, path: string, evidence: DispositionEvidence): Finding[] {
  const findings: Finding[] = [], invalid: string[] = [];
  if (evidence.historyError) findings.push(blocker("quality.disposition-history-unreadable", path, "before-image", 1, `Cannot validate the previous disposition registry: ${evidence.historyError}`));
  else if (evidence.prior) {
    const priorExpected = new Set(evidence.prior.dispositions.map(item => key({ ...item, path: evidence.renamed.get(String(item["path"])) ?? item["path"] })));
    for (const old of active(evidence.prior, evidence.today)) {
      const expectedPath = evidence.renamed.get(String(old["path"])) ?? old["path"], responsibility = String(old["responsibility"] ?? "");
      const exact = config.dispositions.filter(item => item["finding"] === old["finding"] && item["path"] === expectedPath && item["symbol"] === old["symbol"]);
      const candidates = exact.length ? exact : config.dispositions.filter(item =>
        item["finding"] === old["finding"] && responsibility && item["responsibility"] === responsibility && !priorExpected.has(key(item)));
      const candidate = candidates.length === 1 ? candidates[0] : undefined;
      const needsSource = candidate && (candidate["disposition"] === "waiver-resolved" || (candidate["disposition"] === "temporary-waiver" && candidate["source_fingerprint"] !== old["source_fingerprint"]));
      if (!candidate || !validTransition(old, candidate) || (needsSource && !evidence.sourceFingerprints.has(String(candidate["path"]))) ||
          (candidate["disposition"] === "waiver-resolved" && evidence.observed.has(key(candidate)))) invalid.push(key(old));
    }
  }
  if (invalid.length) findings.push(blocker("quality.disposition-transition-required", path, "before-to-after", invalid.length, `Preserve or explicitly resolve prior active decisions: ${invalid.sort().join(", ")}`));

  if (evidence.registryChanged || evidence.policyChanged || evidence.prior !== null || evidence.mode === "all") {
    findings.push(...checkSizeAttestationIntegrity(config, path, evidence));
  }

  const orphaned: string[] = [], unresolved: string[] = [], waivers: string[] = [];
  for (const item of active(config, evidence.today)) {
    const source = String(item["path"] ?? ""), symbol = String(item["symbol"] ?? ""), identity = key(item);
    if (evidence.removed.has(source) || (evidence.mode === "all" && !evidence.exists(source)) || (evidence.symbols.has(source) && !evidence.symbols.get(source)!.has(symbol))) { orphaned.push(identity); continue; }
    if (item["disposition"] === "refactor-required" && evidence.symbols.has(source) && !evidence.observed.has(identity)) unresolved.push(identity);
    if (item["disposition"] === "temporary-waiver" && evidence.sourceFingerprints.has(source) && !evidence.observed.has(identity)) waivers.push(identity);
  }
  for (const [items, rule, symbol, message] of [[orphaned, "quality.disposition-relocation-required", "relocation", "Move or supersede active disposition records"],
    [unresolved, "quality.refactor-required", "active-records", "Reviewed responsibility findings remain unresolved"],
    [waivers, "quality.temporary-waiver-invalid", "active-records", "Temporary waivers changed, expired, or no longer match a finding"]] as const) {
    if (items.length) findings.push(blocker(rule, path, symbol, items.length, `${message}: ${items.sort().join(", ")}`));
  }
  return findings;
}
