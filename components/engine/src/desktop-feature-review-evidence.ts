/** Approved feature review is separate from the mechanical stage it closes. */
import type { Store } from "../../harness/src/store/store.ts";
import { digest, object, text } from "./core.ts";
import type { StagedCandidate } from "./desktop-staged-candidate.ts";

export const featureReviewIntent = "feature-review-intent";
export const featureReviewObserved = "feature-review-observed";
export const featureReviewUnavailable = "feature-review-unavailable";
export const featureReviewId = (kind: string, operation: string) => digest({ kind, operation });

export type FeatureReviewSubject = StagedCandidate & { project: string; plan: string; runtime: string; revision: string; files: string };
export type FeatureReviewVerdict = {
  verdict: "passed" | "findings" | "inconclusive";
  findings: { path: string; message: string }[];
  covered: string[];
};

export function parseFeatureReviewVerdict(answer: string, paths: ReadonlySet<string>, requirements: ReadonlySet<string>): FeatureReviewVerdict {
  const raw = object(JSON.parse(answer), "feature review");
  if (Object.keys(raw).length !== 3 || typeof raw.verdict !== "string" || !["passed", "findings", "inconclusive"].includes(raw.verdict) ||
      !Array.isArray(raw.findings) || raw.findings.length > 12 ||
      !Array.isArray(raw.covered) || raw.covered.length > requirements.size ||
      raw.covered.some(value => typeof value !== "string" || !requirements.has(value)) || new Set(raw.covered).size !== raw.covered.length ||
      (raw.verdict === "passed" && raw.covered.length !== requirements.size) ||
      (raw.verdict === "findings" ? !raw.findings.length : raw.findings.length !== 0))
    throw new Error("desktop-feature-review-verdict-invalid");
  const findings = raw.findings.map(value => {
    const row = object(value, "feature finding"), path = text(row.path, "feature finding path", 1024);
    if (Object.keys(row).length !== 2 || !paths.has(path)) throw new Error("desktop-feature-review-verdict-invalid");
    return { path, message: text(row.message, "feature finding", 1200) };
  });
  return { verdict: raw.verdict as FeatureReviewVerdict["verdict"], findings, covered: raw.covered };
}

export interface FeatureReviewIntent extends FeatureReviewSubject {
  operation: string; packet: string; native: string; route: string;
}

export interface FeatureReviewObservation extends FeatureReviewVerdict, FeatureReviewSubject {
  intent: string; packet: string; receipt: string; cleanup: string;
  model: string; conversation: string;
}

const featureReviewIdentity = (subject: FeatureReviewSubject) => ({
  "$.project": subject.project, "$.plan": subject.plan, "$.runtime": subject.runtime, "$.revision": subject.revision,
  "$.head": subject.head, "$.tree": subject.tree, "$.files": subject.files,
});

export function latestFeatureReviewIntent(store: Store, taskId: string, subject: FeatureReviewSubject) {
  return store.latestEvents(taskId, [featureReviewIntent], 1, featureReviewIdentity(subject))[0];
}

/** Use only the latest admitted attempt for this exact candidate, including an unsettled attempt. */
export function acceptedFeatureReview(store: Store, taskId: string, subject: FeatureReviewSubject) {
  const matching = featureReviewIdentity(subject);
  if (store.latestEvents(taskId, [featureReviewObserved], 1, { ...matching, "$.verdict": "findings" }).length)
    throw new Error("desktop-feature-review-findings");
  const entry = latestFeatureReviewIntent(store, taskId, subject);
  const intent = entry?.detail as FeatureReviewIntent | undefined;
  if (!intent || entry?.eventId !== featureReviewId(featureReviewIntent, intent.operation))
    throw new Error("desktop-feature-review-required");
  const accepted = store.readEvent(featureReviewId(featureReviewObserved, intent.operation));
  const proof = accepted?.detail as FeatureReviewObservation | undefined;
  if (accepted?.taskId !== taskId || accepted.kind !== featureReviewObserved || proof?.intent !== entry.eventId ||
      proof.packet !== intent.packet || proof.verdict !== "passed")
    throw new Error(proof?.verdict === "findings" ? "desktop-feature-review-findings" : "desktop-feature-review-required");
  return accepted.eventId;
}
