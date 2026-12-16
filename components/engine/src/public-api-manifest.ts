/** Canonical public API declaration shape, manifest diffing, and self-protected policy symbol synthesis. */
import { createHash } from "node:crypto";
import { isAbsolute, posix } from "node:path";
import { canonical, object } from "./core.ts";
import { safeSubjectPath } from "./change-subject.ts";

export const PUBLIC_API_POLICY_PATH = "config/policies/public-api-review.yaml";
export const PUBLIC_API_POLICY_SYMBOL_ID = "policy:public-api-review";
export const PUBLIC_API_KINDS = [
  "type", "class", "interface", "function", "method", "property",
  "enum", "constant", "export", "command", "wire", "policy",
] as const;

export type PublicApiKind = typeof PUBLIC_API_KINDS[number];

export interface PublicApiDeclaration {
  surface: string;
  platform?: string;
  kind: PublicApiKind;
  signature: string;
  deprecated: boolean;
}

export interface PublicApiManifestSymbol extends PublicApiDeclaration {
  id: string;
}

export interface PublicApiManifest {
  schemaVersion: 1;
  symbols: PublicApiManifestSymbol[];
}

export type PublicApiChangeKind = "added" | "changed" | "removed";

export interface PublicApiDiffEntry {
  change: PublicApiChangeKind;
  id: string;
  before?: PublicApiDeclaration;
  after?: PublicApiDeclaration;
}

export interface PublicApiPolicy {
  version: 1;
  manifest: string;
  source_globs: string[];
  spec_roots: string[];
  extractor_paths: string[];
  extractor: string[];
  timeout_seconds: number;
}

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const KIND_SET = new Set<string>(PUBLIC_API_KINDS);
const DECLARATION_KEYS = new Set(["surface", "platform", "kind", "signature", "deprecated"]);
const SYMBOL_KEYS = new Set(["id", ...DECLARATION_KEYS]);
const POLICY_KEYS = new Set(["version", "manifest", "source_globs", "spec_roots", "extractor_paths", "extractor", "timeout_seconds"]);
const SHELL_EXECUTABLES = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "cmd", "cmd.exe", "powershell", "pwsh", "env"]);

