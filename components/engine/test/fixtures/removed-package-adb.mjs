// Disposable fake Android transport. No real device is used by this fixture.
import {readFileSync,existsSync} from "node:fs";
import {dirname,join} from "node:path";
const root=dirname(process.argv[1]), args=process.argv.slice(2), serial="TEST1234";
if (args.join(" ")==="devices") {
  console.log("List of devices attached\n"+serial+"\tdevice");
  process.exit(0);
}
if (args[0]!=="-s" || args[1]!==serial || args.slice(2,5).join(" ")!=="shell sh -c") process.exit(2);
const cmd=args[5], state=JSON.parse(readFileSync(join(root,"package-state.json")));
const name="example.temporary", rotated=existsSync(join(root,"rotated")), broadcastRotated=existsSync(join(root,"broadcast-rotated"));
const removals=Array.isArray(state.removals)?state.removals:[{uid:10123,startedAt:state.startedAt,stoppedAt:state.stoppedAt,removedAt:state.removedAt}];
const reusedUid=existsSync(join(root,"reused-uid"))?readFileSync(join(root,"reused-uid"),"utf8").trim():existsSync(join(root,"uid-reused"))?"10123":null;
const busyUid=existsSync(join(root,"busy-uid"))?readFileSync(join(root,"busy-uid"),"utf8").trim():null;
const formatTime=ms=>new Date(ms).toISOString().replace("T"," ").slice(0,-1);
let output;
if (cmd.includes("get-current-user")) output="0";
else if (cmd.includes("list") && cmd.includes("packages")) output="package:android uid:1000"+(reusedUid?"\npackage:other.application uid:"+reusedUid:"")+(state.installed?"\npackage:"+name+" uid:"+removals.at(-1).uid:"");
else if (cmd.includes("PID,UID,NAME")) output="PID UID NAME\n1 0 init";
else if (cmd.includes("boot_id")) output=existsSync(join(root,"reboot"))?"bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
else if (cmd.includes("system_server")) output="55";
else if (cmd.includes("get-isolated-pids")) output=existsSync(join(root,"busy"))||(busyUid&&cmd.includes("'"+busyUid+"'"))?"[92]":"[]";
else if (cmd.includes("logcat")) output=rotated?"":removals.map(entry=>(entry.startedAt/1000).toFixed(3)+" 55 70 I am_proc_start: [0,80,"+entry.uid+","+name+",activity,{"+name+"/.Main}]\n"+
  (entry.stoppedAt/1000).toFixed(3)+" 55 70 I am_uid_stopped: "+entry.uid).join("\n");
else if (cmd.includes("Historical broadcasts summary")) {
  const oldestFinish=state.broadcastSummaryOldestFinish;
  output=typeof oldestFinish==="number"
    ? "    Historical broadcasts summary:\n      enq="+formatTime(oldestFinish)+" disp="+formatTime(oldestFinish)+" fin="+formatTime(oldestFinish)
    : "";
}
else if (cmd.includes("broadcasts")) output=(rotated||broadcastRotated)?"":removals.filter(entry=>entry.removedAt!==null&&entry.removedAt!==undefined).map((entry,index)=>"    #"+(index+9)+": act=android.intent.action.PACKAGE_FULLY_REMOVED dat=package:"+name+" flg=0x5000010 (has extras)\n"+
  "      +1ms dispatch +2ms finish\n      enq="+formatTime(entry.removedAt)+" disp="+formatTime(entry.removedAt)+"\n"+
  "      extras: Bundle[{android.intent.extra.UID="+entry.uid+", android.intent.extra.user_handle=0, android.intent.extra.DATA_REMOVED=true, android.intent.extra.REMOVED_FOR_ALL_USERS=true, android.intent.extra.DONT_KILL_APP=false, android.intent.extra.SYSTEM_UPDATE_UNINSTALL=false}]").join("\n--\n");
else if (cmd.includes("%s%3N")) output=String(Date.now());
else if (cmd.includes("%z")) output="+0000";
else process.exit(3);
console.log(output+"\n__GOVERNANCE_REMOTE_STATUS__:0");
