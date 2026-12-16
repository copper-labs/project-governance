/** Built-in opt-in checker verifying candidate-exact manifest freshness, policy protection, and approved-spec coverage. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import { parse } from "yaml";
import { canonical } from "../core.ts";
import { safeSubjectPath, worktreeBytes, type ChangeScope, type ValidationSubject } from "../change-subject.ts";
import { findingSummary, type Finding } from "../checker-results.ts";
import { matchesPackPath } from "../planning.ts";
import { commandEnvironment } from "../process-owner.ts";
import {
  PUBLIC_API_POLICY_PATH,
  PUBLIC_API_POLICY_SYMBOL_ID,
  declarationsEqual,
  diffPublicApiManifests,
  parsePublicApiManifest,
  parsePublicApiPolicy,
  stripId,
  synthesizePolicySymbol,
  type PublicApiDiffEntry,
  type PublicApiManifest,
  type PublicApiPolicy,
} from "../public-api-manifest.ts";
import {
  collectEligibleTransitions,
  formatInlineFindingMessage,
  isDiffCovered,
  matchingDraftSpecs,
  type TransitionCollection,
} from "../public-api-review.ts";

const ENFORCING_STAGES = new Set(["pre-push", "ci-pr", "release"]);
const MAX_POLICY_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const GIT_ENV = () => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" });

type AddFinding = (rule: string, severity: "blocking" | "advisory", message: string, path?: string) => void;

function result(findings: Finding[]) {
  return { version: 1, kind: "governance-check-result", ...findingSummary(findings), findings };
}

function readPolicyFromBytes(bytes: Buffer, label: string): PublicApiPolicy {
  return parsePublicApiPolicy(parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), label);
}

function readManifestFromBytes(bytes: Buffer, label: string): PublicApiManifest {
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new Error(`${label} must contain valid JSON`); }
  return parsePublicApiManifest(raw, label);
}

function gitHeadOid(root: string): string {
  const out = execFileSync("git", ["rev-parse", "--verify", "HEAD^{commit}"], {
    cwd: root, timeout: 10_000, stdio: ["ignore", "pipe", "pipe"], env: GIT_ENV(),
  });
  return new TextDecoder("utf-8").decode(out).trim();
}

function matchesMonitored(path: string, policies: readonly PublicApiPolicy[]): boolean {
  if (path === PUBLIC_API_POLICY_PATH) return true;
  return policies.some(p => path === p.manifest || p.extractor_paths.includes(path) || matchesPackPath(path, p.source_globs));
}

function dirMayOverlapMonitored(dirWithSlash: string, policies: readonly PublicApiPolicy[]): boolean {
  const dir = dirWithSlash.replace(/\/+$/u, "");
  if (!dir) return false;
  if (matchesMonitored(`${dir}/__probe__`, policies)) return true;
  for (const policy of policies) {
    if (policy.manifest.startsWith(`${dir}/`) || policy.extractor_paths.some(p => p.startsWith(`${dir}/`))) return true;
    for (const globPattern of policy.source_globs) {
      const beforeWildcard = globPattern.split(/[*?[]/u)[0]!;
      const lastSlash = beforeWildcard.lastIndexOf("/");
      const staticDir = lastSlash >= 0 ? beforeWildcard.slice(0, lastSlash) : "";
      if (!staticDir || staticDir === dir || staticDir.startsWith(`${dir}/`) || dir.startsWith(`${staticDir}/`)) return true;
    }
  }
  return false;
}

function gitNulPaths(root: string, args: string[]): string[] {
  const out = execFileSync("git", args, {
    cwd: root, timeout: 15_000, maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], env: GIT_ENV(),
  });
  return new TextDecoder("utf-8").decode(out).split("\0").filter(Boolean);
}

function addMonitoredPaths(rawPaths: readonly string[], policies: readonly PublicApiPolicy[], dirty: Set<string>, exclude?: ReadonlySet<string>): void {
  for (const raw of rawPaths) {
    try {
      const path = safeSubjectPath(raw);
      if (matchesMonitored(path, policies) && !exclude?.has(path)) dirty.add(path);
    } catch { /* Ignore invalid paths. */ }
  }
}

