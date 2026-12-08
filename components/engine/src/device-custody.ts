import { defaultDbPath, filesystemLocator, sessionId, workContext } from "../../harness/src/store/location.ts";
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { digest, fileDigest, object } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { iosObservationClaims } from "./ios-observation-cleanup.ts";
import { workflowNativeResourceEvidence } from "./workflow-resource-evidence.ts";
import { workflowRecoveryIdentity } from "./workflow-reader-recovery.ts";
import { commandProcesses } from "./command-owner-recovery.ts";
import { observeLivePhysicalApp } from "./physical-cleanup.ts";
import { type ResourceRegistry } from "./resources.ts";
import { type WorkflowRun, type WorkflowStore } from "./workflow-store.ts";
import { releaseRuntimeReader } from "./runtime-reader.ts";
import { DeviceHandoffBlocked, validateInputs } from "./workflow-types.ts";

export function originalInstallation(stdout: string, bundle: string) {
  const lines = stdout.split(/\r?\n/u);
  const records = lines.flatMap((line,i) => line.trim() === "App installed:" ? [i] : []);
  const launches = lines.filter(line => /^Launched application with /u.test(line));
  const i = records[0];
  if (records.length !== 1 || i === undefined || lines[i+1]?.trim() !== "• bundleID: " + bundle ||
      launches.length !== 1 || launches[0] !== "Launched application with " + bundle + " bundle identifier." ||
      lines.indexOf(launches[0]) <= i+2) throw Error("Original install and launch identity unavailable");
  const match = /^• installationURL: (file:\/\/\/[^\s]+\.app\/)$/u.exec(lines[i+2]?.trim() ?? "");
  if (!match) throw Error("Original application container unavailable");
  return match[1]!;
}

function snapshot(store: WorkflowStore, registry: ResourceRegistry, receiver: WorkflowRun, workers: string, archive: string) {
  const donor = store.read(receiver.binding.recipe.takeCustodyFrom!);
  const device = iosObservationClaims(donor.binding.recipe,undefined);
  const stages = store.stages(donor.id);
  if (!donor.owner || donor.state !== "unknown" || stages.length !== 1 || stages[0]?.state !== "succeeded" ||
      stages[0].result?.inputValidity !== "valid" || stages[0].result.cleanup !== "confirmed" ||
      donor.binding.taskId === receiver.binding.taskId || receiver.binding.recipe.resources.length !== 2 ||
      digest([...receiver.binding.recipe.resources].sort()) !== digest([...donor.binding.recipe.resources].sort()))
    throw Error("Handoff needs an exact successful install-and-launch, retained pair and separate receiving task");
  const original = realpathSync(join(workers,donor.id));
  const identity = workflowRecoveryIdentity(original,store.path,donor);
  if (realpathSync(identity.request.registry) !== registry.path || identity.request.commandsDirectory !== join(original,"commands"))
    throw Error("Original device registry or command root differs");
  const native = workflowNativeResourceEvidence(original,donor,stages,true);
  if (native.commands.length !== 1 || native.commands[0]!.cleanupRecovery) throw Error("Original native closure required");
  const root = realpathSync(archive);
  const retained = relative(donor.binding.recipe.workspace,root);
  if (!retained.startsWith(".."+"/") && retained!==".." && !isAbsolute(retained)) throw Error("Custody evidence must survive retirement of the original checkout");
  const verifyInputs = () => {
    if (!donor.binding.recipe.inputs.length) throw Error("Original workflow input manifest missing");
    for (const input of donor.binding.recipe.inputs) {
      const path = realpathSync(join(root,input.path));
      if (relative(root,path) !== input.path || fileDigest(path) !== input.digest) throw Error("Original archived input differs");
    }
  };
  const leases = registry.originalLeases(donor.id,donor.owner);
  if (digest(leases.map(l=>l.resource).sort())!==digest([...donor.binding.recipe.resources].sort())) throw Error("Original claim set differs");
  const command = join(original,"commands",donor.id+"-0");
  const receipt = object(JSON.parse(narrativeFile(command,"result.json")));
  const stdout = join(command,"stdout.log");
  if (receipt.stdout !== stdout || realpathSync(stdout) !== stdout || !native.windows.some(w => statSync(stdout).mtimeMs >= w.start-1 && statSync(stdout).mtimeMs <= w.end+1))
    throw Error("Original stdout is outside its command receipt");
  const bundle = device.app.slice(("ios-app:"+device.udid+":").length);
  const url = originalInstallation(narrativeFile(command,stdout),bundle), outputDigest = fileDigest(stdout);
  const current = () => {
    verifyInputs(); native.assertCurrent(); identity.assertAbsent(); identity.assertUnchanged();
    const cleanup = store.cleanupWorker(donor.id);
    if (cleanup && commandProcesses().some(row=>row.pid===cleanup.pid)) throw Error("Original cleanup worker still present");
    for (const lease of leases) registry.assertHeld(lease);
    if (digest(store.read(donor.id))!==digest(donor) || fileDigest(stdout)!==outputDigest) throw Error("Original handoff evidence changed");
  };
  current();
  return {donor,device,bundle,url,current,leases,identity,
    subject:digest({donor,stages,leases,commands:native.commands,outputDigest,receiver:receiver.id,binding:receiver.binding,archive:root})};
}

