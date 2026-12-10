import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync,mkdirSync,realpathSync,writeFileSync,chmodSync,rmSync,symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moduleUrl } from "./fixtures/workflow-owner-release.ts";
const {androidAppSession,assertAndroidAppSession,observeAndroidAppSession}=await import(moduleUrl("android-app-session"));
const {parseRecipe}=await import(moduleUrl("workflow-types"));
const {assertWorkflowAuthorization}=await import(moduleUrl("workflow-authorization"));
const {digest}=await import(moduleUrl("core"));
const serial="emulator-5556",name="example.fixture",resources=[`android:${serial}`,`app:${name}`,"fixture-storage"];
function setup(){const root=realpathSync(mkdtempSync(join(tmpdir(),"android-app-session-"))),workspace=join(root,"workspace"),adb=join(root,"adb");mkdirSync(workspace);writeFileSync(adb,"#!/bin/sh\nexit 0\n");chmodSync(adb,0o700);return{root,workspace,config:{ownership:"borrowed" as const,serial,adb,userId:0,localLocks:[{resource:"fixture-storage",path:join(root,"app.lock")}]},close:()=>rmSync(root,{recursive:true,force:true})};}
const table="PID UID NAME\n1 0 init\n77 2000 sh\n";
function probe(overrides:Record<string,string>={},change?:(key:string,count:number)=>string|undefined){const counts=new Map<string,number>();return async(args:string[])=>{const key=args[0]==="devices"?"inventory":args[5]!.includes("get-current-user")?"user":args[5]!.includes("packages")?"packages":args[5]!.includes("get-isolated-pids")?"isolated:"+/get-isolated-pids\D+(\d+)/u.exec(args[5]!)?.[1]:"processes";const count=(counts.get(key)??0)+1;counts.set(key,count);const output=change?.(key,count)??overrides[key]??({inventory:`List of devices attached\n${serial}\tdevice\n`,user:"0",packages:`package:${name} uid:10123`,processes:table}[key]??"unsupported");return{stdout:key==="inventory"?output:output+"\n__GOVERNANCE_REMOTE_STATUS__:0\n",stderr:"",exitCode:0};};}

test("borrowed app closure preserves the exact original claims and running emulator",async()=>{const f=setup();try{const calls:string[][]=[],p=probe();const observation=await observeAndroidAppSession(resources,f.config,f.workspace,async (args:string[])=>{calls.push(args);return p(args);});assert.equal(observation?.serial,serial);assert.equal(observation?.packages[0].uid,10123);assert.equal(observation?.sdkLifecycle,"unclaimed");assert.equal(observation?.borrowedLifecycle,"retained");assert.deepEqual(observation?.localLocks,f.config.localLocks);assert.ok(calls.every(args=>!args.join(" ").match(/force-stop|kill|install|uninstall|reboot|emu /)));}finally{f.close();}});

for(const [label,overrides] of Object.entries({
  "offline target":{inventory:`List of devices attached\n${serial}\toffline\n`},
  "unauthorized target":{inventory:`List of devices attached\n${serial}\tunauthorized\n`},
  "different target":{inventory:"List of devices attached\nother\tdevice\n"},
  "duplicate target":{inventory:`List of devices attached\n${serial}\tdevice\n${serial}\tdevice\n`},
  "different foreground user":{user:"10"},"not ready":{user:"Error: device boot incomplete"},
  "missing package":{packages:"package:example.other uid:10124"},"wrong package user":{packages:`package:${name} uid:1010123`},
  "duplicate package":{packages:`package:${name} uid:10123\npackage:${name} uid:10124`},
  "main app process":{processes:table+`90 10123 ${name}\n`},
  "suffixed service":{processes:table+`90 10123 ${name}:service\n`},
  "custom-name app process":{processes:table+"90 10123 another.process.name\n"},
  "isolated suffixed service":{processes:table+`90 99001 ${name}:isolated\n`},
  "unknown isolated owner":{processes:table+"90 99001 example.custom.isolated\n"},
  "zygote isolated owner":{processes:table+"90 90001 example.custom.zygote\n"},
  "selected SDK sandbox":{processes:table+"90 20123 sdk_sandbox\n"},
  "shared UID remains active":{processes:table+"90 10123 example.shared\n"},
  "incomplete table":{processes:"PID UID NAME"},"unsupported table":{processes:"PID USER NAME\n1 root init"},
  "ambiguous row":{processes:table+"bad process row\n"},"duplicate PID":{processes:table+"77 2000 sh\n"},
})){test(`${label} retains every claim`,async()=>{const f=setup();try{assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe(overrides)),null);}finally{f.close();}});}

