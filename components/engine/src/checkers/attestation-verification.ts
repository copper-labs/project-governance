/** Trusted independent attestation verification for GOV-FEAT-11 size/cohesion exceptions. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, opendirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { checkRunRoot } from "../check-run.ts";
import { digest, object } from "../core.ts";
import { narrativeFile } from "../narrative-inputs.ts";
import { observeCommand } from "../process-owner.ts";
import type { StructuralProfile } from "./cohesion-analysis.ts";

export interface StructuralAttestation {
  reviewer_kind: "external-provider" | "human-pr-reviewer";
  reviewer_id: string;
  author_id: string;
  provider_receipt_digest?: string;
  review_reference?: string;
  attested_path?: string;
  cognitive_load_answer: string;
  rule_version: number;
  structural_profile: StructuralProfile;
}

export interface AttestationEvidenceBinding {
  finding: string;
  path: string;
  previousPath?: string;
  symbol: string;
  disposition: string;
  attestation: StructuralAttestation;
}

export interface AttestationVerificationEnv {
  workspaceRoot?: string;
  providerJobsRoot?: string;
  verifiedHumanReviewsFile?: string;
  trustedAuthorIdentities?: ReadonlySet<string>;
  authorIdentityIncomplete?: boolean;
}

const ASCII_IDENTITY_RE = /^[a-z0-9][a-z0-9._:@/-]{1,127}$/u;
const INVISIBLE_OR_NON_ASCII_RE = /[^\x20-\x7e]/u;
const CANONICAL_HUMAN_REF_RE = /^(?:https:\/\/(?:github\.com|gitlab\.com|bitbucket\.org)\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/(?:pull|merge_requests|pull-requests)\/\d+#(?:pullrequestreview-\d+|discussion_[A-Za-z0-9_-]+|comment-\d+)|(?:github|gitlab|bitbucket):[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+#\d+\/review\/[A-Za-z0-9_-]+)$/u;
const SELF_APPROVAL_PLACEHOLDERS = new Set([
  "self", "author", "agent", "coding-agent", "authoring-agent", "assistant",
  "ai", "llm", "bot", "auto", "automation", "none", "n/a", "tbd", "unknown", "fake", "test", "reviewer",
]);
const MAX_VERIFIED_REVIEWS_BYTES = 4 * 1024 * 1024;
const MAX_PROVIDER_SCAN_ENTRIES = 500;

/** Strict printable-ASCII canonicalization checked BEFORE trimming to block BOM/NBSP/zero-width spoofing. */
export function parseStrictIdentity(raw: unknown): { ok: true; normalized: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "identity must be a non-empty string" };
  if (INVISIBLE_OR_NON_ASCII_RE.test(raw)) {
    return { ok: false, error: "identity must contain printable ASCII characters only (no BOM, NBSP, invisible, or non-ASCII characters)" };
  }
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "identity must be non-empty" };
  const normalized = trimmed.toLowerCase();
  if (!ASCII_IDENTITY_RE.test(normalized)) {
    return { ok: false, error: "identity must be 2..128 ASCII identifier characters" };
  }
  const collapsed = normalized.replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
  if (SELF_APPROVAL_PLACEHOLDERS.has(normalized) || SELF_APPROVAL_PLACEHOLDERS.has(collapsed)) {
    return { ok: false, error: "identity cannot use a generic or self-approval placeholder" };
  }
  return { ok: true, normalized: collapsed };
}

export function validateCognitiveLoadAnswer(raw: unknown): string | null {
  if (typeof raw !== "string") return "attestation must include a cognitive_load_answer";
  if (INVISIBLE_OR_NON_ASCII_RE.test(raw)) {
    return "cognitive_load_answer must contain printable ASCII characters only";
  }
  const text = raw.trim();
  if (text.length < 30) return "cognitive_load_answer must be at least 30 printable ASCII characters";
  const words = text.toLowerCase().match(/[a-z]{3,}/gu) ?? [];
  if (new Set(words).size < 6) {
    return "cognitive_load_answer must contain at least 6 distinct words explaining why splitting would or would not reduce reader cognitive load";
  }
  return null;
}

