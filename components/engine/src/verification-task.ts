/** Associate the local check with the same checkout, host session and open task as the harness. */
import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { defaultPolicy, authorize, withinScope } from "../../harness/src/ops/authority.ts";
import { sessionId } from "../../harness/src/store/location.ts";
import { Store } from "../../harness/src/store/store.ts";
import { filesystemLocator } from "../../harness/src/store/location.ts";
import type { Task } from "../../harness/src/model/types.ts";
import { safeSubjectPath } from "./change-subject.ts";

export function verificationGit(root:string,args:string[]) {
  return execFileSync("/usr/bin/git",args,{cwd:root,env:{PATH:"/usr/bin:/bin",GIT_NO_REPLACE_OBJECTS:"1",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null"},
    stdio:["ignore","pipe","ignore"],timeout:5000,maxBuffer:2*1024*1024}).toString("utf8");
}
export function currentVerificationTask(root:string) {
  const who = sessionId();
  if (!who) throw new Error("Missing host session");
  const [top,common,admin] = verificationGit(root,["rev-parse","--path-format=absolute","--show-toplevel","--git-common-dir","--absolute-git-dir"]).trimEnd().split("\n");
  if (top !== root || !common || !admin || !isAbsolute(common) || !isAbsolute(admin)) throw new Error("Checkout identity differs");
  const store = new Store(join(realpathSync(common),"harness","harness.db"),{readOnly:true});
  try {
    const id = store.workspaceId(filesystemLocator(statSync(admin))), attempt = id && store.boundAttempt(who,id);
    const task = attempt && store.readTask(attempt.taskId);
    if (!attempt || !task || task.worktree !== root || attempt.worktree !== root || task.version !== attempt.taskVersion) throw new Error("Task binding unavailable");
    return task;
  } finally { store.close(); }
}
export function permitsCheck(task:Task,root:string,targets:string[]) {
  const scope = task.items.filter(i => !i.revoked && i.kind === "scope").map(i => i.body);
  const policy = defaultPolicy();
  return scope.every(s => isAbsolute(s) && withinScope(s,[root],root)) && authorize({
    operation:"check",scope,targets,destination:null,policyRevision:policy.revision
  },policy,task,root).ok;
}
export function selectedPaths(root:string,base:string,head:string) {
  const names = verificationGit(root,["diff","--no-renames","--name-only","-z","--no-ext-diff",base,head,"--"]);
  if (!names.endsWith("\0")) throw new Error("No selected scope");
  return names.slice(0,-1).split("\0").map(name => join(root,safeSubjectPath(name)));
}
