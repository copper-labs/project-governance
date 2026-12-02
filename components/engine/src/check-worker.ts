import { checkObservationContext, type CheckObservationContext } from "./check-observation-context.ts";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, existsSync, openSync, closeSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { digest, durableJson, fileDigest } from "./core.ts";
import { commandEnvironment } from "./process-owner.ts";
import { credentialEnvironment } from "./credential-environment.ts";
import { commandCredentialNames } from "./command-argv.ts";
import { CheckRunFailure, checkRunRoot, runChecks } from "./check-run.ts";
import { ValidationSubject, type ChangeScope } from "./change-subject.ts";
import { PackagedCheckerAssets } from "./checker-assets.ts";
import type { Packs } from "./pack-configuration.ts";
import { commandApplies, type ValidationPlan } from "./planning.ts";
import type { BuiltinCheckRequest } from "./builtin-checks.ts";
import { retainRuntimeReader, releaseRuntimeReader, type RuntimeReader } from "./runtime-reader.ts";
import type { DecisionTaskContext } from "./decision-task-context.ts";
import type { TaskBindingReceipt } from "./decision-task-binding.ts";
import { desktopRuntimeCheckSandbox, desktopRuntimeCheckTools, desktopWorktreeIdentity, desktopRuntimeFromReader } from "./desktop-runtime.ts";
import { desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { checkRetentionRegistryIdentity } from "./check-payload.ts";
const WORKER = fileURLToPath(import.meta.url);
export interface DesktopVerificationBinding { item: string; planDigest: string; policyDigest: string; archiveDigest: string; lessonWitness?: true }
import { withdrawDesktopQueuedCheck, type DesktopCheckReservation } from "./desktop-check-claim.ts";
export type { DesktopCheckReservation } from "./desktop-check-claim.ts";
interface CheckWork extends CheckObservationContext {
  version: 1; trigger?: "manual" | "hook" | "test"; id: string; root: string; runsRoot: string; assetsRoot: string; workerDigest: string;
  packs: Packs; plan: ValidationPlan; scope: ChangeScope; stage: string; asOf: string; deadlineMs: number; deadlineAt: number;
  narrative: Pick<BuiltinCheckRequest, "commit" | "pullRequest">; managedPaths: string[]; runFixtureProof: boolean; workId: string;
  generation: RuntimeReader | null;
  checkSandbox?: string;
  checkTools?: Record<string, string>;
  decisionContext?: DecisionTaskContext;
  taskBinding?: TaskBindingReceipt;
  desktopVerification?: DesktopVerificationBinding;
  desktopReservation?: DesktopCheckReservation;
  retention?: { owner: "desktop-check"; registryIdentity: string | null; worktreeLocator: string | null };
}
function selectedCredentialEnvironment(packs: Packs, plan: ValidationPlan): Record<string, string> {
  const names = new Set<string>();
  if (plan.status === "ready") for (const id of plan.execution_order) {
    const pack = packs[id]; if (!pack) throw new Error("Planned pack is unavailable");
    for (const command of pack.commands) {
      if (plan.stage && !commandApplies(command, plan.stage)) continue;
      for (const name of commandCredentialNames(command)) names.add(name);
    }
  }
  const environment: Record<string, string> = {};
  // Missing keys belong to each declaring command's result, not detached worker admission.
  for (const name of names) Object.assign(environment, credentialEnvironment([name], { required: false }));
  return environment;
}
/** Reserve a single detached owner before launching. Reconnection only observes the returned run ID. */
export function dispatchChecks(packs: Packs, plan: ValidationPlan, request: Omit<BuiltinCheckRequest, "id" | "assets"> & { assets: PackagedCheckerAssets }, options: { root?: string; deadlineMs?: number; decisionContext?: DecisionTaskContext; taskBinding?: TaskBindingReceipt; desktopVerification?: DesktopVerificationBinding; desktopReservation?: DesktopCheckReservation; retention?: "desktop-check" } & CheckObservationContext = {}) {
  const observation = checkObservationContext(options.trigger, options.expectedStatus);
  const checkSandbox = desktopRuntimeCheckSandbox();
  const environment = { ...commandEnvironment({}), ...selectedCredentialEnvironment(packs, plan) };
  const root = options.root ?? checkRunRoot(); mkdirSync(root, { recursive: true, mode: 0o700 });
  const runsRoot = realpathSync(root), id = options.desktopReservation?.id ?? randomUUID();
  if (!/^[a-f0-9-]{36}$/u.test(id)) throw new Error("Invalid check reservation");
  const directory = join(runsRoot, id); mkdirSync(directory, { mode: 0o700 });
  const generation = retainRuntimeReader(`check:${id}`, { workspace: request.subject.root, stage: request.stage });
  let retention: CheckWork["retention"];
  if (generation?.kind === "desktop" && checkSandbox !== undefined && options.retention) {
    try {
      retention = { owner: options.retention, registryIdentity: checkRetentionRegistryIdentity(generation.registry),
        worktreeLocator: desktopWorktreeIdentity(request.subject.root).locator };
    } catch { retention = { owner: options.retention, registryIdentity: null, worktreeLocator: null }; }
  }
  const work: CheckWork = { version: 1, ...observation, id, root: request.subject.root, runsRoot, assetsRoot: request.assets.root, workerDigest: fileDigest(WORKER),
    generation: generation && { ...generation, registry: realpathSync(generation.registry) },
    ...(retention ? { retention } : {}),
    ...(checkSandbox === undefined ? {} : { checkSandbox, checkTools: desktopRuntimeCheckTools() }),
    ...(options.decisionContext ? { decisionContext: options.decisionContext } : {}),
    ...(options.taskBinding ? { taskBinding: options.taskBinding } : {}),
    ...(options.desktopVerification ? { desktopVerification: options.desktopVerification } : {}),
    ...(options.desktopReservation ? { desktopReservation: options.desktopReservation } : {}),
    deadlineAt: Date.now() + (options.deadlineMs ?? 300000),
    packs, plan, scope: request.scope, stage: request.stage, asOf: request.asOf, deadlineMs: options.deadlineMs ?? 300000,
    managedPaths: [...(request.managedPaths ?? [])], runFixtureProof: request.runFixtureProof ?? false, workId: request.workId ?? "",
    narrative: { ...(request.commit ? { commit: request.commit } : {}), ...(request.pullRequest ? { pullRequest: request.pullRequest } : {}) } };
  durableJson(join(directory, "run.json"), { version: 1, id, root: work.root, state: "queued", ...(work.trigger ? { trigger: work.trigger } : {}), ...(work.expectedStatus ? { expected_status: work.expectedStatus } : {}), started_at: new Date().toISOString(), plan, scope: work.scope, owner: null });
  // A complete dispatch record is the first state from which a check worker can start.
  durableJson(join(directory, "dispatch.json"), work);
  launchCheckWorker(directory, work, environment);
  return { run_id: id, run_directory: directory };
}

function launchCheckWorker(directory: string, work: CheckWork, environment: Record<string, string>) {
  const child = spawn(process.execPath, [WORKER, "--worker", directory, digest(work)], {
    detached: true, stdio: "ignore", env: work.checkSandbox === undefined ? environment : desktopGitEnvironment(environment),
  });
  child.on("error", () => {
    // Node supplies no PID when spawn itself failed. A competing worker may still own the claim.
    if (child.pid === undefined && work.desktopReservation) {
      try { withdrawDesktopQueuedCheck(directory, work.desktopReservation); }
      catch { /* The original persisted request remains unresolved. */ }
    }
  });
  child.unref();
}

/** Recovery can start the identical queued worker. Its exclusive claim still owns all effects. */
export function resumeDesktopQueuedCheck(directory: string, reservation: DesktopCheckReservation) {
  const work = JSON.parse(readFileSync(join(directory, "dispatch.json"), "utf8")) as CheckWork;
  if (digest(work.desktopReservation) !== digest(reservation) || work.id !== reservation.id ||
      resolve(directory) !== join(work.runsRoot, work.id) || realpathSync(directory) !== directory ||
      work.workerDigest !== fileDigest(WORKER) || !work.generation || work.generation.kind !== "desktop" ||
      work.checkSandbox === undefined || work.checkSandbox !== desktopRuntimeCheckSandbox())
    throw new Error("desktop-queued-check-binding-changed");
  if (["worker.claim", "result.json", "failure.json"].some(name => existsSync(join(directory, name)))) return;
  desktopRuntimeFromReader(work.root, work.generation, WORKER);
  const environment = { ...commandEnvironment({}), ...selectedCredentialEnvironment(work.packs, work.plan) };
  launchCheckWorker(directory, work, environment);
}
async function worker(directory: string, expectedDigest: string) {
  const work = JSON.parse(readFileSync(join(directory, "dispatch.json"), "utf8")) as CheckWork;
  if (work.version !== 1 || digest(work) !== expectedDigest || work.workerDigest !== fileDigest(WORKER) || resolve(directory) !== join(work.runsRoot, work.id)) throw new Error("Invalid check worker binding");
  // An exclusive claim prevents even a duplicate worker invocation from repeating a pack sequence.
  const claim = openSync(join(directory, "worker.claim"), "wx", 0o600); closeSync(claim);
  try {
    const result = await runChecks(work.packs, work.plan, { subject: new ValidationSubject(work.root, work.scope), scope: work.scope,
      assets: new PackagedCheckerAssets(work.assetsRoot), packIds: new Set(Object.keys(work.packs)), stage: work.stage, asOf: work.asOf, workId: work.workId, managedPaths: new Set(work.managedPaths), runFixtureProof: work.runFixtureProof, ...work.narrative },
    { root: work.runsRoot, deadlineMs: work.deadlineMs, deadlineAt: work.deadlineAt, reservedRunId: work.id,
      ...(work.checkSandbox === undefined ? {} : { checkSandbox: work.checkSandbox, checkTools: work.checkTools ?? {} }), ...checkObservationContext(work.trigger, work.expectedStatus) });
    // Native check completion resolves its generation obligation; exceptions retain it for reconciliation.
    const unresolved = result.results.some(pack => pack.commands.some(command => command.termination_reason === "cleanup-unknown" || command.termination_reason === "outcome-unknown"));
    if (!unresolved) releaseRuntimeReader(work.generation);
  } catch (error) {
    if (error instanceof CheckRunFailure) {
      // Packet capture precedes every checker. Only that proven phase can resolve a reader here.
      if (error.preparationFailed) releaseRuntimeReader(work.generation);
    } else durableJson(join(directory, "failure.json"), { version: 1, id: work.id, reason: "worker-incomplete", ended_at: new Date().toISOString() });
    process.exitCode = 2;
  }
}
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(WORKER) && process.argv[2] === "--worker") {
  await worker(process.argv[3]!, process.argv[4]!).catch(() => { process.exitCode = 2; });
}
