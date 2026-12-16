/** Public review entry. A draft without a contract fingerprint cannot be approved. */
import { impactRequirements, readAuthoredImpact, type SpecificationPublicApiImpact } from "./specification-authored-impact.ts";

export { SPECIFICATION_REVIEW_MAX_BYTES, type SpecificationPublicApiImpact } from "./specification-authored-impact.ts";

export function specificationPublicApiImpact(source: string): SpecificationPublicApiImpact {
  const impact = readAuthoredImpact(source);
  if (impact.kind === "pending" || impact.kind === "structured") throw new Error(impactRequirements);
  return impact;
}
