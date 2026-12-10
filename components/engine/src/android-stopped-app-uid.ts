import { broadcastSummaryOldestFinish, findFullRemovalTime, fullRemovalTime } from "./android-removal-record.ts";

async function resolveRotatedRemovals(
  shell: (args: string[]) => Promise<string>,
  ordered: Array<{uid: number; startedAt: number; stoppedAt: number; removedAt: number | null}>,
  zone: string,
  latest: number,
) {
  if (!ordered.some(entry => entry.removedAt === null)) return undefined;
  const summary = await shell(["sh", "-c",
    'set -o pipefail; dumpsys activity broadcasts history | grep -E "^[[:space:]]*Historical broadcasts summary|^[[:space:]]+enq=[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3} disp=.*fin=[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}"']);
  const oldestFinish = broadcastSummaryOldestFinish(summary, zone);
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i]!;
    if (entry.removedAt !== null) continue;
    const cutoff = i < ordered.length - 1 ? ordered[i + 1]!.startedAt : latest;
    if (!(oldestFinish > entry.stoppedAt && oldestFinish > cutoff))
      throw Error("Android broadcast history has not rotated past removal window");
  }
  return oldestFinish;
}

/** Answer only from ActivityManager's own structured records for this command and package. */
export async function stoppedAppUid(
  shell: (args: string[]) => Promise<string>, name: string, user: number, window: {start: number; end: number}, allowRotatedBroadcast = false,
) {
  const boot = await shell(["cat","/proc/sys/kernel/random/boot_id"]);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(boot)) throw Error("Android boot identity unavailable");
  const pid = await shell(["pidof", "system_server"]);
  if (!/^[1-9]\d*$/u.test(pid)) throw Error("Unique Android system server required");
  const before = Date.now();
  const clock = await shell(["date", "+%s%3N"]);
  const after = Date.now();
  if (!/^\d{13}$/u.test(clock) || after < before || after - before > 1000 ||
      !Number.isFinite(window.start) || !Number.isFinite(window.end) || window.start >= window.end ||
      window.end > after || after - window.start > 86400000) throw Error("Original Android command window unavailable");
  // Keep only timestamps that are inside the native command for the entire clock sampling interval.
  const earliest = window.start + Number(clock) - before;
  const latest = window.end + Number(clock) - after;
  const log = await shell(["logcat", "-b", "events", "-d", "--uid=1000", "--pid="+pid, "-v", "epoch",
    "am_proc_start:I", "am_uid_stopped:I", "*:S"]);
  const starts = new Map<number, number>();
  const stops = new Map<number,number>();
  for (const line of log.split(/\r?\n/u)) {
    const row = /^\s*(\d+\.\d{3})\s+(\d+)\s+\d+ I (am_proc_start|am_uid_stopped)\s*:\s*(.*)$/u.exec(line);
    if (!row || row[2] !== pid) continue;
    const time = Math.round(Number(row[1]) * 1000);
    if (time < earliest || time > latest) continue;
    if (row[3] === "am_uid_stopped" && /^\d+$/u.test(row[4]!)) {
      const uid = Number(row[4]);
      stops.set(uid,Math.max(stops.get(uid) ?? 0,time));
      continue;
    }
    const start = /^\[(\d+),[1-9]\d*,(\d+),([^,]+),[^,]+,\{([^/{}]+)\/[^,{}]+\}\]$/u.exec(row[4]!);
    if (start && Number(start[1]) === user && start[3] === name && start[4] === name) {
      const uid = Number(start[2]);
      starts.set(uid, Math.max(starts.get(uid) ?? 0, time));
    }
  }
  if (!starts.size || starts.size > 64 || await shell(["pidof","system_server"]) !== pid)
    throw Error("Original app UID and stop not established");
  for (const [uid, lastStart] of starts) {
    if (!Number.isSafeInteger(uid) || Math.floor(uid/100000) !== user ||
        uid%100000 < 10000 || uid%100000 >= 20000 || (stops.get(uid) ?? 0) <= lastStart)
      throw Error("Original app UID and stop not established");
  }
  const zone=await shell(["date","+%z"]);
  const filterScript = allowRotatedBroadcast
    ? 'set -o pipefail; dumpsys activity broadcasts history | { grep -F -A 3 -- "$1"; rc=$?; [ "$rc" -le 1 ]; }'
    : 'set -o pipefail; dumpsys activity broadcasts history | grep -F -A 3 -- "$1"';
  // Restrict history on the device. A truncated or failed dump cannot establish removal.
  const history=await shell(["sh","-c",filterScript,"sh","act=android.intent.action.PACKAGE_FULLY_REMOVED dat=package:"+name+" "]);
  const allowedUids=new Set(starts.keys());
  const ordered = [...starts.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([uid, startedAt]) => ({
    uid, startedAt, stoppedAt: stops.get(uid)!,
    removedAt: allowRotatedBroadcast
      ? findFullRemovalTime(history, name, user, uid, zone, startedAt, latest, allowedUids)
      : fullRemovalTime(history, name, user, uid, zone, startedAt, latest, allowedUids),
  }));
  const broadcastHistoryRotatedAt = await resolveRotatedRemovals(shell, ordered, zone, latest);
  const removals = [...ordered].sort((a, b) => (a.removedAt ?? a.stoppedAt) - (b.removedAt ?? b.stoppedAt) || a.stoppedAt - b.stoppedAt || a.uid - b.uid);
  if (await shell(["date","+%z"])!==zone || await shell(["cat","/proc/sys/kernel/random/boot_id"])!==boot)
    throw Error("Android clock zone or boot changed");
  return { ...removals.at(-1)!, boot, ...(removals.length > 1 ? { priorUids: removals.slice(0, -1) } : {}),
    ...(broadcastHistoryRotatedAt !== undefined ? { broadcastHistoryRotatedAt } : {}) };
}
