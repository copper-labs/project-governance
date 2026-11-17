import { realpathSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { digest, fileDigest, object } from "./core.ts";
import { checkRunRoot } from "./check-run.ts";
import { claimCheckPayload, CheckPayloadBusy } from "./check-payload.ts";
import { inspectCheckRun, readCheckPayloadAvailability, readCheckRecord, type CheckPayloadAvailability } from "./check-status.ts";
import { checkSummary } from "./check-summary.ts";
import { observeCommand } from "./process-owner.ts";
import { DecisionRuntime, type DecisionRuntimeOptions } from "./decision-runtime.ts";
import { loadProfileDecisionSettings } from "./decision-settings.ts";
import { decisionTaskContext, decisionTaskPurpose } from "./decision-task-context.ts";
import { resolveDecisionScope } from "./decision-scope.ts";
import { contextStateRoot } from "./context-command.ts";
import { outputSelection, captureOutput } from "./decision-output-advice.ts";
import { recordEntryExposure } from "./decision-episodes.ts";
import type { DecisionOptions } from "./decisions.ts";
import type { LongLogPilot } from "./decision-log-filter.ts";

const unavailableEpisode = { status: "unavailable" as const, reason: "original-check-payload-unavailable" };

/** Explicit raw-output delivery, also reached by foreground check --summary. Status stays passive. */
export async function checkOutput(id: string, workspace: string, options: DecisionRuntimeOptions & { root?: string; pilot?: LongLogPilot } = {}) {
  const root = realpathSync(options.root ?? checkRunRoot()), directory = join(root, id);
  const observed = inspectCheckRun(id, root);
  if (observed.state !== "terminal") return observed;
  const result = object(observed.result), intent = readCheckRecord(join(directory, "run.json"));
  if (realpathSync(directory) !== directory || intent?.root !== realpathSync(workspace) || result.run_directory !== directory)
    throw new Error("Check output workspace binding differs");
  const dispatch = readCheckRecord(join(directory, "dispatch.json"));
  if (dispatch && (dispatch.id !== id || dispatch.root !== workspace || digest(dispatch.plan) !== digest(intent.plan)))
    throw new Error("Check output dispatch binding differs");
  const unavailable = (payload_availability: CheckPayloadAvailability, episode: ReturnType<typeof recordEntryExposure> = unavailableEpisode) => ({ run_id: id, state: "terminal", status: result.status,
    result: checkSummary(result, false), payload_availability, outputs: [],
    coverage: { note: "Original check output is unavailable." }, episode });
  const readAvailability = () => readCheckPayloadAvailability(directory, result);
  const initial = readAvailability() ?? observed.payload_availability;
  if (initial) return unavailable(initial);
  let protection: Disposable | undefined;
  try { protection = claimCheckPayload(directory, "reader"); }
  catch (error) {
    const reason = error instanceof CheckPayloadBusy ? "busy" : (error as NodeJS.ErrnoException).code ? "unreadable" : "invalid";
    return unavailable(readAvailability() ?? { state: "unknown", reason });
  }
  using reader = protection;
  const availabilityAfterClaim = readAvailability();
  if (availabilityAfterClaim) return unavailable(availabilityAfterClaim);
  const task = dispatch?.decisionContext ? decisionTaskContext(dispatch.decisionContext, workspace) : null;
  const scope = task ? resolveDecisionScope(workspace, {}, task) : null;
  const settings = loadProfileDecisionSettings(workspace), stateRoot = contextStateRoot(workspace);
  const runtime = new DecisionRuntime(settings, stateRoot, options);
  const outputs = [], decisions: string[] = [];
  let eligible = 0;
  let availability: CheckPayloadAvailability | undefined;
  commands: for (const rawPack of result.results as unknown[]) {
    const pack = object(rawPack), packDirectory = join(directory, digest(pack.pack_id).slice(7));
    for (const raw of pack.commands as unknown[]) {
      const command = object(raw);
      if (!command.request_digest || !command.command_receipt) continue;
      eligible++;
      if (outputs.length >= 8) continue;
      availability = readAvailability();
      if (availability) break commands;
      try {
        const retained = object(command.command_receipt);
        const commandDirectory = dirname(String(retained.log));
        if (dirname(commandDirectory) !== packDirectory || !/^command-\d+$/u.test(commandDirectory.split("/").at(-1)!) ||
            realpathSync(commandDirectory) !== commandDirectory || realpathSync(String(retained.log)) !== retained.log)
          throw new Error("Check output is not a bound native stream");
        const request = readCheckRecord(join(commandDirectory, "request.json"));
        if (!request || digest(request) !== command.request_digest || object(request.operation).cwd !== workspace ||
            request.id !== `${id}:${pack.pack_id}:${commandDirectory.split("-").at(-1)}`) throw new Error("Check command binding differs");
        const native = observeCommand(commandDirectory, String(command.request_digest));
        if (native.state !== "terminal" || !native.receipt || digest(native.receipt) !== digest(retained)) throw new Error("Check native result changed");
        const before = captureOutput(native.receipt.log);
        availability = readAvailability();
        if (availability) break commands;
        const selection = await outputSelection(runtime, native.receipt, scope, {
          task: task ? decisionTaskPurpose(task) : "Task context unavailable; preserve ordinary output.",
          eventId: `check-output:${id}:${command.request_digest}`, policyDigest: settings.configDigest,
          environment: "check-output", revision: task?.revision ?? "unbound", ...(options.pilot ? { pilot: options.pilot } : {}) });
        if (selection.decision?.receiptId) decisions.push(selection.decision.receiptId);
        outputs.push({ pack_id: pack.pack_id, request_digest: command.request_digest, ...selection });
        const after = captureOutput(native.receipt.log);
        availability = readAvailability();
        if (availability) break commands;
        if (digest(before) !== digest(after) || digest(readCheckRecord(join(directory, "result.json"))) !== digest(result) ||
            loadProfileDecisionSettings(workspace).configDigest !== settings.configDigest) throw new Error("Check output changed during selection");
      } catch (error) {
        const { code, path } = error as NodeJS.ErrnoException;
        availability = code === "ENOENT" && path?.startsWith(`${directory}/`) ? readAvailability() : undefined;
        if (availability && availability.state !== "unknown") break commands;
        throw error;
      }
    }
  }
  availability ??= readAvailability();
  const exposure = { reached: true, task: scope ? "bound" : "unavailable", binding: dispatch?.taskBinding ?? null, used: null,
    outputs: outputs.map(({ selection, ...output }) => ({ requestDigest: output.request_digest, reason: output.reason,
      called: output.decision?.providerCalled ?? (output.decision ? null : false), delivered: !availability && output.delivered, deliveredBytes: availability ? 0 : selection?.bytes ?? 0,
      originalBytes: output.source.totalBytes, receiptId: output.decision?.receiptId ?? null })),
    omittedCommands: eligible - outputs.length, additionalReads: "unobserved", acceptedOutcome: "unknown",
    totalModelTokens: null, outsideEntryActivity: "unknown", ...(availability ? { payload_availability: availability } : {}) };
  const episode = recordEntryExposure(stateRoot, { caller: "check-output", entryKind: "check-output", scope,
    native: { runId: id, resultDigest: digest(result), resultFileDigest: fileDigest(join(directory, "result.json")), status: result.status }, exposure, decisions });
  if (availability) return unavailable(availability, episode);
  return { run_id: id, state: "terminal", status: result.status, result: checkSummary(result), outputs,
    coverage: { omittedCommands: eligible - outputs.length, note: "At most eight command streams are projected; complete streams remain at their original references." }, episode };
}
