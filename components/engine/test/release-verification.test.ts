import test from "node:test";
import assert from "node:assert/strict";
import { verifyObservation } from "../src/verification-response.ts";
import { managedCommandEffect } from "../src/runtime-invocation.ts";

const head = "1".repeat(40), digest = "sha256:" + "2".repeat(64);
const binding = { project: "fixture", environment: "qualified" } as const;
const selection = { project: "fixture", candidate: "c1", base: head, head, tested: head, planDigest: digest };
const receipt = { id: "r1", producer: "fixture", reportDigest: digest, objectVersion: "v1" };
const good = { version: 1, state: "accepted", current: true, environment: "qualified", selection,
  checks: [{ id: "c", state: "accepted", receipt }], reason: null, next: null };
test("acceptance requires an exact current qualified observation with original receipts", () => {
  assert.equal(verifyObservation(good, binding, "verify", "c1", head), 0);
  for (const patch of [{ current: false }, { environment: "rehearsal" }, { checks: [] },
    { checks: [{ id: "c", state: "accepted", receipt: null }] }, { checks: [...good.checks,...good.checks] },
    { selection: { ...selection, project: "other" } }, { selection: { ...selection, candidate: "other" } },
    { selection: { ...selection, head: "3".repeat(40) } }, { state: "invented" }, {selection:{...selection,base:"0".repeat(40)}}, {state:"superseded",current:true}]) {
    let code: number;
    try { code = verifyObservation({ ...good,...patch }, binding, "verify", "c1", head); } catch { code = 1; }
    assert.equal(code, 1);
  }
});
test("receipt object versions preserve opaque provider identifiers", () => {
  const observation = (objectVersion: unknown) => ({
    ...good, checks: [{ ...good.checks[0], receipt: { ...receipt, objectVersion } }]
  });
  for (const value of [".v1", "_v2", "-version/+", "é".repeat(512), null]) {
    assert.equal(verifyObservation(observation(value),binding,"status","c1",null),0);
    assert.equal(verifyObservation(observation(value),binding,"verify","c1",head),0);
  }
  for (const value of ["", 42, {}, "é".repeat(513), "bad\nversion", "\ud800"]) {
    assert.throws(() => verifyObservation(observation(value),binding,"status","c1",null));
  }
  assert.throws(() => verifyObservation({ ...good, selection:{ ...selection,candidate:".v1" } },binding,"status",undefined,head));
});
test("malformed state enums cannot count as a successful status read", () => {
  for (const bad of [{ ...good, state:["pending"] }, { ...good, checks:[{...good.checks[0],state:["accepted"]}] }])
    assert.throws(() => verifyObservation(bad,binding,"status","c1",null));
});

test("a pending historical readback can be inspected without executing", () => {
  const pending = { ...good, state: "pending", current: false, checks: [{id:"c", state:"pending", receipt:null}] };
  assert.equal(verifyObservation(pending, binding, "status", "c1", null), 0);
  assert.equal(verifyObservation(pending, binding, "verify", "c1", head), 1);
  assert.equal(managedCommandEffect("verify",["status","--candidate","c1"]),"read");
  assert.equal(managedCommandEffect("verify",["--help"]),"read");
  assert.equal(managedCommandEffect("verify",[]),"write");
});

