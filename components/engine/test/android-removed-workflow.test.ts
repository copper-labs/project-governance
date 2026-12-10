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

test("multi-stage failed test and succeeded cleanup releases multi-uid removed app leases",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"removed-android-multi-")));
  const adb=join(root,"adb.mjs"), state=join(root,"package-state.json");
  writeFileSync(adb,"#!"+process.execPath+"\n"+readFileSync(new URL("./fixtures/removed-package-adb.mjs",import.meta.url),"utf8"),{mode:0o700});
  try {
    const f=await ownerReleaseFixture(["android:TEST1234","app:example.temporary"],false,1,{
      expectedState:"failed",
      allowMissingReport:true,
      recipe:()=>({androidAppSession:{adb,ownership:"borrowed",serial:"TEST1234",userId:0,localLocks:[]}}),
      stages:[
        {id:"qualify",operation:"check",deadlineMs:5000,dependsOn:[],cleanup:false},
        {id:"cleanup",operation:"check",deadlineMs:5000,dependsOn:["qualify"],cleanup:true},
      ],
      producer:()=>`import {existsSync,readFileSync,writeFileSync} from 'node:fs';import {setTimeout as wait} from 'node:timers/promises';
        if (!existsSync(${JSON.stringify(state)})) {
          await wait(120);const s1=Date.now();await wait(40);const st1=Date.now();await wait(20);const r1=Date.now();
          await wait(20);const s2=Date.now();await wait(40);const st2=Date.now();
          writeFileSync(${JSON.stringify(state)},JSON.stringify({installed:true,removals:[{uid:10123,startedAt:s1,stoppedAt:st1,removedAt:r1},{uid:10124,startedAt:s2,stoppedAt:st2,removedAt:Date.now()}]}));
          await wait(80);writeFileSync(process.argv[2],'qualify failed');process.exit(1);
        }
        const cur=JSON.parse(readFileSync(${JSON.stringify(state)},'utf8'));
        cur.installed=false;cur.removals[1].removedAt=Date.now();
        writeFileSync(${JSON.stringify(state)},JSON.stringify(cur));
        await wait(80);process.exit(0);`,
    });
    try {
      const stages=f.store.stages(f.run.id);
      assert.equal(f.run.state,"failed");
      assert.equal(stages[0]!.state,"failed");
      assert.equal(stages[1]!.state,"succeeded");
      assert.equal(f.held().length,0);
      const removal=f.store.androidRemoval(f.run.id);
      assert.equal(removal.record.uid,10124);
      assert.equal(removal.record.priorUids.length,1);
      assert.equal(removal.record.priorUids[0].uid,10123);
      const receipt=JSON.parse(readFileSync(join(f.worker,"removed-android-cleanup.json"),"utf8"));
      assert.equal(receipt.observation.kind,"removed-android-cleanup");
      assert(f.registry.hasRelease(receipt.leases,api.digest(receipt)));
    } finally {f.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("multi-uid safety blocks prior-uid reuse or isolated processes then recovers when cleared",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"removed-android-uid-safety-")));
  const adb=join(root,"adb.mjs"), state=join(root,"package-state.json");
  const busyUid=join(root,"busy-uid"), reusedUid=join(root,"reused-uid");
  writeFileSync(adb,"#!"+process.execPath+"\n"+readFileSync(new URL("./fixtures/removed-package-adb.mjs",import.meta.url),"utf8"),{mode:0o700});
  writeFileSync(busyUid,"10123");
  try {
    const f=await ownerReleaseFixture(["android:TEST1234","app:example.temporary"],false,1,{
      expectedState:"unknown",
      allowMissingReport:true,
      recipe:()=>({androidAppSession:{adb,ownership:"borrowed",serial:"TEST1234",userId:0,localLocks:[]}}),
      stages:[
        {id:"qualify",operation:"check",deadlineMs:5000,dependsOn:[],cleanup:false},
        {id:"cleanup",operation:"check",deadlineMs:5000,dependsOn:["qualify"],cleanup:true},
      ],
      producer:()=>`import {existsSync,writeFileSync} from 'node:fs';import {setTimeout as wait} from 'node:timers/promises';
        if (!existsSync(${JSON.stringify(state)})) {
          await wait(100);const s1=Date.now();await wait(30);const st1=Date.now();await wait(20);const r1=Date.now();
          await wait(20);const s2=Date.now();await wait(30);const st2=Date.now();
          writeFileSync(${JSON.stringify(state)},JSON.stringify({installed:false,removals:[{uid:10123,startedAt:s1,stoppedAt:st1,removedAt:r1},{uid:10124,startedAt:s2,stoppedAt:st2,removedAt:Date.now()}]}));
          await wait(60);writeFileSync(process.argv[2],'qualify failed');process.exit(1);
        }
        await wait(60);process.exit(0);`,
    });
    try {
      assert.equal(f.held().length,2);
      assert.equal(f.store.androidRemoval(f.run.id).record.uid,10124);
      rmSync(busyUid);writeFileSync(reusedUid,"10123");
      const cli=fileURLToPath(moduleUrl("cli"));
      const refused=spawnSync(process.execPath,[cli,"workflow-resume-cleanup","--worker-directory",f.worker,"--database",f.database,
        "--run",f.run.id,"--revision",String(f.store.read(f.run.id).revision)],{encoding:"utf8"});
      assert.equal(JSON.parse(refused.stdout).run.state,"unknown",refused.stderr);
      assert.equal(f.held().length,2);
      rmSync(reusedUid);
      const {resumeStoppedWorkflowCleanup}=await import(moduleUrl("workflow-cleanup-continuation"));
      const recovered=await resumeStoppedWorkflowCleanup(f.worker,f.database,f.run.id,f.store.read(f.run.id).revision);
      assert.equal(recovered.run.state,"failed");
      assert.equal(f.held().length,0);
    } finally {f.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("failed cleanup stage retains leases",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"removed-android-failed-cleanup-")));
  const adb=join(root,"adb.mjs"), state=join(root,"package-state.json");
  writeFileSync(adb,"#!"+process.execPath+"\n"+readFileSync(new URL("./fixtures/removed-package-adb.mjs",import.meta.url),"utf8"),{mode:0o700});
  try {
    const blocked=await ownerReleaseFixture(["android:TEST1234","app:example.temporary"],false,1,{
      expectedState:"unknown",
      allowMissingReport:true,
      recipe:()=>({androidAppSession:{adb,ownership:"borrowed",serial:"TEST1234",userId:0,localLocks:[]}}),
      stages:[
        {id:"qualify",operation:"check",deadlineMs:5000,dependsOn:[],cleanup:false},
        {id:"cleanup",operation:"check",deadlineMs:5000,dependsOn:["qualify"],cleanup:true},
      ],
      producer:()=>`import {writeFileSync} from 'node:fs';import {setTimeout as wait} from 'node:timers/promises';
        await wait(100);const s1=Date.now();await wait(30);const st1=Date.now();
        writeFileSync(${JSON.stringify(state)},JSON.stringify({installed:false,startedAt:s1,stoppedAt:st1,removedAt:Date.now()}));
        await wait(60);writeFileSync(process.argv[2],'failed');process.exit(1);`,
    });
    try {
      assert.equal(blocked.run.state,"unknown");
      assert.equal(blocked.held().length,2);
    } finally {blocked.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("single-stage failed run releases removed app",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"removed-android-single-fail-")));
  const adb=join(root,"adb.mjs"), state=join(root,"package-state.json");
  writeFileSync(adb,"#!"+process.execPath+"\n"+readFileSync(new URL("./fixtures/removed-package-adb.mjs",import.meta.url),"utf8"),{mode:0o700});
  try {
    const singleFail=await ownerReleaseFixture(["android:TEST1234","app:example.temporary"],false,1,{
      expectedState:"failed",
      recipe:()=>({androidAppSession:{adb,ownership:"borrowed",serial:"TEST1234",userId:0,localLocks:[]}}),
      producer:()=>`import {writeFileSync} from 'node:fs';import {setTimeout as wait} from 'node:timers/promises';
        await wait(150);const startedAt=Date.now();
        await wait(50);const stoppedAt=Date.now();
        writeFileSync(${JSON.stringify(state)},JSON.stringify({installed:false,startedAt,stoppedAt,removedAt:Date.now()}));
        await wait(150);writeFileSync(process.argv[2],'failed cleanly');process.exit(1);`,
    });
    try {
      assert.equal(singleFail.run.state,"failed");
      assert.equal(singleFail.held().length,0);
    } finally {singleFail.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});