export function validateHumanReviewReference(raw: unknown): string | null {
  if (typeof raw !== "string" || INVISIBLE_OR_NON_ASCII_RE.test(raw) || !CANONICAL_HUMAN_REF_RE.test(raw.trim())) {
    return "human-pr-reviewer attestation requires a canonical PR review reference (for example https://github.com/<org>/<repo>/pull/<n>#pullrequestreview-<id> or github:<org>/<repo>#<n>/review/<id>)";
  }
  return null;
}

/** Collect normalized Git config, env, and full commit-range author/committer identities to block self-approval. */
export function readTrustedAuthorIdentities(workspaceRoot: string, candidateRef?: string | null, baseRef?: string | null): { identities: Set<string>; incomplete: boolean } {
  const out = new Set<string>();
  let incomplete = false;
  const add = (value: string | undefined) => {
    if (!value) return;
    const trimmed = value.trim().toLowerCase();
    if (!trimmed || INVISIBLE_OR_NON_ASCII_RE.test(trimmed)) return;
    const collapsed = trimmed.replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
    if (collapsed) out.add(collapsed);
    const localPart = trimmed.split("@")[0]?.replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
    if (localPart && localPart.length >= 2) out.add(localPart);
  };
  for (const envKey of ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) {
    add(process.env[envKey]);
  }
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0" };
  try {
    for (const key of ["user.name", "user.email"]) {
      add(execFileSync("git", ["config", "--get", key], { cwd: workspaceRoot, stdio: ["ignore", "pipe", "ignore"], timeout: 3000, env }).toString("utf8"));
    }
  } catch { /* Git config may not be set in synthetic environments. */ }
  const effectiveCandidate = candidateRef ?? (baseRef ? "HEAD" : null);
  if (effectiveCandidate) {
    try {
      if (baseRef) {
        // Verify full history between baseRef and effectiveCandidate; shallow-truncated ranges fail closed.
        const shallowFlag = execFileSync("git", ["rev-parse", "--is-shallow-repository"], { cwd: workspaceRoot, stdio: ["ignore", "pipe", "ignore"], timeout: 3000, env }).toString("utf8").trim();
        const shallowOids = new Set<string>();
        if (shallowFlag === "true") {
          const shallowPath = resolve(workspaceRoot, execFileSync("git", ["rev-parse", "--git-path", "shallow"], { cwd: workspaceRoot, stdio: ["ignore", "pipe", "ignore"], timeout: 3000, env }).toString("utf8").trim());
          if (existsSync(shallowPath)) {
            for (const oid of readFileSync(shallowPath, "utf8").split(/\r?\n/u)) if (oid.trim()) shallowOids.add(oid.trim());
          }
          if (shallowOids.size === 0) incomplete = true;
          try {
            execFileSync("git", ["merge-base", baseRef, effectiveCandidate], { cwd: workspaceRoot, stdio: ["ignore", "pipe", "ignore"], timeout: 3000, env });
          } catch { incomplete = true; }
        }
        const output = execFileSync("git", ["log", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00", `${baseRef}..${effectiveCandidate}`], {
          cwd: workspaceRoot, stdio: ["ignore", "pipe", "ignore"], timeout: 10000, maxBuffer: 16 * 1024 * 1024, env,
        }).toString("utf8");
        if (output.length > 0) {
          const tokens = output.split("\0");
          const trailing = tokens.pop();
          // Non-empty output must terminate with a NUL delimiter (followed only by optional newline) so truncated records fail closed.
          if (trailing === undefined || !/^(?:\r?\n)?$/u.test(trailing) || tokens.length === 0 || tokens.length % 5 !== 0) {
            incomplete = true;
          } else {
            for (let i = 0; i < tokens.length; i += 5) {
              const oid = tokens[i]!.trim();
              if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(oid)) { incomplete = true; break; }
              if (shallowOids.has(oid)) incomplete = true;
              add(tokens[i + 1]); add(tokens[i + 2]); add(tokens[i + 3]); add(tokens[i + 4]);
            }
          }
        }
      } else {
        const output = execFileSync("git", ["show", "-s", "--format=%an%n%ae%n%cn%n%ce", effectiveCandidate], {
          cwd: workspaceRoot, stdio: ["ignore", "pipe", "ignore"], timeout: 10000, maxBuffer: 16 * 1024 * 1024, env,
        }).toString("utf8");
        for (const line of output.split(/\r?\n/u)) add(line);
      }
    } catch { incomplete = true; }
  }
  return { identities: out, incomplete };
}

