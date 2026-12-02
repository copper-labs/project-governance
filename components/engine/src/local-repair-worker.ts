/** Local inference produces candidate text. This process grants no filesystem tools to the model. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { digest, object, text } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { observeCommand, submitCommand } from "./process-owner.ts";
import type { DesktopRuntime } from "./desktop-runtime.ts";
import { withCoworkBinding, type CoworkBinding } from "./cowork-binding.ts";
import { coworkFileRead } from "./cowork-files.ts";
import { approvedDesktopPlan, desktopPlanSource } from "./desktop-task-plan.ts";
import type { DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import type { BoundedWorker, WorkerObservation, WorkerReadback } from "./controller-execution.ts";

export interface LocalRepairPacket {
  model: string;
  modelDigest: string;
  localPort?: number;
  thinking?: boolean;
  goal: string;
  interfaces: string;
  diagnostic: string;
  advice?: string;
  path: string;
  source: string;
  timeoutMs: number;
  contextLimit: number;
  outputLimit: number;
}

export type RepairInputFile = { path: string; digest: string };
export type RepairRoute = Pick<LocalRepairPacket, "model" | "modelDigest" | "localPort" | "thinking" | "timeoutMs" | "contextLimit" | "outputLimit">;

/** Build an inference packet from operator-approved inputs, without executing or granting a write. */
export function localRepairPacketFromTask(workspace: string, input: CoworkBinding & {
  planDigest: string; candidate: RepairInputFile; interfaces: RepairInputFile[]; diagnostic: string; advice?: string;
}, route: RepairRoute) {
  return withCoworkBinding(workspace, input, false, ({ store, taskVersion, assertPaths }) => {
    const task = store.readTask(input.task_id);
    if (task?.status !== "open" || task.version !== input.expected_version || taskVersion !== task.version) throw new Error("local-worker-task-changed");
    const plan = approvedDesktopPlan(store, task.taskId);
    if (plan.definition_digest !== input.planDigest) throw new Error("local-worker-plan-changed");
    desktopPlanSource(workspace, plan);
    if (!input.interfaces.length || input.interfaces.length > 8)
      throw new Error("local-worker-interfaces-required");
    assertPaths([input.candidate.path, ...input.interfaces.map(file => file.path)]);
    const read = ({ path, digest }: RepairInputFile, limit: number) => {
      const snapshot = coworkFileRead(workspace, path, 0, limit);
      if (snapshot.size_bytes > limit || snapshot.next_offset !== null || snapshot.sha256 !== digest)
        throw new Error("local-worker-input-changed-or-too-large");
      return snapshot.text;
    };
    const candidate = read(input.candidate, 32768);
    const interfaces = input.interfaces.map(file => ({ path: file.path, contents: read(file, 6000) }));
    const criteria = task.items.filter(item => item.kind === "acceptance" && !item.revoked).map(item => item.body);
    if (store.readTask(input.task_id)?.version !== task.version) throw new Error("local-worker-task-changed");
    const required = repairPacket({ ...route, path: input.candidate.path, source: candidate, interfaces: JSON.stringify(interfaces),
      diagnostic: input.diagnostic,
      goal: JSON.stringify({ outcome: task.outcome, criteria }) });
    if (input.advice === undefined) return required;
    try { return repairPacket({ ...required, advice: input.advice }); }
    catch { return required; } // The required packet already passed the same validation.
  });
}

const defaultPort = 11434;
const MAX_REPLY = 512 * 1024;
const MAX_PACKET = 64 * 1024;
const MAX_OUTPUT = 64 * 1024;
type InferenceLimit = { kind: "generation-limit" | "timeout"; inputTokens: number | null; outputTokens: number | null };
class InferenceBoundary extends Error {
  readonly receipt: InferenceLimit;
  constructor(receipt: InferenceLimit) {
    super(receipt.kind === "timeout" ? "local worker inference timed out" : "local worker exhausted its generation allowance");
    this.receipt = receipt;
  }
}
const tokenCount = (value: unknown, limit: number) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= limit ? value : null;

function integer(value: unknown, minimum: number, maximum: number, label: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum)
    throw new Error(`invalid local worker ${label}`);
  return value;
}