test("operator rotated-broadcast flag recovers multi-stage failed run without weakening default strictness",async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),"removed-android-rotated-cli-")));
  const adb=join(root,"adb.mjs"), state=join(root,"package-state.json"), rotatedMarker=join(root,"broadcast-rotated");
  const cli=fileURLToPath(new URL("../src/cli.ts",import.meta.url));
  writeFileSync(adb,"#!"+process.execPath+"\n"+readFileSync(new URL("./fixtures/removed-package-adb.mjs",import.meta.url),"utf8"),{mode:0o700});
  writeFileSync(rotatedMarker,"");
  try {
    const f=await ownerReleaseFixture(["android:TEST1234","app:example.temporary"],false,1,{
      expectedState:"unknown",
      allowMissingReport:true,
      recipe:()=>({androidAppSession:{adb,ownership:"borrowed",serial:"TEST1234",userId:0,localLocks:[]}}),
      stages:[
        {id:"qualify",operation:"check",deadlineMs:5000,dependsOn:[],cleanup:false},
        {id:"cleanup",operation:"check",deadlineMs:5000,dependsOn:["qualify"],cleanup:true},
      ],
      producer:()=>`import {existsSync,writeFileSync} from 'node:fs';import {setTimeout as wait} from 'node:timers/promises';
        if(!existsSync(${JSON.stringify(state)})){
          await wait(100);const s1=Date.now();await wait(30);const st1=Date.now();await wait(20);const r1=Date.now();
          await wait(20);const s2=Date.now();await wait(30);const st2=Date.now();await wait(20);
          writeFileSync(${JSON.stringify(state)},JSON.stringify({installed:false,removals:[
            {uid:10123,startedAt:s1,stoppedAt:st1,removedAt:r1},
            {uid:10124,startedAt:s2,stoppedAt:st2,removedAt:Date.now()}]}));
          await wait(20);writeFileSync(process.argv[2],'qualify failed');process.exit(1);
        }
        await wait(60);writeFileSync(process.argv[2],'cleanup ok');`,
    });
    try {
      assert.equal(f.run.state,"unknown");
      assert.equal(f.held().length,2);
      const savedState=JSON.parse(readFileSync(state,"utf8"));
      savedState.broadcastSummaryOldestFinish=Date.now()+200;
      writeFileSync(state,JSON.stringify(savedState));

      const strictRetry=spawnSync(process.execPath,[cli,"workflow-resume-cleanup",
        "--worker-directory",f.worker,"--database",f.database,"--run",f.run.id,"--revision",String(f.store.read(f.run.id).revision)],
        {encoding:"utf8"});
      assert.notEqual(strictRetry.status,0);
      assert.equal(f.held().length,2);

      const badCommand=spawnSync(process.execPath,[cli,"workflow-recover-observation",
        "--worker-directory",f.worker,"--database",f.database,"--run",f.run.id,"--revision",String(f.store.read(f.run.id).revision),
        "--allow-rotated-android-broadcast"],{encoding:"utf8"});
      assert.notEqual(badCommand.status,0);

      const recoveredRun=spawnSync(process.execPath,[cli,"workflow-resume-cleanup",
        "--worker-directory",f.worker,"--database",f.database,"--run",f.run.id,"--revision",String(f.store.read(f.run.id).revision),
        "--allow-rotated-android-broadcast"],{encoding:"utf8"});
      assert.equal(recoveredRun.status,1);
      const parsed=JSON.parse(recoveredRun.stdout);
      assert.equal(parsed.run.state,"failed");
      assert.equal(f.held().length,0);
      const receipt=JSON.parse(readFileSync(join(f.worker,"removed-android-cleanup.json"),"utf8"));
      assert.equal(receipt.observation.kind,"removed-android-cleanup");
      assert.equal(receipt.observation.operatorBroadcastRotationRecovery,true);
      assert.equal(receipt.observation.identity.removedAt,null);
      assert.ok(typeof receipt.observation.identity.broadcastHistoryRotatedAt==="number");
      assert.deepEqual([receipt.observation.identity.priorUids[0].uid,receipt.observation.identity.uid],[10123,10124]);
    } finally {f.close();}
  } finally {rmSync(root,{recursive:true,force:true});}
});
