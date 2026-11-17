#!/usr/bin/env node
/** Private desktop transport verifies its installed generation before serving canonical tasks.
 * Durable dispatch receipts preserve uncertainty across lost replies and process replacement. */
import { realpathSync, existsSync, mkdirSync, openSync, writeSync, fsyncSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { enrollDesktopProject, desktopOperation, DESKTOP_CAPABILITIES } from "./desktop-api-v1.ts";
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
export async function dispatchDesktopRequest(binding: ReturnType<typeof enrollDesktopProject>, raw: unknown) {
  const input = object(raw), requestId = text(input.requestId, "request ID", 160);
  if (input.protocol !== 1 || input.projectId !== binding.projectId || input.worktreeId !== binding.worktreeId) {
    throw new Error("desktop-request-binding-mismatch");
  }
  // Project writes have revision checks. Bound reads must revalidate the live set on replay.
  if (input.operation === "check.retention.preview" || isDesktopInstructionOperation(input.operation) || (input.operation === "context.read" &&
      input.params && typeof input.params === "object" && Object.hasOwn(input.params, "project_instructions"))) {
    return desktopOperation(binding, input);
  }
  const path = join(dirname(binding.database), "desktop-requests", digest({ project: binding.projectId, requestId }).slice(7) + ".json");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const requestDigest = digest(input);
  const intent = { version: 1, state: "dispatching", requestDigest, requestId, projectId: binding.projectId, worktreeId: binding.worktreeId };
  let fd: number;
  try { fd = openSync(path, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      let previous: Record<string, unknown>;
      try { previous = object(JSON.parse(narrativeFile(dirname(path), path))); }
      catch { throw new Error("desktop-dispatch-unknown"); }
      if (previous.requestDigest !== requestDigest) throw new Error("desktop-request-id-conflict");
      if (previous.state === "completed") {
        const response = object(previous.response);
        const code = response.status === "failed" ? String(object(response.error).code) : "";
        const refused = code === DESKTOP_CHECK_POLICY_REQUIRED || DESKTOP_GIT_REFUSALS.includes(code) ||
          (isDesktopRetentionOperation(input.operation) && desktopRetentionRefusals.some(value => value === code));
        if (response.protocol !== 1 || response.requestId !== requestId || response.projectId !== binding.projectId ||
            response.worktreeId !== binding.worktreeId || (response.status !== "succeeded" && !refused)) throw new Error("desktop-receipt-invalid");
        return response;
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
    const response = await desktopOperation(binding, input);
    durableJson(path, { ...intent, state: "completed", response });
    return response;
  } catch { throw new Error("desktop-dispatch-unknown"); }
}

/** A replacement can release only exact local controller readers whose process is gone. */
function acquireControllerReader(registry: RuntimeGenerations, projectId: string) {
  const machine = process.platform === "darwin" ? localMachineIdentity() : null;
  if (!machine) return registry.acquire(`desktop:${projectId}:${randomUUID()}`);
  const controller = /^desktop-controller:(machine:sha256:[a-f0-9]{64}):([1-9][0-9]*):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
  for (const row of registry.state().readers) {
    const match = controller.exec(String(row.owner)), pid = Number(match?.[2]);
    if (match?.[1] !== machine || !Number.isSafeInteger(pid) || pid < 2 || pid > 2 ** 31 - 1 ||
        typeof row.token !== "string" || typeof row.owner !== "string" || !Number.isSafeInteger(row.revision)) continue;
    try { process.kill(pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") registry.releaseConfirmed(row.token, row.owner, Number(row.revision));
    }
  }
  return registry.acquire(`desktop-controller:${machine}:${process.pid}:${randomUUID()}`);
}

/** Only a verified immutable package generation can become the executable desktop component. */
export async function desktopStdio(args: string[], toolEnvironment = process.env) {
  if (args.length !== 4 && args.length !== 5) throw new Error("desktop-generation-workspace-project-required");
  const checkSandbox = desktopCheckSandboxFromEnvironment();
  const requiredPolicy = validateDesktopCheckPolicyDigest(args[4]);
  requireDesktopCheckPolicy(requiredPolicy, checkSandbox);
  const [generation, workspace, projectId, registryPath] = args as [string, string, string, string];
  const installed = inspectRuntimeGeneration(generation);
  const expected = join(installed.directory, "node_modules/@organta/project-governance/dist/engine/src/desktop-stdio.js");
  if (realpathSync(fileURLToPath(import.meta.url)) !== expected) throw new Error("desktop-executing-package-mismatch");
  const registry = new RuntimeGenerations(registryPath);
  let reader: ReturnType<typeof acquireControllerReader> | undefined;
  try {
    if (registry.state().directory !== installed.directory) throw new Error("desktop-generation-registry-mismatch");
    reader = acquireControllerReader(registry, projectId);
    if (reader.directory !== installed.directory) throw new Error("desktop-generation-registry-mismatch");
    return await withDesktopRuntime(workspace, { kind: "desktop", registry: realpathSync(registryPath), ...reader }, async () => {
  const binding = enrollDesktopProject(projectId, workspace);
  if (requiredPolicy !== undefined &&
      inspectDesktopHooks(binding.context.worktree, activeDesktopRuntime(binding.context.worktree)!, true).checkPolicyDigest !== requiredPolicy)
    throw new Error("desktop-check-policy-registration-changed");
  process.stdout.write(JSON.stringify({ event: "hello", protocol: 1, package: "@organta/project-governance",
    version: installed.runtimeVersion, artifactDigest: installed.archiveDigest,
    capabilities: requiredPolicy === undefined ? DESKTOP_CAPABILITIES.filter(operation => !isDesktopRetentionOperation(operation)) : DESKTOP_CAPABILITIES,
    projectId, worktreeId: binding.worktreeId, repositoryIdentity: binding.commonFilesystemIdentity,
    ...(requiredPolicy === undefined ? {} : { checkPolicyDigest: requiredPolicy }) }) + "\n");
  for await (const raw of desktopFrames(process.stdin)) {
    try { process.stdout.write(JSON.stringify(await dispatchDesktopRequest(binding, raw)) + "\n"); }
    catch (error) {
      const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
      const code = error instanceof Error && /^desktop-[a-z-]+$/u.test(error.message) ? error.message : "desktop-operation-failed";
      process.stdout.write(JSON.stringify({ protocol: 1, requestId: typeof value.requestId === "string" ? value.requestId.slice(0, 160) : null,
        projectId, worktreeId: binding.worktreeId, status: code === "desktop-dispatch-unknown" ? "unknown" : "failed", error: { code } }) + "\n");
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
