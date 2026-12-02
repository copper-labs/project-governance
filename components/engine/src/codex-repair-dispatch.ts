/** Reuse the supervised command owner for the isolated prompt-only native turn. */
import { fileURLToPath } from "node:url";
import { lstatSync } from "node:fs";
import { type DispatchIntent, DispatchController } from "../../harness/src/controller/dispatch.ts";
import type { Store } from "../../harness/src/store/store.ts";
import { createHash } from "node:crypto";
import { digest, object } from "./core.ts";
import { activeDesktopRuntime } from "./desktop-runtime.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { observeCommand, submitCommand, type CommandRequest } from "./process-owner.ts";
import type { NativeProviderSpan } from "./provider-dispatch-adapter.ts";
import { type BoundedWorker, UnsentDispatchRefusal } from "./controller-execution.ts";
import { assertCodexAccessAvailable, assertCodexTurnApproval, type CodexDesignPacket, type CodexRepairPacket } from "./codex-repair-native.ts";

export type CodexRepairJob = { codex: CodexRepairPacket; deadlineMs: number };
export type CodexDesignJob = { codex: CodexDesignPacket; deadlineMs: number };
type CodexJob = CodexRepairJob | CodexDesignJob;
type NativeUsage = Pick<NativeProviderSpan, "inputTokens" | "outputTokens" | "cacheReadTokens">;

