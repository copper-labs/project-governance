import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../harness/src/store/store.ts";
import { defaultPolicy } from "../../harness/src/ops/authority.ts";
import { authorizeAction, proposeAction } from "../../harness/src/ops/actions.ts";
import { WorkflowStore } from "../src/workflow-store.ts";
import { dispatchWorkflow } from "../src/workflow-worker.ts";
import { ResourceRegistry, resourceRegistryPath } from "../src/resources.ts";
import { parseRecipe, recipeDigest } from "../src/workflow-types.ts";
import { fileDigest } from "../src/core.ts";

async function until(predicate: () => boolean) {
  const deadline = Date.now()+15000;
  while (!predicate()) {
    assert.ok(Date.now()<deadline,"timed out waiting for fixture");
    await new Promise(resolve=>setTimeout(resolve,50));
  }
}
test("a stopped waiter resumes once from another submit, keeps order and never occupies a partial set",async () => {
  const dir=mkdtempSync(join(tmpdir(),"governance-wait-")), db=join(dir,"task.db"), workers=join(dir,"project-governance","workflows");
  const old=process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME=dir;
  const harness=new Store(db), store=new WorkflowStore(db), registry=new ResourceRegistry();
  const task=harness.createTask("fixture",[{kind:"scope",provenance:"operator",body:dir}]), policy=defaultPolicy();
  writeFileSync(join(dir,"input"),"original");
  const otherDb=join(dir,"another-repository.db"), otherHarness=new Store(otherDb),otherStore=new WorkflowStore(otherDb);
  const otherTask=otherHarness.createTask("another repository",[{kind:"scope",provenance:"operator",body:dir}]);
  const submit=(name:string,resources:string[],context={db,harness,store,task})=>{
    const {db,harness,store,task}=context;
    const req={operation:"check" as const,scope:[dir],targets:[],destination:null,policyRevision:policy.revision};
    const action=authorizeAction(harness,proposeAction(harness,task.taskId,req),req,policy,dir);
    const recipe=parseRecipe({version:1,id:name,workspace:dir,resources,inputs:[{path:"input",digest:fileDigest(join(dir,"input"))}],
      operations:{check:{argv:[process.execPath,"-e","require('fs').appendFileSync(process.argv[1], 'ran\\n')",join(dir,name)],cwd:dir,effect:"local"}},
      stages:[{id:"check",operation:"check",deadlineMs:10000}],deadlineMs:30000,policyRevision:policy.revision,claims:["fixture"]});
    const binding={recipe,recipeDigest:recipeDigest(recipe),taskId:task.taskId,taskVersion:task.version,actionId:action.actionId,authorityRef:"fixture",operationId:name};
    store.authorizeWorkflow(binding);const run=store.submit(binding);
    dispatchWorkflow(db,run.id,workers,resourceRegistryPath());
    return run;
  };
  try {
    const held=registry.acquire(["device:one"],"old-worker","old-run");
    const first=submit("first",["device:one","extra"]), later=submit("later",["device:one"]);
    await until(()=>store.deviceWait(first.id)?.blocker==="old-run" && !!store.deviceWait(later.id));
    assert.equal(registry.inspect().filter(row=>row.state==="held").length,1);
    assert.throws(()=>harness.worktrees.assertWorkflowRetirable([first.binding.recipe.workspace]),/Retain checkout/);
    assert.throws(()=>harness.worktrees.assertWorkflowRetirable([dirname(first.binding.recipe.workspace)]),/Retain checkout/);
    harness.worktrees.assertWorkflowRetirable([first.binding.recipe.workspace.slice(0,-1)]);
    const owner=JSON.parse(readFileSync(join(workers,first.id,"owner.json"),"utf8"));
    process.kill(owner.pid,"SIGTERM");
    await until(()=>{try{process.kill(owner.pid,0);return false;}catch{return true;}});
    assert.equal(store.read(first.id).cancelRequested,false,"host shutdown preserves the waiting task");
    // A different caller can wake the original, without knowing its ledger or owner.
    const separate=submit("independent",["device:two"],{db:otherDb,harness:otherHarness,store:otherStore,task:otherTask});
    await until(()=>otherStore.read(separate.id).state==="unknown");
    assert.equal(readFileSync(join(dir,"independent"),"utf8"),"ran\n");
    assert.equal(existsSync(join(dir,"first")),false);
    registry.release(held,"fixture-closure");
    await until(()=>store.read(first.id).state==="unknown");
    assert.equal(readFileSync(join(dir,"first"),"utf8"),"ran\n");
    assert.equal(existsSync(join(dir,"later")),false);
    const latePid=JSON.parse(readFileSync(join(workers,later.id,"owner.json"),"utf8")).pid;
    process.kill(latePid,"SIGKILL");
    await until(()=>{try{process.kill(latePid,0);return false;}catch{return true;}});
    const {workflowCommand}=await import("../src/workflow-command.ts");
    workflowCommand("workflow-cancel",["--database",db,"--run",later.id,"--authority","fixture-cancel"]);
    await until(()=>store.read(later.id).state==="cancelled");
    assert.equal(registry.inspect().some(l=>l.operation===later.id),false);
    assert.throws(()=>harness.worktrees.assertWorkflowRetirable([first.binding.recipe.workspace]),/Retain checkout/);
    for(const run of [first,separate]) registry.release(registry.originalLeases(run.id,`device:${run.id}`),"fixture verified cleanup");
    harness.worktrees.assertWorkflowRetirable([first.binding.recipe.workspace]);
    const retired={locator:"fixture-root",admin:dir,commonId:"fixture",path:dirname(first.binding.recipe.workspace),
      task:task.taskId,createdHead:"fixture",createdBranch:null,state:"ready" as const,reason:"finished",until:null,recipient:null};
    harness.worktrees.save(retired);
    assert.throws(()=>submit("late-device",["device:one"]),/ready for removal/);
    harness.worktrees.save({...retired,state:"claimed"});
    const occupied=registry.acquire(["device:one"],"previous","separate-fixture"), stale=submit("stale",["device:one"]);
    await until(()=>!!store.deviceWait(stale.id));
    writeFileSync(join(dir,"input"),"changed");
    registry.release(occupied,"fixture-closure");
    await until(()=>store.read(stale.id).state==="blocked");
    assert.equal(existsSync(join(dir,"stale")),false);
  } finally {
    otherHarness.close();otherStore.close();harness.close();store.close();registry.close();
    if(old===undefined)delete process.env.XDG_STATE_HOME;else process.env.XDG_STATE_HOME=old;
    rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
});

test("older clients see both reservations and expired tickets cannot delay another waiter",()=>{
  const dir=mkdtempSync(join(tmpdir(),"device-registry-")), db=join(dir,"registry"), r=new ResourceRegistry(db);
  try {
    const names=["device:one","scratch"], end=Date.now()+60000;
    r.enqueue("expired",db,"expired",names,Date.now()-1);
    r.enqueue("first",db,"first",names,end);r.enqueue("second",db,"second",["device:one"],end);
    assert.equal(r.deviceBlocker("first"),null);assert.equal(r.deviceBlocker("second"),"first");
    assert.throws(()=>r.acquire(names,"owner","expired","expired"),/expired/);
    const legacy=new ResourceRegistry(db);
    try{
      const held=legacy.acquire(["scratch"],"legacy","legacy-run");
      assert.throws(()=>r.acquire(names,"current","first","first"),/legacy-run/);
      assert.equal(r.inspect().some(l=>l.resource==="device:one"),false);
      legacy.release(held,"original-observation");
      const next=r.acquire(names,"current","first","first");
      assert.throws(()=>legacy.acquire(["device:one"],"other","legacy-two"),/BUSY/);
      assert.deepEqual(r.acquire(names,"current","first","first"),next);
      r.finishWait("first","first");r.release(next,"confirmed");
      assert.equal(r.deviceBlocker("second"),null);
    }finally{legacy.close();}
  }finally{r.close();rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});

test("interrupted admission never releases an inherited live app, and resumes only pre-stage grants",async()=>{
  const {executeWorkflow}=await import("../src/workflow-executor.ts");
  const {digest}=await import("../src/core.ts");
  const {randomUUID}=await import("node:crypto");
  const dir=mkdtempSync(join(tmpdir(),"device-grant-crash-")),db=join(dir,"ledger");
  const store=new WorkflowStore(db), harness=new Store(db), registry=new ResourceRegistry(join(dir,"registry"));
  const policy=defaultPolicy();
  const pair=["ios-device:01234567-0123456789abcdef","ios-app:01234567-0123456789abcdef:org.example.app"];
  try {
    for (const scenario of ["normal-grant","claimed-before-stage","inherited-current","inherited-expired","revised","expires"]) {
      const source=randomUUID(), req={operation:"check" as const,scope:[dir],targets:[],destination:null,policyRevision:policy.revision};
      const task=harness.createTask(scenario,[{kind:"scope",provenance:"operator",body:dir}]);
      const action=authorizeAction(harness,proposeAction(harness,task.taskId,req),req,policy,dir);
      const recipe=parseRecipe({version:1,id:scenario,workspace:dir,inputs:[],resources:pair,policyRevision:policy.revision,claims:["fixture"],
        operations:{check:{argv:[process.execPath,"-e","require('fs').appendFileSync(process.argv[1],'once')",join(dir,scenario)],cwd:dir,effect:"local"}},
        stages:[{id:"cleanup",operation:"check",cleanup:scenario.startsWith("inherited-"),deadlineMs:10000}],deadlineMs:30000,
        ...(scenario.startsWith("inherited-")?{takeCustodyFrom:source}:{})});
      const binding={taskId:task.taskId,taskVersion:task.version,actionId:action.actionId,authorityRef:"fixture",operationId:scenario,recipe,recipeDigest:recipeDigest(recipe)};
      store.authorizeWorkflow(binding);const run=store.submit(binding), owner="device:"+run.id, deadline=Date.parse(run.createdAt)+recipe.deadlineMs;
      const options={commandsDirectory:join(dir,"workers",run.id,"commands"),registry,observeCleanup:async()=>"fixture-closure"};
      if (scenario==="expires") {
        const result=await executeWorkflow(store,run.id,{...options,absoluteDeadline:Date.now()-1});
        assert.equal(result.state,"blocked");assert.ok(!existsSync(join(dir,scenario)));continue;
      }
      registry.enqueue(run.id,db,digest(binding),pair,deadline);
      if (scenario.startsWith("inherited-")) {
        const before=registry.acquire(pair,"historical-owner",source);
        registry.inheritDevice(before,run.id,owner,digest(binding),{fixture:"registry committed before ledger"});
        if (scenario==="inherited-current") {
          const result=await executeWorkflow(store,run.id,{...options,resumeUndispatched:true});
          assert.equal(result.state,"succeeded");assert.equal(readFileSync(join(dir,scenario),"utf8"),"once");
          assert.equal(registry.inspect().filter(l=>l.state==="held").length,0);continue;
        }
        store.cancel(run.id,"fixture-cancel");
        const result=await executeWorkflow(store,run.id,options);
        assert.equal(result.state,"unknown");assert.equal(result.owner,owner);
        assert.equal(store.stages(run.id)[0]!.state,"pending");
        assert.equal(registry.inspect().filter(l=>l.operation===run.id&&l.state==="held").length,2);
        assert.equal(existsSync(join(dir,scenario)),false);
        const {recoverStoppedWorkflow}=await import("../src/workflow-worker-recovery.ts");
        const {durableJson}=await import("../src/core.ts");
        const {spawnSync}=await import("node:child_process");
        const original=dirname(options.commandsDirectory), child=spawnSync(process.execPath,["-p","process.pid"],{encoding:"utf8"});
        assert.equal(child.status,0);
        const request={version:1,runId:run.id,database:db,registry:registry.path,bindingDigest:digest(binding),commandsDirectory:options.commandsDirectory};
        durableJson(join(original,"request.json"),request);
        durableJson(join(original,"owner.json"),{pid:Number(child.stdout.trim()),fingerprint:"fixture exited worker",requestDigest:digest(request)});
        const recovery=await recoverStoppedWorkflow(original,db,run.id,result.revision);
        assert.deepEqual(recovery.unresolved,[]);
        const closed=await executeWorkflow(store,run.id,{...options,cleanupContinuation:{revision:recovery.run.revision,stagesDigest:digest(store.stages(run.id))}});
        assert.equal(closed.state,"cancelled");assert.equal(readFileSync(join(dir,scenario),"utf8"),"once");continue;
      }
      registry.acquire(pair,owner,run.id,digest(binding));
      if (scenario==="claimed-before-stage") store.claim(run.id,run.revision,owner);
      if (scenario==="revised") harness.reviseTask(task.taskId,[{kind:"constraint",body:"different task",provenance:"operator"}]);
      const result=await executeWorkflow(store,run.id,{...options,resumeUndispatched:true});
      assert.equal(result.state,scenario==="revised"?"blocked":"succeeded");
      assert.equal(registry.inspect().filter(l=>l.state==="held").length,0);
      if(scenario==="revised")assert.ok(!existsSync(join(dir,scenario)));
      else assert.equal(readFileSync(join(dir,scenario),"utf8"),"once");
    }
  } finally {store.close();harness.close();registry.close();rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});}
});