function sha256Hex(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function cleanString(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  if (CONTROL_CHARS.test(value)) throw new Error(`${label} contains unsupported control characters`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) throw new Error(`${label} must be a non-empty string within ${maxLength} characters`);
  return trimmed;
}

export function validateSymbolId(value: unknown, label = "symbol id"): string {
  const id = cleanString(value, label, 256);
  if (/\s/u.test(id)) throw new Error(`${label} must not contain whitespace`);
  if (/[*?]/u.test(id)) throw new Error(`${label} must be an exact symbol ID without wildcards`);
  return id;
}

/** Deterministic engine-side whitespace normalization on top of extractor language formatting. */
export function normalizeSignature(value: unknown, label = "signature"): string {
  const raw = cleanString(value, label, 4096);
  const normalized = raw.replace(/\s+/gu, " ").trim();
  if (!normalized) throw new Error(`${label} must not be empty`);
  return normalized;
}

export function parsePublicApiDeclaration(raw: unknown, label = "PublicApiDeclaration"): PublicApiDeclaration {
  const item = object(raw, label);
  for (const key of Object.keys(item)) {
    if (!DECLARATION_KEYS.has(key)) throw new Error(`${label} contains unsupported field: ${key}`);
  }
  const surface = cleanString(item["surface"], `${label}.surface`, 128);
  const platform = item["platform"] === undefined ? undefined : cleanString(item["platform"], `${label}.platform`, 64);
  const kindRaw = cleanString(item["kind"], `${label}.kind`, 32);
  if (!KIND_SET.has(kindRaw)) throw new Error(`${label}.kind must be one of: ${PUBLIC_API_KINDS.join(", ")}`);
  const signature = normalizeSignature(item["signature"], `${label}.signature`);
  const deprecatedRaw = item["deprecated"];
  if (deprecatedRaw !== undefined && typeof deprecatedRaw !== "boolean") {
    throw new Error(`${label}.deprecated must be a boolean`);
  }
  return {
    surface,
    ...(platform !== undefined ? { platform } : {}),
    kind: kindRaw as PublicApiKind,
    signature,
    deprecated: deprecatedRaw ?? false,
  };
}

export function declarationKey(decl: PublicApiDeclaration | null | undefined): string {
  return decl ? canonical(decl) : "null";
}

export function declarationsEqual(a: PublicApiDeclaration | undefined, b: PublicApiDeclaration | undefined): boolean {
  return declarationKey(a ?? null) === declarationKey(b ?? null);
}

export function parsePublicApiManifest(raw: unknown, label = "public-api-manifest-v1"): PublicApiManifest {
  const doc = object(raw, label);
  for (const key of Object.keys(doc)) {
    if (key !== "schemaVersion" && key !== "symbols") throw new Error(`${label} contains unsupported field: ${key}`);
  }
  if (doc["schemaVersion"] !== 1) throw new Error(`${label} requires schemaVersion 1`);
  if (!Array.isArray(doc["symbols"])) throw new Error(`${label}.symbols must be an array`);
  const seen = new Set<string>();
  const symbols: PublicApiManifestSymbol[] = [];
  for (let i = 0; i < doc["symbols"].length; i++) {
    const entry = object(doc["symbols"][i], `${label}.symbols[${i}]`);
    for (const key of Object.keys(entry)) {
      if (!SYMBOL_KEYS.has(key)) throw new Error(`${label}.symbols[${i}] contains unsupported field: ${key}`);
    }
    const id = validateSymbolId(entry["id"], `${label}.symbols[${i}].id`);
    if (id === PUBLIC_API_POLICY_SYMBOL_ID) {
      throw new Error(`${label} cannot declare reserved policy symbol id: ${PUBLIC_API_POLICY_SYMBOL_ID}`);
    }
    if (seen.has(id)) throw new Error(`${label} contains duplicate symbol id: ${id}`);
    seen.add(id);
    const { id: _ignored, ...declRaw } = entry;
    const decl = parsePublicApiDeclaration(declRaw, `${label}.symbols[${i}]`);
    if (decl.kind === "policy") {
      throw new Error(`${label}.symbols[${i}] cannot use reserved kind: policy`);
    }
    symbols.push({ id, ...decl });
  }
  symbols.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { schemaVersion: 1, symbols };
}

export function stripId(symbol: PublicApiManifestSymbol): PublicApiDeclaration {
  const { id: _id, ...decl } = symbol;
  return decl;
}

export function diffPublicApiManifests(base: PublicApiManifest, current: PublicApiManifest): PublicApiDiffEntry[] {
  const baseMap = new Map<string, PublicApiDeclaration>();
  const currentMap = new Map<string, PublicApiDeclaration>();
  for (const symbol of base.symbols) baseMap.set(symbol.id, stripId(symbol));
  for (const symbol of current.symbols) currentMap.set(symbol.id, stripId(symbol));
  const ids = [...new Set([...baseMap.keys(), ...currentMap.keys()])].sort();
  const entries: PublicApiDiffEntry[] = [];
  for (const id of ids) {
    const before = baseMap.get(id);
    const after = currentMap.get(id);
    if (before && !after) entries.push({ change: "removed", id, before });
    else if (!before && after) entries.push({ change: "added", id, after });
    else if (before && after && !declarationsEqual(before, after)) entries.push({ change: "changed", id, before, after });
  }
  return entries;
}

function stringArray(value: unknown, label: string, minLength: number, maxItemLength: number): string[] {
  if (!Array.isArray(value) || value.length < minLength) throw new Error(`${label} must be an array with at least ${minLength} item(s)`);
  return value.map((item, idx) => cleanString(item, `${label}[${idx}]`, maxItemLength));
}

const DISALLOWED_EXTRACTOR_FLAGS = new Set([
  "-e", "--eval", "-p", "--print", "-c", "-r", "--require", "--import", "--loader", "--experimental-loader",
]);

function normalizePolicyExtractorArg(token: string, label: string): string {
  if (isAbsolute(token)) throw new Error(`${label} cannot pass absolute filesystem paths`);
  if (token.includes("\\") || token.split("/").includes("..")) {
    throw new Error(`${label} cannot contain parent-directory traversal segments`);
  }
  const normalized = posix.normalize(token);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) {
    throw new Error(`${label} cannot escape repository root`);
  }
  return safeSubjectPath(normalized);
}

function isPathLikeExtractorToken(token: string): boolean {
  return isAbsolute(token) || token.includes("/") || token.includes("\\") || token.startsWith(".") || /\.[A-Za-z0-9]+$/u.test(token);
}

