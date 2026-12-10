/** The package manager supplies the old UID in its protected full-removal broadcast. */
export interface AndroidUidRemoval { uid:number; startedAt:number; stoppedAt:number; removedAt:number }
export interface AndroidRemovalRecord extends AndroidUidRemoval { boot:string; priorUids?:AndroidUidRemoval[] }

export function fullRemovalTime(history:string, name:string, user:number, uid:number, zone:string, earliest:number, latest:number, allowedOtherUids?:ReadonlySet<number>) {
  if (!/^[+-](?:0\d|1[0-4])[0-5]\d$/u.test(zone)) throw Error("Android timezone unavailable");
  const lines=history.split(/\r?\n/u), matches=new Set<number>();
  for (let i=0;i<lines.length;i++) {
    const header=/^\s*#\d+: act=android\.intent\.action\.PACKAGE_FULLY_REMOVED dat=package:([^\s]+) flg=0x[0-9a-f]+ \(has extras\)$/u.exec(lines[i]!);
    if (header?.[1]!==name) continue;
    const enqueued=/^\s+enq=(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3}) disp=/u.exec(lines[i+2]??"");
    const extras=/^\s+extras: Bundle\[\{([^{}\r\n]*)\}\]$/u.exec(lines[i+3]??"");
    if (!enqueued || !extras) throw Error("Incomplete Android removal record");
    const time=Date.parse(enqueued[1]+"T"+enqueued[2]+zone.slice(0,3)+":"+zone.slice(3));
    if (!Number.isFinite(time)) throw Error("Invalid Android removal time");
    if (time < earliest || time > latest) continue;
    const fields=extras[1]!.split(", ");
    const exact=(key:string,value:string)=>fields.filter(field=>field.startsWith("android.intent.extra."+key+"=")).join() === "android.intent.extra."+key+"="+value;
    const users=fields.filter(field=>field.startsWith("android.intent.extra.user_handle="));
    if (users.length!==1 || !/^android\.intent\.extra\.user_handle=\d+$/u.test(users[0]!)) throw Error("Ambiguous Android removal user");
    if (!exact("user_handle",String(user))) continue;
    if (!exact("DATA_REMOVED","true") || !exact("REMOVED_FOR_ALL_USERS","true") ||
        !exact("DONT_KILL_APP","false") || !exact("SYSTEM_UPDATE_UNINSTALL","false")) throw Error("Android removal differs from original command");
    if (!exact("UID",String(uid))) {
      const other=fields.find(field=>field.startsWith("android.intent.extra.UID="))?.slice("android.intent.extra.UID=".length);
      if (other && /^\d+$/u.test(other) && allowedOtherUids?.has(Number(other)) && exact("UID",other)) continue;
      throw Error("Android removal differs from original command");
    }
    matches.add(time);
  }
  if (matches.size!==1) throw Error("Unique full package removal required");
  return [...matches][0]!;
}