function findMonitoredWorktreeDivergence(subject: ValidationSubject, candidateRef: string, policies: readonly PublicApiPolicy[]): string[] {
  const dirty = new Set<string>();
  const candidatePaths = subject.paths().filter(path => matchesMonitored(path, policies));
  const candidateSet = new Set(candidatePaths);
  for (const path of candidatePaths) {
    const source = subject.source(path);
    if (!source || source.file_type !== "regular") { dirty.add(path); continue; }
    try {
      const live = worktreeBytes(subject.root, path, MAX_MANIFEST_BYTES);
      const algo = source.identity.length === 64 ? "sha256" : "sha1";
      const liveBlobId = createHash(algo).update(`blob ${live.bytes.length}\0`).update(live.bytes).digest("hex");
      if (live.type !== "regular" || liveBlobId !== source.identity) dirty.add(path);
    } catch { dirty.add(path); }
  }
  addMonitoredPaths(gitNulPaths(subject.root, ["ls-files", "--cached", "-z"]), policies, dirty, candidateSet);
  addMonitoredPaths(gitNulPaths(subject.root, ["diff", "--cached", "--name-only", "-z", candidateRef]), policies, dirty);
  addMonitoredPaths(gitNulPaths(subject.root, ["ls-files", "--others", "--exclude-standard", "-z"]), policies, dirty);
  for (const rawEntry of gitNulPaths(subject.root, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])) {
    if (!rawEntry.endsWith("/")) { addMonitoredPaths([rawEntry], policies, dirty); continue; }
    if (!dirMayOverlapMonitored(rawEntry, policies)) continue;
    addMonitoredPaths(gitNulPaths(subject.root, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", rawEntry]), policies, dirty);
  }
  return [...dirty].sort();
}

function runExtractor(subject: ValidationSubject, policy: PublicApiPolicy, candidateRef: string): PublicApiManifest {
  const [exe, ...args] = policy.extractor;
  const covered = new Set(policy.extractor_paths);
  const verifyRepoToken = (value: string) => {
    if (!value) return;
    const rel = relative(subject.root, resolve(subject.root, value)).replaceAll("\\", "/");
    if (rel && !rel.startsWith("../") && rel !== ".." && subject.source(rel) && !covered.has(rel)) {
      throw new Error(`extractor argument ${rel} is not covered by extractor_paths`);
    }
  };
  for (let i = 0; i < policy.extractor.length; i++) {
    const token = policy.extractor[i]!;
    if (i === 0 && isAbsolute(token)) continue;
    if (i > 0 && token.startsWith("-")) {
      const eq = token.indexOf("=");
      if (eq >= 0) verifyRepoToken(token.slice(eq + 1));
      continue;
    }
    verifyRepoToken(token);
  }
  const env = commandEnvironment({ GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" });
  const stdout = execFileSync(exe!, [...args, "--candidate-ref", candidateRef], {
    cwd: subject.root, timeout: policy.timeout_seconds * 1000, maxBuffer: MAX_MANIFEST_BYTES, stdio: ["ignore", "pipe", "pipe"], env,
  });
  return readManifestFromBytes(stdout, `extractor(${policy.extractor.join(" ")})`);
}

function validateAllMode(subject: ValidationSubject, hasCandidatePolicy: boolean, add: AddFinding): void {
  if (!hasCandidatePolicy) return;
  try {
    const policy = readPolicyFromBytes(subject.read(PUBLIC_API_POLICY_PATH, MAX_POLICY_BYTES), PUBLIC_API_POLICY_PATH);
    if (!subject.source(policy.manifest)) add("manifest-missing", "advisory", `Configured public API manifest is missing: ${policy.manifest}`, policy.manifest);
    else readManifestFromBytes(subject.read(policy.manifest, MAX_MANIFEST_BYTES), policy.manifest);
    for (const extPath of policy.extractor_paths) {
      if (!subject.source(extPath)) add("extractor-missing", "advisory", `Configured public API extractor path is missing: ${extPath}`, extPath);
    }
  } catch (error) { add("policy-invalid", "advisory", (error as Error).message); }
}

function validateEnforcingSubject(scope: ChangeScope, stage: string, add: AddFinding): boolean {
  if (!scope.candidate_ref) { add("subject-invalid", "blocking", `Stage ${stage} requires an immutable committed candidate_ref for public API review.`); return false; }
  if (scope.mode === "explicit") { add("subject-invalid", "blocking", `Stage ${stage} requires a full-scope comparison; restricted --changed-path scopes cannot certify public API review.`); return false; }
  if (!scope.base_ref && !scope.unborn) { add("subject-invalid", "blocking", `Stage ${stage} requires a valid comparison base ref for public API review.`); return false; }
  if (stage === "release" && !scope.direct_base) { add("subject-invalid", "blocking", "Stage release requires an exact direct two-dot comparison (--direct-base); merge-base comparisons are prohibited."); return false; }
  if ((stage === "pre-push" || stage === "ci-pr") && scope.direct_base) { add("subject-invalid", "blocking", `Stage ${stage} requires a merge-base comparison; --direct-base is valid only for release.`); return false; }
  return true;
}

interface LoadedEnrollment {
  basePolicy: PublicApiPolicy | null;
  candidatePolicy: PublicApiPolicy;
  evalPolicy: PublicApiPolicy;
  activePolicies: PublicApiPolicy[];
  manifestPath: string;
  baseManifest: PublicApiManifest | null;
  candidateManifest: PublicApiManifest;
  isInitialBaseline: boolean;
  policyDiffs: PublicApiDiffEntry[];
}

function loadEnrollment(subject: ValidationSubject, hasBasePolicy: boolean, hasCandidatePolicy: boolean, add: AddFinding): LoadedEnrollment | null {
  let basePolicy: PublicApiPolicy | null = null;
  if (hasBasePolicy) {
    try { basePolicy = readPolicyFromBytes(subject.readBase(PUBLIC_API_POLICY_PATH, MAX_POLICY_BYTES), `base:${PUBLIC_API_POLICY_PATH}`); }
    catch (error) { add("base-policy-invalid", "blocking", `Enrolled base policy is invalid: ${(error as Error).message}`); return null; }
  }
  if (basePolicy && !hasCandidatePolicy) { add("policy-removed", "blocking", "Removing config/policies/public-api-review.yaml after enrollment is prohibited."); return null; }
  let candidatePolicy: PublicApiPolicy;
  try { candidatePolicy = readPolicyFromBytes(subject.read(PUBLIC_API_POLICY_PATH, MAX_POLICY_BYTES), PUBLIC_API_POLICY_PATH); }
  catch (error) { add("policy-invalid", "blocking", (error as Error).message); return null; }
  if (basePolicy && candidatePolicy.manifest !== basePolicy.manifest) {
    add("manifest-renamed", "blocking", `Renaming enrolled public API manifest from ${basePolicy.manifest} to ${candidatePolicy.manifest} is prohibited; preserve the enrolled baseline path.`);
    return null;
  }
  const evalPolicy = basePolicy ?? candidatePolicy;
  const manifestPath = evalPolicy.manifest;
  const hasBaseManifest = Boolean(subject.baseSource(manifestPath));
  if (hasBaseManifest && !subject.source(manifestPath)) { add("manifest-removed", "blocking", `Enrolled public API manifest was removed: ${manifestPath}.`, manifestPath); return null; }
  if (!subject.source(manifestPath)) { add("manifest-missing", "blocking", `Public API manifest is missing: ${manifestPath}.`, manifestPath); return null; }
  let candidateManifest: PublicApiManifest;
  try { candidateManifest = readManifestFromBytes(subject.read(manifestPath, MAX_MANIFEST_BYTES), manifestPath); }
  catch (error) { add("manifest-invalid", "blocking", (error as Error).message, manifestPath); return null; }
  let baseManifest: PublicApiManifest | null = null;
  if (hasBaseManifest) {
    try { baseManifest = readManifestFromBytes(subject.readBase(manifestPath, MAX_MANIFEST_BYTES), `base:${manifestPath}`); }
    catch (error) { add("base-manifest-invalid", "blocking", `Enrolled base manifest is unreadable or invalid: ${(error as Error).message}`, manifestPath); return null; }
  }
  if (basePolicy && !hasBaseManifest) { add("base-manifest-missing", "blocking", `Enrolled policy exists in base without its baseline manifest (${manifestPath}); baseline cannot be reset.`, manifestPath); return null; }
  const policyDiffs: PublicApiDiffEntry[] = [];
  if (basePolicy) {
    try {
      const baseSym = synthesizePolicySymbol(basePolicy, path => subject.readBase(path, MAX_POLICY_BYTES));
      const candSym = synthesizePolicySymbol(candidatePolicy, path => subject.read(path, MAX_POLICY_BYTES));
      if (!declarationsEqual(stripId(baseSym), stripId(candSym))) {
        policyDiffs.push({ change: "changed", id: PUBLIC_API_POLICY_SYMBOL_ID, before: stripId(baseSym), after: stripId(candSym) });
      }
    } catch (error) { add("extractor-missing", "blocking", `Unable to hash configured extractor_paths: ${(error as Error).message}`); return null; }
  } else {
    for (const extPath of candidatePolicy.extractor_paths) {
      if (!subject.source(extPath)) { add("extractor-missing", "blocking", `Configured extractor path is missing: ${extPath}`, extPath); return null; }
    }
  }
  return {
    basePolicy, candidatePolicy, evalPolicy, activePolicies: basePolicy ? [basePolicy, candidatePolicy] : [candidatePolicy],
    manifestPath, baseManifest, candidateManifest, isInitialBaseline: !basePolicy && !hasBaseManifest, policyDiffs,
  };
}

function verifyCandidateFreshness(subject: ValidationSubject, scope: ChangeScope, stage: string, state: LoadedEnrollment, add: AddFinding): boolean {
  let head: string;
  try { head = gitHeadOid(subject.root); }
  catch { add("dirty-worktree", "blocking", "Cannot verify repository HEAD for clean-worktree extractor execution."); return false; }
  if (head !== scope.candidate_ref) {
    add("dirty-worktree", "blocking", `Checked-out HEAD (${head.slice(0, 12)}) does not match candidate_ref (${scope.candidate_ref!.slice(0, 12)}); checkout the exact candidate before running ${stage}.`);
    return false;
  }
  const dirty = findMonitoredWorktreeDivergence(subject, scope.candidate_ref!, state.activePolicies);
  if (dirty.length) {
    add("dirty-worktree", "blocking", `Working tree has modified, staged, untracked, or ignored files in monitored public API paths (${dirty.slice(0, 5).join(", ")}); clean them before ${stage}.`, dirty[0]!);
    return false;
  }
  const verifyExtractor = (policyToRun: PublicApiPolicy, label: string): boolean => {
    let extracted: PublicApiManifest;
    try { extracted = runExtractor(subject, policyToRun, scope.candidate_ref!); }
    catch (error) { add("extractor-failed", "blocking", `Public API extractor failed (${label}): ${(error as Error).message}`, policyToRun.manifest); return false; }
    if (canonical(extracted) !== canonical(state.candidateManifest)) {
      const drift = diffPublicApiManifests(state.candidateManifest, extracted);
      add("manifest-stale", "blocking", `Public API manifest ${state.manifestPath} is stale against ${label} extractor output (${drift.length} symbol difference(s)); refresh the manifest before ${stage}.`, state.manifestPath);
      return false;
    }
    return true;
  };
  if (!state.policyDiffs.length) return verifyExtractor(state.evalPolicy, state.basePolicy ? "base policy" : "initial baseline");
  const baseExtractorUnmodified = state.evalPolicy.extractor_paths.every(path => {
    const candMeta = subject.source(path), baseMeta = subject.baseSource(path);
    return candMeta?.file_type === "regular" && baseMeta?.file_type === "regular" &&
      Buffer.compare(subject.read(path, MAX_POLICY_BYTES), subject.readBase(path, MAX_POLICY_BYTES)) === 0;
  });
  if (baseExtractorUnmodified && !verifyExtractor(state.evalPolicy, "base policy")) return false;
  if (!baseExtractorUnmodified || canonical(state.candidatePolicy) !== canonical(state.evalPolicy)) {
    return verifyExtractor(state.candidatePolicy, "approved candidate policy");
  }
  return true;
}

export function checkPublicApiReview(subject: ValidationSubject, scope: ChangeScope, stage: string) {
  const hasCandidatePolicy = Boolean(subject.source(PUBLIC_API_POLICY_PATH));
  const hasBasePolicy = Boolean(subject.baseSource(PUBLIC_API_POLICY_PATH));
  if (!hasCandidatePolicy && !hasBasePolicy) return result([]);

  const findings: Finding[] = [];
  const add: AddFinding = (rule, severity, message, path = PUBLIC_API_POLICY_PATH) => {
    findings.push({ rule_id: `public-api.${rule}`, severity, path, message });
  };
  if (scope.mode === "all") { validateAllMode(subject, hasCandidatePolicy, add); return result(findings); }

  const enforcing = ENFORCING_STAGES.has(stage);
  if (enforcing && !validateEnforcingSubject(scope, stage, add)) return result(findings);

  const state = loadEnrollment(subject, hasBasePolicy, hasCandidatePolicy, add);
  if (!state) return result(findings);

  const loadTransitions = (): TransitionCollection | null => {
    try { return collectEligibleTransitions(subject, scope, state.evalPolicy.spec_roots, stage); }
    catch (error) { add("spec-history-unreadable", "blocking", (error as Error).message); return null; }
  };

  let transitions: TransitionCollection | null = null;
  if (state.policyDiffs.length) {
    transitions = loadTransitions();
    if (!transitions) return result(findings);
    if (!state.policyDiffs.every(entry => isDiffCovered(entry, transitions!.eligible))) {
      for (const entry of state.policyDiffs) {
        add("uncovered-change", enforcing ? "blocking" : "advisory", formatInlineFindingMessage(entry, matchingDraftSpecs(entry, transitions.drafts)), PUBLIC_API_POLICY_PATH);
      }
      return result(findings);
    }
  }

  const changedPaths = scope.records.flatMap(r => r.previous_path ? [r.path, r.previous_path] : [r.path]);
  const monitoredChanged = changedPaths.some(path => matchesMonitored(path, state.activePolicies));
  if (enforcing && (state.isInitialBaseline || monitoredChanged)) {
    if (!verifyCandidateFreshness(subject, scope, stage, state, add)) return result(findings);
  }
  if (state.isInitialBaseline) return result([]);

  const manifestOrPolicyChanged = changedPaths.some(path =>
    path === state.manifestPath || path === PUBLIC_API_POLICY_PATH ||
    state.evalPolicy.extractor_paths.includes(path) || state.candidatePolicy.extractor_paths.includes(path),
  );
  if (!enforcing && !manifestOrPolicyChanged) return result([]);

  const diffEntries = [...diffPublicApiManifests(state.baseManifest!, state.candidateManifest), ...state.policyDiffs];
  if (!diffEntries.length) return result([]);

  transitions ??= loadTransitions();
  if (!transitions) return result(findings);

  const severity: "blocking" | "advisory" = enforcing ? "blocking" : "advisory";
  for (const entry of diffEntries) {
    if (isDiffCovered(entry, transitions.eligible)) continue;
    const findingPath = entry.id === PUBLIC_API_POLICY_SYMBOL_ID ? PUBLIC_API_POLICY_PATH : state.manifestPath;
    add("uncovered-change", severity, formatInlineFindingMessage(entry, matchingDraftSpecs(entry, transitions.drafts)), findingPath);
  }
  return result(findings);
}