test("another Android user's app does not substitute for this user's process",async()=>{const f=setup();try{assert.ok(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes:table+`90 1010123 ${name}:service\n` })));}finally{f.close();}});
for(const kind of ["stderr","transport","truncated","remote-exit","throws"]){test(`${kind} is unknown, never absence`,async()=>{const f=setup(),p=probe();try{assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,async (args:string[])=>{const row=await p(args);if(kind==="throws")throw Error("timeout");if(kind==="stderr")row.stderr="transport warning";if(kind==="transport")row.exitCode=1;if(args[0]!=="devices"){if(kind==="truncated")row.stdout=row.stdout.replace(/__GOVERNANCE_REMOTE_STATUS__.*\n$/u,"");if(kind==="remote-exit")row.stdout=row.stdout.replace("STATUS__:0","STATUS__:127");}return row;}),null);}finally{f.close();}});}

test("changed user/package identity during readback retains claims",async()=>{for(const key of ["user","packages"]){const f=setup();try{assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe({},(k,n)=>k===key&&n===2?key==="user"?"1":`package:${name} uid:10124`:undefined)),null);}finally{f.close();}}});
test("present local lock, symlink or unavailable canonical parent never becomes absence",async()=>{const f=setup();try{writeFileSync(f.config.localLocks[0]!.path,"held");assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe()),null);rmSync(f.config.localLocks[0]!.path);symlinkSync(join(f.root,"missing"),f.config.localLocks[0]!.path);assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe()),null);assert.throws(()=>androidAppSession({...f.config,localLocks:[{resource:"fixture-storage",path:join(f.root,"missing-parent","lock")}]},f.workspace));}finally{f.close();}});

test("incompatible claims and adapters fail parse/task admission before execution",()=>{const f=setup();try{const recipe={version:1,id:"fixture",workspace:f.workspace,inputs:[],resources,operations:{check:{argv:[process.execPath,"-e","process.exit(0)"],cwd:".",effect:"local"}},stages:[{id:"check",operation:"check",deadlineMs:1000}],deadlineMs:2000,policyRevision:"fixture",claims:["fixture"],androidAppSession:f.config};const bound=parseRecipe(recipe);assertWorkflowAuthorization({mode:"task",resources,credentialEnv:[],digest:digest(resources)},bound);const {androidAppSession:_,...bare}=recipe;assert.throws(()=>parseRecipe(bare),/explicit androidAppSession/);assert.throws(()=>assertAndroidAppSession({...bound,androidAppSession:undefined}));for(const changes of [{resources:[...resources,"fixture-unmapped"]},{resources:resources.slice(1)},{resources:[...resources,"android:other"]},{resources:[...resources,"ios-device:other"]},{androidAppSession:{...f.config,ownership:"owned"}},{androidAppSession:{...f.config,userId:-1}},{androidAppSession:{...f.config,localLocks:[...f.config.localLocks,...f.config.localLocks]}},{androidAppSession:{...f.config,adb:join(f.workspace,"adb")}}])assert.throws(()=>parseRecipe({...recipe,...changes}));writeFileSync(join(f.workspace,"adb"),"#!/bin/sh\n");chmodSync(join(f.workspace,"adb"),0o700);assert.throws(()=>androidAppSession({...f.config,adb:join(f.workspace,"adb")},f.workspace),/outside every worker root/);assert.throws(()=>parseRecipe({...recipe,resources:[...resources,`android-emulator:${serial}`],androidEmulator:{serial,adb:f.config.adb,lockPath:join(f.root,"emu.lock")}}),/cannot mix/);}finally{f.close();}});

