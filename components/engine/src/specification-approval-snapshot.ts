import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { worktreeBytes } from "./change-subject.ts";
import { parseSpecificationDeclaration, safeSpecificationPath } from "./specification-contract.ts";
import { specificationPublicApiImpact, SPECIFICATION_REVIEW_MAX_BYTES } from "./specification-api-impact.ts";

/** Capture a regular workspace spec without following an alias or accepting caller-provided review bytes. */
export function specificationApprovalSnapshot(workspace: string, path: string) {
  const safePath = safeSpecificationPath(path);
  const file = worktreeBytes(realpathSync(workspace), safePath, SPECIFICATION_REVIEW_MAX_BYTES);
  if (file.type !== "regular") throw new Error("Ordinary specification required");
  const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file.bytes);
  if (!parseSpecificationDeclaration(source)) throw new Error("Structured specification required");
  return {
    specification: safePath, source,
    reviewDigest: `sha256:${createHash("sha256").update(file.bytes).digest("hex")}`,
    impact: specificationPublicApiImpact(source),
  };
}
