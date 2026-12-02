#!/usr/bin/env node
import { acquireDesktopControllerReader } from "./runtime-reader.ts";
/** Private desktop transport verifies its installed generation before serving canonical tasks.
 * Durable dispatch receipts preserve uncertainty across lost replies and process replacement. */
import { realpathSync, existsSync, mkdirSync, openSync, writeSync, fsyncSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { enrollDesktopProject, openDesktopApplicationProject, desktopOperation, DESKTOP_CAPABILITIES, DESKTOP_APPLICATION_CAPABILITIES, DESKTOP_APPLICATION_CHECK_CAPABILITIES } from "./desktop-api-v1.ts";
import { isDesktopInstructionOperation } from "../../harness/src/model/project-instructions.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { randomUUID } from "node:crypto";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { activeDesktopRuntime, withDesktopRuntime } from "./desktop-runtime.ts";
import { inspectDesktopHooks } from "./desktop-hooks.ts";
import { digest, durableJson, object, text } from "./core.ts";
import { DESKTOP_CHECK_POLICY_REQUIRED, desktopCheckSandboxFromEnvironment, desktopCheckTools, requireDesktopCheckPolicy, validateDesktopCheckPolicyDigest } from "./desktop-check-sandbox.ts";
import { desktopGitEnvironment, DESKTOP_GIT_REFUSALS, isDesktopGitOverride } from "./desktop-git-configuration.ts";
import { desktopRetentionRefusals, isDesktopRetentionOperation } from "./desktop-check-retention.ts";
import { localMachineIdentity } from "./machine-identity.ts";
import { checkRunRoot } from "./check-run.ts";
import { readCheckRecord } from "./check-status.ts";
import { resumeDesktopQueuedCheck } from "./check-worker.ts";
import { desktopQueuedCheckWasWithdrawn, recordDesktopCheckNotStarted, withdrawDesktopQueuedCheck } from "./desktop-check-claim.ts";
import { Store } from "../../harness/src/store/store.ts";

/** One JSON request per line. The bound is enforced before buffering or JSON parsing. */
export async function* desktopFrames(stream: AsyncIterable<Buffer | string>) {
  let buffered = Buffer.alloc(0);
  for await (const chunk of stream) {
    let bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    while (bytes.length) {
      const newline = bytes.indexOf(10);
      const part = newline < 0 ? bytes : bytes.subarray(0, newline);
      if (buffered.length + part.length > 1024 * 1024) throw new Error("desktop-request-too-large");
      buffered = Buffer.concat([buffered, part]);
      if (newline < 0) break;
      if (buffered.length) yield JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffered));
      buffered = Buffer.alloc(0);
      bytes = bytes.subarray(newline + 1);
    }
  }
  if (buffered.length) throw new Error("desktop-incomplete-frame");
}

/** A durable dispatch receipt prevents a lost reply from replaying an operation after process restart. */
const applicationRecordReads = new Set(["project.bind", "task.show", "instructions.read", "task.plan.inspect", "check.status",
  "check.output", "check.capture", "proposal.context", "task.routing.read", "task.followup.read"]);
const applicationRecordWrites = new Set(["task.start", "task.resume", "task.checkpoint", "task.plan.approve",
  "task.amend", "task.followup.capture", "task.followup.dismiss", "task.control.apply", "task.routing.set", "proposal.prepare", "proposal.start", "proposal.apply",
  "instructions.save", "instructions.replace", "instructions.remove", "check.start", "check.cancel", "check.qualify", "check.recordDefect", "check.verifyStage"]);