function profilesEqual(a: StructuralProfile, b: unknown): boolean {
  if (!b || typeof b !== "object" || Array.isArray(b)) return false;
  const o = b as Record<string, unknown>;
  return o["size_band"] === a.size_band &&
    o["lines"] === a.lines &&
    o["functions"] === a.functions &&
    o["top_level_types"] === a.top_level_types &&
    o["effective_fan_out"] === a.effective_fan_out &&
    o["same_package_siblings"] === a.same_package_siblings &&
    o["complex_functions"] === a.complex_functions;
}

function extractAttestationPayloadsFromAnswer(answer: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  const tryPush = (candidate: unknown) => {
    if (!candidate || typeof candidate !== "object") return;
    if (Array.isArray(candidate)) { for (const item of candidate) tryPush(item); return; }
    const rec = candidate as Record<string, unknown>;
    if (Array.isArray(rec["attestations"])) for (const item of rec["attestations"]) tryPush(item);
    if (typeof rec["finding"] === "string" && typeof rec["path"] === "string") results.push(rec);
  };
  const trimmed = answer.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try { tryPush(JSON.parse(trimmed)); } catch { /* Fall through to fenced blocks. */ }
  }
  for (const match of answer.matchAll(/```(?:json|governance-cohesion-attestation)?\s*\n([\s\S]*?)```/gu)) {
    try { tryPush(JSON.parse(match[1]!)); } catch { /* Ignore non-JSON fences. */ }
  }
  return results;
}

function payloadMatchesBinding(payload: Record<string, unknown>, binding: AttestationEvidenceBinding): boolean {
  const verdict = String(payload["verdict"] ?? "").trim();
  const verdictOk = verdict === binding.disposition || (binding.disposition === "cohesion-accepted" && verdict === "approved");
  if (!verdictOk) return false;
  const acceptedPaths = new Set<string>([binding.path]);
  if (binding.previousPath) acceptedPaths.add(binding.previousPath);
  if (binding.attestation.attested_path) acceptedPaths.add(binding.attestation.attested_path);
  return typeof payload["path"] === "string" && acceptedPaths.has(payload["path"]) &&
    payload["finding"] === binding.finding &&
    payload["symbol"] === binding.symbol &&
    payload["rule_version"] === binding.attestation.rule_version &&
    profilesEqual(binding.attestation.structural_profile, payload["structural_profile"]);
}

function defaultProviderJobsRoot(workspaceRoot: string): string {
  return join(dirname(checkRunRoot()), "provider-jobs", digest(realpathSync(workspaceRoot)).slice(7));
}

