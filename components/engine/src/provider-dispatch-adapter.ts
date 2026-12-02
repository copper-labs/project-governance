/** The task controller can hand one read-only assignment to the existing native command owner. */
import { lstatSync } from "node:fs";
import { DispatchController, type DispatchIntent } from "../../harness/src/controller/dispatch.ts";
import type { Store } from "../../harness/src/store/store.ts";
import type { BoundedWorker, WorkerReadback } from "./controller-execution.ts";
import { UnsentDispatchRefusal } from "./controller-execution.ts";
import { digest } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { observeCommand, type CommandRequest } from "./process-owner.ts";
import { readProviderAdmission } from "./provider-admission.ts";
import { providerJobIdentity, submitProviderJob, type ProviderJobRequest } from "./provider-job.ts";
import { hasConfirmedCommandCleanup } from "./command-owner-recovery.ts";
import { providerTelemetry } from "./provider-telemetry.ts";

export interface NativeProviderSpan {
  operationId: string; stage: string; item: string; revision: number; planDigest: string;
  execution: "remote-model"; provider: "claude" | "codex"; model: string; requestedEffort: string; speed?: "fast" | "standard";
  state: "succeeded" | "failed" | "cancelled";
  startedAt: string; endedAt: string; elapsedMs: number;
  inputTokens: number | null; outputTokens: number | null;
  cacheReadTokens: number | null; cacheCreationTokens: number | null;
  modelUsage?: { model: string; inputTokens: number | null; outputTokens: number | null }[];
  usageIncomplete?: true;
}

export const guardedProviderPacketDigest = (request: Readonly<ProviderJobRequest>) => providerJobIdentity(request);
type DesignProviderSpan = Omit<NativeProviderSpan, "planDigest"> & { planDigest: null; briefDigest: string };

