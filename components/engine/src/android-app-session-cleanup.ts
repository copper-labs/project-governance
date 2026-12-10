import { ownedAndroidAppSessionCleanup,type AndroidOwnedSessionProbes } from "./android-owned-app-session.ts";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { digest, fileDigest, object } from "./core.ts";
import { observeAndroidAppSession, observeRemovedAndroidApp, assertAndroidAppSession, type AndroidAppProbe } from "./android-app-session.ts";
import { absentLock } from "./ios-observation-cleanup.ts";
import { workflowNativeResourceEvidence } from "./workflow-resource-evidence.ts";
import type { WorkflowRun, WorkflowStage, WorkflowStore } from "./workflow-store.ts";

import type { Lease } from "./resources.ts";

interface RemovalLedger {store:WorkflowStore;leases:readonly Lease[]}

/** Borrowed removed-app cleanup requires settled stages, confirmed command cleanup, and succeeded cleanup stages. */
export function isRemovedAndroidAppEligible(run:WorkflowRun,stages:WorkflowStage[]): boolean {
  const recipe=run.binding.recipe, config=recipe.androidAppSession;
  if(config?.ownership!=="borrowed" || config.localLocks.length || recipe.takeCustodyFrom || recipe.resources.length!==2 || !stages.length || stages.length!==recipe.stages.length) return false;
  let executed=0;
  for(const spec of recipe.stages) {
    const stage=stages.find(value=>value.id===spec.id);
    if(!stage || ["pending","running","unknown"].includes(stage.state)) return false;
    if(spec.cleanup && stage.state!=="succeeded") return false;
    if(stage.result) { if(stage.result.cleanup!=="confirmed") return false; executed++; }
    else if(!["blocked","cancelled"].includes(stage.state)) return false;
  }
  return executed>0;
}

async function waitNativeSettled(native: ReturnType<typeof workflowNativeResourceEvidence>, timeoutMs = 2000) {
  for (const deadline = Date.now() + timeoutMs;;) {
    try { native.assertCurrent(); return; } catch (error) {
      if (!(error instanceof Error) || error.message !== "Original command owner or process group still present or PID reused" || Date.now() >= deadline) throw error;
      await delay(25);
    }
  }
}

/** Use settled original commands to attribute a removed app; a missing package alone supplies no identity. */
export async function removedAndroidAppEvidence(directory:string,run:WorkflowRun,stages:WorkflowStage[],ledger:RemovalLedger, probe?:AndroidAppProbe,
  nativeEvidence?:ReturnType<typeof workflowNativeResourceEvidence>, options?:{allowRotatedAndroidBroadcast?:boolean}) {
  const recipe=run.binding.recipe, config=recipe.androidAppSession;
  if(!config || !isRemovedAndroidAppEligible(run,stages)) return null;
  const native=nativeEvidence??workflowNativeResourceEvidence(directory,run,stages,true);
  if(!native.windows.length) return null;
  await waitNativeSettled(native);
  const snapshot=digest({run,stages,cleanupWorker:ledger.store.cleanupWorker(run.id)});
  const subject=digest({run:run.id,binding:digest(run.binding),commands:native.commands,
    leases:ledger.leases.map(l=>[l.resource,l.owner,l.operation,l.generation]).sort()});
  const saved=ledger.store.androidRemoval(run.id);
  if (saved && saved.subject!==subject) throw Error("Stored removal belongs to another command or lease");
  if (saved?.record.broadcastHistoryRotatedAt !== undefined && !options?.allowRotatedAndroidBroadcast) return null;
  const window={start:Math.min(...native.windows.map(w=>w.start)), end:Math.max(...native.windows.map(w=>w.end))};
  const observation=await observeRemovedAndroidApp(recipe.resources,config,recipe.workspace,window,probe,saved?.record,
    probe ? undefined : record=>{native.assertCurrent();ledger.store.rememberAndroidRemoval(run.id,snapshot,subject,record);},
    Boolean(options?.allowRotatedAndroidBroadcast));
  if(!observation)return null;
  native.assertCurrent();
  return {observation,native,snapshot,subject};
}

/** Reuse original native outcomes and the existing owner-release transaction; no SDK acknowledgement is invented. */
export async function androidAppSessionEvidence(context:{values:Record<string,string|undefined>;directory:string;run:WorkflowRun;stages:WorkflowStage[];store:WorkflowStore;leases:readonly Lease[]},probe?:AndroidAppProbe|AndroidOwnedSessionProbes) {
  const {run,stages,directory,values}=context,recipe=run.binding.recipe;
  assertAndroidAppSession(recipe);
  if(!recipe.androidAppSession)throw Error("Original Android app-session descriptor required");
  const config=recipe.androidAppSession,native=workflowNativeResourceEvidence(directory,run,stages,true),evidence=realpathSync(values.evidence!);
  const receipts=recipe.stages.map((_,index)=>join(directory,"commands",`${run.id}-${index}`,"result.json"));
  if(!receipts.includes(evidence)||native.files.get(evidence)!==values["evidence-digest"]||fileDigest(evidence)!==values["evidence-digest"])
    throw Error("Evidence must be an original confirmed native command receipt");
  if(probe!==undefined&&(config.ownership==="owned-emulator"?typeof probe==="function":typeof probe!=="function"))throw Error("Cleanup probe shape differs from original Android lifetime");
  const owned=config.ownership==="owned-emulator"?await ownedAndroidAppSessionCleanup(directory,run,stages,probe as AndroidOwnedSessionProbes|undefined,native,false,true):null;
  const checkHost=()=>{owned?.assertCurrent();native.assertCurrent();for(const lock of config.localLocks)absentLock(lock.path);};
  checkHost();
  const observation=owned?.observation??(context.store.androidRemoval(run.id)?null:await observeAndroidAppSession(recipe.resources,config,recipe.workspace,probe as AndroidAppProbe|undefined)) ??
    (await removedAndroidAppEvidence(directory,run,stages,context,probe as AndroidAppProbe|undefined,native))?.observation,completed=performance.now();
  if(!observation)throw Error("Exact Android app-session closure unavailable; original claims retained");
  checkHost();
  const original={commands:native.commands,evidence:{path:evidence,digest:values["evidence-digest"]},descriptorDigest:digest(config),...(owned?{ownership:owned.original}:{})};
  const {observedAt,inventoryDigest:_inventory,processInventoryDigest:_process,...base}=observation as Record<string,unknown>;
  const assertions={...base};
  if(owned){const {observedAt:_time,inventoryDigest:_digest,...target}=owned.observation.target;assertions.target=target;}
  const proof={original,fresh:{observedAt,assertions}};
  return{proof,assertCurrent:()=>{checkHost();if(performance.now()-completed>5000)throw Error("Fresh Android closure expired before release");},
    compatible:(previous:unknown,current:unknown)=>{const prior=object(previous),next=object(current),fresh=object(prior.fresh);return digest(prior.original)===digest(next.original)&&digest(fresh.assertions)===digest(object(next.fresh).assertions)&&typeof fresh.observedAt==="string"&&Number.isFinite(Date.parse(fresh.observedAt))&&Date.parse(fresh.observedAt)<=Date.now();}};
}