function verifyExternalProviderReceipt(binding: AttestationEvidenceBinding, env: AttestationVerificationEnv): string | null {
  const att = binding.attestation, expectedDigest = att.provider_receipt_digest;
  if (!expectedDigest || !/^sha256:[0-9a-f]{64}$/u.test(expectedDigest)) {
    return "external-provider attestation requires a sha256 provider_receipt_digest";
  }
  const workspace = env.workspaceRoot ? realpathSync(env.workspaceRoot) : null;
  const jobsRoot = env.providerJobsRoot ?? (workspace ? defaultProviderJobsRoot(workspace) : null);
  if (!jobsRoot || !existsSync(jobsRoot)) {
    return `unverifiable external-provider attestation: no managed provider receipt matches ${expectedDigest}`;
  }
  let entries: ReturnType<typeof opendirSync>;
  try {
    if (lstatSync(jobsRoot).isSymbolicLink() || !lstatSync(jobsRoot).isDirectory()) return "managed provider job store cannot be a symlink";
    entries = opendirSync(jobsRoot);
  } catch { return `unverifiable external-provider attestation: provider job store unavailable for ${expectedDigest}`; }
  const reviewerNorm = parseStrictIdentity(att.reviewer_id);
  if (!reviewerNorm.ok) return reviewerNorm.error;
  let scanned = 0;
  try {
    for (let entry = entries.readSync(); entry && scanned < MAX_PROVIDER_SCAN_ENTRIES; entry = entries.readSync()) {
      scanned++;
      if (!/^[a-f0-9]{64}$/u.test(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
      const jobDir = join(realpathSync(jobsRoot), entry.name);
      try {
        const request = object(JSON.parse(narrativeFile(jobDir, "request.json")));
        const operation = object(request.operation);
        if (request.version !== 1 || !request.provider || !request.assignment || typeof request.id !== "string" || digest(request.id).slice(7) !== entry.name) continue;
        if (workspace && (typeof operation.cwd !== "string" || realpathSync(operation.cwd) !== workspace)) continue;
        const reqDigest = digest(request);
        const receipt = observeCommand(jobDir, reqDigest).receipt;
        if (!receipt || receipt.state !== "succeeded" || receipt.cleanup !== "confirmed" || receipt.providerResultDigest !== expectedDigest) continue;
        const resultPath = join(jobDir, "provider-result.json");
        if (lstatSync(resultPath).isSymbolicLink()) continue;
        const resultBytes = readFileSync(resultPath);
        if (`sha256:${createHash("sha256").update(resultBytes).digest("hex")}` !== expectedDigest) return "provider receipt digest mismatch against provider-result.json bytes";
        const resultJson = object(JSON.parse(resultBytes.toString("utf8")));
        if (resultJson.state !== "succeeded" || resultJson.requestDigest !== reqDigest) return "provider result state or inner requestDigest mismatch";
        const identity = object(resultJson.identity);
        if (typeof identity.model !== "string" || !identity.model.trim()) return "provider result is missing verified identity.model";
        const reqModel = object(request.provider).model;
        if (typeof reqModel !== "string" || !reqModel.trim()) return "provider request is missing required provider.model";
        const reportedExact = identity.model.trim().toLowerCase();
        const requestedExact = reqModel.trim().toLowerCase();
        const attExact = att.reviewer_id.trim().toLowerCase();
        if (!parseStrictIdentity(identity.model).ok || !parseStrictIdentity(reqModel).ok) return "provider receipt model failed strict identity validation";
        if (reportedExact !== attExact) return `provider receipt model '${identity.model}' does not match attestation reviewer_id '${att.reviewer_id}'`;
        if (reportedExact !== requestedExact) return `provider receipt model '${identity.model}' differs from requested model '${reqModel}'`;
        const completion = object(resultJson.completion);
        if (completion.outcome !== "completed" || typeof completion.answer !== "string") return "provider result did not reach completed outcome";
        if (!extractAttestationPayloadsFromAnswer(completion.answer).some(payload => payloadMatchesBinding(payload, binding))) {
          return "verified provider receipt does not bind this exact finding, path, symbol, rule_version, and structural_profile";
        }
        return null;
      } catch { continue; }
    }
  } finally { entries.closeSync(); }
  return `unverifiable external-provider attestation: no succeeded managed provider receipt matches ${expectedDigest}`;
}

function isOutsideWorkspace(filePath: string, workspaceRoot: string | undefined): boolean {
  if (!workspaceRoot) return true;
  const resolvedFile = realpathSync(filePath);
  const resolvedRoot = realpathSync(workspaceRoot);
  const rel = relative(resolvedRoot, resolvedFile);
  return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

function verifyHumanPrReviewEvidence(binding: AttestationEvidenceBinding, env: AttestationVerificationEnv): string | null {
  const att = binding.attestation;
  const refErr = validateHumanReviewReference(att.review_reference);
  if (refErr) return refErr;
  const storePath = env.verifiedHumanReviewsFile ?? process.env["GOVERNANCE_VERIFIED_HUMAN_REVIEWS_FILE"];
  if (!storePath || !existsSync(storePath)) {
    return "unverifiable human-pr-reviewer attestation: no trusted external PR review verification record found";
  }
  const resolvedStore = resolve(storePath);
  if (lstatSync(resolvedStore).isSymbolicLink() || !lstatSync(resolvedStore).isFile()) {
    return "trusted human review store must be a regular non-symlink file";
  }
  if (!isOutsideWorkspace(resolvedStore, env.workspaceRoot)) {
    return "trusted human review store must reside outside the candidate repository checkout";
  }
  const bytes = readFileSync(resolvedStore);
  if (bytes.byteLength > MAX_VERIFIED_REVIEWS_BYTES) return "trusted human review store exceeds size limit";
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString("utf8")); } catch { return "trusted human review store contains invalid JSON"; }
  const records = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>)["reviews"]) ? (parsed as Record<string, unknown>)["reviews"] as unknown[] : null);
  if (!records) return "trusted human review store must contain a reviews array";

  const attReviewer = parseStrictIdentity(att.reviewer_id), attAuthor = parseStrictIdentity(att.author_id);
  if (!attReviewer.ok || !attAuthor.ok) return "invalid attestation reviewer or author identity";

  for (const raw of records) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    if (String(rec["review_reference"] ?? "").trim() !== att.review_reference?.trim()) continue;
    const recReviewer = parseStrictIdentity(rec["reviewer_id"]), recAuthor = parseStrictIdentity(rec["author_id"]);
    if (!recReviewer.ok || !recAuthor.ok) continue;
    if (recReviewer.normalized === recAuthor.normalized) return "trusted PR review record shows self-approval";
    if (env.trustedAuthorIdentities?.has(recReviewer.normalized)) return "trusted PR reviewer matches commit author or committer identity";
    if (recReviewer.normalized !== attReviewer.normalized || recAuthor.normalized !== attAuthor.normalized) continue;
    if (!payloadMatchesBinding(rec, binding)) continue;
    return null;
  }
  return `unverifiable human-pr-reviewer attestation: trusted review store has no matching approval for ${att.review_reference}`;
}