/** Both the offer and acceptance take fresh device observations. Caller supplies no claimed device state. */
export async function observeDeviceHandoff(store: WorkflowStore,registry: ResourceRegistry,receiver: WorkflowRun,workers:string,archive:string,
    probe?: Parameters<typeof observeLivePhysicalApp>[3]) {
  const s=snapshot(store,registry,receiver,workers,archive);
  const live=await observeLivePhysicalApp(s.device.udid,s.bundle,s.url,probe);
  if (!live) throw new DeviceHandoffBlocked("Exact live device, application container and process could not be verified");
  const at=performance.now();
  return {...s,live,assertCurrent:()=>{
    s.current();
    if (!validateInputs(receiver.binding.recipe) || performance.now()-at>5000) throw Error("Device handoff observation expired or receiver inputs changed");
  }};
}

/** A missing mount or a moved checkout alone cannot confer authority on the next task. */
export function retiredDeviceAuthority(store:WorkflowStore,donor:WorkflowRun,receiver:WorkflowRun) {
  const ledger=realpathSync(store.path);
  if (realpathSync(defaultDbPath(receiver.binding.recipe.workspace))!==ledger) throw new DeviceHandoffBlocked("Recovery requires the original repository ledger");
  const common=dirname(dirname(ledger));
  const {taskVersion,status,record}=store.retiredDeviceRecord(donor,receiver.id);
  if (filesystemLocator(statSync(common))!==record.commonId ||
      dirname(record.admin)!==join(common,"worktrees")) throw new DeviceHandoffBlocked("Original Git repository identity differs");
  realpathSync(dirname(record.path));
  try { lstatSync(record.path); throw new DeviceHandoffBlocked("Original checkout is still present"); }
  catch(error){ if((error as NodeJS.ErrnoException).code!=="ENOENT") throw error; }
  // Git may remove the worktrees directory when its final linked checkout is removed.
  const registrations=dirname(record.admin);
  let entries:string[]=[];
  try { entries=readdirSync(registrations); }
  catch(error){ if((error as NodeJS.ErrnoException).code!=="ENOENT") throw error; }
  for(const entry of entries) {
    const admin=join(registrations,entry);
    const registeredPath=dirname(resolve(admin,readFileSync(join(admin,"gitdir"),"utf8").trimEnd()));
    if(admin===record.admin || filesystemLocator(statSync(admin))===record.locator || registeredPath===record.path)
      throw new DeviceHandoffBlocked("Original checkout is still registered with Git");
  }
  return digest({task:donor.binding.taskId,taskVersion,status,record});
}

/** The existing trusted host binds both decisions. Copying a receipt cannot mint an action. */
export async function offerDevice(store: WorkflowStore,registry: ResourceRegistry,receiverId: string,workers: string,
    archive:string,auth: import("./workflow-types.ts").RunBinding | undefined,probe?: Parameters<typeof observeLivePhysicalApp>[3]) {
  const receiver = store.read(receiverId);
  if (!receiver.binding.recipe.takeCustodyFrom || receiver.state !== "queued" || receiver.cancelRequested)
    throw Error("A queued accepting workflow is required");
  const donor = store.read(receiver.binding.recipe.takeCustodyFrom);
  const claim = "Offer device custody from " + donor.id + " to " + receiver.id;
  const session=auth ? null : sessionId();
  const retirement = auth ? null : retiredDeviceAuthority(store,donor,receiver);
  const validate = () => {
    store.validateWorkflowBinding(receiver.binding);
    if (!auth) {
      store.assertDeviceCaller(receiver.binding,workContext(receiver.binding.recipe.workspace).locator,session);
      if (retiredDeviceAuthority(store,donor,receiver)!==retirement) throw Error("Retired owner evidence changed");
      return;
    }
    if (auth.taskId !== donor.binding.taskId || auth.authorityRef.startsWith("workspace-workflow:") ||
        auth.authorityRef.startsWith("operator-cycle:") || auth.recipe.claims.length!==1 || auth.recipe.claims[0]!==claim ||
        digest([...auth.recipe.resources].sort())!==digest([...donor.binding.recipe.resources].sort()) ||
        !validateInputs(auth.recipe)) throw Error("The original owning task must authorize this exact device transfer");
    store.validateWorkflowBinding(auth);
  };
  validate();
  const proof=await observeDeviceHandoff(store,registry,receiver,workers,archive,probe);
  store.offerDevice(donor.id,receiver.id,{archive:realpathSync(archive),subject:proof.subject,live:proof.live,...(auth?{auth}:{retirement})},()=>{
    validate(); proof.assertCurrent();
    if (digest(store.read(receiver.id))!==digest(receiver)) throw Error("Receiving workflow changed during offer");
  });
  return {offered:true,donor:donor.id,receiver:receiver.id,subject:proof.subject};
}

/** The original outcome stays recorded. Only its already-fenced runtime reader can retire. */
export function finishDeviceHandoff(store:WorkflowStore,registry:ResourceRegistry,receiver:WorkflowRun,workers:string) {
  const from=receiver.binding.recipe.takeCustodyFrom;
  if (!from || !registry.receivedDevice(receiver.id)) throw Error("No committed device handoff");
  const donor=store.read(from),identity=workflowRecoveryIdentity(join(workers,from),store.path,donor);
  if (realpathSync(identity.request.registry)!==registry.path || registry.inspect().some(row=>row.operation===from && row.state==="held"))
    throw Error("Original device ownership is unresolved");
  identity.assertAbsent();identity.assertUnchanged();
  releaseRuntimeReader(identity.reader,true);
}
