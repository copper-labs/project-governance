import {DatabaseSync} from "node:sqlite";
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, renameSync, copyFileSync, unlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync,spawnSync} from "node:child_process";
import {Store} from "../../harness/src/store/store.ts";
import {selectedWorktree} from "../../harness/src/ops/worktrees.ts";
import {defaultDbPath,workContext} from "../../harness/src/store/location.ts";
import {defaultPolicy} from "../../harness/src/ops/authority.ts";
import {authorizeAction,proposeAction} from "../../harness/src/ops/actions.ts";
import {digest,fileDigest,durableJson} from "../src/core.ts";
import {WorkflowStore} from "../src/workflow-store.ts";
import {parseRecipe,recipeDigest} from "../src/workflow-types.ts";
import {executeWorkflow} from "../src/workflow-executor.ts";
import {ResourceRegistry} from "../src/resources.ts";
import {offerDevice,originalInstallation} from "../src/device-custody.ts";
import {observePhysicalCleanup,observeLivePhysicalApp} from "../src/physical-cleanup.ts";

for (const mode of ["two owners","retired owner","reopened before transfer"]) test("exact live device handoff: "+mode,async()=>{
  const retired=mode!=="two owners";
  const dir=realpathSync(mkdtempSync(join(tmpdir(),"device-custody-"))),workers=join(dir,"workers");
  const old=join(dir,"origin"),archive=join(dir,"archive"),next=join(dir,"recipient");
  mkdirSync(next);
  const git=(...args:string[])=>execFileSync("git",["-C",next,...args],{stdio:"pipe"});
  if (retired) {
    git("init","-q");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","start");
    git("worktree","add","--detach","--quiet",old);
  } else mkdirSync(old);
  const db=retired ? defaultDbPath(next) : join(dir,"db");
  writeFileSync(join(old,"driver"),"exact installed bytes");
  const taskStore=new Store(db),store=new WorkflowStore(db),registry=new ResourceRegistry(join(dir,"registry"));
  const previousSession=process.env.HARNESS_SESSION;
  const policy=defaultPolicy(),udid="01234567-0123456789abcdef",bundle="org.example.demo",url="file:///private/test/UUID/Demo.app/";
  const resources=["ios-device:"+udid,"ios-app:"+udid+":"+bundle];
  const output=["App installed:","• bundleID: "+bundle,"• installationURL: "+url,"Launched application with "+bundle+" bundle identifier."].join("\n");
  const bind=(task:string,workspace:string,claim:string,source?:string)=>{
    const req={operation:"check" as const,scope:[workspace],targets:[],destination:null,policyRevision:policy.revision};
    const action=authorizeAction(taskStore,proposeAction(taskStore,task,req),req,policy,dir);
    const recipe=parseRecipe({version:1,id:"physical",workspace,resources,inputs:workspace===old?[{path:"driver",digest:fileDigest(join(old,"driver"))}]:[],
      operations:{cmd:{argv:[process.execPath,"-e","console.log("+JSON.stringify(output)+")"],cwd:workspace,effect:"local"}},
      stages:[{id:"work",operation:"cmd",deadlineMs:15000,...(source?{cleanup:true}:{})}],deadlineMs:60000,policyRevision:policy.revision,claims:[claim],
      ...(source?{takeCustodyFrom:source}:{})});
    const binding={taskId:task,taskVersion:1,actionId:action.actionId,authorityRef:"host:fixture",recipe,recipeDigest:recipeDigest(recipe),operationId:action.actionId};
    store.authorizeWorkflow(binding);return binding;
  };
  const makeTask=()=>taskStore.createTask("synthetic",[{kind:"scope",provenance:"operator",body:dir}]).taskId;
  try {
    const donorTask=makeTask();
    if(retired) taskStore.bind(donorTask,"fixture-donor",taskStore.workspace(workContext(old).locator,old),old);
    const donor=store.submit(bind(donorTask,old,"Install synthetic original")),remoteDir=join(workers,donor.id);
    const request={version:1,runId:donor.id,database:db,registry:registry.path,bindingDigest:digest(donor.binding),commandsDirectory:join(remoteDir,"commands")};
    durableJson(join(remoteDir,"request.json"),request);
    const module=(file:string)=>JSON.stringify(new URL("../src/"+file+".ts",import.meta.url).href);
    const child=spawnSync(process.execPath,["--input-type=module","-e",`
      import {executeWorkflow} from ${module("workflow-executor")};
      import {WorkflowStore} from ${module("workflow-store")};
      import {ResourceRegistry} from ${module("resources")};
      import {durableJson} from ${module("core")};
      import {processFingerprint} from ${module("process-owner")};
      durableJson(${JSON.stringify(join(remoteDir,"owner.json"))},{pid:process.pid,fingerprint:processFingerprint(process.pid), requestDigest:${JSON.stringify(digest(request))}});
      const store=new WorkflowStore(${JSON.stringify(db)}),registry=new ResourceRegistry(${JSON.stringify(registry.path)});
      await executeWorkflow(store,${JSON.stringify(donor.id)},{commandsDirectory:${JSON.stringify(request.commandsDirectory)},registry,observeCleanup:async()=>null});
      registry.close();store.close();`],{encoding:"utf8",timeout:30000});
    assert.equal(child.status,0,child.stderr);
    assert.equal(store.read(donor.id).state,"unknown");
    const before=registry.originalLeases(donor.id,"device:"+donor.id);
    const receiver=store.submit(bind(makeTask(),next,"Stop demo and observe cleanup",donor.id));
    if (mode === "two owners") {
      const fault = new DatabaseSync(db);
      try {
        fault.exec("CREATE TRIGGER fail_projection BEFORE UPDATE ON engine_projection BEGIN SELECT RAISE(ABORT,'projection unavailable'); END");
        assert.throws(() => store.recordDeviceOfferBlocker(receiver.id,"fixture blocker"), /projection unavailable/);
        assert.equal(store.deviceWait(receiver.id),null,"failed projection must roll back both wait events");
        fault.exec("DROP TRIGGER fail_projection");
        for (let i=0; i<2; i++) store.recordDeviceOfferBlocker(receiver.id,"fixture blocker");
        const observed=fault.prepare("SELECT kind FROM engine_event WHERE run_id=? AND kind IN ('waiting-for-device','device-offer-blocked') ORDER BY sequence").all(receiver.id);
        assert.deepEqual(observed.map(row=>row.kind),["waiting-for-device","device-offer-blocked"]);
      } finally { fault.close(); }
    }
    const auth=bind(donor.binding.taskId,next,"Offer device custody from "+donor.id+" to "+receiver.id);
    const target=retired ? selectedWorktree(next,old) : null;
    const ownership=target ? {locator:target.locator,commonId:target.commonId,admin:target.admin,path:old,task:donor.binding.taskId,
      state:"claimed" as const,reason:"test",until:null,recipient:null,createdHead:target.head!,createdBranch:null} : null;
    if (ownership) {
      taskStore.worktrees.save(ownership);
      const workspace=taskStore.workspace(workContext(next).locator,next);
      process.env.HARNESS_SESSION="fixture-receiver";
      taskStore.bind(receiver.binding.taskId,"fixture-receiver",workspace,next);
      mkdirSync(archive);copyFileSync(join(old,"driver"),join(archive,"driver"));unlinkSync(join(old,"driver"));
    } else renameSync(old,archive);
    const probe=async(_:string,kind:string)=>kind==="details"?{identifier:"dev",hardwareProperties:{udid},deviceProperties:{bootState:"booted"}}:
      kind==="apps"?{deviceIdentifier:"dev",apps:[{bundleIdentifier:bundle,url}]}:
      {deviceIdentifier:"dev",runningProcesses:[{processIdentifier:123,executable:url+"Demo"}]};
    await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,{...auth,taskId:receiver.binding.taskId},probe),/original owning task/);
    assert.equal(await observeLivePhysicalApp(udid,bundle,url+"old.app/",probe),null);
    assert.equal(await observeLivePhysicalApp("wrong-device",bundle,url,probe),null);
    const alternate=store.submit(bind(makeTask(),next,"Another willing recipient",donor.id));
    await assert.rejects(offerDevice(store,registry,alternate.id,workers,archive,auth,probe),/original owning task/);
    if(ownership) {
      await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,undefined,probe),/original task is still open/);
      // A prior client can have a terminal owner and a still-registered linked checkout.
      taskStore.worktrees.save({...ownership,state:"ready"});
      taskStore.reviseTask(donor.binding.taskId,[],{status:"accepted",authorityRef:"fixture"});
      await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,undefined,probe),/still present/);
      const moved=join(dir,"moved");
      git("worktree","move",old,moved);
      await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,undefined,probe),/still registered/);
      git("worktree","remove",moved);
      mkdirSync(old);
      await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,undefined,probe),/still present/);
      rmSync(old,{recursive:true});

      taskStore.worktrees.save({...ownership,state:"kept",until:"2099-01-01"});
      await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,undefined,probe),/another disposition/);
      taskStore.worktrees.save(ownership);
      if(mode==="retired owner") {
        const damaged=new DatabaseSync(db);
        try {
          damaged.prepare("INSERT INTO engine_event(id,run_id,at,kind,data) VALUES('malformed-offer',?,CURRENT_TIMESTAMP,'device-offer',?)")
            .run(donor.id,JSON.stringify({recipient:alternate.id}));
          assert.throws(()=>store.retiredDeviceRecord(donor,receiver.id),/device offer evidence is incomplete/);
          assert.throws(()=>store.deviceOffer(donor.id,alternate.id),/device offer evidence is incomplete/);
          damaged.exec("DELETE FROM engine_event WHERE id='malformed-offer'");
        } finally { damaged.close(); }
        // Exercise an older submitted event and the original attempt used to qualify it.
        const legacy=new DatabaseSync(db);
        try {
          legacy.prepare("UPDATE engine_event SET data=json_set(data,'$.checkout.locator','unrelated') WHERE run_id=? AND kind='submitted'").run(donor.id);
          await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,undefined,probe),/cannot be tied/);
          legacy.prepare("UPDATE engine_event SET data=json_remove(data,'$.checkout') WHERE run_id=? AND kind='submitted'").run(donor.id);
        } finally {legacy.close();}
      }
      process.env.HARNESS_SESSION="other-task";
      await assert.rejects(offerDevice(store,registry,receiver.id,workers,archive,undefined,probe),/Resume the receiving task/);
      process.env.HARNESS_SESSION="fixture-receiver";
    }
    assert.throws(()=>originalInstallation(output+"\n"+output,bundle));
    const deadline=Date.now()+8000;
    for (;;) {
      try { await offerDevice(store,registry,receiver.id,workers,archive,retired?undefined:auth,probe); break; }
      catch(error) {
        if(!String(error).includes("process group still present") || Date.now()>=deadline) throw error;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
    }
    await offerDevice(store,registry,receiver.id,workers,archive,retired?undefined:auth,probe);
    if(retired) {
      const {retiredDeviceAuthority}=await import("../src/device-custody.ts");
      const saved=store.deviceOffer(donor.id,receiver.id);
      taskStore.reviseTask(donor.binding.taskId,[],{status:"open"});
      assert.throws(()=>retiredDeviceAuthority(store,donor,receiver),/original task is still open/);
      taskStore.reviseTask(donor.binding.taskId,[],{status:"accepted",authorityRef:"fixture"});
      assert.notEqual(retiredDeviceAuthority(store,donor,receiver),saved?.retirement);
      await offerDevice(store,registry,receiver.id,workers,archive,undefined,probe);
    }
    if(mode==="reopened before transfer") {
      const change=async (device:string,kind:"details"|"apps"|"processes")=>{
        if(kind==="processes") taskStore.reviseTask(donor.binding.taskId,[],{status:"open"});
        return probe(device,kind);
      };
      const refused=await executeWorkflow(store,receiver.id,{commandsDirectory:join(workers,receiver.id,"commands"),registry,
        deviceProbe:change,observeCleanup:async()=>{throw Error("Refused receiver must never execute");}});
      assert.equal(refused.state,"blocked");
      before.forEach(l=>registry.assertHeld(l));
      assert.equal(registry.receivedDevice(receiver.id),false);return;
    }
    assert.doesNotThrow(()=>before.forEach(lease=>registry.assertHeld(lease)));
    if(retired) await assert.rejects(offerDevice(store,registry,alternate.id,workers,archive,undefined,probe),/different recipient/);
    let cleanup=false;
    const stoppedProbe = async (udid:string,kind:"details"|"apps"|"processes") => kind==="processes" ?
      {deviceIdentifier:"dev",runningProcesses:[]} : probe(udid,kind);
    assert.equal(await observePhysicalCleanup(resources,{device:probe,portClosed:async()=>true}),null);
    const result=await executeWorkflow(store,receiver.id,{commandsDirectory:join(workers,receiver.id,"commands"),registry,deviceProbe:probe,
      observeCleanup:async(_,leases)=>{
        const proof=await observePhysicalCleanup(leases.map(l=>l.resource),{device:stoppedProbe,portClosed:async()=>true});
        assert.equal(proof?.appProcessAbsent,true);assert.equal(proof?.appUrl,url);
        cleanup=true;return digest(proof);
      }});
    assert.equal(result.state,"succeeded",JSON.stringify(store.events(receiver.id)));
    assert.equal(cleanup,true);
    assert.equal(registry.receivedDevice(receiver.id),true);
    assert.throws(()=>registry.release(before,"stale former owner"),/STALE_OWNER/);
    assert.equal(store.read(donor.id).state,"unknown");
    const rejected=await executeWorkflow(store,alternate.id,{commandsDirectory:join(workers,alternate.id,"commands"),registry,deviceProbe:probe,observeCleanup:async()=>{throw Error("Unselected receiver must never dispatch");}});
    assert.equal(rejected.state,"blocked");
    assert.equal(registry.inspect().filter(row=>row.state==="held").length,0);
    if(retired) {
      // A finished automatic offer yields. A named donor decision survives an automatic re-offer.
      assert.doesNotThrow(()=>store.retiredDeviceRecord(donor,alternate.id));
      store.offerDevice(donor.id,receiver.id,{auth},()=>{});
      store.offerDevice(donor.id,receiver.id,{retirement:"fixture"},()=>{});
      assert.throws(()=>store.retiredDeviceRecord(donor,alternate.id),/original task named a different recipient/);
    }
  } finally {if(previousSession===undefined)delete process.env.HARNESS_SESSION;else process.env.HARNESS_SESSION=previousSession; registry.close();store.close();taskStore.close();rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});
