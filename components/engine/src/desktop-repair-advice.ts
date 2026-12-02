/** The canonical check ledger supplies route advice without issuing a model call. */
import { repairEvidence, type RepairReceipt } from "../../harness/src/controller/routing.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { digest } from "./core.ts";
import type { QualifiedCheck } from "./cowork-checks.ts";

type Defect = QualifiedCheck & { proof: QualifiedCheck["proof"] & { findings: string[] } };

export type DesktopRepairAdvice = {
  item: string; stage: string; planDigest: string; revision: number; criterion: string;
  recommendation: ReturnType<typeof repairEvidence> | "history-incomplete";
  evidence: string[]; complete: boolean;
};


function compareDesktopRepairChecks(store: Store, taskId: string, source: string, observed: Defect,
    assignments: readonly { id: string; candidate: string }[]) {
  const revision = observed.proof.task_revision;
  if (!revision || !observed.comparisonDigest || !observed.proof.subject_digest || observed.proof.kind !== "native-check") return [];
  const before = store.latestEvents(taskId, ["check-defect", "check-qualified"], 65, {
    "$.verification.item": observed.verification.item, "$.verification.planDigest": observed.verification.planDigest,
    "$.proof.stage": observed.proof.stage, "$.proof.task_revision": revision,
    "$.proof.declaration_digest": observed.proof.declaration_digest, "$.comparisonDigest": observed.comparisonDigest,
  });
  const comparable = before.filter(entry => entry.eventId !== source).slice(0, 64);
  const outputs: DesktopRepairAdvice[] = [];
  for (const [itemId, path] of new Map(assignments.map(entry => [entry.id, entry.candidate]))) {
    const candidate = observed.candidate.find(row => row.path === path)?.expected;
    if (!candidate) continue;
    const unaffected = digest(observed.candidate.filter(row => row.path !== path));
    for (const criterionId of new Set(observed.proof.findings)) {
      const identity = { itemId, criterionId, criterionRevision: revision,
        checkRevision: observed.proof.declaration_digest, environment: observed.comparisonDigest, independentlyObserved: true };
      const history: RepairReceipt[] = [];
      const evidence = [];
      let complete = before.length < 65;
      const seen = new Set([observed.proof.run_id]);
      for (const original of comparable) {
        const prior = original.detail as Defect;
        if (prior.proof?.kind !== "native-check" || !prior.proof.run_id || !prior.proof.subject_digest ||
            !Array.isArray(prior.candidate) || prior.candidate.some(row => !row || typeof row.path !== "string" || typeof row.expected !== "string") ||
            (original.kind === "check-defect" && !Array.isArray(prior.proof.findings))) { complete = false; continue; }
        const previousCandidate = prior.candidate.find(row => row.path === path)?.expected;
        if (!previousCandidate || seen.has(prior.proof.run_id) ||
            digest(prior.candidate.filter(row => row.path !== path)) !== unaffected ||
            (original.kind === "check-defect" && !prior.proof.findings?.includes(criterionId))) continue;
        seen.add(prior.proof.run_id);
        history.push({ ...identity, candidate: previousCandidate, outcome: original.kind === "check-defect" ? "defect" : "pass" });
        evidence.push(original.eventId);
      }
      const recommendation = complete ? repairEvidence({ ...identity, candidate, outcome: "defect" }, history) : "history-incomplete";
      const decision: DesktopRepairAdvice = { item: itemId, stage: observed.proof.stage, planDigest: observed.verification.planDigest,
        revision: Number(revision), criterion: criterionId, recommendation,
        evidence: [source, ...evidence], complete };
      outputs.push(decision);
    }
  }
  return outputs;
}

export function recordDesktopRepairAdvice(store: Store, taskId: string, source: string, observed: Defect,
    assignments: readonly { id: string; candidate: string }[]) {
  const comparisons = compareDesktopRepairChecks(store, taskId, source, observed, assignments);
  for (const advice of comparisons)
    store.appendEvent(taskId, "check-repair-advice", advice, repairAdviceId(source, advice.item, advice.criterion));
  return comparisons;
}

const repairAdviceId = (source: string, itemId: string, criterionId: string) =>
  digest({ kind: "check-repair-advice", source, itemId, criterionId });

/** Bind a successor to a repeated, still-current defect and the exact earlier independent observations. */
export function currentDesktopRepairAdvice(store: Store, taskId: string, input: {
    item: string; stage: string; planDigest: string; revision: number; source: string; file: string;
    candidate: QualifiedCheck["candidate"]; verificationItems: string[];
}, minimum: "first-defect" | "repeated-defect" = "repeated-defect") {
  const source = store.readEvent(input.source), error = "desktop-repair-handoff-evidence-changed";
  const defect = source?.detail as Defect | undefined;
  if (source?.taskId !== taskId || source.kind !== "check-defect" || !defect?.proof.findings?.length ||
      defect.proof.stage !== input.stage || defect.proof.task_revision !== String(input.revision) ||
      defect.verification.planDigest !== input.planDigest || !input.verificationItems.includes(defect.verification.item) ||
      digest(defect.candidate) !== digest(input.candidate)) throw new Error(error);
  const comparisons = compareDesktopRepairChecks(store, taskId, source.eventId, defect, [{ id: input.item, candidate: input.file }]);
  if (comparisons.some(advice => advice.recommendation === "diagnose-check")) throw new Error("desktop-repair-handoff-contradictory");
  const eligible = comparisons.flatMap(advice => {
    const id = repairAdviceId(source.eventId, advice.item, advice.criterion);
    const event = store.readEvent(id), previous = event?.detail as DesktopRepairAdvice | undefined;
    return (advice.recommendation === "repeated-defect" || advice.recommendation === minimum) && advice.complete &&
      event?.taskId === taskId && event.kind === "check-repair-advice" && previous?.recommendation === advice.recommendation &&
      digest(previous) === digest(advice) ? [{ id, advice, verificationItem: defect.verification.item }] : [];
  });
  if (!eligible.length) throw new Error("desktop-repair-handoff-needs-comparable-failures");
  return eligible;
}