export function guardedProviderDispatchWorker(directory: string, input: ProviderJobRequest, grant: string,
    scope: Readonly<{ routeId: string; resource: string; stage: string }>) {
  const request = structuredClone(input), packet = guardedProviderPacketDigest(request);
  const { routeId, resource, stage } = scope;
  if (!request.admission || !request.decision || !request.assignment || request.access !== "reader" ||
      request.provider !== "claude" || request.dataDestination !== "cloud-allowed" || !request.model || !request.effort ||
      !/^sha256:[a-f0-9]{64}$/u.test(grant) || !routeId || !resource || !/^[\w.-]{1,100}$/u.test(stage))
    throw new Error("controller-provider-guard-required");
  const binding = request.decision;
  const assertBinding = (intent: DispatchIntent) => {
    if (intent.id !== request.id || intent.taskId !== binding.taskId || String(intent.taskVersion) !== binding.revision ||
        intent.grant !== grant || intent.packetDigest !== packet || intent.routeId !== routeId || intent.resource !== resource)
      throw new Error("controller-provider-assignment-changed");
  };
  const assertGrant = (intent: DispatchIntent) => {
    assertBinding(intent);
    try {
      const admitted = readProviderAdmission(request, directory), selected = admitted?.binding.operatorOverride;
      if (admitted?.bindingDigest === grant && selected?.model === request.model && selected?.effort === request.effort) return;
    } catch { /* This preflight runs before native submission. */ }
    throw new UnsentDispatchRefusal("controller-provider-grant-changed");
  };
  const readNative = (intent: DispatchIntent) => {
    assertBinding(intent);
    let command: CommandRequest;
    try { command = JSON.parse(narrativeFile(directory, "request.json", 4 * 1024 * 1024)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const native = digest(command), observed = command.decisionBinding;
    if (command.id !== intent.id || command.provider?.kind !== request.provider || !command.provider.guard ||
        command.provider.model !== request.model || command.provider.effort !== request.effort ||
        observed?.submissionDigest !== packet || observed.admissionPath !== request.admission ||
        observed.admission?.bindingDigest !== grant || digest(observed.admission.binding) !== grant ||
        (intent.handle && intent.handle !== native)) throw new Error("controller-original-provider-request-changed");
    return { native, ...observeCommand(directory, native) };
  };
  const worker: BoundedWorker = {
    async send(intent) {
      assertBinding(intent);
      try { assertGrant(intent); }
      catch (error) {
        if (!(error instanceof UnsentDispatchRefusal)) throw error;
        const refusal = { operation: intent.id, packet, grant, state: "refused-before-native-submit" };
        return { state: "not-started", outcomeReceipt: digest(refusal), cleanupReceipt: digest({ ...refusal, launched: false }) };
      }
      try {
        const command = await submitProviderJob(directory, request);
        return { state: "pending", handle: command.requestDigest };
      } catch (error) {
        // Only the original caller can prove its own submission failed before the command owner was created.
        if (!intent.design || lstatSync(directory, { throwIfNoEntry: false })) throw error;
        const refusal = { operation: intent.id, packet, grant, state: "refused-before-command-reservation" };
        return { state: "not-started", outcomeReceipt: digest(refusal), cleanupReceipt: digest({ ...refusal, launched: false }) };
      }
    },
    async observe(intent): Promise<WorkerReadback> {
      const state = readNative(intent), receipt = state?.receipt;
      if (state?.state === "pending") return { state: "pending", handle: state.native };
      if (!receipt || receipt.state === "unknown") return { state: "unknown" };
      return { state: "terminal", outcomeReceipt: digest(receipt),
        cleanupReceipt: hasConfirmedCommandCleanup(directory, receipt) ? digest({ requestDigest: state!.native, receipt: digest(receipt) }) : null };
    },
  };
  function recordTrace(store: Store, controller = new DispatchController(store)) {
    const settled = controller.settledOperation(binding.taskId, request.id);
    if (!settled || settled.notStarted || settled.state !== "settled") return null;
    const kind = settled.design ? "design-provider-observed" : "native-provider-observed";
    const identity = digest({ kind, operation: settled.id });
    const original = store.readEvent(identity);
    if (original) {
      assertBinding(settled);
      if (original.taskId !== settled.taskId || original.kind !== kind ||
          (original.detail as NativeProviderSpan).stage !== stage) throw new Error("controller-native-trace-changed");
      return original.detail as NativeProviderSpan | DesignProviderSpan;
    }
    const state = readNative(settled), receipt = state?.receipt;
    if (!receipt || receipt.state === "unknown" || digest(receipt) !== settled.receipt ||
        digest({ requestDigest: state!.native, receipt: settled.receipt }) !== settled.cleanupReceipt)
      throw new Error("controller-native-trace-receipt-changed");
    const sample = providerTelemetry([{ directory, requestDigest: state!.native }]).samples[0];
    const usage = sample?.reportedUsage;
    const modelUsage = Object.entries(sample?.reportedModels ?? {}).map(([model, counts]) => ({
      model, inputTokens: counts.inputTokens ?? null, outputTokens: counts.outputTokens ?? null,
    }));
    const subject = settled.planDigest === null ? { planDigest: null, briefDigest: settled.design.briefDigest } : { planDigest: settled.planDigest };
    const observation: NativeProviderSpan | DesignProviderSpan = { operationId: settled.id, stage, item: settled.assignmentId,
      revision: settled.taskVersion, ...subject, execution: "remote-model", provider: "claude",
      model: request.model!, requestedEffort: request.effort!, state: receipt.state, startedAt: receipt.startedAt,
      endedAt: receipt.endedAt, elapsedMs: receipt.durationMs, inputTokens: usage?.["usage.input_tokens"] ?? null,
      outputTokens: usage?.["usage.output_tokens"] ?? null, cacheReadTokens: usage?.["usage.cache_read_input_tokens"] ?? null,
      cacheCreationTokens: usage?.["usage.cache_creation_input_tokens"] ?? null,
      ...(modelUsage.length ? { modelUsage } : {}),
      ...(!sample || sample.modelBreakdownIncomplete ? { usageIncomplete: true } : {}) };
    return store.atomic(() => {
      const recorded = store.readEvent(identity);
      if (recorded && (recorded.kind !== kind || recorded.taskId !== settled.taskId ||
          digest(recorded.detail) !== digest(observation))) throw new Error("controller-native-trace-changed");
      if (!recorded) store.appendEvent(settled.taskId, kind, observation, identity);
      return observation;
    });
  }
  return { ...worker, assertGrant, recordTrace };
}
