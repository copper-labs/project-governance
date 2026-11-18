/** The check runner records the exact files it produced, separately from its immutable outcome. */
import { lstatSync, mkdirSync, readdirSync, realpathSync, rmdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, relative, resolve } from "node:path";
import { digest, durableJson, object } from "./core.ts";
import { readCheckPayloadAvailability, readCheckRecord } from "./check-status.ts";
import { checkPayloadFileIdentity } from "./process-owner.ts";
import { commandProcesses } from "./command-owner-recovery.ts";
import { localMachineIdentity, requireMachineIdentity } from "./machine-identity.ts";
import type { ChangeScope } from "./change-subject.ts";

export const CHECK_PAYLOAD_MANIFEST = "verification-payload.json";
const holdsFile = "payload-holds.json";
const maxFiles = 4096;
const maxManifestBytes = 2 * 1024 * 1024;
const manifestVersion = 3;
const prefixes = { reader: ".payload-reader-", hold: ".payload-hold-", writer: ".payload-writer-" };
const conflicts = { reader: [prefixes.writer], hold: [prefixes.writer, prefixes.hold], writer: Object.values(prefixes) };
const idPattern = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
export const checkPayloadId = new RegExp(`^${idPattern}$`, "u");
const claimIdentity = new RegExp(`^\\.payload-(?:reader|hold|writer)-([a-f0-9]{64})-([1-9][0-9]*)-${idPattern}$`, "u");
const logNames = ["output.log", "stdout.log", "stderr.log"] as const;
const packetFile = /^packet\/(?:change-packet\.json|[0-9]+-(?:before|after)\.source)$/u;
const logFile = /^[a-f0-9]{64}\/command-[0-9]+\/(?:output|stdout|stderr)\.log$/u;

export interface CheckPayloadDirectory { device: string; inode: string; birth: string }
export interface CheckPayloadFile {
  path: string;
  kind: "captured-input" | "command-output";
  bytes: number;
  identity: string;
  moveIdentity: string;
  parentIdentity: string;
}
interface CheckPayloadControls { intent: string; dispatch: string | null }
interface CapturedPacket { allocation: CheckPayloadDirectory; controls: CheckPayloadControls; files: CheckPayloadFile[] }
interface ExpectedPayload { path: string; identity?: string; parentIdentity?: string }
export interface CheckPayloadHold { kind: "operator" | "acceptance" | "release"; id: string }

export class CheckPayloadBusy extends Error {}

export function checkPayloadDirectory(directory: string): CheckPayloadDirectory {
  const info = lstatSync(directory, { bigint: true });
  if (!info.isDirectory() || info.uid !== BigInt(process.getuid?.() ?? -1) || (info.mode & 0o077n) !== 0n || realpathSync(directory) !== directory)
    throw new Error("Check allocation is not a canonical private directory");
  return { device: String(info.dev), inode: String(info.ino), birth: String(info.birthtimeNs) };
}

/** Registry pages can change as readers come and go. Bind its durable file identity only. */
export function checkRetentionRegistryIdentity(path: string) {
  const info = lstatSync(path, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || info.uid !== BigInt(process.getuid?.() ?? -1) || realpathSync(path) !== path)
    throw new Error("Check retirement registry identity is unavailable");
  return digest({ device: String(info.dev), inode: String(info.ino), birth: String(info.birthtimeNs) });
}