import { chmodSync, mkdtempSync, statSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { enrolledConnector } from "../src/verification-registration.ts";
import { fileDigest } from "../src/core.ts";
import { permitsCheck } from "../src/verification-task.ts";
import type { Task } from "../../harness/src/model/types.ts";
import { dispatchVerification } from "../src/verification-command.ts";

test("the pinned transport submits once, omits ambient credentials and never retries an uncertain reply", async t => {
  const directory = mkdtempSync(join(tmpdir(),"verify-transport-"));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  const executable = join(directory,"connector");
  const setup = { ...binding, registry: "fixture", executable };
  const out = t.mock.method(console,"log",() => {});
  for (const mode of ["success","missing","interrupted"]) {
    const body = mode === "success" ? JSON.stringify(good) : mode === "missing" ? "broken" : "";
    writeFileSync(executable, "#!/bin/sh\n/bin/cat >> requests\n/usr/bin/env > environment\n/usr/bin/head -c 600000 /dev/zero >&2\n" +
      "printf '%s' '" + body + "'\nexit " + (mode === "interrupted" ? "1" : "0") + "\n",{mode:0o700});
    const code = await dispatchVerification(setup,directory,"verify","c1",head);
    assert.equal(code,mode === "success" ? 0 : 1);
    if (mode !== "success") assert.equal(JSON.parse(String(out.mock.calls.at(-1)?.arguments[0])).state,"unknown");
  }
  const request = JSON.stringify({version:1,operation:"verify",workspace:directory,candidate:"c1"});
  assert.equal(readFileSync(join(directory,"requests"),"utf8"),request.repeat(3));
  assert.doesNotMatch(readFileSync(join(directory,"environment"),"utf8"),/AWS_|GOVERNANCE_|NODE_OPTIONS|JEV_TOKEN/);
});

test("interruption stops the original connector and reports an unknown submission", async t => {
  const dir = mkdtempSync(join(tmpdir(),"verify-interrupt-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const executable = join(dir,"connector"), pidFile = join(dir,"started");
  writeFileSync(executable,"#!/bin/sh\n/bin/cat >/dev/null\nprintf '%s' \"$$\" > started\nexec /bin/sleep 30\n",{mode:0o700});
  const output = t.mock.method(console,"log",() => {});
  const controller = new AbortController();
  const pending = dispatchVerification({...binding,executable},dir,"verify","c1",head,controller.signal);
  let pid = 0;
  try {
    for (let n = 0; n < 100 && !pid; n++) {
      await new Promise(resolve => setTimeout(resolve,20));
      try { pid = Number(readFileSync(pidFile,"utf8")); } catch { /* Worker has not published its PID yet. */ }
    }
    assert.ok(pid > 0);
  } finally { controller.abort(); }
  assert.equal(await pending,1);
  assert.equal(JSON.parse(String(output.mock.calls.at(-1)?.arguments[0])).state,"unknown");
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid,0); } catch (e) { assert.equal((e as NodeJS.ErrnoException).code,"ESRCH"); return; }
    await new Promise(resolve => setTimeout(resolve,20));
  }
  assert.fail("Connector still alive after cancellation");
});