test("explicit secondary user uses its full Android UID",async()=>{const f=setup();try{assert.ok(await observeAndroidAppSession(resources,{...f.config,userId:10},f.workspace,probe({user:"10",packages:`package:android uid:1001000\npackage:${name} uid:1010123`,processes:table+`90 10123 ${name}:service\n` })));}finally{f.close();}});

test("unrelated package installation does not invalidate selected app closure",async()=>{const f=setup();try{assert.ok(await observeAndroidAppSession(resources,f.config,f.workspace,probe({},(key,n)=>key==="packages"&&n===2?`package:${name} uid:10123\npackage:example.unrelated uid:10124`:undefined)));}finally{f.close();}});

test("borrowed USB device keeps its exact physical serial",async()=>{const f=setup();try{const serial="FIXTURE_USB_1",config={...f.config,serial},claims=[`android:${serial}`,...resources.slice(1)];assert.equal((await observeAndroidAppSession(claims,config,f.workspace,probe({inventory:`List of devices attached\n${serial}\tdevice\n`})))?.serial,serial);}finally{f.close();}});

// Stock devices can have unrelated isolated services; Android owns their package-UID attribution.
test("unrelated isolated services close only with explicit selected-UID absence",async()=>{const f=setup();try{const calls:string[][]=[],p=probe({processes:table+"90 99001 example.unrelated.isolated\n","isolated:10123":"[]"});const result=await observeAndroidAppSession(resources,f.config,f.workspace,async(args:string[])=>{calls.push(args);return p(args);});assert.ok(result);assert.equal(calls.filter(args=>args.join(" ").includes("get-isolated-pids")).length,2);assert.equal(result.sdkLifecycle,"unclaimed");}finally{f.close();}});
for(const output of ["[90]","","null","{}","Unknown command: get-isolated-pids","[]\nwarning","[ ]"]){test(`unavailable or nonempty isolated ownership ${JSON.stringify(output)} retains claims`,async()=>{const f=setup();try{assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes:table+"90 99001 example.custom.isolated\n","isolated:10123":output})),null);}finally{f.close();}});}
test("isolated ownership changing at final recheck retains claims",async()=>{const f=setup();try{assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes:table+"90 99001 example.custom.isolated\n","isolated:10123":"[]"},(key,count)=>key==="isolated:10123"&&count===2?"[90]":undefined)),null);}finally{f.close();}});
test("shared package UID is queried once per isolated ownership observation",async()=>{const f=setup();try{let reads=0;const p=probe({packages:`package:${name} uid:10123\npackage:example.shared uid:10123`,processes:table+"90 99001 example.other.isolated\n","isolated:10123":"[]"});assert.ok(await observeAndroidAppSession([...resources,"app:example.shared"],f.config,f.workspace,async(args:string[])=>{if(args.join(" ").includes("get-isolated-pids"))reads++;return p(args);}));assert.equal(reads,2);}finally{f.close();}});
test("secondary-user isolated lookup uses the full selected package UID",async()=>{const f=setup();try{assert.ok(await observeAndroidAppSession(resources,{...f.config,userId:10},f.workspace,probe({user:"10",packages:`package:${name} uid:1010123`,processes:table+"90 1099001 example.other.isolated\n","isolated:1010123":"[]"})));}finally{f.close();}});

test("every distinct selected UID needs isolated absence",async()=>{const f=setup();try{const claims=[...resources,"app:example.second"],base={packages:`package:${name} uid:10123\npackage:example.second uid:10124`,processes:table+"90 99001 example.other.isolated\n","isolated:10123":"[]"};assert.equal(await observeAndroidAppSession(claims,f.config,f.workspace,probe(base)),null);assert.ok(await observeAndroidAppSession(claims,f.config,f.workspace,probe({...base,"isolated:10124":"[]"})));assert.equal(await observeAndroidAppSession(claims,f.config,f.workspace,probe({...base,"isolated:10124":"[90]"})),null);}finally{f.close();}});
for(const kind of ["stderr","transport","remote-exit","truncated","throws"]){test(`isolated ownership ${kind} remains unknown`,async()=>{const f=setup(),p=probe({processes:table+"90 99001 example.other.isolated\n","isolated:10123":"[]"});try{assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,async(args:string[])=>{const row=await p(args);if(args.join(" ").includes("get-isolated-pids")){if(kind==="throws")throw Error("timeout");if(kind==="stderr")row.stderr="Permission denied";if(kind==="transport")row.exitCode=1;if(kind==="remote-exit")row.stdout=row.stdout.replace("STATUS__:0","STATUS__:1");if(kind==="truncated")row.stdout="[]";}return row;}),null);}finally{f.close();}});}