function requestReadback(directory: string, intent: DispatchIntent) {
  let request: CommandRequest;
  try { request = JSON.parse(narrativeFile(directory, "request.json", 256 * 1024)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const nativeDigest = digest(request);
  if (request.id !== intent.id || !request.retainStdoutDigest || typeof request.stdin !== "string" ||
      (intent.handle && intent.handle !== nativeDigest)) throw new Error("desktop-remote-repair-native-request-changed");
  const packet = JSON.parse(request.stdin) as CodexJob["codex"];
  if (digest({ codex: packet, deadlineMs: request.deadlineMs }) !== intent.packetDigest) throw new Error("desktop-remote-repair-native-packet-changed");
  return { packet, nativeDigest, ...observeCommand(directory, nativeDigest) };
}

function codexTurnResult(directory: string, dispatch: DispatchIntent) {
  const native = requestReadback(directory, dispatch);
  if (!native?.receipt || native.state !== "terminal" || native.receipt.cleanup !== "confirmed" ||
      digest(native.receipt) !== dispatch.receipt ||
      digest({ requestDigest: native.nativeDigest, receipt: dispatch.receipt }) !== dispatch.cleanupReceipt)
    throw new Error("desktop-remote-repair-native-receipt-changed");
  if (native.receipt.state !== "succeeded") return { native, row: null };
  const bytes = narrativeFile(directory, "stdout.log", 64 * 1024);
  const row = object(JSON.parse(bytes)), packet = native.packet;
  if (`sha256:${createHash("sha256").update(bytes).digest("hex")}` !== native.receipt.stdoutDigest ||
      row.model !== packet.model || row.effort !== packet.effort || row.speed !== packet.speed)
    throw new Error("desktop-codex-native-result-changed");
  return { native, row };
}

export function codexRepairResult(directory: string, dispatch: DispatchIntent) {
  const { native, row } = codexTurnResult(directory, dispatch), { packet } = native;
  if ("workClass" in packet || row && (row.path !== packet.path || typeof row.source !== "string"))
    throw new Error("desktop-remote-repair-native-proposal-changed");
  return { native, proposal: row as (NativeUsage & { path: string; source: string }) | null };
}

export function codexDesignResult(directory: string, dispatch: DispatchIntent, workClass: CodexDesignPacket["workClass"]) {
  const { native, row } = codexTurnResult(directory, dispatch);
  if (!("workClass" in native.packet) || native.packet.workClass !== workClass ||
      row && (row.workClass !== workClass || typeof row.answer !== "string" || !row.answer.trim() || row.answer.includes("\0")))
    throw new Error("desktop-design-native-answer-changed");
  return { native, answer: row as (NativeUsage & { answer: string }) | null };
}

type NativeBinding = Readonly<{ id: string; taskId: string; revision: number; item: string; planDigest: string | null;
  stage: string; route: string; resource: string }>;

function codexTurnWorker(directory: string, job: CodexJob, grant: string, binding: NativeBinding) {
  const { codex: packet, deadlineMs } = job, packetDigest = digest(job);
  const design = "workClass" in packet;
  const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
  const program = fileURLToPath(new URL(`./codex-repair-native.${extension}`, import.meta.url));
  const assertBinding = (intent: DispatchIntent) => {
    if (intent.id !== binding.id || intent.taskId !== binding.taskId || intent.taskVersion !== binding.revision ||
        intent.planDigest !== binding.planDigest || intent.assignmentId !== binding.item || intent.grant !== grant ||
        intent.packetDigest !== packetDigest || intent.routeId !== binding.route || intent.resource !== binding.resource ||
        (design && (!intent.design || binding.stage !== packet.workClass)))
      throw new Error("desktop-remote-repair-native-binding-changed");
  };
  const assertGrant = (intent: DispatchIntent) => {
    assertBinding(intent);
    try { assertCodexTurnApproval(packet); }
    catch {
      throw new UnsentDispatchRefusal(design ? "desktop-design-native-permission-changed" : "desktop-remote-repair-permission-changed");
    }
    try { assertCodexAccessAvailable(packet.native, deadlineMs); }
    catch { throw new UnsentDispatchRefusal("desktop-codex-subscription-refresh-required"); }
  };
  const worker: BoundedWorker = {
    async send(intent) {
      assertBinding(intent);
      try {
        const runtime = activeDesktopRuntime(packet.workspace);
        if (!runtime) throw new Error("desktop-codex-native-runtime-unavailable");
        assertGrant(intent);
        const launched = submitCommand(directory, {
          id: intent.id, stdin: JSON.stringify(packet), retainStdoutDigest: true, runtime, deadlineMs, outputLimit: 64 * 1024,
          operation: { cwd: packet.workspace, argv: [process.execPath, program, design ? "--design" : "--repair",
            String(Math.max(1, deadlineMs - 500))], env: {}, effect: "local", expectedExitCodes: [0] },
        });
        return { state: "pending", handle: launched.requestDigest };
      } catch (error) {
        if (lstatSync(directory, { throwIfNoEntry: false })) throw error;
        const refusal = { operation: intent.id, packet: packetDigest, grant, state: "refused-before-command-reservation" };
        return { state: "not-started", outcomeReceipt: digest(refusal), cleanupReceipt: digest({ ...refusal, launched: false }) };
      }
    },
    async observe(intent) {
      assertBinding(intent);
      const native = requestReadback(directory, intent);
      if (native?.state === "pending") return { state: "pending", handle: native.nativeDigest };
      if (!native?.receipt || native.state === "unknown" || native.receipt.state === "unknown") return { state: "unknown" };
      const receipt = digest(native.receipt);
      return { state: "terminal", outcomeReceipt: receipt, cleanupReceipt: native.receipt.cleanup === "confirmed"
        ? digest({ requestDigest: native.nativeDigest, receipt }) : null };
    },
  };
  return { ...worker, assertGrant, assertBinding };
}

export function codexRepairWorker(directory: string, job: CodexRepairJob, grant: string,
    binding: NativeBinding & { planDigest: string }) {
  const worker = codexTurnWorker(directory, job, grant, binding), { codex: packet } = job;
  function recordTrace(store: Store) {
    const settled = new DispatchController(store).settledOperation(binding.taskId, binding.id);
    if (!settled || settled.planDigest === null || settled.notStarted || settled.state !== "settled") return null;
    worker.assertBinding(settled);
    const { native, proposal } = codexRepairResult(directory, settled), receipt = native.receipt;
    if (!receipt || receipt.state === "unknown") return null;
    const observation: NativeProviderSpan = {
      operationId: settled.id, stage: binding.stage, item: settled.assignmentId, revision: settled.taskVersion,
      planDigest: settled.planDigest, execution: "remote-model", provider: "codex", model: packet.model,
      requestedEffort: packet.effort, speed: packet.speed, state: receipt.state, startedAt: receipt.startedAt, endedAt: receipt.endedAt,
      elapsedMs: receipt.durationMs, inputTokens: proposal?.inputTokens ?? null, outputTokens: proposal?.outputTokens ?? null,
      cacheReadTokens: proposal?.cacheReadTokens ?? null, cacheCreationTokens: null,
    };
    const kind = "native-provider-observed", key = digest({ kind, operation: settled.id });
    return store.atomic(() => {
      const original = store.readEvent(key);
      if (original && (original.kind !== kind || original.taskId !== binding.taskId || digest(original.detail) !== digest(observation)))
        throw new Error("desktop-remote-repair-native-observation-changed");
      if (!original) store.appendEvent(binding.taskId, kind, observation, key);
      return observation;
    });
  }
  return { ...worker, recordTrace };
}

export function codexDesignWorker(directory: string, job: CodexDesignJob, grant: string,
    binding: Omit<NativeBinding, "planDigest" | "item">) {
  const worker = codexTurnWorker(directory, job, grant, { ...binding, planDigest: null, item: binding.id });
  const { codex: packet } = job;
  function recordTrace(store: Store, controller: DispatchController) {
    const settled = controller.settledOperation(binding.taskId, binding.id);
    if (!settled?.design || settled.notStarted || settled.state !== "settled") return null;
    worker.assertBinding(settled);
    const kind = "design-provider-observed", key = digest({ kind, operation: settled.id });
    const original = store.readEvent(key);
    if (original) {
      const row = object(original.detail);
      if (original.kind !== kind || original.taskId !== settled.taskId || row.operationId !== settled.id ||
          row.stage !== binding.stage || row.revision !== settled.taskVersion || row.briefDigest !== settled.design.briefDigest ||
          row.provider !== "codex" || row.model !== packet.model || row.requestedEffort !== packet.effort || row.speed !== packet.speed)
        throw new Error("desktop-design-native-observation-changed");
      return original.detail;
    }
    const { native, answer } = codexDesignResult(directory, settled, packet.workClass), receipt = native.receipt;
    if (!receipt || receipt.state === "unknown") return null;
    const observation = { operationId: settled.id, stage: binding.stage, item: settled.assignmentId, revision: settled.taskVersion,
      planDigest: null, briefDigest: settled.design.briefDigest, execution: "remote-model", provider: "codex", model: packet.model,
      requestedEffort: packet.effort, speed: packet.speed, state: receipt.state, startedAt: receipt.startedAt, endedAt: receipt.endedAt,
      elapsedMs: receipt.durationMs, inputTokens: answer?.inputTokens ?? null, outputTokens: answer?.outputTokens ?? null,
      cacheReadTokens: answer?.cacheReadTokens ?? null, cacheCreationTokens: null };
    return store.atomic(() => {
      const recorded = store.readEvent(key);
      if (recorded && (recorded.kind !== kind || recorded.taskId !== settled.taskId || digest(recorded.detail) !== digest(observation)))
        throw new Error("desktop-design-native-observation-changed");
      if (!recorded) store.appendEvent(settled.taskId, kind, observation, key);
      return observation;
    });
  }
  return { ...worker, recordTrace };
}
