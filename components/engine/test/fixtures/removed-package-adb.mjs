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
const name="example.temporary", uid=10123, rotated=existsSync(join(root,"rotated"));
const time=new Date(state.removedAt).toISOString().replace("T"," ").slice(0,-1);
let output;
if (cmd.includes("get-current-user")) output="0";
else if (cmd.includes("list") && cmd.includes("packages")) output="package:android uid:1000"+(existsSync(join(root,"uid-reused"))?"\npackage:other.application uid:"+uid:"")+(state.installed?"\npackage:"+name+" uid:"+uid:"");
else if (cmd.includes("PID,UID,NAME")) output="PID UID NAME\n1 0 init";
else if (cmd.includes("boot_id")) output=existsSync(join(root,"reboot"))?"bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
else if (cmd.includes("system_server")) output="55";
else if (cmd.includes("get-isolated-pids")) output=existsSync(join(root,"busy"))?"[92]":"[]";
else if (cmd.includes("logcat")) output=rotated?"":(state.startedAt/1000).toFixed(3)+" 55 70 I am_proc_start: [0,80,10123,"+name+",activity,{"+name+"/.Main}]\n"+
  (state.stoppedAt/1000).toFixed(3)+" 55 70 I am_uid_stopped: 10123";
else if (cmd.includes("broadcasts")) output=rotated?"":"    #9: act=android.intent.action.PACKAGE_FULLY_REMOVED dat=package:"+name+" flg=0x5000010 (has extras)\n"+
  "      +1ms dispatch +2ms finish\n      enq="+time+" disp="+time+"\n"+
  "      extras: Bundle[{android.intent.extra.UID=10123, android.intent.extra.user_handle=0, android.intent.extra.DATA_REMOVED=true, android.intent.extra.REMOVED_FOR_ALL_USERS=true, android.intent.extra.DONT_KILL_APP=false, android.intent.extra.SYSTEM_UPDATE_UNINSTALL=false}]";
else if (cmd.includes("%s%3N")) output=String(Date.now());
else if (cmd.includes("%z")) output="+0000";
else process.exit(3);
console.log(output+"\n__GOVERNANCE_REMOTE_STATUS__:0");
