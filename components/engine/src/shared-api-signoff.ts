/** Fresh API decision readback through a protected authority selected by the trusted host. */
import { randomUUID } from "node:crypto";
import { apiSignoffSubject, signoffDigest, signoffFields, signoffId } from "./api-signoff.ts";
import { digest, object } from "./core.ts";

export interface SharedApiSignoffQuery {
  readonly version: 1;
  readonly readId: string;
  readonly projectId: string;
  readonly contractId: string;
}

/** The authority returns its current committed decision or explicitly reports its absence. */
export type SharedApiSignoffSnapshot = SharedApiSignoffQuery & (
  { state: "missing" } |
  { state: "approved" | "revoked"; decisionId: string; revision: number; subjectDigest: string }
);

export interface SharedApiSignoffReader {
  /** Authenticate the configured authority and obtain a fresh, consistent read for this query. */
  readCurrent(query: SharedApiSignoffQuery): Promise<unknown>;
}

type CurrentDecision = {
  projectId: string;
  contractId: string;
  decisionId: string;
  revision: number;
  subjectDigest: string;
  checkedAt: string;
};

export type SharedApiSignoffResult =
  { status: "approved"; decision: CurrentDecision } |
  { status: "pending"; reason: "missing" | "revoked" | "subject-mismatch" | "unavailable" };

/** Use the same normalized subject digest as the existing local API approval. */
export function apiSignoffSubjectDigest(value: unknown): string {
  return digest(apiSignoffSubject(value));
}

const queryFields = ["version", "readId", "projectId", "contractId", "state"];

function readSnapshot(value: unknown, query: SharedApiSignoffQuery): SharedApiSignoffSnapshot {
  const { state } = object(value, "shared API decision");
  const fields = state === "missing" ? queryFields : [...queryFields, "decisionId", "revision", "subjectDigest"];
  const row = signoffFields(value, fields, "shared API decision");
  if (row.version !== query.version || row.readId !== query.readId ||
      row.projectId !== query.projectId || row.contractId !== query.contractId) {
    throw new Error("Shared API decision read binding differs");
  }
  if (state === "missing") return { ...query, state };
  if ((state !== "approved" && state !== "revoked") ||
      typeof row.revision !== "number" || !Number.isSafeInteger(row.revision) || row.revision < 1) {
    throw new Error("Invalid shared API decision state or revision");
  }
  return { ...query, state, revision: row.revision, decisionId: signoffId(row.decisionId),
    subjectDigest: signoffDigest(row.subjectDigest) };
}

/** Verify once for the current gate. Later release admission must call again. */
export async function verifySharedApiSignoff(
  project: string, expectedSubject: unknown, authority: SharedApiSignoffReader,
): Promise<SharedApiSignoffResult> {
  const subject = apiSignoffSubject(expectedSubject);
  const query = Object.freeze({
    version: 1 as const, readId: randomUUID(), projectId: signoffId(project), contractId: subject.contractId,
  });
  let current: SharedApiSignoffSnapshot;
  try {
    current = readSnapshot(await authority.readCurrent(query), query);
  } catch {
    return { status: "pending", reason: "unavailable" };
  }
  if (current.state === "missing") return { status: "pending", reason: "missing" };
  if (current.state === "revoked") return { status: "pending", reason: "revoked" };
  if (current.subjectDigest !== digest(subject)) return { status: "pending", reason: "subject-mismatch" };
  return { status: "approved", decision: {
    projectId: query.projectId, contractId: query.contractId, decisionId: current.decisionId,
    revision: current.revision, subjectDigest: current.subjectDigest, checkedAt: new Date().toISOString(),
  } };
}