export function repairPacket(raw: unknown): LocalRepairPacket {
  const value = object(raw), model = text(value.model, "local model", 200), modelDigest = text(value.modelDigest, "local model digest", 71);
  if (!/^(?:sha256:)?[0-9a-f]{64}$/u.test(modelDigest) || !/^[\w.:/-]+$/u.test(model)) throw new Error("invalid local model identity");
  if (value.thinking !== undefined && typeof value.thinking !== "boolean") throw new Error("invalid local worker thinking mode");
  const source = value.source;
  if (typeof source !== "string" || Buffer.from(source, "utf8").toString("utf8") !== source || Buffer.byteLength(source) > 32 * 1024 || source.includes("\0"))
    throw new Error("invalid local worker source");
  const packet = { model, modelDigest: modelDigest.replace(/^sha256:/u, ""), source,
    ...(value.localPort === undefined ? {} : { localPort: integer(value.localPort, 1024, 65535, "loopback port") }),
    ...(value.thinking ? { thinking: true as const } : {}),
    goal: text(value.goal, "repair goal", 4000), interfaces: text(value.interfaces, "required interfaces", 6000),
    diagnostic: text(value.diagnostic, "repair evidence", 4000),
    ...(value.advice === undefined ? {} : { advice: text(value.advice, "verified optional advice", 4096) }), path: text(value.path, "candidate path", 1024),
    timeoutMs: integer(value.timeoutMs, 1, 180000, "deadline"),
    contextLimit: integer(value.contextLimit, 1024, 32768, "context limit"),
    outputLimit: integer(value.outputLimit, 1, 8192, "output allowance") };
  const allowance = packet.contextLimit - packet.outputLimit - 512;
  if (Buffer.byteLength(JSON.stringify(packet)) > MAX_PACKET ||
      Buffer.byteLength(inferenceContext(packet)) > allowance) throw new Error("local-worker-context-does-not-fit");
  return packet;
}

function inferenceContext(packet: LocalRepairPacket) {
  return JSON.stringify({ path: packet.path, goal: packet.goal, interfaces: packet.interfaces,
    diagnostic: packet.diagnostic, source: packet.source,
    ...(packet.advice === undefined ? {} : { optionalVerifiedAdvice: packet.advice }) });
}

/** Byte headroom in the same envelope used for local inference. */
export function repairOptionalContextBytes(packet: LocalRepairPacket) {
  return packet.contextLimit - packet.outputLimit - 512 - Buffer.byteLength(inferenceContext(packet));
}

async function reply(boundary: string, path: string, signal: AbortSignal, body?: unknown) {
  const response = await fetch(boundary + path, { signal, redirect: "error",
    ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (!response.ok || !response.body) throw new Error("local worker endpoint unavailable");
  const reader = response.body.getReader();
  const pieces: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > MAX_REPLY) throw new Error("local worker response exceeds limit");
      pieces.push(result.value);
    }
  } finally { await reader.cancel(); }
  return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(pieces))));
}