/** Verify independent attestation format, identity independence, and trusted cryptographic/external evidence. */
export function verifyTrustedAttestation(binding: AttestationEvidenceBinding, env?: AttestationVerificationEnv): string | null {
  const att = binding.attestation;
  if (env?.authorIdentityIncomplete) return "cannot verify reviewer independence because commit author history was incomplete";
  const reviewer = parseStrictIdentity(att.reviewer_id);
  if (!reviewer.ok) return `invalid attestation reviewer_id: ${reviewer.error}`;
  const author = parseStrictIdentity(att.author_id);
  if (!author.ok) return `invalid attestation author_id: ${author.error}`;
  if (reviewer.normalized === author.normalized) return "authoring agent or author cannot self-attest a cohesion exception";
  if (env?.trustedAuthorIdentities?.has(reviewer.normalized)) return "attestation reviewer_id matches trusted commit author or committer identity";
  const answerErr = validateCognitiveLoadAnswer(att.cognitive_load_answer);
  if (answerErr) return answerErr;
  if (att.reviewer_kind === "external-provider") return verifyExternalProviderReceipt(binding, env ?? {});
  if (att.reviewer_kind === "human-pr-reviewer") return verifyHumanPrReviewEvidence(binding, env ?? {});
  return "attestation reviewer_kind must be external-provider or human-pr-reviewer";
}
