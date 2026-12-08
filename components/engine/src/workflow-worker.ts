import { observeWorkflowCleanup, assertBuildCleanupAdmission } from "./workflow-cleanup-observation.ts";
import { credentialEnvironment } from "./credential-environment.ts";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { digest, durableJson, fileDigest, object } from "./core.ts";
import { commandEnvironment, processFingerprint, processLiveFingerprint } from "./process-owner.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { ResourceRegistry, usesDevice } from "./resources.ts";
import { executeWorkflow } from "./workflow-executor.ts";
import { WorkflowStore, type WorkflowRun } from "./workflow-store.ts";
import { retainRuntimeReader, releaseRuntimeReader, type RuntimeReader } from "./runtime-reader.ts";

const WORKER = fileURLToPath(import.meta.url);
interface WorkerRequest {
  version: 1; database: string; runId: string; bindingDigest: string;
  registry: string; commandsDirectory: string; workerDigest: string;
  workerEntry?: string;
  generation?: RuntimeReader | null;
  execution?: { absoluteDeadline: number; outputLimit: number };
}
export interface WorkerObservation {
  run: WorkflowRun; worker: "pending" | "alive" | "stopped" | "terminal";
}

function launchWorker(directory: string, request: WorkerRequest, environment: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, [request.workerEntry ?? WORKER, "--worker", directory, digest(request)], {
    detached: true, stdio: "ignore", env: environment,
  });
  child.on("error", () => { /* The reserved request remains observable. */ });
  child.unref();
}

/** Re-arm only matching frozen device requests. Observers never enter this path. */
export function rearmDeviceWaiters(registryPath: string, root: string, current?: string, only?: string) {
  if (!existsSync(registryPath)) return;
  const registry = new ResourceRegistry(registryPath);
  try {
    for (const ticket of registry.waiters()) {
      if (ticket.id === current || only && ticket.id !== only || !/^[0-9a-f-]{36}$/u.test(ticket.id)) continue;
      const dir = join(root,ticket.id);
      let store: WorkflowStore | undefined;
      try {
        const prior = JSON.parse(readFileSync(join(dir,"request.json"),"utf8")) as WorkerRequest;
        if (prior.workerDigest!==fileDigest(WORKER) || !prior.workerEntry || prior.database!==ticket.database ||
            prior.registry!==registryPath || prior.runId!==ticket.id || prior.bindingDigest!==ticket.binding ||
            prior.commandsDirectory!==join(dir,"commands") || !existsSync(prior.database)) continue;
        store = new WorkflowStore(prior.database);
        const run=store.read(ticket.id);
        if (digest(run.binding)!==ticket.binding || !usesDevice(run.binding.recipe.resources)) continue;
        if (!["queued","running"].includes(run.state) || store.stages(run.id).some(s=>s.state!=="pending")) {
          registry.finishWait(run.id,ticket.binding); continue;
        }
        if (observeWorkflow(dir).worker==="alive") continue;
        const expires = Math.min(Date.parse(run.createdAt)+run.binding.recipe.deadlineMs, prior.execution?.absoluteDeadline ?? Infinity);
        const mayLaunch = !run.cancelRequested && Date.now()<expires;
        if (mayLaunch && Object.values(run.binding.recipe.operations).some(op=>op.credentialEnv?.length)) continue;
        if (prior.workerEntry!==WORKER) {
          // Select only the original retained installation. Never execute a caller-selected worker path.
          const reader=prior.generation;
          if (!reader || reader.owner!=="workflow:"+run.id || !existsSync(reader.registry)) continue;
          const generations=new RuntimeGenerations(reader.registry);
          try {
            const state=generations.state();
            if (state.directory!==reader.directory || state.revision!==reader.revision ||
                !state.readers.some(r=>r.token===reader.token && r.owner===reader.owner && r.revision===reader.revision)) continue;
          } finally { generations.close(); }
          const currentDirectory=resolve(dirname(WORKER),"../../../../../..");
          if (!existsSync(join(currentDirectory,"installation.json"))) continue;
          const currentInstall=inspectRuntimeGeneration(currentDirectory);
          if (join(dirname(String(currentInstall.executable)),"workflow-worker.js")!==WORKER) continue;
          const install=inspectRuntimeGeneration(reader.directory);
          if (install.archiveDigest!==currentInstall.archiveDigest) continue;
          if (join(dirname(String(install.executable)),"workflow-worker.js")!==prior.workerEntry || fileDigest(prior.workerEntry)!==prior.workerDigest) continue;
        }
        launchWorker(dir,prior,commandEnvironment({}));
      } catch { /* Keep inaccessible or incompatible records for their owning runtime. */ }
      finally { store?.close(); }
    }
  } finally { registry.close(); }
}

