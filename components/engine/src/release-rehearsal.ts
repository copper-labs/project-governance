/** Rehearsal uses the same candidate-bound publication observations and a local recording destination. */
import { closeSync, fchmodSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync, renameSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Store } from "../../harness/src/store/store.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { digest, durableJson, object } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { publicationArtifacts, publicationDisposition, resultPublication, type PublicationObservation, type PublicationRequest, type ResultPublisher } from "./integration-candidate.ts";
import { readReleaseArtifact, type ReleaseArtifactFile } from "./release-artifact-file.ts";

const sha = /^sha256:[a-f0-9]{64}$/u;
type Authority = { taskId: string; revision: number; operation: string; destination: string; requestDigest: string; stage: string; review: string };
type Approved = Authority & { id: string };
export const releaseRehearsalIntentKey = (requestDigest: string, destination: string) =>
  digest({ kind: "release-rehearsal-intent", requestDigest, destination });
export const releaseRehearsalResultKey = (requestDigest: string, destination: string) =>
  digest({ kind: "release-rehearsal-result", requestDigest, destination });

/** Read authoritative lifecycle state without asking the destination to act. */
export function readReleaseRehearsal(store: Store, taskId: string, requestDigest: string, destination: string) {
  const intent = store.readEvent(releaseRehearsalIntentKey(requestDigest, destination));
  if (!intent) return { state: "approved" as const, receipt: null };
  if (intent.kind !== "release-rehearsal-intent" || intent.taskId !== taskId)
    throw new Error("release-rehearsal-intent-conflict");
  const result = store.readEvent(releaseRehearsalResultKey(requestDigest, destination));
  if (!result) return { state: "unknown" as const, receipt: null };
  const observation = result.detail as PublicationObservation;
  if (result.kind !== "release-rehearsal-result" || result.taskId !== taskId || observation.requestDigest !== requestDigest ||
      !["published", "rejected"].includes(observation.state))
    throw new Error("release-rehearsal-result-conflict");
  return { state: observation.state, receipt: observation.readbackIdentity };
}


export function hasReleaseRehearsalIntent(store: Store, requestDigest: string, destination: string) {
  const existing = store.readEvent(releaseRehearsalIntentKey(requestDigest, destination));
  if (existing && existing.kind !== "release-rehearsal-intent") throw new Error("release-rehearsal-intent-conflict");
  return existing !== null;
}

export function approveReleaseRehearsal(store: Store, input: Authority, confirm: (request: Readonly<Authority>) => boolean): Approved {
  if (!input.taskId || !/^[a-f0-9-]{36}$/u.test(input.operation) || !Number.isSafeInteger(input.revision) || input.revision < 1 ||
      !/^local:[A-Za-z0-9.-]{1,100}$/u.test(input.destination) || ![input.requestDigest, input.stage, input.review].every(id => sha.test(id)))
    throw new Error("release-rehearsal-approval-invalid");
  const id = digest({ kind: "release-rehearsal-approved", operation: input.operation });
  return store.atomic(() => {
    const prior = store.readEvent(id);
    const decision = { ...input, id };
    if (prior) {
      if (prior.kind !== "release-rehearsal-approved" || prior.taskId !== input.taskId || digest(prior.detail) !== digest(decision))
        throw new Error("release-rehearsal-approval-conflict");
      return decision;
    }
    const task = store.readTask(input.taskId);
    if (!task || task.status !== "open" || task.version !== input.revision || !confirm(Object.freeze({ ...input })))
      throw new Error("release-rehearsal-proof-required");
    store.appendEvent(input.taskId, "release-rehearsal-approved", decision, id);
    return decision;
  });
}

