import {
  capabilityDescriptor, externalObservation, requireCapabilityAuthority,
  type CapabilityDescriptor, type CapabilityGrant, type ExternalObservation,
} from "./capability-contract.ts";
import { digest, object, text } from "./core.ts";

export const EXTERNAL_WORKFLOW_API_VERSION = 1;

export interface ExternalWorkflowIntent {
  operationId: string;
  projectId: string;
  worktreeId: string;
  taskId: string;
  taskVersion: number;
  policyRevision: string;
  authorityRef: string;
  expiresAt: string;
  capabilityId: string;
  implementationDigest: string;
  target: string;
  artifactDigest: string;
  preparedRef: string;
  preparedDigest: string;
}

export interface ExternalWorkflowBinding {
  operationId: string;
  bindingDigest: string;
}

export interface ExternalWorkflowRequest extends ExternalWorkflowBinding {
  intent: Readonly<ExternalWorkflowIntent>;
}

export type ExternalWorkflowReservation = ExternalWorkflowBinding & (
  { state: "reserved"; claimRef: string } | { state: "existing" }
);

export interface ExternalWorkflowApproval extends CapabilityGrant {
  bindingDigest: string;
}

export interface ExternalWorkflowReceipt {
  ref: string;
  digest: string;
}

export interface ExternalWorkflowResult extends ExternalObservation, ExternalWorkflowBinding {
  receipt: ExternalWorkflowReceipt | null;
}

/** The protected gateway owns the durable journal, one-use claims and all provider credentials. */
export interface ExternalWorkflowGateway {
  descriptor: CapabilityDescriptor;
  reserve(request: Readonly<ExternalWorkflowRequest>): Promise<unknown>;
  dispatch(request: Readonly<ExternalWorkflowRequest>, claimRef: string): Promise<unknown>;
  observe(binding: Readonly<ExternalWorkflowBinding>): Promise<unknown>;
}

export interface ExternalWorkflowHost {
  gateway: ExternalWorkflowGateway;
  /** Resolve current task/policy approval from the trust owner, never from the request or gateway output. */
  resolveApproval(request: Readonly<ExternalWorkflowRequest>): Promise<ExternalWorkflowApproval | null>;
}

function fields(value: unknown, keys: readonly string[]) {
  const item = object(value, "external workflow");
  if (Object.keys(item).length !== keys.length || keys.some(key => !Object.hasOwn(item, key)))
    throw new Error("invalid external workflow fields");
  return item;
}

function identity(value: unknown, label: string, max = 256): string {
  const name = text(value, label, max);
  if (name.trim() !== name || /[\x00-\x1f\x7f]/u.test(name)) throw new Error("invalid external workflow identity");
  return name;
}

function hash(value: unknown): string {
  if (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(value))
    throw new Error("external workflow requires a SHA-256 digest");
  return value;
}

const intentKeys = ["operationId", "projectId", "worktreeId", "taskId", "taskVersion", "policyRevision", "authorityRef",
  "expiresAt", "capabilityId", "implementationDigest", "target", "artifactDigest", "preparedRef", "preparedDigest"] as const;

/** Calculate exactly what must be approved. Calculating a binding does not grant authority. */
export function externalWorkflowRequest(value: unknown): Readonly<ExternalWorkflowRequest> {
  const item = fields(value, intentKeys);
  const taskVersion = item.taskVersion as number;
  if (!Number.isSafeInteger(taskVersion) || taskVersion < 1) throw new Error("invalid external workflow task version");
  const expiresAt = identity(item.expiresAt, "approval expiry", 24);
  const expiry = new Date(expiresAt);
  if (!Number.isFinite(expiry.getTime()) || expiry.toISOString() !== expiresAt)
    throw new Error("external workflow expiry must be canonical UTC");
  const intent = Object.freeze({
    operationId: identity(item.operationId, "operation ID"), projectId: identity(item.projectId, "project ID"),
    worktreeId: identity(item.worktreeId, "worktree ID"), taskId: identity(item.taskId, "task ID"),
    taskVersion, policyRevision: identity(item.policyRevision, "policy revision"),
    authorityRef: identity(item.authorityRef, "approval reference"), expiresAt,
    capabilityId: identity(item.capabilityId, "capability ID", 128), implementationDigest: hash(item.implementationDigest),
    target: identity(item.target, "target", 1024), artifactDigest: hash(item.artifactDigest),
    preparedRef: identity(item.preparedRef, "prepared change reference", 1024), preparedDigest: hash(item.preparedDigest),
  });
  return Object.freeze({ operationId: intent.operationId, bindingDigest: digest({ version: EXTERNAL_WORKFLOW_API_VERSION, intent }), intent });
}