test("wide NAME preserves kernel spaces while still checking every numeric UID",async()=>{const f=setup();try{assert.ok(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes:table+"90 0 [irq/7-fixture IRQ Controller]\n"})));for(const uid of [10123,20123])assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes:table+`90 ${uid} process name with spaces\n`})),null);assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes:table+`90 99001 ${name}:isolated service\n`,"isolated:10123":"[]"})),null);}finally{f.close();}});
test("wide NAME does not permit missing names, invalid UIDs or duplicate PIDs",async()=>{const f=setup();try{for(const rows of ["90 0    \n","90 unknown name with spaces\n","90 0 first name\n90 0 second name\n"])assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes:table+rows})),null);}finally{f.close();}});
test("unrelated wide isolated NAME still needs explicit selected ownership absence",async()=>{const f=setup();try{const processes=table+"90 99001 other isolated service name\n";assert.equal(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes})),null);assert.ok(await observeAndroidAppSession(resources,f.config,f.workspace,probe({processes,"isolated:10123":"[]"})));}finally{f.close();}});

test("an undispatched missing app has a distinct observation and the normal cleanup still needs a UID", async()=>{
  const {observeAbsentAndroidPackage}=await import(moduleUrl("android-app-session"));
  const f=setup();
  try {
    const absent={packages:"package:android uid:1000"};
    const claims=resources.slice(0,2), config={...f.config,localLocks:[]};
    assert.equal(await observeAndroidAppSession(claims,config,f.workspace,probe(absent)),null);
    assert.equal((await observeAbsentAndroidPackage(claims,config,f.workspace,probe(absent)))?.packages[0].uid,null);
    for(const overrides of [{user:"11"}, {processes:table+"8 10123 "+name+":service\n"},{packages:""},{inventory:"List of devices attached\nother\tdevice\n"}])
      assert.equal(await observeAbsentAndroidPackage(claims,config,f.workspace,probe({...absent,...overrides})),null);
    assert.equal(await observeAbsentAndroidPackage(claims,config,f.workspace,probe(absent,(key,n)=>key==="packages"&&n===2?"package:"+name+" uid:10123":undefined)),null);
  } finally {f.close();}
});

test("only affirmative blocked-before-launch history qualifies for missing-package recovery",async()=>{
  const {blockedBeforeAndroidDispatch:qualifies}=await import(moduleUrl("undispatched-android-cleanup"));
  const run={owner:"owner",binding:{actionId:"action",recipeDigest:"digest",recipe:{androidAppSession:{ownership:"borrowed",localLocks:[]},stages:[{id:"device"}],resources:["android:serial","app:example.app"]}}};
  const prefix=[{kind:"submitted",data:{actionId:"action",recipeDigest:"digest"}},{kind:"claimed",data:{owner:"owner"}}];
  const blocked={kind:"stage:blocked",data:{stageId:"device",result:null}};
  assert.equal(qualifies([...prefix,blocked,{kind:"run:unknown",data:{}}],run),true);
  for(const history of [prefix,[blocked],[...prefix,{kind:"stage:running",data:{}},blocked],[...prefix,blocked,{kind:"device-offer-ready",data:{}}],[...prefix,blocked,...Array(100).fill({kind:"run:unknown",data:{}})]])
    assert.equal(qualifies(history,run),false);
});