export function parsePublicApiPolicy(raw: unknown, label = PUBLIC_API_POLICY_PATH): PublicApiPolicy {
  const doc = object(raw, label);
  for (const key of Object.keys(doc)) {
    if (!POLICY_KEYS.has(key)) throw new Error(`${label} contains unsupported field: ${key}`);
  }
  if (doc["version"] !== 1) throw new Error(`${label} requires version 1`);
  const manifest = safeSubjectPath(cleanString(doc["manifest"], `${label}.manifest`, 512));
  const sourceGlobs = [...new Set(stringArray(doc["source_globs"], `${label}.source_globs`, 1, 512))].sort();
  const specRootsRaw = doc["spec_roots"] === undefined ? ["docs/specs"] : stringArray(doc["spec_roots"], `${label}.spec_roots`, 1, 512);
  const specRoots = [...new Set(specRootsRaw.map(item => safeSubjectPath(item.replace(/\/+$/u, ""))))].sort();
  const extractorPaths = [...new Set(stringArray(doc["extractor_paths"], `${label}.extractor_paths`, 1, 512).map(safeSubjectPath))].sort();
  const extractorPathSet = new Set(extractorPaths);
  const extractor = stringArray(doc["extractor"], `${label}.extractor`, 1, 512);
  const exe = extractor[0]!;
  const baseExe = exe.split("/").at(-1)?.toLowerCase() ?? "";
  if (!baseExe || SHELL_EXECUTABLES.has(baseExe)) {
    throw new Error(`${label}.extractor must invoke a direct executable, not a shell or env wrapper`);
  }
  let coveredCount = 0;
  if (!isAbsolute(exe) && (exe.includes("/") || exe.includes("\\") || exe.startsWith("."))) {
    const relExe = normalizePolicyExtractorArg(exe, `${label}.extractor[0]`);
    if (!extractorPathSet.has(relExe)) {
      throw new Error(`${label}.extractor[0] (${exe}) must be listed in extractor_paths`);
    }
    coveredCount++;
  }
  for (let i = 1; i < extractor.length; i++) {
    const arg = extractor[i]!;
    const eqIndex = arg.indexOf("=");
    const flagName = eqIndex >= 0 ? arg.slice(0, eqIndex) : arg;
    if (DISALLOWED_EXTRACTOR_FLAGS.has(flagName)) {
      throw new Error(`${label}.extractor cannot use dynamic code/loader flag: ${flagName}`);
    }
    if (arg.startsWith("-")) {
      if (eqIndex >= 0) {
        const optValue = arg.slice(eqIndex + 1);
        if (isPathLikeExtractorToken(optValue)) {
          const relOpt = normalizePolicyExtractorArg(optValue, `${label}.extractor[${i}]`);
          if (!extractorPathSet.has(relOpt)) {
            throw new Error(`${label}.extractor[${i}] (${optValue}) must be listed in extractor_paths`);
          }
          coveredCount++;
        }
      } else if (arg.includes("/") || arg.includes("\\") || arg.includes("..")) {
        throw new Error(`${label}.extractor[${i}] (${arg}) cannot embed unverified paths inside flag arguments`);
      }
      continue;
    }
    if (isPathLikeExtractorToken(arg)) {
      const relArg = normalizePolicyExtractorArg(arg, `${label}.extractor[${i}]`);
      if (!extractorPathSet.has(relArg)) {
        throw new Error(`${label}.extractor[${i}] (${arg}) must be listed in extractor_paths`);
      }
      coveredCount++;
    }
  }
  if (coveredCount === 0) {
    throw new Error(`${label}.extractor must reference at least one repository script covered by extractor_paths`);
  }
  const timeoutRaw = doc["timeout_seconds"] ?? 60;
  if (typeof timeoutRaw !== "number" || !Number.isSafeInteger(timeoutRaw) || timeoutRaw < 1 || timeoutRaw > 300) {
    throw new Error(`${label}.timeout_seconds must be an integer between 1 and 300`);
  }
  return {
    version: 1,
    manifest,
    source_globs: sourceGlobs,
    spec_roots: specRoots,
    extractor_paths: extractorPaths,
    extractor,
    timeout_seconds: timeoutRaw,
  };
}

/** Synthesize the reserved policy:public-api-review symbol with a compact digest covering policy + extractor scripts. */
export function synthesizePolicySymbol(policy: PublicApiPolicy, readBytes: (path: string) => Buffer): PublicApiManifestSymbol {
  const extractorDigests: Record<string, string> = Object.create(null);
  for (const path of policy.extractor_paths) {
    extractorDigests[path] = `sha256:${sha256Hex(readBytes(path))}`;
  }
  const combinedDigest = `sha256:${sha256Hex(canonical({ policy, extractor_digests: extractorDigests }))}`;
  return {
    id: PUBLIC_API_POLICY_SYMBOL_ID,
    surface: "governance",
    platform: "all",
    kind: "policy",
    signature: `${combinedDigest} (manifest=${policy.manifest}, globs=${policy.source_globs.length}, extractors=${policy.extractor_paths.length})`,
    deprecated: false,
  };
}