function bound(binding: ExternalWorkflowBinding, item: Record<string, unknown>): void {
  if (item.operationId !== binding.operationId || item.bindingDigest !== binding.bindingDigest)
    throw new Error("external workflow response binding differs");
}

function readReservation(binding: ExternalWorkflowBinding, value: unknown): string | null {
  const item = object(value, "external workflow reservation");
  if (item.state === "existing") {
    bound(binding, fields(item, ["operationId", "bindingDigest", "state"]));
    return null;
  }
  bound(binding, fields(item, ["operationId", "bindingDigest", "state", "claimRef"]));
  if (item.state !== "reserved") throw new Error("invalid external workflow reservation");
  return identity(item.claimRef, "reservation claim");
}

function unknown(binding: ExternalWorkflowBinding): ExternalWorkflowResult {
  return { operationId: binding.operationId, bindingDigest: binding.bindingDigest, state: "unknown",
    outstandingEffects: true, receipt: null };
}

function readObservation(binding: ExternalWorkflowBinding, value: unknown): ExternalWorkflowResult {
  const item = fields(value, ["operationId", "bindingDigest", "state", "outstandingEffects", "receipt"]);
  bound(binding, item);
  if (typeof item.state !== "string") throw new Error("invalid external workflow result state");
  const status = externalObservation({
    operationId: item.operationId, state: item.state, outstandingEffects: item.outstandingEffects,
  }, binding.operationId);
  if (status.state === "unknown" || status.state === "pending") {
    if (!status.outstandingEffects || item.receipt !== null) throw new Error("invalid unresolved external workflow result");
    return { ...status, bindingDigest: binding.bindingDigest, receipt: null };
  }
  const receipt = fields(item.receipt, ["ref", "digest"]);
  return { ...status, bindingDigest: binding.bindingDigest,
    receipt: { ref: identity(receipt.ref, "provider receipt", 1024), digest: hash(receipt.digest) } };
}

async function verifyApproval(host: ExternalWorkflowHost, gateway: ExternalWorkflowGateway,
    request: Readonly<ExternalWorkflowRequest>): Promise<void> {
  const { intent } = request;
  const approval = await host.resolveApproval(request);
  const descriptor = capabilityDescriptor(gateway.descriptor);
  if (host.gateway !== gateway || descriptor.id !== intent.capabilityId || descriptor.implementationDigest !== intent.implementationDigest)
    throw new Error("external workflow capability differs");
  if (!approval || approval.bindingDigest !== request.bindingDigest || Date.parse(intent.expiresAt) <= Date.now())
    throw new Error("external workflow approval refused");
  requireCapabilityAuthority(descriptor, "apply", intent.authorityRef, approval);
}

/** Readback remains possible separately from the original approval lifetime and never dispatches. */
export async function observeExternalWorkflow(value: unknown, gateway: ExternalWorkflowGateway): Promise<ExternalWorkflowResult> {
  const item = fields(value, ["operationId", "bindingDigest"]);
  const binding = Object.freeze({ operationId: identity(item.operationId, "operation ID"), bindingDigest: hash(item.bindingDigest) });
  try { return readObservation(binding, await gateway.observe(binding)); }
  catch { return unknown(binding); }
}

/** Reserve durably before dispatch. After uncertain delivery only provider readback can settle the operation. */
export async function applyExternalWorkflow(value: unknown, host: ExternalWorkflowHost): Promise<ExternalWorkflowResult> {
  const request = externalWorkflowRequest(value);
  const gateway = host.gateway;
  await verifyApproval(host, gateway, request);
  const binding = { operationId: request.operationId, bindingDigest: request.bindingDigest };
  try {
    const claim = readReservation(binding, await gateway.reserve(request));
    if (!claim) return observeExternalWorkflow(binding, gateway);
    // The protected gateway also consumes the one-use claim and checks revocation at provider dispatch.
    await verifyApproval(host, gateway, request);
    return readObservation(binding, await gateway.dispatch(request, claim));
  } catch {
    return unknown(binding);
  }
}