test("a removed app uses its original Android UID and still requires complete process closure", async()=>{
  const {observeRemovedAndroidApp}=await import(moduleUrl("android-app-session"));
  const f=setup(), claims=resources.slice(0,2), config={...f.config,localLocks:[]};
  const now=Date.now(), window={start:now-7000,end:now-1000};
  const start=((now-5000)/1000).toFixed(3),stop=((now-2000)/1000).toFixed(3);
  const started=start+" 55 70 I am_proc_start: [0,71,10123,"+name+",activity,{"+name+"/.Main}]";
  const stopped=stop+" 55 70 I am_uid_stopped: 10123";
  const log=started+"\n"+stopped;
  const removal=new Date(now-1800).toISOString().replace("T"," ").slice(0,-1);
  const history="    #4: act=android.intent.action.PACKAGE_FULLY_REMOVED dat=package:"+name+" flg=0x5000010 (has extras)\n"+
    "      +5ms dispatch +5ms finish\n      enq="+removal+" disp="+removal+"\n"+
    "      extras: Bundle[{android.intent.extra.UID=10123, android.intent.extra.user_handle=0, android.intent.extra.DATA_REMOVED=true, android.intent.extra.REMOVED_FOR_ALL_USERS=true, android.intent.extra.DONT_KILL_APP=false, android.intent.extra.SYSTEM_UPDATE_UNINSTALL=false}]";
  async function observe(events:string, options:Record<string,string>={}) {
    const base=probe({packages:"package:android uid:1000",processes:table,"isolated:10123":"[]",...options});
    return observeRemovedAndroidApp(claims,config,f.workspace,window,async(args:string[])=>{
      const cmd=args[5]??"";
      const text=cmd.includes("broadcasts")?(options.history??history):cmd.includes("boot_id")?"00000000-1111-2222-3333-445566778899":cmd.includes("%z")?"+0000":cmd.includes("system_server")?"55":cmd.includes("logcat")?events:cmd.includes("%s%3N")?String(Date.now()):null;
      return text===null?base(args):{stdout:text+"\n__GOVERNANCE_REMOTE_STATUS__:0\n",stderr:"",exitCode:0};
    });
  }
  try {
    assert.equal((await observe(log))?.packages[0].uid,10123);
    const profile=history.replace("user_handle=0","user_handle=10").replace("UID=10123","UID=1010123");
    const later=history.replaceAll(removal,new Date(now+10000).toISOString().replace("T"," ").slice(0,-1));
    assert.equal((await observe(log,{history:[later,profile,history].join("\n")}))?.packages[0].uid,10123);
    assert.equal(await observe(log,{history:profile}),null);
    for(const bad of [started,stopped,log.replaceAll("55 70","56 70"),log.replace("{"+name+"/","{org.other/"),
      log.replace(stop,start),log.replace(start,((now-20000)/1000).toFixed(3)),log.replaceAll("10123","110123"),
      log+"\n"+started.replace("10123","10124")]) assert.equal(await observe(bad),null);
    for(const wrong of ["",history.replace("DATA_REMOVED=true","DATA_REMOVED=false"),history.replace(name,"other.app"),history.replace("UID=10123","UID=10124")]) assert.equal(await observe(log,{history:wrong}),null);
    for(const changes of [{packages:"package:other.app uid:10123"},{processes:table+"92 10123 custom.name\n"},
      {processes:table+"93 20123 sdk.sandbox\n"},{"isolated:10123":"[77]"}]) assert.equal(await observe(log,changes as Record<string,string>),null);
  } finally {f.close();}
});