/** A lost acknowledgement leaves an observation to reconcile. Only the fresh committed claimant can send. */
export async function driveReleaseRehearsal(store: Store, input: { grant: string; request: Readonly<PublicationRequest> },
    destination: ResultPublisher & { id: string }, confirmCurrent: (grant: Readonly<Approved>) => boolean, observeOnly = false) {
  const grant = store.readEvent(input.grant), requestDigest = digest(input.request), destinationId = destination.id;
  const approval = grant?.detail as Approved | undefined;
  if (grant?.kind !== "release-rehearsal-approved" || !approval || approval.id !== input.grant ||
      approval.destination !== destinationId || approval.requestDigest !== requestDigest || approval.taskId !== grant.taskId)
    throw new Error("release-rehearsal-grant-changed");
  const request = resultPublication(input.request, input.request.candidate, snapshot => digest(snapshot) === approval.requestDigest);
  const effect = { requestDigest, destination: destinationId };
  const key = releaseRehearsalIntentKey(requestDigest, destinationId);
  const outcome = releaseRehearsalResultKey(requestDigest, destinationId);
  const admission = store.atomic(() => {
    const original = store.readEvent(key);
    if (original) {
      const priorGrant = (original.detail as { grant?: string })?.grant;
      const prior = priorGrant ? store.readEvent(priorGrant) : undefined;
      const priorApproval = prior?.detail as Approved | undefined;
      if (original.kind !== "release-rehearsal-intent" || prior?.kind !== "release-rehearsal-approved" ||
          prior.taskId !== original.taskId || !priorApproval || priorApproval.id !== priorGrant ||
          priorApproval.taskId !== original.taskId || priorApproval.destination !== destinationId ||
          priorApproval.requestDigest !== requestDigest || digest(original.detail) !== digest({ ...effect, grant: priorGrant }))
        throw new Error("release-rehearsal-intent-conflict");
      const settled = store.readEvent(outcome);
      if (settled && (settled.kind !== "release-rehearsal-result" || settled.taskId !== original.taskId))
        throw new Error("release-rehearsal-result-conflict");
      return { previous: settled?.detail as PublicationObservation | undefined, taskId: original.taskId, send: false };
    }
    if (observeOnly) throw new Error("release-rehearsal-effect-unstarted");
    const task = store.readTask(approval.taskId);
    if (!task || task.version !== approval.revision || task.status !== "open" || !confirmCurrent(Object.freeze({ ...approval })))
      throw new Error("release-rehearsal-proof-changed");
    const control = new DispatchController(store).read(task.taskId);
    if (control && control.control !== "runnable") throw new Error("release-rehearsal-task-not-runnable");
    if (control?.dispatch && !["settled", "withdrawn"].includes(control.dispatch.state))
      throw new Error("release-rehearsal-work-outstanding");
    store.appendEvent(task.taskId, "release-rehearsal-intent", { ...effect, grant: approval.id }, key);
    return { previous: undefined, taskId: task.taskId, send: true };
  });
  if (admission.previous) return admission.previous;
  let readback: PublicationObservation;
  if (admission.send) {
    try { readback = await destination.publish(request); }
    catch { return { requestDigest, state: "unknown", readbackIdentity: null } satisfies PublicationObservation; }
  } else readback = await destination.observePublication(requestDigest);
  if (publicationDisposition(request, readback).action === "observe-existing") return readback;
  if (readback.state === "published" && readback.readbackIdentity !== digest(recordedReleaseEffect(destinationId, request)))
    throw new Error("release-rehearsal-readback-changed");
  return store.atomic(() => {
    const prior = store.readEvent(outcome);
    if (prior && (prior.kind !== "release-rehearsal-result" || prior.taskId !== admission.taskId ||
        digest(prior.detail) !== digest(readback))) throw new Error("release-rehearsal-result-conflict");
    if (!prior) store.appendEvent(admission.taskId, "release-rehearsal-result", readback, outcome);
    return readback;
  });
}

function recordedReleaseEffect(destination: string, request: Readonly<PublicationRequest>) {
  return { schema: request.artifacts ? 2 : 1, destination, requestDigest: digest(request),
    artifact: request.candidate.candidateSha, evidence: request.evidenceDigest,
    ...(request.artifacts ? { artifacts: request.artifacts } : {}) };
}

function assertPrivateDirectory(directory: string) {
  const identity = lstatSync(directory);
  if (realpathSync(directory) !== directory || !identity.isDirectory() ||
      identity.uid !== process.getuid?.() || (identity.mode & 0o077) !== 0)
    throw new Error("Rehearsal destination must be an owned directory");
}

function syncDirectory(path: string) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function artifactDirectory(directory: string, request: string) {
  if (!sha.test(request)) throw new Error("Invalid rehearsal publication identity");
  return join(directory, `${request.slice(7)}-files`);
}

