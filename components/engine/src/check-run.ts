import { RELEASE_VERSION } from "./release-version.ts";
import { checkObservationContext, type CheckObservationContext } from "./check-observation-context.ts";
import { projectRunMetric } from "./telemetry-projection.ts";
import type { RunMetric } from "./check-telemetry.ts";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { digest, durableJson, fileDigest } from "./core.ts";
import { materializeChangePacket, PacketCaptureError } from "./change-packet.ts";
import { captureCheckPacket, recordCheckPayload } from "./check-payload.ts";
import { commandCredentialNames, resolveCommandArgv } from "./command-argv.ts";
import { runNativeCheckCommand } from "./native-check-command.ts";
import { checkCancellationRequested } from "./check-cancellation.ts";
import { processFingerprint } from "./process-owner.ts";
import { inspectEvidenceManifest } from "./evidence-manifest.ts";
import { executeChecks } from "./check-execution.ts";
import type { BuiltinCheckRequest } from "./builtin-checks.ts";
import type { Packs } from "./pack-configuration.ts";
import type { ValidationPlan } from "./planning.ts";
import { prepareLintInputs } from "./lint-inputs.ts";
import { runtimeExecutionIdentity } from "./runtime-execution-identity.ts";
import { assertDesktopGitConfiguration } from "./desktop-git-configuration.ts";
import { desktopCheckPolicyDigest } from "./desktop-check-sandbox.ts";

const lintAdapter = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./lint-adapter.ts" : "./lint-adapter.js", import.meta.url));

/** The owning runner persists its diagnostic before the worker handles this fixed failure. */
export class CheckRunFailure extends Error {
  readonly preparationFailed: boolean;
  constructor(directory: string, preparationFailed: boolean) {
    super(`Check execution incomplete; evidence retained at ${directory}`); this.preparationFailed = preparationFailed;
  }
}

