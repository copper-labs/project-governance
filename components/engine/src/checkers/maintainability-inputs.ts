import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import type { AnySchema } from "ajv";
import { ValidationSubject, readSubjectSource, type ChangeScope } from "../change-subject.ts";
import { type DispositionConfig } from "./quality-dispositions.ts";
import { readTrustedAuthorIdentities } from "./attestation-verification.ts";
import type { MaintainabilityOptions } from "./maintainability.ts";

function yamlMapping(bytes: Uint8Array): Record<string, unknown> {
  const value: unknown = parse(Buffer.from(bytes).toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a YAML mapping");
  return value as Record<string, unknown>;
}

function readGitBlob(root: string, ref: string, path: string): Uint8Array | null {
  try {
    return execFileSync("git", ["show", `${ref}:${path}`], {
      cwd: root, stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
      maxBuffer: 2 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" },
    });
  } catch { return null; }
}

function parsePriorRegistry(bytes: Uint8Array): { prior: DispositionConfig | null; historyError: string } {
  try {
    const raw = yamlMapping(bytes);
    const records = raw["dispositions"];
    if (!Array.isArray(records) || records.some(item => !item || typeof item !== "object" || Array.isArray(item))) {
      return { prior: null, historyError: "Previous disposition registry has an invalid record collection." };
    }
    return {
      prior: { version: typeof raw["version"] === "number" ? raw["version"] : 0, owner: typeof raw["owner"] === "string" ? raw["owner"] : "historical", dispositions: records },
      historyError: "",
    };
  } catch {
    return { prior: null, historyError: "Previous disposition registry cannot be read or parsed." };
  }
}

/** The validation graph owns configuration too; unrelated working-tree edits or renames cannot spoof history. */
export function maintainabilityInputs(subject: ValidationSubject, scope: ChangeScope, schema: AnySchema, today: string,
  policyPath = "config/policies/code-quality.yaml", dispositionsPath = "config/policies/code-quality-dispositions.yaml",
  defaults?: { policy: Record<string, unknown>; dispositions: Record<string, unknown> }): MaintainabilityOptions {
  const load = (path: string, fallback: Record<string, unknown>) => {
    if (!subject.source(path)) {
      const removed = scope.records.some(record => (record.path === path || record.previous_path === path) && (record.status === "deleted" || record.previous_path === path));
      return removed ? { invalid_document_shape: "deleted" } : fallback;
    }
    try { return yamlMapping(subject.read(path, 1024 * 1024)); }
    catch { return { invalid_document_shape: "unreadable-or-invalid-yaml" }; }
  };
  const policy = load(policyPath, defaults?.policy ?? {});
  const dispositions = load(dispositionsPath, defaults?.dispositions ?? { version: 2, owner: "runtime", dispositions: [] });
  const baseRef = scope.base_ref ?? "HEAD";

  // Only accept historical bytes that genuinely belonged to policyPath/dispositionsPath (never unrelated renamed-in files).
  let priorPolicy: Record<string, unknown> | null = null;
  const policyRecord = scope.records.find(record => record.path === policyPath || record.previous_path === policyPath);
  if (policyRecord) {
    if (policyRecord.before && (policyRecord.status !== "renamed" || policyRecord.previous_path === policyPath)) {
      try { priorPolicy = yamlMapping(readSubjectSource(subject.root, policyRecord.before, 1024 * 1024)); } catch { priorPolicy = null; }
    }
  } else {
    const headPolicy = readGitBlob(subject.root, baseRef, policyPath);
    if (headPolicy) try { priorPolicy = yamlMapping(headPolicy); } catch { priorPolicy = null; }
  }

  let prior: DispositionConfig | null = null, historyError = "";
  const record = scope.records.find(item => item.path === dispositionsPath || item.previous_path === dispositionsPath);
  if (record) {
    if (record.before && (record.status !== "renamed" || record.previous_path === dispositionsPath)) {
      ({ prior, historyError } = parsePriorRegistry(readSubjectSource(subject.root, record.before, 1024 * 1024)));
    }
  } else {
    const headReg = readGitBlob(subject.root, baseRef, dispositionsPath);
    if (headReg) ({ prior, historyError } = parsePriorRegistry(headReg));
  }

  const trustedAuthors = readTrustedAuthorIdentities(subject.root, scope.candidate_ref, scope.base_ref);
  return {
    policy, dispositions, dispositionSchema: schema, prior, priorPolicy, historyError, today, policyPath, dispositionsPath,
    verificationEnv: {
      workspaceRoot: subject.root,
      trustedAuthorIdentities: trustedAuthors.identities,
      authorIdentityIncomplete: trustedAuthors.incomplete,
    },
  };
}