export async function proposeLocalRepair(input: LocalRepairPacket) {
  const packet = repairPacket(input), signal = AbortSignal.timeout(packet.timeoutMs);
  const boundary = `http://127.0.0.1:${packet.localPort ?? defaultPort}`;
  const verifyIdentity = async () => {
    const { models } = await reply(boundary, "/api/tags", signal);
    if (!Array.isArray(models) || !models.some(row => row?.name === packet.model &&
      typeof row.digest === "string" && row.digest.replace(/^sha256:/u, "") === packet.modelDigest &&
      !row.remote_host && !row.remote_model))
      throw new Error("local worker installed model identity differs");
  };
  let response: Awaited<ReturnType<typeof reply>>;
  try {
    await verifyIdentity();
    response = await reply(boundary, "/api/chat", signal, {
      model: packet.model, stream: false, think: packet.thinking === true,
      options: { temperature: 0, num_ctx: packet.contextLimit, num_predict: packet.outputLimit },
      format: { type: "object", additionalProperties: false, required: ["source"], properties: { source: { type: "string" } } },
      messages: [{ role: "system", content: "Propose the full replacement source for the supplied file. Keep its public interface. Return only a JSON object with a source string. Do not request or perform tools." },
        { role: "user", content: inferenceContext(packet) }],
    });
    await verifyIdentity();
  } catch (error) {
    if (signal.aborted && (error === signal.reason || error instanceof DOMException && error.name === "AbortError"))
      throw new InferenceBoundary({ kind: "timeout", inputTokens: null, outputTokens: null });
    throw error;
  }
  if (response.model !== packet.model || response.done !== true)
    throw new Error("local worker result identity or completeness unavailable");
  const inputTokens = tokenCount(response.prompt_eval_count, packet.contextLimit);
  const outputTokens = tokenCount(response.eval_count, packet.outputLimit);
  if (response.done_reason === "length") {
    throw new InferenceBoundary({ kind: "generation-limit", inputTokens, outputTokens });
  }
  const message = object(response.message);
  if (packet.thinking && (typeof message.thinking !== "string" || !message.thinking.trim()))
    throw new Error("local worker thinking was not observed");
  const proposal = object(JSON.parse(text(message.content, "local repair response", 40 * 1024)));
  if (Object.keys(proposal).length !== 1 || typeof proposal.source !== "string" || Buffer.from(proposal.source, "utf8").toString("utf8") !== proposal.source ||
      Buffer.byteLength(proposal.source) > 32 * 1024 || proposal.source.includes("\0")) throw new Error("local worker proposal invalid");
  return { path: packet.path, source: proposal.source, model: packet.model, modelDigest: packet.modelDigest, inputTokens, outputTokens };
}

const directoryFor = (stateDirectory: string, id: string) => join(stateDirectory, digest({ kind: "local-repair", id }).slice(7));

function readLocalRepairRequest(dir: string, dispatch: DispatchIntent) {
  const request = object(JSON.parse(narrativeFile(dir, "request.json", 128 * 1024)));
  if (request.id !== dispatch.id || request.retainStdoutDigest !== true || typeof request.stdin !== "string")
    throw new Error("local worker original request changed");
  const packet = repairPacket(JSON.parse(request.stdin));
  if (request.stdin !== JSON.stringify(packet) || dispatch.packetDigest !== digest(packet))
    throw new Error("local worker original request changed");
  const requestDigest = digest(request);
  if (dispatch.handle && dispatch.handle !== requestDigest) throw new Error("local worker request identity differs");
  return { packet, requestDigest };
}

/** The proposal is a local artifact, bound to the settled command owner receipt and its stdout bytes. */
export function settledLocalRepair(stateDirectory: string, dispatch: DispatchIntent) {
  if (dispatch.state !== "settled" || !dispatch.receipt || !dispatch.cleanupReceipt) throw new Error("local worker settlement unconfirmed");
  const dir = directoryFor(stateDirectory, dispatch.id), { packet, requestDigest } = readLocalRepairRequest(dir, dispatch);
  const { receipt } = observeCommand(dir, requestDigest);
  if (receipt?.cleanup !== "confirmed" || digest(receipt) !== dispatch.receipt ||
      digest({ requestDigest, cleanup: receipt.cleanup }) !== dispatch.cleanupReceipt)
    throw new Error("local worker receipt changed");
  if (receipt.state !== "succeeded") {
    let limit: InferenceLimit | undefined;
    if (receipt.state === "failed" && receipt.stdoutDigest) {
      try {
        const bytes = narrativeFile(dir, "stdout.log", 512);
        const row = object(JSON.parse(bytes));
        if (`sha256:${createHash("sha256").update(bytes).digest("hex")}` === receipt.stdoutDigest &&
            (row.kind === "generation-limit" ||
              row.kind === "timeout" && row.inputTokens === null && row.outputTokens === null) && Object.keys(row).length === 3) {
          const count = (value: unknown, maximum: number) => value === null ? null : integer(value, 0, maximum, "token count");
          limit = { kind: row.kind, inputTokens: count(row.inputTokens, packet.contextLimit), outputTokens: count(row.outputTokens, packet.outputLimit) };
        }
      } catch { /* Retain the original failure without unverified usage. */ }
    }
    return { receipt, packet, proposal: null, artifact: "absent" as const, limit };
  }
  try {
    const output = narrativeFile(dir, "stdout.log", MAX_OUTPUT);
    if (!receipt.stdoutDigest || `sha256:${createHash("sha256").update(output).digest("hex")}` !== receipt.stdoutDigest)
      throw new Error("local worker proposal bytes changed");
    const result = object(JSON.parse(output));
    const { source, path, model, modelDigest, inputTokens, outputTokens } = result;
    if (Object.keys(result).length !== 6 || path !== packet.path || model !== packet.model || modelDigest !== packet.modelDigest ||
        typeof source !== "string" || source.includes("\0") || Buffer.byteLength(source) > 32 * 1024 ||
        Buffer.from(source).toString("utf8") !== source) throw new Error("local worker proposal identity changed");
    const tokens = (value: unknown, limit: number) => value === null ? null : integer(value, 0, limit, "token count");
    return { receipt, packet, artifact: "sealed" as const, proposal: { source, path, model, modelDigest,
      inputTokens: tokens(inputTokens, packet.contextLimit), outputTokens: tokens(outputTokens, packet.outputLimit) } };
  } catch {
    return { receipt, packet, proposal: null, artifact: "unavailable" as const };
  }
}