function originalControllerIsGone(intent: Record<string, unknown>) {
  const pid = Number(intent.ownerPid);
  if (intent.machine !== localMachineIdentity() || !Number.isSafeInteger(pid) || pid < 2 || pid > 2 ** 31 - 1) return false;
  try { process.kill(pid, 0); return false; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
}

async function reconcileApplicationCheck(binding: ReturnType<typeof enrollDesktopProject>, input: Record<string, unknown>,
    intent: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  if (process.platform !== "darwin" || !binding.applicationRegistry || input.operation !== "check.start" || !["dispatching", "completed"].includes(String(intent.state)) ||
      typeof intent.checkRunId !== "string" || !/^[a-f0-9-]{36}$/u.test(intent.checkRunId)) return null;
  const id = intent.checkRunId, directory = join(checkRunRoot(), id);
  const response = { protocol: 1, requestId: intent.requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
  const reservation = { id, requestDigest: String(intent.requestDigest) };
  const submitted = { ...response, status: "succeeded", result: { status: "submitted", run_id: id, run_directory: directory } };
  const notStarted = () => {
    const store = new Store(binding.database);
    try { recordDesktopCheckNotStarted(store, binding.applicationRegistry!, String(input.taskId), id); }
    finally { store.close(); }
  };
  const work = readCheckRecord(join(directory, "dispatch.json"));
  if (work) {
    const recorded = object(work.desktopReservation), task = object(work.taskBinding), generation = object(work.generation);
    if (realpathSync(directory) !== directory || work.id !== id || work.root !== binding.context.worktree ||
        recorded.id !== id || recorded.requestDigest !== intent.requestDigest || generation.kind !== "desktop" ||
        generation.registry !== binding.applicationRegistry || generation.owner !== `check:${id}` ||
        task.taskId !== input.taskId || task.revision !== String(input.expectedRevision))
      throw new Error("desktop-receipt-invalid");
    if (desktopQueuedCheckWasWithdrawn(directory, reservation)) { notStarted(); return submitted; }
    if (!["worker.claim", "result.json", "failure.json"].some(name => existsSync(join(directory, name)))) {
      if (!originalControllerIsGone(intent)) return null;
      const params = object(input.params);
      const capture = await desktopOperation(binding, { ...input, operation: "check.capture",
        params: { session: params.session, verificationItem: params.verificationItem } });
      const expected = new Set(Array.isArray(params.candidate) ? params.candidate.map(value => digest(value)) : []);
      const captured = capture.status === "succeeded" ? object(capture.result).candidate : undefined;
      const observed = new Set(Array.isArray(captured) ? captured.map(value => digest(value)) : []);
      const stillCurrent = Array.isArray(captured) && captured.length === observed.size && observed.size === expected.size &&
        [...observed].every(value => expected.has(value));
      if (!stillCurrent) {
        if (withdrawDesktopQueuedCheck(directory, reservation)) notStarted();
      } else {
        try { resumeDesktopQueuedCheck(directory, reservation); }
        catch (error) {
          const code = error instanceof Error ? error.message : "";
          if (!["desktop-queued-check-binding-changed", "desktop-runtime-reader-changed", "desktop-runtime-package-mismatch"].includes(code)) throw error;
          if (withdrawDesktopQueuedCheck(directory, reservation)) notStarted();
        }
      }
    }
    return submitted;
  }
  if (intent.state !== "dispatching" || !originalControllerIsGone(intent) || existsSync(join(directory, "worker.claim"))) return null;
  // No worker can launch before the native dispatch record is durable. Only the dead owner could publish it.
  if (existsSync(join(directory, "dispatch.json"))) return null;
  notStarted();
  return { ...response, status: "failed", error: { code: "desktop-check-not-started", effect: "not-started" } };
}

export async function dispatchDesktopRequest(binding: ReturnType<typeof enrollDesktopProject>, raw: unknown) {
  const input = object(raw), requestId = text(input.requestId, "request ID", 160);
  if (input.protocol !== 1 || input.projectId !== binding.projectId || input.worktreeId !== binding.worktreeId) {
    throw new Error("desktop-request-binding-mismatch");
  }
  if (binding.applicationRegistry && (applicationRecordReads.has(String(input.operation)) || input.operation === "task.plan.approve" || input.operation === "task.control.apply" || input.operation === "task.amend" || input.operation === "task.routing.set" || input.operation === "task.followup.capture" || input.operation === "task.followup.dismiss" || input.operation === "proposal.prepare" || input.operation === "proposal.start" || input.operation === "proposal.apply" || input.operation === "check.qualify" || input.operation === "check.recordDefect" || input.operation === "check.verifyStage"))
    return desktopOperation(binding, input);
  // Project writes have revision checks. Bound reads must revalidate the live set on replay.
  if (input.operation === "check.retention.preview" || isDesktopInstructionOperation(input.operation) || (input.operation === "context.read" &&
      input.params && typeof input.params === "object" && Object.hasOwn(input.params, "project_instructions"))) {
    return desktopOperation(binding, input);
  }
  const path = join(dirname(binding.database), "desktop-requests", digest({ project: binding.projectId, requestId }).slice(7) + ".json");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const requestDigest = digest(input);
  const checkReservation = binding.applicationRegistry && input.operation === "check.start" && process.platform === "darwin"
    ? { id: randomUUID(), requestDigest } : undefined;
  const intent = { version: 1, state: "dispatching", requestDigest, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId,
    ...(checkReservation ? { checkRunId: checkReservation.id, ownerPid: process.pid, machine: localMachineIdentity() } : {}) };
  let fd: number;
  try { fd = openSync(path, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      let previous: Record<string, unknown>;
      try { previous = object(JSON.parse(narrativeFile(dirname(path), path))); }
      catch { throw new Error("desktop-dispatch-unknown"); }
      if (previous.requestDigest !== requestDigest) throw new Error("desktop-request-id-conflict");
      if (previous.version !== 1 || previous.requestId !== requestId || previous.projectId !== binding.projectId ||
          previous.worktreeId !== binding.worktreeId) throw new Error("desktop-receipt-invalid");
      if (previous.state === "completed") {
        const response = object(previous.response);
        const code = response.status === "failed" ? String(object(response.error).code) : "";
        const refused = ["desktop-operation-unsupported", "desktop-plan-check-unavailable", "desktop-plan-approval-required",
          "desktop-plan-revision-changed", "desktop-plan-unavailable", "desktop-plan-assertion-input-changed",
          "desktop-plan-check-definition-changed", "desktop-check-candidate-incomplete",
          "desktop-check-proof-unqualified", "desktop-check-candidate-changed", "desktop-check-candidate-unavailable",
          "desktop-check-not-started"].includes(code) || code === DESKTOP_CHECK_POLICY_REQUIRED || DESKTOP_GIT_REFUSALS.includes(code) ||
          (isDesktopRetentionOperation(input.operation) && desktopRetentionRefusals.some(value => value === code));
        if (response.protocol !== 1 || response.requestId !== requestId || response.projectId !== binding.projectId ||
            response.worktreeId !== binding.worktreeId || (response.status !== "succeeded" && !refused)) throw new Error("desktop-receipt-invalid");
        if (response.status === "succeeded" && previous.checkRunId !== undefined) {
          try { await reconcileApplicationCheck(binding, input, previous); }
          catch { /* A recovery observation cannot alter the committed acknowledgement. */ }
        }
        return response;
      }
      const recovered = await reconcileApplicationCheck(binding, input, previous);
      if (recovered) {
        durableJson(path, { ...previous, state: "completed", response: recovered });
        return recovered;
      }
      throw new Error("desktop-dispatch-unknown");
    }
    throw error;
  }
  try { writeSync(fd, JSON.stringify(intent)); fsyncSync(fd); } finally { closeSync(fd); }
  const directory = openSync(dirname(path), "r");
  try { fsyncSync(directory); } finally { closeSync(directory); }
  // An exception or interrupted final write retains the original intent and never permits replay.
  try {
    const result = await desktopOperation(binding, input, checkReservation);
    const response = checkReservation && result.status === "failed"
      ? { ...result, error: { ...result.error, effect: "not-started" } }
      : result;
    durableJson(path, { ...intent, state: "completed", response });
    return response;
  } catch { throw new Error("desktop-dispatch-unknown"); }
}

/** Only a verified immutable package generation can become the executable desktop component. */
export async function desktopStdio(args: string[], toolEnvironment = process.env) {
  const application = args[4] === "--application-project";
  if (args.length !== 4 && args.length !== 5 && !(application && args.length === 6))
    throw new Error("desktop-generation-workspace-project-required");
  const requiredPolicy = validateDesktopCheckPolicyDigest(application ? args[5] : args[4]);
  const checkSandbox = application && requiredPolicy === undefined ? undefined : desktopCheckSandboxFromEnvironment();
  requireDesktopCheckPolicy(requiredPolicy, checkSandbox);
  const [generation, workspace, projectId, registryPath] = args as [string, string, string, string];
  const installed = inspectRuntimeGeneration(generation);
  const expected = join(installed.directory, "node_modules/@organta/project-governance/dist/engine/src/desktop-stdio.js");
  if (realpathSync(fileURLToPath(import.meta.url)) !== expected) throw new Error("desktop-executing-package-mismatch");
  const registry = new RuntimeGenerations(registryPath);
  let reader: ReturnType<typeof acquireDesktopControllerReader> | undefined;
  try {
    if (registry.state().directory !== installed.directory) throw new Error("desktop-generation-registry-mismatch");
    reader = acquireDesktopControllerReader(registry, projectId);
    if (reader.directory !== installed.directory) throw new Error("desktop-generation-registry-mismatch");
    return await withDesktopRuntime(workspace, { kind: "desktop", registry: realpathSync(registryPath), ...reader }, async () => {
  const binding = application ? openDesktopApplicationProject(projectId, workspace, realpathSync(registryPath)) : enrollDesktopProject(projectId, workspace);
  if (application) process.env["XDG_STATE_HOME"] = join(dirname(binding.database), "evidence");
  else registry.bindLegacyDesktopReader(binding.commonFilesystemIdentity, reader!);
  if (!application && requiredPolicy !== undefined &&
      inspectDesktopHooks(binding.context.worktree, activeDesktopRuntime(binding.context.worktree)!, true).checkPolicyDigest !== requiredPolicy)
    throw new Error("desktop-check-policy-registration-changed");
  process.stdout.write(JSON.stringify({ event: "hello", protocol: 1, package: "@organta/project-governance",
    version: installed.runtimeVersion, artifactDigest: installed.archiveDigest,
    capabilities: application ? [...DESKTOP_APPLICATION_CAPABILITIES, ...(requiredPolicy ? DESKTOP_APPLICATION_CHECK_CAPABILITIES : [])]
      : requiredPolicy === undefined ? DESKTOP_CAPABILITIES.filter(operation => !isDesktopRetentionOperation(operation)) : DESKTOP_CAPABILITIES,
    projectId, worktreeId: binding.worktreeId, repositoryIdentity: binding.commonFilesystemIdentity,
    ...(requiredPolicy === undefined ? {} : { checkPolicyDigest: requiredPolicy }) }) + "\n");
  for await (const raw of desktopFrames(process.stdin)) {
    try {
      const frame = object(raw);
      if (application && frame.protocol === 1 && frame.projectId === projectId && frame.worktreeId === binding.worktreeId &&
          applicationRecordWrites.has(String(frame.operation)))
        registry.markWritten(reader!.token, reader!.owner);
      process.stdout.write(JSON.stringify(await dispatchDesktopRequest(binding, raw)) + "\n");
    }
    catch (error) {
      const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
      const code = error instanceof Error && /^desktop-[a-z-]+$/u.test(error.message) ? error.message : "desktop-operation-failed";
      const unknown = code === "desktop-dispatch-unknown" || (application && value.operation === "check.start");
      process.stdout.write(JSON.stringify({ protocol: 1, requestId: typeof value.requestId === "string" ? value.requestId.slice(0, 160) : null,
        projectId, worktreeId: binding.worktreeId, status: unknown ? "unknown" : "failed", error: { code } }) + "\n");
    }
  }
    }, checkSandbox, toolEnvironment);
  } finally {
    try { if (reader) registry.release(reader.token, reader.owner); } finally { registry.close(); }
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    let toolEnvironment: NodeJS.ProcessEnv | undefined;
    if (desktopCheckSandboxFromEnvironment() !== undefined) {
      toolEnvironment = desktopCheckTools(process.env);
      // This executable serves one checkout. Keep older in-process callers out of this global change.
      const environment = desktopGitEnvironment(process.env);
      for (const name of Object.keys(process.env)) if (isDesktopGitOverride(name)) delete process.env[name];
      Object.assign(process.env, environment);
    }
    await desktopStdio(process.argv.slice(2), toolEnvironment);
  }
  catch { process.stderr.write("desktop-component-unavailable\n"); process.exitCode = 1; }
}