function readRecordedEffect(directory: string, destination: string, requestDigest: string) {
  if (!sha.test(requestDigest)) throw new Error("Invalid rehearsal publication identity");
  let observed;
  try { observed = object(JSON.parse(narrativeFile(directory, requestDigest.slice(7) + ".json", 4096))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const artifacts = publicationArtifacts(observed.artifacts);
  if (Object.keys(observed).length !== (artifacts ? 6 : 5) || observed.schema !== (artifacts ? 2 : 1) ||
      observed.destination !== destination || observed.requestDigest !== requestDigest ||
      typeof observed.evidence !== "string" || !sha.test(observed.evidence) || typeof observed.artifact !== "string" ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(observed.artifact)) throw new Error("Invalid rehearsal destination receipt");
  return observed;
}

/** A separate local destination retains the approved products and commits one receipt. */
export class RecordingReleaseDestination implements ResultPublisher {
  readonly id: string;
  readonly #directory: string;
  readonly #artifactSource: ((file: Readonly<ReleaseArtifactFile>) => string | undefined) | undefined;
  constructor(root: string, name: string, artifactSource?: (file: Readonly<ReleaseArtifactFile>) => string | undefined) {
    if (!/^[A-Za-z0-9.-]{1,100}$/u.test(name)) throw new Error("Invalid rehearsal destination");
    this.id = `local:${name}`;
    this.#artifactSource = artifactSource;
    const canonical = realpathSync(root);
    this.#directory = join(canonical, digest(this.id).slice(7));
    mkdirSync(this.#directory, { recursive: true, mode: 0o700 });
    assertPrivateDirectory(this.#directory);
    syncDirectory(canonical);
  }

  async publish(request: Readonly<PublicationRequest>): Promise<PublicationObservation> {
    const effect = recordedReleaseEffect(this.id, request), { requestDigest } = effect;
    const recorded = await this.observePublication(requestDigest);
    const identity = digest(effect);
    if (recorded.state === "published") {
      if (recorded.readbackIdentity !== identity) throw new Error("release-rehearsal-readback-changed");
      return recorded;
    }
    const temporary = join(this.#directory, `.${randomUUID()}.pending`);
    try {
      if (request.artifacts) this.retainArtifacts(requestDigest, request.artifacts);
      durableJson(temporary, effect);
    } catch {
      // The local owner has not attempted the marker link. An unavailable readback still leaves it unknown.
      rmSync(temporary, { force: true });
      const current = await this.observePublication(requestDigest);
      if (current.state === "unknown") return { requestDigest, state: "rejected", readbackIdentity: null };
      if (current.readbackIdentity !== identity) throw new Error("release-rehearsal-readback-changed");
      return current;
    }
    const target = join(this.#directory, requestDigest.slice(7) + ".json");
    try { linkSync(temporary, target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    finally { rmSync(temporary, { force: true }); }
    const committed = await this.observePublication(requestDigest);
    if (committed.state !== "published" || committed.readbackIdentity !== identity)
      throw new Error("release-rehearsal-readback-changed");
    return committed;
  }

  async observePublication(requestDigest: string): Promise<PublicationObservation> {
    const observed = readRecordedEffect(this.#directory, this.id, requestDigest);
    if (!observed) return { requestDigest, state: "unknown", readbackIdentity: null };
    syncDirectory(this.#directory);
    return { requestDigest, state: "published", readbackIdentity: digest(observed) };
  }

  private retainArtifacts(request: string, artifacts: ReadonlyArray<Readonly<ReleaseArtifactFile>>) {
    const directory = artifactDirectory(this.#directory, request);
    if (retainedReleaseArtifacts(this.#directory, request, artifacts)) { syncDirectory(this.#directory); return; }
    const staging = mkdtempSync(join(this.#directory, ".products-"));
    const deadline = Date.now() + 30000;
    try {
      assertPrivateDirectory(staging);
      for (const file of artifacts) {
        const path = this.#artifactSource?.(file);
        if (!path) throw new Error("Original release artifact is unavailable");
        const target = join(staging, file.name), fd = openSync(target, "wx", 0o600);
        try {
          const copied = readReleaseArtifact(path, file.name, { copy: fd, deadline });
          if (digest(copied) !== digest(file)) throw new Error("Original release artifact changed before retention");
          fchmodSync(fd, 0o400);
          fsyncSync(fd);
        } finally { closeSync(fd); }
        if (digest(readReleaseArtifact(target, file.name, { deadline, sealed: true })) !== digest(file))
          throw new Error("Retained release artifact changed");
      }
      syncDirectory(staging);
      // A committed set is nonempty. Renaming an entire set cannot overwrite it.
      try { renameSync(staging, directory); }
      catch (error) {
        if (!["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (!retainedReleaseArtifacts(this.#directory, request, artifacts))
          throw new Error("Conflicting retained release artifacts", { cause: error });
      }
      syncDirectory(this.#directory);
    } finally { rmSync(staging, { recursive: true, force: true }); }
  }
}

function retainedReleaseArtifacts(directory: string, request: string, artifacts: ReadonlyArray<Readonly<ReleaseArtifactFile>>) {
  const files = artifactDirectory(directory, request), deadline = Date.now() + 15000;
  try {
    assertPrivateDirectory(directory);
    assertPrivateDirectory(files);
    return artifacts.every(file => digest(readReleaseArtifact(join(files, file.name), file.name, { deadline, sealed: true })) === digest(file));
  } catch { return false; }
}

export function readRetainedReleaseArtifacts(root: string, name: string, request: Readonly<PublicationRequest>) {
  if (!request.artifacts) return undefined;
  try {
    const destination = `local:${name}`, directory = join(realpathSync(root), digest(destination).slice(7));
    const expected = recordedReleaseEffect(destination, request);
    assertPrivateDirectory(directory);
    const observed = readRecordedEffect(directory, destination, expected.requestDigest);
    return observed !== null && digest(observed) === digest(expected) &&
      retainedReleaseArtifacts(directory, expected.requestDigest, request.artifacts);
  }
  catch { return false; }
}