/** Keep check evidence outside the source tree so subsequent scans cannot select their own output. */
export function checkRunRoot(state = process.env["XDG_STATE_HOME"] ?? join(homedir(), ".local", "state")): string {
  if (!isAbsolute(state)) throw new Error("XDG_STATE_HOME must be absolute");
  return join(state, "project-governance", "check-runs");
}
/** Persist intent before dispatch and terminal evidence afterwards; interruption leaves an explicitly unfinished run. */
export async function runChecks(packs: Packs, plan: ValidationPlan, request: Omit<BuiltinCheckRequest, "id">, options: { root?: string; deadlineMs?: number; deadlineAt?: number; reservedRunId?: string; checkSandbox?: string; checkTools?: Record<string, string> } & CheckObservationContext = {}) {
  checkObservationContext(options.trigger, options.expectedStatus);
  const parent = options.root ?? checkRunRoot(); mkdirSync(parent, { recursive: true, mode: 0o700 });
  const checkRunsRoot = realpathSync(parent);
  const id = options.reservedRunId ?? randomUUID();
  if (!/^[0-9a-f-]{36}$/u.test(id)) throw new Error("Invalid reserved check identity");
  const directory = join(checkRunsRoot, id);
  if (!options.reservedRunId) mkdirSync(directory, { mode: 0o700 });
  const startedAt = new Date().toISOString(), deadlineMs = options.deadlineMs ?? 300_000;
  const executionIdentity = runtimeExecutionIdentity();
  const checkPolicy = options.checkSandbox === undefined ? {} : { check_policy_digest: desktopCheckPolicyDigest(options.checkSandbox) };
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0 || deadlineMs > 86_400_000) throw new Error("Invalid check timeout");
  const deadline = options.deadlineAt ?? Date.now() + deadlineMs;
  if (!Number.isSafeInteger(deadline) || deadline <= 0) throw new Error("Invalid check deadline");
  durableJson(join(directory, "run.json"), { version: 1, id, ...executionIdentity, ...checkPolicy, root: request.subject.root, started_at: startedAt, ...(options.trigger ? { trigger: options.trigger } : {}), ...(options.expectedStatus ? { expected_status: options.expectedStatus } : {}), state: "running", owner: { pid: process.pid, fingerprint: processFingerprint(process.pid) }, plan, scope: request.scope, packs_digest: digest(JSON.parse(JSON.stringify(packs))) });
  let prepared = false;
  try {
    if (options.checkSandbox !== undefined) assertDesktopGitConfiguration(request.subject.root);
    const packet = materializeChangePacket(request.subject.root, request.scope, join(directory, "packet"));
    prepared = true;
    let captured: ReturnType<typeof captureCheckPacket> | undefined;
    try { captured = captureCheckPacket(directory, request.scope); }
    catch { /* A check can still run when its files cannot be enrolled for retention. */ }
    const cancelled = () => checkCancellationRequested(directory, id);
    const result = await executeChecks(packs, plan, { ...request, registry: packs, checkRunsRoot }, undefined, async (entry, packId, index) => {
      const packDirectory = join(directory, digest(packId).slice(7)); mkdirSync(packDirectory, { recursive: true, mode: 0o700 });
      const evidence = join(packDirectory, "evidence"); mkdirSync(evidence, { recursive: true, mode: 0o700 });
      const lint = packs[packId]?.lint === undefined ? null : prepareLintInputs(request.subject, request.scope, packs[packId]!.lint, packId, evidence, packs[packId]!._source);
      const command = resolveCommandArgv(entry, { stage: request.stage,
        ...(request.commit ? { commit_message_file: request.commit.path } : {}),
        ...(request.pullRequest ? { pr_body_file: request.pullRequest.path, pr_title: request.pullRequest.title } : {}) });
      const credentialEnv = commandCredentialNames(entry);
      // A declared lint backend can use the adapter from this generation inside the same supervised command lane.
      const bundledLint = lint && command.length === 3 && command[0] === "lint-adapter" && command[1] === "--pack" && command[2] === packId;
      if (bundledLint && credentialEnv.length) throw new Error("The bundled lint adapter cannot request credentials");
      const argv = bundledLint ? [process.execPath, lintAdapter, "--pack", packId] : command;
      const result = await runNativeCheckCommand({ directory: join(packDirectory, `command-${index}`), id: `${id}:${packId}:${index}`, root: request.subject.root,
        ...(options.checkSandbox === undefined ? {} : { sandbox: { profile: options.checkSandbox, evidence } }),
        argv, credentialEnv, deadlineMs: Math.max(1, Math.min(deadlineMs, deadline - Date.now())), cancelled, env: { ...packet.env, ...(lint?.env ?? {}), ...options.checkTools, GOVERNANCE_WORK_ID: request.workId ?? "", PROJECT_GOVERNANCE_RUN_ID: id, PROJECT_GOVERNANCE_EVIDENCE_ROOT: evidence } });
      if (!lint || result.status === "failed" && (result.process_failure || result.failure_kind === "credential-unavailable")) return result;
      const raw = JSON.parse(result.stdout), files = lint.value.snapshots.map(entry => ({ path: entry.path, sha256: entry.sha256 }));
      if (raw.input_manifest?.status !== "complete" || digest(raw.input_manifest.files) !== digest(files)) throw new Error("Lint result does not cover its captured inputs");
      return { ...result, input_manifest: raw.input_manifest, lint_evidence: raw.lint_evidence };
    }, packId => inspectEvidenceManifest(join(directory, digest(packId).slice(7), "evidence"), request.scope.subject_digest, request.assets.schema("evidence-manifest")), cancelled, () => Date.now() >= deadline);
    const receipt = { version: 1, kind: "project-governance-check-run", ...executionIdentity, ...result, ...checkPolicy, duration_ms: Date.now() - Date.parse(startedAt), run_id: id, run_directory: directory, started_at: startedAt, ended_at: new Date().toISOString() };
    // Terminal readers must see the inventory before they decide whether to register a reader.
    if (captured) {
      try { recordCheckPayload(directory, receipt, captured); }
      catch { /* Missing inventory protects the original payload, regardless of the check outcome. */ }
    }
    durableJson(join(directory, "result.json"), receipt);
    try { const metric: RunMetric = { version: 1, ...(options.trigger ? { trigger: options.trigger } : {}), ...(options.expectedStatus ? { expected_status: options.expectedStatus } : {}), run_id: id, workspace: request.subject.root, stage: plan.stage, runtime_version: RELEASE_VERSION,
      archive_digest: executionIdentity.archiveDigest,
      status: receipt.status, termination_reason: receipt.termination_reason ?? "completed", duration_ms: receipt.duration_ms, started_at: startedAt, ended_at: receipt.ended_at,
      pack_count: receipt.results.length, command_count: receipt.results.reduce((sum, pack) => sum + pack.commands.length, 0), blocked_pack_count: Object.keys(receipt.blocked).length,
      result_digest: fileDigest(join(directory, "result.json")) };
      durableJson(join(directory, "metrics.json"), metric);
      projectRunMetric(parent, metric); }
    catch { /* Terminal execution evidence remains authoritative; telemetry reports the missing projection. */ }
    return receipt;
  } catch (error) {
    durableJson(join(directory, "failure.json"), { version: 1, id, ...executionIdentity, status: "failed",
      reason: prepared ? "check-orchestration-incomplete" : "change-packet-capture-failed", phase: prepared ? "execution" : "packet-capture",
      ...(!prepared ? { commands_started: false } : {}), ...(error instanceof PacketCaptureError ? { capture: error.capture } : {}), ended_at: new Date().toISOString() });
    throw new CheckRunFailure(directory, !prepared);
  }
}
