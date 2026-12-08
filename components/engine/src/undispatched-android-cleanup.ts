import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, durableJson, fileDigest, object } from "./core.ts";
import { observeAbsentAndroidPackage } from "./android-app-session.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { workflowRecoveryIdentity } from "./workflow-reader-recovery.ts";
import { preserveWorkflowReleaseReceipt } from "./workflow-release-receipt.ts";
import { type WorkflowStore, type WorkflowRun } from "./workflow-store.ts";
import { type ResourceRegistry, type Lease } from "./resources.ts";

// This published archive recorded stage:running in the same transaction as the stage update before creating any command.
const originalArchive = "sha256:08b1fe0f905bbf9fa554d4b93de69aa017eee1eab4b979234ea68a83ecd668c8";

const originalModules = {
  "workflow-worker.js": "sha256:9dd9004db182615297804bb8831105425e7940922b5b826d83e40380ff98b688",
  "workflow-executor.js": "sha256:94b6642c0b60c249070675da5f1914eadb7183b147dd2113611d898263e114d9",
  "workflow-store.js": "sha256:a36847c707237d96c8e9f1f833a8ce867c5d16014e21389a2a7fa5723f389018",
};

function orderedLeases(leases: readonly Lease[]) {
  return leases.map(({resource, owner, operation, generation}) => ({resource, owner, operation, generation}))
    .sort((left, right) => left.resource.localeCompare(right.resource, "en"));
}

export function blockedBeforeAndroidDispatch(events:unknown[], run:WorkflowRun) {
  const recipe=run.binding.recipe, stage=recipe.stages[0];
  if (!stage || recipe.stages.length!==1 || stage.cleanup || recipe.takeCustodyFrom || recipe.androidEmulator ||
      recipe.androidAppSession?.ownership!=="borrowed" || recipe.androidAppSession.localLocks.length ||
      recipe.resources.length!==2 || events.length>=100) return false;
  let phase=0;
  for(const item of events) {
    const {kind,data}=object(item);
    if (phase===0 && kind==="submitted" && object(data).actionId===run.binding.actionId && object(data).recipeDigest===run.binding.recipeDigest) phase++;
    else if (phase===1 && kind==="waiting-for-device") continue;
    else if (phase===1 && kind==="claimed" && object(data).owner===run.owner) phase++;
    else if (phase===2 && kind==="stage:blocked" && object(data).stageId===stage.id && object(data).result===null) phase++;
    else if (phase===3 && ["resource-cleanup-blocked","run:unknown","cleanup-continuation-reserved"].includes(String(kind))) continue;
    else return false;
  }
  return phase===3;
}

/** Bound evidence for a device lease acquired by a runner that never dispatched its sole stage. */
export async function undispatchedAndroidCleanup(directory:string,store:WorkflowStore,registry:ResourceRegistry,run:WorkflowRun,leases:readonly Lease[]) {
  const recipe=run.binding.recipe, app=recipe.androidAppSession;
  if (!app || !run.owner || run.state!=="running" || !blockedBeforeAndroidDispatch(store.events(run.id),run)) return null;
  const identity=workflowRecoveryIdentity(directory,store.path,run), reader=identity.reader;
  if (!reader || registry.path!==realpathSync(identity.request.registry) ||
      identity.request.commandsDirectory!==join(directory,"commands")) return null;
  const installed=inspectRuntimeGeneration(reader.directory), entry=dirname(installed.executable);
  const thisEntry=dirname(fileURLToPath(import.meta.url));
  const verifiedModules = Object.entries(originalModules).map(([name, published]) => ({
    name, published, installed: fileDigest(join(entry, name)),
  }));
  const knownArchive = installed.archiveDigest === originalArchive &&
    verifiedModules.every(module => module.installed === module.published);
  const currentCode = verifiedModules.every(module => {
    const path = join(thisEntry, module.name);
    return lstatSync(path, {throwIfNoEntry: false})?.isFile() && fileDigest(path) === module.installed;
  });
  if ((!knownArchive && !currentCode) || identity.request.workerDigest !== verifiedModules[0]!.installed) return null;
  const claims = orderedLeases(leases);
  const stages=store.stages(run.id), history=digest(store.events(run.id));
  if(stages.length!==1 || stages[0]?.state!=="blocked" || stages[0].result!==null) return null;
  const snapshot=digest({run,stages,cleanupWorker:store.cleanupWorker(run.id)});
  const commands=identity.request.commandsDirectory;
  const assertCurrent=()=>{
    identity.assertUnchanged();
    const worker=store.cleanupWorker(run.id);
    if(worker) {
      if(worker.pid!==process.pid) throw Error("Different cleanup worker");
      identity.assertAbsent();
    } else if(JSON.parse((readFileSync(join(directory,"owner.json"),"utf8"))).pid!==process.pid) throw Error("Original workflow worker required");
    if(realpathSync(commands)!==commands || readdirSync(commands).length || digest(store.events(run.id))!==history ||
        digest(orderedLeases(registry.originalLeases(run.id,run.owner!)))!==digest(claims) || registry.receivedDevice(run.id)) throw Error("Original dispatch or custody evidence changed");
    for(const lease of leases) registry.assertHeld(lease);
    const g=new RuntimeGenerations(reader.registry);
    try {
      const st=g.state();
      if(st.maintenance || st.directory!==reader.directory || st.revision!==reader.revision ||
          !st.readers.some(x=>x.token===reader.token && x.owner===reader.owner && x.revision===reader.revision)) throw Error("Original generation reader changed");
    } finally { g.close(); }
  };
  assertCurrent();
  const device=await observeAbsentAndroidPackage(recipe.resources,app,recipe.workspace);
  if(!device)return null;
  const completed=performance.now();
  const dispatchPrefix=store.events(run.id);
  const blocked=dispatchPrefix.findIndex(event=>object(event).kind==="stage:blocked");
  const proof={kind:"undispatched-android-cleanup",history:digest(dispatchPrefix.slice(0,blocked+1)),binding:digest(run.binding),archive:installed.archiveDigest,
    stage:stages[0].id,serial:device.serial,user:device.userId,package:device.packages[0]!.name};
  assertCurrent();
  const receipt=preserveWorkflowReleaseReceipt(join(directory,"resource-cleanup.json"),{runId:run.id,bindingDigest:digest(run.binding),leases:claims,observation:{...proof,observedAt:device.observedAt}});
  const {observedAt,...saved}=object(receipt.observation);
  // Retries keep the original blocked-stage prefix and repeat the live device and full-history checks.
  if(receipt.runId!==run.id || receipt.bindingDigest!==digest(run.binding) || digest(orderedLeases(receipt.leases))!==digest(claims) ||
      typeof observedAt!=="string" || digest(saved)!==digest(proof))throw Error("Original recovery receipt differs");
  return {digest:digest(receipt),snapshot,assertCurrent:()=>{
    assertCurrent();
    if (observedAt !== device.observedAt) {
      durableJson(join(directory, "undispatched-android-last-observation.json"), {
        receipt: digest(receipt), observedAt: device.observedAt,
        inventoryDigest: device.inventoryDigest, processInventoryDigest: device.processInventoryDigest,
      });
    }
    if(performance.now()-completed>5000)throw Error("Device closure expired");
  },close:async()=>{}};
}
