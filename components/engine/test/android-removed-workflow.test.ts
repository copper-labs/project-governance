import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {moduleUrl,ownerReleaseFixture,api} from "./fixtures/workflow-owner-release.ts";

const scenarios=["successful uninstall automatically returns the borrowed pair","retry reads the original removal after device history rotates","stopped owner can use the worker's saved removal","missing original removal records an actionable blocker"];
for(const scenario of scenarios) test(scenario,async()=>{
  const delayed=scenario===scenarios[1] || scenario===scenarios[2];
  const missing=scenario===scenarios[3];
  const root=realpathSync(mkdtempSync(join(tmpdir(),"removed-android-")));
  const adb=join(root,"adb.mjs"), state=join(root,"package-state.json"), busy=join(root,"busy");
  writeFileSync(adb,"#!"+process.execPath+"\n"+readFileSync(new URL("./fixtures/removed-package-adb.mjs",import.meta.url),"utf8"),{mode:0o700});
  if(missing)writeFileSync(join(root,"rotated"),"");
  if(delayed)writeFileSync(busy,"fixture isolated process");
  try {
    const f=await ownerReleaseFixture(["android:TEST1234","app:example.temporary"],false,0,{
      expectedState:delayed || missing?"unknown":"succeeded",
      recipe:()=>({androidAppSession:{adb,ownership:"borrowed",serial:"TEST1234",userId:0,localLocks:[]}}),
      producer:()=>`import {writeFileSync} from 'node:fs';import {setTimeout as wait} from 'node:timers/promises';
        await wait(150);const startedAt=Date.now();
        writeFileSync(${JSON.stringify(state)},JSON.stringify({installed:true,startedAt}));
        await wait(50);const stoppedAt=Date.now();
        writeFileSync(${JSON.stringify(state)},JSON.stringify({installed:false,startedAt,stoppedAt,removedAt:Date.now()}));
        await wait(150);writeFileSync(process.argv[2],'fixture complete');`,
    });
    try {
      const stage=f.store.stages(f.run.id)[0];
      assert.equal(stage.state,"succeeded");
      if(missing) {
        assert.equal(f.store.androidRemoval(f.run.id),null);assert.equal(f.held().length,2);
        assert.match(JSON.stringify(f.store.cleanupBlocker(f.run.id)),/original system removal evidence/);
        return;
      }
      assert.equal(f.store.androidRemoval(f.run.id).record.uid,10123);
      if(delayed){
        assert.equal(f.held().length,2);writeFileSync(join(root,"rotated"),"");rmSync(busy);
        if(scenario===scenarios[2]) {
          const {workflowResourceReleaseCommand}=await import(moduleUrl("workflow-resource-release"));
          const args=[...f.args], evidence=join(f.command,"result.json");
          args[args.indexOf("--kind")+1]="android-app-session";
          args[args.indexOf("--evidence")+1]=evidence;
          args[args.indexOf("--evidence-digest")+1]=api.fileDigest(evidence);
          const result=await workflowResourceReleaseCommand(args,f.dir);
          assert.equal(result.state,"released");assert.equal(f.held().length,0);
          assert.deepEqual(f.store.stages(f.run.id)[0],stage);
          return;
        }
        const {resumeStoppedWorkflowCleanup}=await import(moduleUrl("workflow-cleanup-continuation"));
        const reused=join(root,"uid-reused");writeFileSync(reused,"");
        const cli=fileURLToPath(moduleUrl("cli"));
        const refusal=spawnSync(process.execPath,[cli,"workflow-resume-cleanup","--worker-directory",f.worker,"--database",f.database,
          "--run",f.run.id,"--revision",String(f.store.read(f.run.id).revision)],{encoding:"utf8"});
        assert.equal(JSON.parse(refusal.stdout).run.state,"unknown",refusal.stderr);assert.equal(f.held().length,2);
        assert.match(JSON.stringify(f.store.cleanupBlocker(f.run.id)),/UID reassignment/);
        rmSync(reused);writeFileSync(join(root,"reboot"),"");
        // A receipt prepared before an interrupted registry release must remain untouched.
        writeFileSync(join(f.worker,"resource-cleanup.json"),JSON.stringify({runId:f.run.id,bindingDigest:api.digest(f.run.binding),leases:f.registry.originalLeases(f.run.id,f.run.owner),observation:{kind:"android-app-session-cleanup"}}));
        const result=await resumeStoppedWorkflowCleanup(f.worker,f.database,f.run.id,f.store.read(f.run.id).revision);
        assert.equal(result.run.state,"succeeded");
      }
      assert.deepEqual(f.store.stages(f.run.id)[0],stage);
      const receipt=JSON.parse(readFileSync(join(f.worker,"removed-android-cleanup.json"),"utf8"));
      assert.equal(receipt.observation.kind,"removed-android-cleanup");
      assert.equal(receipt.leases.length,2);assert(f.registry.hasRelease(receipt.leases,api.digest(receipt)));
      assert.equal(f.held().length,0);
    } finally {f.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});