/** Reconciliation reads the immutable saved request and never needs the current project files. */
export function observeLocalRepair(stateDirectory: string, dispatch: DispatchIntent): WorkerReadback {
  const dir = directoryFor(stateDirectory, dispatch.id);
  if (!existsSync(join(dir, "request.json"))) return { state: "unknown" };
  const { requestDigest } = readLocalRepairRequest(dir, dispatch);
  const status = observeCommand(dir, requestDigest);
  if (status.state === "pending") return { state: "pending", handle: requestDigest };
  const receipt = status.receipt;
  if (!receipt || receipt.state === "unknown" || receipt.cleanup !== "confirmed") return { state: "unknown" };
  return { state: "terminal", outcomeReceipt: digest(receipt), cleanupReceipt: digest({ requestDigest, cleanup: receipt.cleanup }) };
}

export function localRepairWorker(stateDirectory: string, input: LocalRepairPacket, runtime?: DesktopRuntime,
    deadlineAt?: number): BoundedWorker {
  const packet = repairPacket(input);
  const program = fileURLToPath(import.meta.url);
  return {
    async send(dispatch) {
      if (dispatch.packetDigest !== digest(packet)) throw new Error("local worker packet changed");
      const deadlineMs = Math.min(packet.timeoutMs + 5000, deadlineAt === undefined ? Infinity : deadlineAt - Date.now());
      const refused = (reason: string): WorkerObservation => ({
        state: "not-started", outcomeReceipt: digest({ id: dispatch.id, reason }),
        cleanupReceipt: digest({ id: dispatch.id, state: "never-submitted" }),
      });
      if (deadlineMs < 1) return refused("deadline-expired");
      try { mkdirSync(stateDirectory, { recursive: true, mode: 0o700 }); }
      catch { return refused("private-state-unavailable"); }
      const launched = submitCommand(directoryFor(stateDirectory, dispatch.id), {
        id: dispatch.id, stdin: JSON.stringify(packet), retainStdoutDigest: true,
        operation: { cwd: runtime?.root ?? stateDirectory, argv: [process.execPath, program, "--infer"], env: {}, effect: "local", expectedExitCodes: [0] },
        outputLimit: MAX_OUTPUT, deadlineMs, ...(runtime ? { runtime } : {}) });
      return { state: "pending", handle: launched.requestDigest };
    },
    async observe(dispatch) {
      if (dispatch.packetDigest !== digest(packet)) throw new Error("local worker packet changed");
      return observeLocalRepair(stateDirectory, dispatch);
    },
  };
}

if (process.argv[2] === "--infer" && process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const pieces: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_PACKET) throw new Error("oversized local worker input");
      pieces.push(bytes);
    }
    const output = JSON.stringify(await proposeLocalRepair(repairPacket(JSON.parse(Buffer.concat(pieces).toString("utf8"))))) + "\n";
    if (Buffer.byteLength(output) > MAX_OUTPUT) throw new Error("local worker serialized proposal exceeds limit");
    process.stdout.write(output);
  } catch (error) {
    if (error instanceof InferenceBoundary) process.stdout.write(JSON.stringify(error.receipt) + "\n");
    process.stderr.write("local-repair-worker-failed\n");
    process.exitCode = 1;
  }
}