test("operator-confirmed rotated broadcast recovery verifies summary boundary and rejects live UID/process exposure", async()=>{
  const {observeRemovedAndroidApp}=await import(moduleUrl("android-app-session"));
  const f=setup(), claims=resources.slice(0,2), config={...f.config,localLocks:[]};
  const now=Date.now(), window={start:now-10000,end:now-3000};
  const s1=((now-8500)/1000).toFixed(3), st1=((now-6500)/1000).toFixed(3);
  const s2=((now-5500)/1000).toFixed(3), st2=((now-3500)/1000).toFixed(3);
  const singleLog=s1+" 55 70 I am_proc_start: [0,71,10123,"+name+",activity,{"+name+"/.Main}]\n"+st1+" 55 70 I am_uid_stopped: 10123";
  const multiLog=singleLog+"\n"+s2+" 55 70 I am_proc_start: [0,72,10124,"+name+",activity,{"+name+"/.Main}]\n"+st2+" 55 70 I am_uid_stopped: 10124";
  const rotatedTime=new Date(now-1000).toISOString().replace("T"," ").slice(0,-1);
  const notRotatedTime=new Date(now-3500).toISOString().replace("T"," ").slice(0,-1);
  const partialBoundaryPast=new Date(now-5000).toISOString().replace("T"," ").slice(0,-1);
  const partialBoundaryTooEarly=new Date(now-6000).toISOString().replace("T"," ").slice(0,-1);
  const secondRemovalTime=new Date(now-3200).toISOString().replace("T"," ").slice(0,-1);
  const summaryFor=(fin:string)=>"    Historical broadcasts summary:\n      enq="+fin+" disp="+fin+" fin="+fin;
  const removalFor=(uid:number,t:string)=>"    #4: act=android.intent.action.PACKAGE_FULLY_REMOVED dat=package:"+name+" flg=0x5000010 (has extras)\n"+
    "      +5ms dispatch +5ms finish\n      enq="+t+" disp="+t+"\n"+
    "      extras: Bundle[{android.intent.extra.UID="+uid+", android.intent.extra.user_handle=0, android.intent.extra.DATA_REMOVED=true, android.intent.extra.REMOVED_FOR_ALL_USERS=true, android.intent.extra.DONT_KILL_APP=false, android.intent.extra.SYSTEM_UPDATE_UNINSTALL=false}]";
  async function observe(events:string, allowRotated:boolean, options:Record<string,string>={}) {
    const base=probe({packages:"package:android uid:1000",processes:table,"isolated:10123":"[]","isolated:10124":"[]",...options});
    return observeRemovedAndroidApp(claims,config,f.workspace,window,async(args:string[])=>{
      const cmd=args[5]??"";
      const text=cmd.includes("Historical broadcasts summary")?(options.summary??summaryFor(rotatedTime))
        :cmd.includes("broadcasts")?(options.history??"")
        :cmd.includes("boot_id")?"00000000-1111-2222-3333-445566778899"
        :cmd.includes("%z")?"+0000":cmd.includes("system_server")?"55":cmd.includes("logcat")?events:cmd.includes("%s%3N")?String(Date.now()):null;
      return text===null?base(args):{stdout:text+"\n__GOVERNANCE_REMOTE_STATUS__:0\n",stderr:"",exitCode:0};
    },undefined,undefined,allowRotated);
  }
  try {
    assert.equal(await observe(singleLog,false),null);
    const recovered=await observe(singleLog,true);
    assert.equal(recovered?.packages[0].uid,10123);
    assert.equal(recovered?.removedPackage?.removedAt,null);
    assert.ok(typeof recovered?.removedPackage?.broadcastHistoryRotatedAt==="number");
    assert.equal(await observe(singleLog,true,{summary:summaryFor(notRotatedTime)}),null);
    assert.equal(await observe(singleLog,true,{history:removalFor(10123,secondRemovalTime).replace("DATA_REMOVED=true","DATA_REMOVED=false")}),null);
    assert.equal(await observe("",true),null);
    for(const bad of [{packages:"package:other.app uid:10123"},{processes:table+"92 10123 custom.name\n"},
      {processes:table+"93 20123 sdk.sandbox\n"},{"isolated:10123":"[77]"}]) assert.equal(await observe(singleLog,true,bad as Record<string,string>),null);
    const partial=await observe(multiLog,true,{summary:summaryFor(partialBoundaryPast),history:removalFor(10124,secondRemovalTime)});
    assert.equal(partial?.removedPackage?.uid,10124);
    assert.equal(partial?.removedPackage?.priorUids?.[0]?.removedAt,null);
    assert.equal(await observe(multiLog,true,{summary:summaryFor(partialBoundaryTooEarly),history:removalFor(10124,secondRemovalTime)}),null);
  } finally {f.close();}
});
