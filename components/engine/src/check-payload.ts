/** The check runner records the exact files it produced, separately from its immutable outcome. */
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, relative, resolve } from "node:path";
import { digest, durableJson, object } from "./core.ts";
import { readCheckPayloadAvailability, readCheckRecord } from "./check-status.ts";
import { checkPayloadFileIdentity } from "./process-owner.ts";
import type { ChangeScope } from "./change-subject.ts";

export const CHECK_PAYLOAD_MANIFEST = "verification-payload.json";
const holdsFile = "payload-holds.json";
const maxFiles = 4096;
const maxManifestBytes = 2 * 1024 * 1024;
const manifestVersion = 2;
const prefixes = { reader: ".payload-reader-", hold: ".payload-hold-", writer: ".payload-writer-" };
const conflicts = { reader: [prefixes.writer], hold: [prefixes.writer, prefixes.hold], writer: Object.values(prefixes) };
const runIdentity = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const logNames = ["output.log", "stdout.log", "stderr.log"] as const;
const packetFile = /^packet\/(?:change-packet\.json|[0-9]+-(?:before|after)\.source)$/u;
const logFile = /^[a-f0-9]{64}\/command-[0-9]+\/(?:output|stdout|stderr)\.log$/u;

interface DirectoryIdentity { device: string; inode: string; birth: string }
interface PayloadFile {
  path: string;
  kind: "captured-input" | "command-output";
  bytes: number;
  identity: string;
}
interface CapturedPacket { allocation: DirectoryIdentity; files: PayloadFile[] }
interface ExpectedPayload { path: string; identity?: string }
export interface CheckPayloadHold { kind: "operator" | "acceptance" | "release"; id: string }

export class CheckPayloadBusy extends Error {}

function allocationIdentity(directory: string): DirectoryIdentity {
  const info = lstatSync(directory, { bigint: true });
  if (!info.isDirectory() || info.uid !== BigInt(process.getuid?.() ?? -1) || (info.mode & 0o077n) !== 0n || realpathSync(directory) !== directory)
    throw new Error("Check allocation is not a canonical private directory");
  return { device: String(info.dev), inode: String(info.ino), birth: String(info.birthtimeNs) };
}