/** Publish before checking for contenders. At least one side of any reader/writer race sees the other. */
export function claimCheckPayload(directory: string, access: keyof typeof prefixes): Disposable | undefined {
  const manifest = lstatSync(join(directory, CHECK_PAYLOAD_MANIFEST), { throwIfNoEntry: false });
  if (!manifest && access === "reader") {
    if (readdirSync(directory).some(entry => entry.startsWith(prefixes.writer))) throw new CheckPayloadBusy("Original check payload is in use");
    return;
  }
  if (!manifest?.isFile() || manifest.nlink !== 1) throw new Error("Check payload inventory is unavailable or unsafe");
  checkPayloadDirectory(directory);
  const machine = (access === "reader" ? localMachineIdentity() : requireMachineIdentity())?.split(":").at(-1);
  const name = `${prefixes[access]}${machine ? `${machine}-` : ""}${process.pid}-${randomUUID()}`;
  const path = join(directory, name);
  mkdirSync(path, { mode: 0o700 });
  const identity = checkPayloadDirectory(path);
  const dispose = () => {
    try {
      if (digest(checkPayloadDirectory(path)) === digest(identity)) rmdirSync(path);
    } catch { /* A residual claim defers retirement without changing the operation's result. */ }
  };
  try {
    const conflicting = () => readdirSync(directory).some(entry => entry !== name && conflicts[access].some(prefix => entry.startsWith(prefix)));
    if (conflicting()) {
      if (machine) observedCheckPayloadProcesses(directory);
      if (conflicting()) throw new CheckPayloadBusy("Original check payload is in use");
    }
    return { [Symbol.dispose]: dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** A vanished exact local owner can no longer use its empty, uniquely named claim. */
export function observedCheckPayloadProcesses(directory: string) {
  const machine = requireMachineIdentity().split(":").at(-1)!;
  const claims = readdirSync(directory).flatMap(name => {
    const parsed = claimIdentity.exec(name);
    const path = join(directory, name), pid = Number(parsed?.[2]);
    if (parsed?.[1] !== machine || !Number.isSafeInteger(pid) || pid < 2) return [];
    try { return [{ path, pid, identity: digest(checkPayloadDirectory(path)) }]; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  });
  const processes = new Set(commandProcesses().map(process => process.pid));
  for (const claim of claims) {
    if (processes.has(claim.pid)) continue;
    try {
      if (digest(checkPayloadDirectory(claim.path)) === claim.identity) rmdirSync(claim.path);
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return processes;
}

/** A preview leaves claims in place. The writer can clear an exact empty local claim later. */
export function assertCheckPayloadIdle(directory: string, processes: ReadonlySet<number>) {
  const machine = requireMachineIdentity().split(":").at(-1)!;
  for (const name of readdirSync(directory)) {
    if (!conflicts.writer.some(prefix => name.startsWith(prefix))) continue;
    const parsed = claimIdentity.exec(name), pid = Number(parsed?.[2]);
    if (parsed?.[1] !== machine || !Number.isSafeInteger(pid) || pid < 2 || processes.has(pid))
      throw new CheckPayloadBusy("Original check payload is in use");
    const path = join(directory, name);
    try {
      checkPayloadDirectory(path);
      if (readdirSync(path).length) throw new CheckPayloadBusy("Original check payload is in use");
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}

export function observeCheckPayloadFile(absolute: string, allocation: CheckPayloadDirectory) {
  const parent = checkPayloadDirectory(dirname(absolute));
  if (parent.device !== allocation.device) throw new Error("Check payload directory is on another filesystem");
  const info = lstatSync(absolute, { bigint: true }), bytes = Number(info.size);
  if (!info.isFile() || info.nlink !== 1n || info.uid !== BigInt(process.getuid?.() ?? -1) || String(info.dev) !== allocation.device || !Number.isSafeInteger(bytes))
    throw new Error("Check payload is not a uniquely owned regular file");
  // A rename changes ctime on APFS. The moved file must still have the original inode and data timestamps.
  const moveIdentity = digest([info.dev, info.ino, info.birthtimeNs, info.size, info.mtimeNs, info.nlink].map(String));
  return { bytes, identity: checkPayloadFileIdentity(info), moveIdentity, parentIdentity: digest(parent) };
}

export function matchesOriginalCheckPayloadFile(observed: ReturnType<typeof observeCheckPayloadFile>, file: CheckPayloadFile) {
  return observed.parentIdentity === file.parentIdentity && observed.moveIdentity === file.moveIdentity && observed.bytes === file.bytes;
}

function payloadKind(path: string) {
  if (packetFile.test(path)) return "captured-input" as const;
  if (logFile.test(path)) return "command-output" as const;
  throw new Error("Check payload path is not runner-owned");
}

function observePayloadFile(directory: string, allocation: CheckPayloadDirectory, path: string): CheckPayloadFile {
  return { path, kind: payloadKind(path), ...observeCheckPayloadFile(join(directory, path), allocation) };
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
  const allocation = checkPayloadDirectory(directory);
  const intent = readCheckRecord(join(directory, "run.json")), dispatch = readCheckRecord(join(directory, "dispatch.json"));
  if (!intent) throw new Error("Check runner controls are unavailable");
  const controls = { intent: digest(intent), dispatch: dispatch ? digest(dispatch) : null };
  return { allocation, controls, files: packetPaths(scope).map(path => observePayloadFile(directory, allocation, path)) };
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

function observeManifest(directory: string, result: Record<string, unknown>, controls: CheckPayloadControls, expected: ExpectedPayload[]) {
  const allocation = checkPayloadDirectory(directory);
  if (expected.length > maxFiles || new Set(expected.map(file => file.path)).size !== expected.length) throw new Error("Invalid check payload file set");
  const files = expected.map(({ path, identity, parentIdentity }) => {
    const observed = observePayloadFile(directory, allocation, path);
    if ((identity !== undefined && observed.identity !== identity) || (parentIdentity !== undefined && observed.parentIdentity !== parentIdentity))
      throw new Error("Check payload file changed after capture");
    return observed;
  });
  const bytes = files.reduce((total, file) => total + file.bytes, 0);
  if (!Number.isSafeInteger(bytes)) throw new Error("Check payload byte count exceeds the inventory limit");
  return { kind: "project-governance-check-payload", version: manifestVersion, run_id: result.run_id, result_digest: digest(result), machineId: requireMachineIdentity(), allocation, controls, bytes, files };
}

/** Publish an inventory only for a runner-owned terminal allocation with confirmed native cleanup. */
export function recordCheckPayload(directory: string, result: Record<string, unknown>, captured: CapturedPacket) {
  if (result.termination_reason !== "completed") return;
  const manifest = observeManifest(directory, result, captured.controls, [...captured.files, ...expectedLogs(directory, result)]);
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

/** Bind inventory and control records even when some of the original files have been retired. */
export function bindCheckPayloadInventory(root: string, runId: string, workspace: string) {
  if (!checkPayloadId.test(runId)) throw new Error("Invalid check run ID");
  const directory = join(realpathSync(root), runId);
  const allocation = checkPayloadDirectory(directory);
  const retained = readCheckRecord(join(directory, CHECK_PAYLOAD_MANIFEST), maxManifestBytes);
  if (!retained || retained.version !== manifestVersion) return { state: "unrecorded" as const, runId };
  const intent = readCheckRecord(join(directory, "run.json")), result = readCheckRecord(join(directory, "result.json"));
  const dispatch = readCheckRecord(join(directory, "dispatch.json"));
  const controls = { intent: digest(intent), dispatch: dispatch ? digest(dispatch) : null };
  if (!intent || intent.version !== 1 || intent.id !== runId || !result || result.run_id !== runId ||
      result.kind !== "project-governance-check-run" || result.version !== 1 || result.run_directory !== directory || result.termination_reason !== "completed" || digest(intent.plan) !== digest(result.plan) ||
      retained.kind !== "project-governance-check-payload" || retained.run_id !== runId || retained.result_digest !== digest(result) ||
      retained.machineId !== requireMachineIdentity() || digest(retained.allocation) !== digest(allocation) || digest(retained.controls) !== digest(controls))
    throw new Error("Check payload result or allocation binding differs");
  let workspaceAvailable = true;
  try {
    if (intent.root !== realpathSync(workspace)) throw new Error("Check payload workspace binding differs");
  }
  catch (error) {
    if (intent.root === resolve(workspace) && ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? ""))
      workspaceAvailable = false;
    else throw error;
  }
  const scope = object(intent.scope) as unknown as ChangeScope;
  const expected: ExpectedPayload[] = [...packetPaths(scope).map(path => ({ path })), ...expectedLogs(directory, result)];
  if (expected.length > maxFiles || new Set(expected.map(file => file.path)).size !== expected.length ||
      !Array.isArray(retained.files) || retained.files.length !== expected.length) throw new Error("Invalid check payload file set");
  const files = retained.files.map((value, index) => {
    const file = object(value), entry = expected[index]!;
    if (file.path !== entry.path || file.kind !== payloadKind(entry.path) || typeof file.bytes !== "number" ||
        !Number.isSafeInteger(file.bytes) || file.bytes < 0 || typeof file.identity !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(file.identity) ||
        (entry.identity !== undefined && file.identity !== entry.identity) || typeof file.moveIdentity !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(file.moveIdentity) ||
        typeof file.parentIdentity !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(file.parentIdentity))
      throw new Error("Check payload file binding differs");
    return file as unknown as CheckPayloadFile;
  });
  const bytes = files.reduce((total, file) => total + file.bytes, 0);
  if (!Number.isSafeInteger(bytes) || retained.bytes !== bytes) throw new Error("Check payload byte count differs");
  const manifest = { ...retained, files, bytes, result_digest: retained.result_digest };
  return { state: "bound" as const, runId, workspaceAvailable, directory, allocation, result, intent, dispatch, files, manifest, identity: digest(retained), resultDigest: retained.result_digest,
    holds: readHolds(directory, runId, retained.result_digest) };
}

/** Validate the inventoried originals without making a second inventory or changing custody. */
export function assertCheckPayloadFilesIntact(inventory: Extract<ReturnType<typeof bindCheckPayloadInventory>, { state: "bound" }>) {
  const { directory, allocation, files } = inventory;
  for (const file of files) {
    const observed = observeCheckPayloadFile(join(directory, file.path), allocation);
    if (!matchesOriginalCheckPayloadFile(observed, file)) throw new Error("Check payload file changed after capture");
  }
}

/** Observe the exact live inventory for one workspace. Legacy or changed data stays unqualified. */
export function inspectCheckPayload(root: string, runId: string, workspace: string) {
  const binding = bindCheckPayloadInventory(root, runId, workspace);
  if (binding.state !== "bound") return binding;
  if (!binding.workspaceAvailable) return { state: "workspace-unavailable" as const, runId };
  const { directory, result, manifest, identity, holds } = binding;
  const availability = readCheckPayloadAvailability(directory, result);
  if (availability) return { state: "unavailable" as const, runId, availability };
  assertCheckPayloadFilesIntact(binding);
  return { state: "observed" as const, runId, identity, manifest, holds };
}

/** Trusted host callers bind hold changes to the preview they observed. */
export function setCheckPayloadHold(options: { root: string; runId: string; workspace: string; inventory: string; hold: CheckPayloadHold; retain: boolean }) {
  const { root, runId, workspace, inventory, retain } = options;
  if (!checkPayloadId.test(runId) || typeof retain !== "boolean") throw new Error("Invalid check payload hold change");
  const hold = validateHold(options.hold), directory = join(realpathSync(root), runId);
  using protection = claimCheckPayload(directory, "hold");
  const observed = retain ? inspectCheckPayload(root, runId, workspace) : bindCheckPayloadInventory(root, runId, workspace);
  if (observed.state === "unavailable") throw new Error(`Original check payload is ${observed.availability.state}. Run verification again for a new original.`);
  if ((observed.state !== "observed" && observed.state !== "bound") || observed.identity !== inventory)
    throw new Error("Check payload inventory changed");
  const match = (value: CheckPayloadHold) => value.kind === hold.kind && value.id === hold.id;
  if (observed.holds.some(match) === retain) return observed.holds;
  const holds = retain ? [...observed.holds, hold] : observed.holds.filter(value => !match(value));
  if (holds.length > 64) throw new Error("Check payload hold limit reached");
  durableJson(join(directory, holdsFile), { version: 1, run_id: runId, result_digest: observed.manifest.result_digest, holds });
  return holds;
}