test("enrollment binds one project, checkout identity and executable pin", t => {
  const dir = mkdtempSync(join(tmpdir(),"verify-registration-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const executable = join(dir,"connector");
  writeFileSync(executable,"#!/bin/sh\nexit 1\n",{mode:0o700});
  const stats = statSync(dir,{bigint:true});
  const raw = {version:1,workspace:dir,workspaceDevice:String(stats.dev),workspaceInode:String(stats.ino),
    registry:"/fixture/registry",project:"fixture",environment:"rehearsal",sha256:fileDigest(executable)};
  assert.equal(enrolledConnector(raw,dir,executable).environment,"rehearsal");
  for (const patch of [{sha256:digest},{workspaceInode:"0"},{workspace:"/other"},{registry:"relative"},{endpoint:"arbitrary"},{version:2}])
    assert.throws(() => enrolledConnector({...raw,...patch},dir,executable));
  chmodSync(executable,0o600);
  assert.throws(() => enrolledConnector(raw,dir,executable));
});

test("a file-scoped task may verify its changed file and cannot verify an unrelated candidate",() => {
  const root = process.cwd(), path = join(root,"README.md");
  const task:Task = {taskId:"fixture",version:1,supersedes:null,outcome:"edit documentation",status:"open",createdAt:"",
    worktree:root,branch:null,parentTask:null,parentVersion:null,parentCheckpoint:null,session:"example",mode:"implement",
    items:[{seq:1,kind:"scope",body:path,provenance:"operator",revoked:false}]};
  assert.equal(permitsCheck(task,root,[root]),false);
  assert.equal(permitsCheck(task,root,[path]),true);
  assert.equal(permitsCheck(task,root,[path,join(root,"LICENSE")]),false);
  task.items.push({seq:2,kind:"constraint",body:"deny:check",provenance:"operator",revoked:false});
  assert.equal(permitsCheck(task,root,[path]),false);
});

import { realpathSync, symlinkSync, linkSync, truncateSync, mkdirSync, renameSync } from "node:fs";
import { createHash } from "node:crypto";
import { readPinnedProvider, bindUserProvider } from "../src/verification-user-cli.ts";
import { verificationReply } from "../src/verification-transport.ts";

test("the per-user CLI runs exactly the pinned bytes and accepts a separate request for each checkout", async t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "user-provider-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "connector.cjs");
  const provider = `
    const request = JSON.parse(require("node:fs").readFileSync(3, "utf8"));
    if (request.operation !== "binding" || Object.keys(request).sort().join() !== "operation,version,workspace" ||
        !process.execArgv.includes("--disable-sigusr1") || !process.execArgv.includes("--no-addons") ||
        process.cwd() !== "/" || Object.keys(process.env).some(key => !["PATH","__CF_USER_TEXT_ENCODING"].includes(key)) || process.env.PATH !== "/usr/bin:/bin") process.exit(2);
    console.log(JSON.stringify({version:1, project:"fixture", repository:"example.org/team/project",
      workspace:request.workspace, kind:"developer"}));
  `;
  writeFileSync(path, provider);
  const pin = createHash("sha256").update(provider).digest("hex");
  const source = readPinnedProvider(path, pin);
  chmodSync(path, 0o666);
  assert.throws(() => readPinnedProvider(path, pin), /Invalid/);
  chmodSync(path, 0o600);
  writeFileSync(path, "throw Error('replacement');");
  assert.throws(() => readPinnedProvider(path, pin));
  for (const workspace of [join(dir, "first"), join(dir, "second")]) {
    mkdirSync(workspace);
    const binding = await bindUserProvider(source, workspace);
    assert.equal(binding.project, "fixture");
    assert.equal(binding.kind, "developer");
    renameSync(workspace, workspace + "-original");
    mkdirSync(workspace);
    await assert.rejects(verificationReply(binding.executable, {version:1, operation:"status", workspace}), /checkout changed/);
  }
  const aliased = join(dir, "alias");
  symlinkSync(path, aliased);
  assert.throws(() => readPinnedProvider(aliased, pin), /Aliased/);
  linkSync(path, join(dir, "second-link"));
  assert.throws(() => readPinnedProvider(path, pin), /Invalid/);
  const oversized = join(dir, "large.cjs");
  writeFileSync(oversized, "");
  assert.throws(() => readPinnedProvider(oversized, undefined), /Invalid/);
  truncateSync(oversized, 32 * 1024 * 1024 + 1);
  assert.throws(() => readPinnedProvider(oversized, undefined), /Invalid/);
});

test("binding rejects mismatched workspaces, unrecognized fields and invalid repository identities", async () => {
  const canonical = {version:1, project:"fixture", repository:"example.org/team/project", workspace:process.cwd(), kind:"developer"};
  for (const patch of [{workspace:"/different"}, {repository:"https://name@example.org/team/project"}, {repository:"example.org/../project"},
    {version:2}, {command:"arbitrary"}, {environment:"production"}]) {
    const source = Buffer.from(`console.log(JSON.stringify(${JSON.stringify({...canonical,...patch})}));`);
    await assert.rejects(bindUserProvider(source, process.cwd()));
  }
});

test("CLI binding is cancellable and oversized responses never reach the caller", async () => {
  const controller = new AbortController();
  const binding = bindUserProvider(Buffer.from("setInterval(() => {}, 1000)"), process.cwd(), controller.signal);
  controller.abort();
  await assert.rejects(binding, /interrupted/);
  await assert.rejects(verificationReply({source:Buffer.from('process.stdout.write("X".repeat(524289))')},
    {version:1, operation:"binding", workspace:"/fixture"}), /interrupted/);
});

import { Store } from "../../harness/src/store/store.ts";
import { filesystemLocator } from "../../harness/src/store/location.ts";
import { developerObservation, developerVerification } from "../src/verification-developer.ts";
import { execFileSync } from "node:child_process";

const developerProject = {project:"fixture", repository:"example.org/team/fixture"};
const developerReport = {
  version:1, kind:"developer", state:"passed", reason:null,
  selection:{...developerProject,head,check:"fixture-check",recipeDigest:digest},
  receipt:{id:"receipt1",producer:"contributor1",result:"passed",reportDigest:digest,recordedAt:"2026-12-06T12:00:00.000Z"}
};

test("developer and protected receipt readers reject each other's successes", () => {
  const read = (v:unknown, op:"verify"|"status" = "verify") => developerObservation(v,developerProject,head,op);
  assert.equal(read(developerReport),0);
  assert.throws(() => verifyObservation(developerReport,binding,"verify","c1",head));
  assert.throws(() => read(good));
  const failed = {...developerReport,state:"failed",receipt:{...developerReport.receipt,result:"failed"}};
  assert.equal(read(failed),1);
  assert.equal(read(failed,"status"),0);
  for (const state of ["blocked","unknown"]) {
    const refused = {...developerReport,state,selection:null,receipt:null};
    assert.equal(read(refused),1);
    assert.equal(read(refused,"status"),1);
  }
  const missing = {...developerReport,state:"missing",receipt:null};
  assert.equal(read(missing),1);
  assert.equal(read(missing,"status"),0);
  for (const patch of [{kind:"protected"}, {releaseEligible:true}, {receipt:null}, {selection:null},
    {selection:{...developerReport.selection,head:"3".repeat(40)}}, {selection:{...developerReport.selection,repository:"example.org/other/repo"}},
    {selection:{...developerReport.selection,recipeDigest:"abc"}}, {receipt:{...developerReport.receipt,result:"failed"}},
    {receipt:{...developerReport.receipt,recordedAt:"2026-02-31T12:00:00.000Z"}}, {state:"blocked"}]) {
    assert.throws(() => read({...developerReport,...patch}));
  }
});

test("an ordinary invocation reads the returned receipt for the exact local commit", async t => {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(),"developer-receipt-")));
  t.after(() => rmSync(workspace,{recursive:true,force:true}));
  const git = (args:string[]) => execFileSync("/usr/bin/git",args,{cwd:workspace,encoding:"utf8",
    env:{PATH:"/usr/bin:/bin",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null"}});
  git(["init","-q"]);
  git(["-c","user.email=fixture@example.invalid","-c","user.name=Fixture","commit","--allow-empty","-qm","sample"]);
  const revision = git(["rev-parse","HEAD"]).trim();
  const source = Buffer.from(`
    const fs = require("node:fs");
    const q = JSON.parse(fs.readFileSync(3, "utf8"));
    if (q.workspace !== ${JSON.stringify(workspace)} || q.version !== 1 ||
       !["developer-status","developer-verify"].includes(q.operation)) process.exit(2);
    fs.appendFileSync(q.workspace+"/operations",q.operation+" "+q.head+"\\n");
    const response = ${JSON.stringify(developerReport)};
    response.selection.head=q.head;
    console.log(JSON.stringify(response));
  `);
  const context = {...developerProject,kind:"developer",executable:{source,checkout:statSync(workspace,{bigint:true})}} as const;
  const log = t.mock.method(console,"log",()=>{});
  const previous = [process.env.HARNESS_SESSION,process.env.CODEX_THREAD_ID];
  t.after(()=>{["HARNESS_SESSION","CODEX_THREAD_ID"].forEach((key,i)=>{
    if (previous[i]===undefined) delete process.env[key]; else process.env[key]=previous[i];
  });});
  delete process.env.HARNESS_SESSION;
  delete process.env.CODEX_THREAD_ID;
  assert.equal(await developerVerification(context,workspace,"verify"),0);
  assert.equal(await developerVerification(context,workspace,"status",head),0);
  assert.equal(await developerVerification(context,workspace,"verify",head),1);
  process.env.HARNESS_SESSION="unbound-test-session";
  assert.equal(await developerVerification(context,workspace,"verify"),1);
  assert.equal(JSON.parse(String(log.mock.calls.at(-1)?.arguments[0])).state,"blocked");
  assert.equal(await developerVerification(context,workspace,"status",head),0);
  const admin = join(workspace,".git");
  const store = new Store(join(admin,"harness","harness.db"));
  t.after(() => store.close());
  const workspaceId = store.workspace(filesystemLocator(statSync(admin)),workspace);
  for (const [scope,denied,expected] of [[join(workspace,"README.md"),false,1],[workspace,true,1],[workspace,false,0]] as const) {
    const task = store.createTask("check the selected snapshot",[
      {kind:"scope",provenance:"operator",body:scope},
      ...(denied ? [{kind:"constraint" as const,provenance:"operator" as const,body:"deny:check"}] : [])
    ],{worktree:workspace,session:"bound-test-session"});
    store.bind(task.taskId,"bound-test-session",workspaceId,workspace);
    process.env.HARNESS_SESSION = "bound-test-session";
    assert.equal(await developerVerification(context,workspace,"verify"),expected);
  }
  assert.equal(readFileSync(join(workspace,"operations"),"utf8"),`developer-verify ${revision}\ndeveloper-status ${head}\ndeveloper-status ${head}\ndeveloper-verify ${revision}\n`);
});

test("a cancelled developer check closes its provider and directs the caller to the original receipt", async t => {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(),"developer-interrupt-")));
  t.after(() => rmSync(workspace,{recursive:true,force:true}));
  const marker = join(workspace,"started");
  const source = Buffer.from(`require("node:fs").readFileSync(3); require("node:fs").writeFileSync(${JSON.stringify(marker)},String(process.pid)); setInterval(() => {},1000);`);
  const context = {...developerProject,kind:"developer",executable:{source,checkout:statSync(workspace,{bigint:true})}} as const;
  const controller = new AbortController();
  const log = t.mock.method(console,"log",()=>{});
  const previous = [process.env.HARNESS_SESSION,process.env.CODEX_THREAD_ID];
  t.after(()=>{["HARNESS_SESSION","CODEX_THREAD_ID"].forEach((key,i)=>{
    if (previous[i]===undefined) delete process.env[key]; else process.env[key]=previous[i];
  });});
  delete process.env.HARNESS_SESSION;
  delete process.env.CODEX_THREAD_ID;
  execFileSync("/usr/bin/git",["init","-q",workspace]);
  execFileSync("/usr/bin/git",["-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","sample"],{cwd:workspace});
  const pending = developerVerification(context,workspace,"verify",undefined,controller.signal);
  let pid = 0;
  try {
    for (let i = 0; i < 100 && !pid; i++) {
      await new Promise(resolve => setTimeout(resolve,20));
      try { pid = Number(readFileSync(marker,"utf8")); } catch { /* Waiting for this child to start. */ }
    }
    assert.ok(pid > 0);
  } finally { controller.abort(); }
  assert.equal(await pending,1);
  const reply = JSON.parse(String(log.mock.calls.at(-1)?.arguments[0]));
  assert.equal(reply.state,"unknown");
  assert.match(reply.reason,/interrupted.*verify status --candidate/u);
  assert.throws(() => process.kill(pid,0),{code:"ESRCH"});
});