/** Publish before checking for contenders. At least one side of any reader/writer race sees the other. */
export function claimCheckPayload(directory: string, access: keyof typeof prefixes): Disposable | undefined {
  const manifest = lstatSync(join(directory, CHECK_PAYLOAD_MANIFEST), { throwIfNoEntry: false });
  if (!manifest && access === "reader") {
    if (readdirSync(directory).some(entry => entry.startsWith(prefixes.writer))) throw new CheckPayloadBusy("Original check payload is in use");
    return;
  }
  if (!manifest?.isFile() || manifest.nlink !== 1) throw new Error("Check payload inventory is unavailable or unsafe");
  allocationIdentity(directory);
  const name = `${prefixes[access]}${process.pid}-${randomUUID()}`;
  const path = join(directory, name);
  mkdirSync(path, { mode: 0o700 });
  const identity = allocationIdentity(path);
  const dispose = () => {
    try {
      if (digest(allocationIdentity(path)) === digest(identity)) rmdirSync(path);
    } catch { /* A residual claim defers retirement without changing the operation's result. */ }
  };
  try {
    const conflicting = readdirSync(directory).some(entry => entry !== name && conflicts[access].some(prefix => entry.startsWith(prefix)));
    if (conflicting) throw new CheckPayloadBusy("Original check payload is in use");
    return { [Symbol.dispose]: dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

function observePayloadFile(directory: string, allocation: DirectoryIdentity, path: string): PayloadFile {
  const kind = packetFile.test(path) ? "captured-input" : logFile.test(path) ? "command-output" : null;
  if (!kind) throw new Error("Check payload path is not runner-owned");
  const absolute = join(directory, path), parent = dirname(absolute);
  if (realpathSync(parent) !== parent) throw new Error("Check payload directory uses an alias");
  const info = lstatSync(absolute, { bigint: true }), bytes = Number(info.size);
  if (!info.isFile() || info.nlink !== 1n || info.uid !== BigInt(process.getuid?.() ?? -1) || String(info.dev) !== allocation.device || !Number.isSafeInteger(bytes))
    throw new Error("Check payload is not a uniquely owned regular file");
  return { path, kind, bytes, identity: checkPayloadFileIdentity(info) };
}

function packetPaths(scope: Pick<ChangeScope, "records">) {
  const files = ["packet/change-packet.json"];
  for (const [index, record] of scope.records.entries()) {
    if (record.before) files.push(`packet/${index}-before.source`);
    if (record.after) files.push(`packet/${index}-after.source`);
    if (files.length > maxFiles) throw new Error("Check payload file count exceeds the inventory limit");
  }
  return files;
}

/** Record the captured-input identities before any custom command can run. */
export function captureCheckPacket(directory: string, scope: ChangeScope): CapturedPacket {
  const allocation = allocationIdentity(directory);
  return { allocation, files: packetPaths(scope).map(path => observePayloadFile(directory, allocation, path)) };
}

function expectedLogs(directory: string, result: Record<string, unknown>) {
  if (!Array.isArray(result.results)) throw new Error("Check result has no pack records");
  const files: ExpectedPayload[] = [];
  const seen = new Set<string>();
  for (const value of result.results) {
    const pack = object(value);
    if (typeof pack.pack_id !== "string" || !Array.isArray(pack.commands)) throw new Error("Check pack result is malformed");
    const packDirectory = join(directory, digest(pack.pack_id).slice(7));
    for (const value of pack.commands) {
      const command = object(value);
      // A failed result adapter may have started a native command before losing its receipt.
      if (Array.isArray(command.findings) && command.findings.some(value => object(value).rule_id === "checker.invocation-invalid"))
        throw new Error("Native check invocation is unconfirmed");
      if (!command.request_digest && !command.command_receipt) continue;
      const receipt = object(command.command_receipt);
      if (typeof receipt.log !== "string" || typeof command.request_digest !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(command.request_digest) ||
          receipt.requestDigest !== command.request_digest ||
          receipt.cleanup !== "confirmed" || !["succeeded", "failed", "cancelled"].includes(String(receipt.state)))
        throw new Error("Native check cleanup or output identity is unconfirmed");
      const commandDirectory = dirname(receipt.log);
      if (dirname(commandDirectory) !== packDirectory || !/^command-[0-9]+$/u.test(basename(commandDirectory)) ||
          receipt.log !== join(commandDirectory, logNames[0]) || receipt.stdout !== join(commandDirectory, logNames[1]) || receipt.stderr !== join(commandDirectory, logNames[2]) ||
          seen.has(commandDirectory)) throw new Error("Native check output is not bound to the run");
      seen.add(commandDirectory);
      const identities = receipt.checkLogIdentities;
      if (!Array.isArray(identities) || identities.length !== logNames.length || identities.some(value => typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(value)))
        throw new Error("Native log identities are unconfirmed");
      for (const [index, name] of logNames.entries()) files.push({ path: relative(directory, join(commandDirectory, name)), identity: identities[index] });
      if (files.length > maxFiles) throw new Error("Check payload file count exceeds the inventory limit");
    }
  }
  return files;
}

function observeManifest(directory: string, result: Record<string, unknown>, expected: ExpectedPayload[]) {
  const allocation = allocationIdentity(directory);
  if (expected.length > maxFiles || new Set(expected.map(file => file.path)).size !== expected.length) throw new Error("Invalid check payload file set");
  const files = expected.map(({ path, identity }) => {
    const observed = observePayloadFile(directory, allocation, path);
    if (identity !== undefined && observed.identity !== identity) throw new Error("Check payload file changed after capture");
    return observed;
  });
  const bytes = files.reduce((total, file) => total + file.bytes, 0);
  if (!Number.isSafeInteger(bytes)) throw new Error("Check payload byte count exceeds the inventory limit");
  return { kind: "project-governance-check-payload", version: manifestVersion, run_id: result.run_id, result_digest: digest(result), allocation, bytes, files };
}

/** Publish an inventory only for a runner-owned terminal allocation with confirmed native cleanup. */
export function recordCheckPayload(directory: string, result: Record<string, unknown>, captured: CapturedPacket) {
  if (result.termination_reason !== "completed") return;
  const manifest = observeManifest(directory, result, [...captured.files, ...expectedLogs(directory, result)]);
  if (digest(manifest.allocation) !== digest(captured.allocation)) throw new Error("Check allocation changed after capture");
  durableJson(join(directory, CHECK_PAYLOAD_MANIFEST), manifest);
}

function validateHold(value: unknown): CheckPayloadHold {
  const hold = object(value);
  const { kind, id } = hold;
  if (Object.keys(hold).length !== 2 || (kind !== "operator" && kind !== "acceptance" && kind !== "release") ||
      typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(id)) throw new Error("Invalid check payload hold");
  return { kind, id };
}

function readHolds(directory: string, runId: string, resultDigest: string) {
  const record = readCheckRecord(join(directory, holdsFile), 16 * 1024);
  if (!record) return [];
  if (record.version !== 1 || record.run_id !== runId || record.result_digest !== resultDigest ||
      !Array.isArray(record.holds) || record.holds.length > 64) throw new Error("Check payload hold binding differs");
  const holds = record.holds.map(validateHold);
  if (new Set(holds.map(hold => `${hold.kind}/${hold.id}`)).size !== holds.length) throw new Error("Duplicate check payload hold");
  return holds;
}

/** Observe the exact live inventory for one workspace. Legacy or changed data stays unqualified. */
export function inspectCheckPayload(root: string, runId: string, workspace: string) {
  if (!runIdentity.test(runId)) throw new Error("Invalid check run ID");
  const directory = join(realpathSync(root), runId);
  allocationIdentity(directory);
  const retained = readCheckRecord(join(directory, CHECK_PAYLOAD_MANIFEST), maxManifestBytes);
  if (!retained || retained.version !== manifestVersion) return { state: "unrecorded" as const, runId };
  const intent = readCheckRecord(join(directory, "run.json")), result = readCheckRecord(join(directory, "result.json"));
  if (!intent || intent.version !== 1 || intent.id !== runId || !result || result.run_id !== runId ||
      result.kind !== "project-governance-check-run" || result.version !== 1 || result.run_directory !== directory || result.termination_reason !== "completed" || digest(intent.plan) !== digest(result.plan) ||
      retained.result_digest !== digest(result)) throw new Error("Check payload result or workspace binding differs");
  let workspaceRoot: string;
  try { workspaceRoot = realpathSync(workspace); }
  catch (error) {
    if (intent.root === resolve(workspace) && ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? ""))
      return { state: "workspace-unavailable" as const, runId };
    throw error;
  }
  if (intent.root !== workspaceRoot) throw new Error("Check payload workspace binding differs");
  const availability = readCheckPayloadAvailability(directory, result);
  if (availability) return { state: "unavailable" as const, runId, availability };
  const scope = object(intent.scope) as unknown as ChangeScope;
  const observed = observeManifest(directory, result, [...packetPaths(scope).map(path => ({ path })), ...expectedLogs(directory, result)]);
  const identity = digest(retained);
  if (digest(observed) !== identity) throw new Error("Check payload files changed after capture");
  const holds = readHolds(directory, runId, observed.result_digest);
  return { state: "observed" as const, runId, identity, manifest: observed, holds };
}

/** Trusted host callers bind hold changes to the preview they observed. */
export function setCheckPayloadHold(options: { root: string; runId: string; workspace: string; inventory: string; hold: CheckPayloadHold; retain: boolean }) {
  const { root, runId, workspace, inventory, retain } = options;
  if (!runIdentity.test(runId) || typeof retain !== "boolean") throw new Error("Invalid check payload hold change");
  const hold = validateHold(options.hold), directory = join(realpathSync(root), runId);
  using protection = claimCheckPayload(directory, "hold");
  const observed = inspectCheckPayload(root, runId, workspace);
  if (observed.state !== "observed" || observed.identity !== inventory) throw new Error("Check payload inventory changed");
  const match = (value: CheckPayloadHold) => value.kind === hold.kind && value.id === hold.id;
  if (observed.holds.some(match) === retain) return observed.holds;
  const holds = retain ? [...observed.holds, hold] : observed.holds.filter(value => !match(value));
  if (holds.length > 64) throw new Error("Check payload hold limit reached");
  durableJson(join(directory, holdsFile), { version: 1, run_id: runId, result_digest: observed.manifest.result_digest, holds });
  return holds;
}