/** Reserve dispatch once. A lost acknowledgment never authorizes another worker launch. */
export function dispatchWorkflow(database: string, runId: string, workersDirectory: string, registry: string, execution?: WorkerRequest["execution"], capabilityChecked=false): string {
  if (execution && (!Number.isSafeInteger(execution.absoluteDeadline) || execution.absoluteDeadline < 1 || !Number.isSafeInteger(execution.outputLimit) || execution.outputLimit < 1 || execution.outputLimit > 1048576)) throw new Error("Invalid workflow execution bounds");
  const store = new WorkflowStore(database);
  let run: WorkflowRun;
  try { run = store.read(runId); } finally { store.close(); }
  const directory = join(resolve(workersDirectory), run.id);
  const request: WorkerRequest = { version: 1, database: resolve(database), runId: run.id,
    bindingDigest: digest(run.binding), registry: resolve(registry), commandsDirectory: join(directory, "commands"), workerDigest: fileDigest(WORKER), ...(usesDevice(run.binding.recipe.resources) ? {workerEntry:WORKER} : {}), ...(execution ? { execution } : {}) };
  mkdirSync(dirname(directory), { recursive: true, mode: 0o700 });
  const existing = () => {
    const file = join(directory, "request.json");
    if (!existsSync(file)) throw new Error("workflow dispatch unresolved; reservation lacks a committed request");
    const captured = JSON.parse(readFileSync(file, "utf8")) as WorkerRequest;
    const { generation: _generation, ...identity } = captured;
    if (digest(identity) !== digest(request)) throw new Error("workflow dispatch identity conflict");
    return directory;
  };
  rearmDeviceWaiters(request.registry,dirname(directory),run.id);
  if (existsSync(directory)) {
    existing();
    if (usesDevice(run.binding.recipe.resources) && ["queued","running"].includes(run.state) && observeWorkflow(directory).worker !== "alive") {
      const captured = JSON.parse(readFileSync(join(directory,"request.json"),"utf8")) as WorkerRequest;
      launchWorker(directory,captured,{ ...commandEnvironment({}), ...credentialEnvironment(Object.values(run.binding.recipe.operations).flatMap(op => op.credentialEnv ?? [])) });
    }
    return directory;
  }
  if (run.state !== "queued") throw new Error("only a queued workflow can be dispatched");
  try { assertBuildCleanupAdmission(run.binding.recipe,!capabilityChecked); }
  catch(error) {
    const failed=new WorkflowStore(database);
    try{failed.blockUnstarted(run.id,digest(run.binding),String(error).slice(0,512));}
    catch{/* Concurrent dispatch may already own the run; preserve the original admission error. */}
    finally{failed.close();}
    throw error;
  }
  // Reject incompatible host state synchronously, before reserving a worker or retaining a runtime reader.
  const resources = new ResourceRegistry(registry); resources.close();
  const environment = { ...commandEnvironment({}), ...credentialEnvironment([...new Set(Object.values(run.binding.recipe.operations).flatMap(op => op.credentialEnv ?? []))]) };
  try { mkdirSync(directory, { mode: 0o700 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return existing();
  }
  request.generation = retainRuntimeReader(`workflow:${run.id}`);
  durableJson(join(directory, "request.json"), request);
  if (usesDevice(run.binding.recipe.resources)) {
    const queue = new ResourceRegistry(registry);
    try { queue.enqueue(run.id, request.database, request.bindingDigest, run.binding.recipe.resources,
      Math.min(Date.parse(run.createdAt) + run.binding.recipe.deadlineMs, execution?.absoluteDeadline ?? Infinity)); }
    finally { queue.close(); }
  }
  launchWorker(directory,request,environment);
  return directory;
}

/** The task database is authoritative. Worker liveness is observation, never success or cleanup proof. */
export function observeWorkflow(directory: string): WorkerObservation {
  const request = JSON.parse(readFileSync(join(directory, "request.json"), "utf8")) as WorkerRequest;
  const store = new WorkflowStore(request.database);
  let run: WorkflowRun;
  try { run = store.read(request.runId); } finally { store.close(); }
  if (digest(run.binding) !== request.bindingDigest) throw new Error("workflow binding changed");
  if (["succeeded", "failed", "cancelled", "blocked"].includes(run.state)) return { run, worker: "terminal" };
  const path = join(directory, "owner.json");
  if (!existsSync(path)) return { run, worker: "pending" };
  const ack = object(JSON.parse(readFileSync(path, "utf8")));
  if (ack["requestDigest"] !== digest(request)) throw new Error("workflow worker identity mismatch");
  return { run, worker: processLiveFingerprint(Number(ack["pid"])) === ack["fingerprint"] ? "alive" : "stopped" };
}

async function worker(directory: string, expectedDigest: string): Promise<void> {
  const request = JSON.parse(readFileSync(join(directory, "request.json"), "utf8")) as WorkerRequest;
  if (request.version !== 1 || digest(request) !== expectedDigest || request.workerDigest !== fileDigest(WORKER)) throw new Error("workflow worker/request changed");
  const fingerprint = processFingerprint(process.pid);
  if (!fingerprint) throw new Error("workflow worker identity unavailable");
  const store = new WorkflowStore(request.database);
  const initial = store.read(request.runId), device = usesDevice(initial.binding.recipe.resources);
  let lock: DatabaseSync | undefined;
  if (device) {
    // A local SQLite write lock is released by the OS even after SIGKILL.
    // Only this worker can acknowledge ownership or act on a pre-dispatch wait.
    lock = new DatabaseSync(join(directory,"device-worker.sqlite"));
    try { lock.exec("BEGIN IMMEDIATE"); }
    catch { lock.close(); store.close(); return; }
    const fresh = store.read(request.runId);
    if (!["queued","running"].includes(fresh.state) || store.stages(fresh.id).some(s => s.state !== "pending")) {
      lock.close(); store.close(); return;
    }
  }
  durableJson(join(directory, "owner.json"), { requestDigest: expectedDigest, pid: process.pid, fingerprint });
  let registry: ResourceRegistry;
  try { registry = new ResourceRegistry(request.registry); }
  catch (error) {
    // No command or resource acquisition has occurred at this boundary. Preserve a bounded diagnostic.
    const message = error instanceof Error ? error.message : "";
    const reason = message.startsWith("RESOURCE_PROTOCOL_MIGRATION_REQUIRED:") ? "resource-protocol-migration-required"
      : message.startsWith("RESOURCE_PROTOCOL_INCOMPATIBLE:") ? "resource-protocol-incompatible" : "resource-registry-unavailable";
    try {
      durableJson(join(directory,"startup-failure.json"),{version:1,requestDigest:expectedDigest,reason,effects:device?"ownership-unverified":"not-started"});
      // A restarted device worker may already own a grant in the unavailable registry.
      if (!device) {
        store.blockUnstarted(request.runId,request.bindingDigest,reason);
        releaseRuntimeReader(request.generation ?? null);
      }
    } finally {lock?.close(); store.close();}
    process.exitCode=2;
    return;
  }
  const cancel = (signal: NodeJS.Signals) => {
    // Shutdown before dispatch parks the same run. Explicit workflow-cancel remains durable.
    if (device && store.stages(request.runId).every(stage => stage.state === "pending"))
      process.exit(signal === "SIGINT" ? 130 : 143);
    store.cancel(request.runId, "host:worker-signal");
  };
  process.on("SIGTERM", cancel); process.on("SIGINT", cancel);
  try {
    if (digest(store.read(request.runId).binding) !== request.bindingDigest) throw new Error("workflow binding changed");
    await executeWorkflow(store, request.runId, { commandsDirectory: request.commandsDirectory, registry, ...request.execution, resumeUndispatched: device,
      observeCleanup: (run,leases)=>observeWorkflowCleanup(directory,run,store.stages(run.id),leases,store,registry) });
    const completed = store.read(request.runId);
    if (device) {
      try { rearmDeviceWaiters(request.registry,dirname(directory),request.runId); }
      catch { /* A different waiter retains its durable reservation for the next submit. */ }
    }
    if (["succeeded", "failed", "cancelled", "blocked"].includes(completed.state) &&
        !registry.inspect().some(lease => lease.operation === request.runId && lease.state === "held")) {
      releaseRuntimeReader(request.generation ?? null);
    }
  } catch {
    const run = store.read(request.runId);
    if (run.owner && run.state === "running") store.transition(run.id, run.owner, run.revision, "unknown");
    process.exitCode = 2;
  } finally {
    process.off("SIGTERM", cancel); process.off("SIGINT", cancel);
    registry.close(); store.close(); lock?.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === "--worker") {
  worker(process.argv[3]!, process.argv[4]!).catch(() => { process.exitCode = 2; });
}
