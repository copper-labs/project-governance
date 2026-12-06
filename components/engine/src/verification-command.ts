/** Dispatch the enrolled connector once. Task authority covers local checks. The service owns contributor grants. */
import { join } from "node:path";
import { narrativeFile } from "./narrative-inputs.ts";
import { runtimeLauncher } from "./runtime-launcher.ts";
import { realpathSync } from "node:fs";
import { skillReadCommand } from "./skill-read-command.ts";
import { providerRuntime } from "./provider-runtime.ts";
import { withDecisionCancellation } from "./decision-cancellation.ts";
import { RegistrationError, legacyVerificationRegistration } from "./verification-registration.ts";
import { currentVerificationTask, permitsCheck, selectedPaths, verificationGit } from "./verification-task.ts";
import { developerRefusal, developerVerification } from "./verification-developer.ts";
import { verificationReply } from "./verification-transport.ts";
import { userVerificationRegistration } from "./verification-user-cli.ts";
import type { VerificationClient } from "./verification-transport.ts";
import { identifier, verifyObservation, type VerificationProject } from "./verification-response.ts";

const recover = "Inspect the original with verify status before retrying.";
function refused(state: "blocked" | "unknown", reason: string, next: string) {
  console.log(JSON.stringify({version:1,state,environment:"unknown",current:null,selection:null,checks:[],reason,next}));
  return 1;
}
export async function verificationCommand(args: string[], doctor = false): Promise<number> {
  if (!doctor && args.length === 1 && args[0] === "--help") {
    console.log(skillReadCommand(["--path","release-verification/SKILL.md"]).content); return 0;
  }
  const operation = args[0] === "status" ? "status" : "verify";
  const options = operation === "status" ? args.slice(1) : args;
  const requireProtected = options[0] === "--protected";
  const flags = requireProtected ? options.slice(1) : options;
  const candidate = flags[1];
  if (flags.length && !(flags.length === 2 && flags[0] === "--candidate" && identifier(candidate)))
    return refused("blocked","Invalid verification request.","Run verify --help.");
  const workspace = realpathSync(process.cwd());
  if (process.getuid?.() === 0) return refused("blocked","Root cannot act as a contributor.","Use the enrolled contributor account.");
  let runtime;
  try {
    runtime = providerRuntime(workspace);
    if (!runtime || runtime.root !== workspace) throw new Error();
    const launcher = join(workspace, ".governance/runtime/bin/project-governance");
    const entry = join(runtime.directory, "node_modules/@organta/project-governance/dist/engine/src/cli.js");
    if (realpathSync(launcher) !== launcher ||
        narrativeFile(workspace, launcher) !== runtimeLauncher(realpathSync(process.execPath), entry, runtime.registry, workspace))
      throw new Error();
  } catch { return refused("blocked","Installed runtime unavailable.","Use this checkout's pinned Governance launcher."); }
  const { registry } = runtime;
  const result = await withDecisionCancellation(({ signal }) =>
    runVerification(workspace, registry, operation, candidate, doctor, requireProtected, signal));
  return result.exitCode ?? result.value;
}

async function runVerification(workspace: string, registry: string, operation: "status" | "verify",
  candidate: string | undefined, doctor: boolean, requireProtected: boolean, signal?: AbortSignal) {
  let binding;
  try {
    binding = legacyVerificationRegistration(workspace);
    if (requireProtected && !binding)
      return refused("blocked","This checkout has no protected verification enrollment.","Use the checkout enrolled for this release.");
    if (binding && binding.registry !== registry) throw new RegistrationError("Installed runtime differs from enrollment.");
  } catch (error) {
    if (signal?.aborted) return refused("unknown","Verification was interrupted.",recover);
    const reason = error instanceof RegistrationError ? error.message :
      (error as NodeJS.ErrnoException).code === "ENOENT" ? "Verification enrollment is missing or incomplete." : "Could not authenticate the provider or bind this checkout.";
    return refused("blocked",reason,"Check the installed CLI provider or existing managed enrollment. See verify --help.");
  }
  if (!binding) {
    let developer;
    try { developer = await userVerificationRegistration(workspace,signal); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return refused("blocked","Verification enrollment is missing or incomplete.","See verify --help for setup.");
      const reason = signal?.aborted ? "Offline provider binding was interrupted." :
        error instanceof RegistrationError ? error.message : "Could not authenticate the CLI provider or bind this checkout.";
      return developerRefusal(signal?.aborted ? "unknown" : "blocked", reason);
    }
    if (doctor) {
      console.log(JSON.stringify({status:"ready",kind:"developer",project:developer.project,next:"verify"}));
      return 0;
    }
    return developerVerification(developer, workspace, operation, candidate, signal);
  }
  if (doctor) {
    console.log(JSON.stringify({status:"ready",project:binding.project,environment:binding.environment,candidate:null,next:"verify status"}));
    return 0;
  }
  let head: string | null = null;
  if (operation === "verify" || !candidate) {
    try { head = verificationGit(workspace,["rev-parse","--verify","HEAD^{commit}"]).trim(); }
    catch { return refused("blocked","The checkout has no resolvable committed HEAD.","Commit the change or inspect a known ID with verify status --candidate ID."); }
  }
  let selected = candidate;
  if (operation === "verify") {
    let task;
    try { task = currentVerificationTask(workspace); }
    catch { return refused("blocked","No current task binding for this session and checkout.","Resume the task in this host session. See verify --help for terminal setup."); }
    if (!permitsCheck(task,workspace,[])) return refused("blocked","The current task cannot run checks.","Inspect the task scope and deny:check constraints.");
    if (!permitsCheck(task,workspace,[workspace])) {
      try {
        const value = await verificationReply(binding.executable,{version:1,operation:"status",workspace,...(candidate ? {candidate} : {})},signal);
        const code = verifyObservation(value,binding,"status",candidate,head);
        const view = value as {current:boolean|null;selection:{candidate:string;base:string;head:string}|null};
        if (code || !view.current || !view.selection || view.selection.head !== head) {
          console.log(JSON.stringify(value)); return 1;
        }
        const paths = selectedPaths(workspace,view.selection.base,view.selection.head);
        const fresh = currentVerificationTask(workspace);
        if (fresh.taskId !== task.taskId || fresh.version !== task.version || !permitsCheck(fresh,workspace,paths))
          return refused("blocked","The selected change exceeds the current task scope.","Inspect the selected change against the task.");
        selected = view.selection.candidate;
      } catch { return refused("unknown",signal?.aborted ? "Verification was interrupted." : "Could not confirm the selected change is within the task scope.",recover); }
    }
  }
  if (signal?.aborted) return refused("unknown","Verification was interrupted.",recover);
  return dispatchVerification(binding,workspace,operation,selected,head,signal);
}

/** Only the managed entry resolves this binding. Transport never accepts a command from CLI arguments. */
export async function dispatchVerification(binding: VerificationProject & { executable: VerificationClient }, workspace: string,
  operation: "verify" | "status", candidate: string | undefined, head: string | null, signal?: AbortSignal) {
  try {
    const value = await verificationReply(binding.executable,{version:1,operation,workspace,...(candidate ? {candidate} : {})},signal);
    signal?.throwIfAborted();
    const code = verifyObservation(value,binding,operation,candidate,head);
    console.log(JSON.stringify(value)); return code;
  } catch { return refused("unknown",signal?.aborted ? "Verification was interrupted." : "Could not confirm a valid service observation.",recover); }
}
