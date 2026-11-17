import { existsSync, constants, closeSync, fstatSync, openSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { digest, object } from "./core.ts";
import { observeCommand, processLiveFingerprint } from "./process-owner.ts";
import { checkRunRoot } from "./check-run.ts";

export function readCheckRecord(path: string, maximumBytes = 16 * 1024 * 1024): Record<string, unknown> | null {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.size > maximumBytes) throw new Error("Invalid run record");
    // Durable writers replace the path by rename. The opened, stable inode is a valid snapshot.
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) throw new Error("Run record changed during read");
      offset += count;
    }
    const after = fstatSync(fd);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs)
      throw new Error("Run record changed during read");
    return object(JSON.parse(bytes.toString("utf8")));
  }
  finally { closeSync(fd); }
}

export const CHECK_PAYLOAD_AVAILABILITY = "payload-availability.json";
const unavailableStates = ["offline", "expired", "missing", "retirement-pending"] as const;
export type CheckPayloadUnavailableState = (typeof unavailableStates)[number];
export type CheckPayloadAvailability = { state: CheckPayloadUnavailableState } |
  { state: "unknown"; reason: "unsupported" | "unreadable" | "invalid" | "busy" };

/** Separate the mutable observation from the immutable result. Older runs have no sidecar. */
export function readCheckPayloadAvailability(directory: string, result: Record<string, unknown>): CheckPayloadAvailability | undefined {
  try {
    const record = readCheckRecord(join(directory, CHECK_PAYLOAD_AVAILABILITY), 4096);
    if (!record) return;
    const state = unavailableStates.find(value => record.state === value);
    if (record.run_id !== result.run_id || record.result_digest !== digest(result)) return { state: "unknown", reason: "invalid" };
    if (record.version !== 1 || !state) return { state: "unknown", reason: "unsupported" };
    return { state };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { state: "unknown", reason: ["EACCES", "EPERM", "EMFILE", "ENFILE", "EIO", "ESTALE"].includes(code ?? "") ? "unreadable" : "invalid" };
  }
}
/** Observation reports partial native evidence without retrying work or inferring completion from a dead caller. */
export function inspectCheckRun(id: string, root = checkRunRoot()) {
  const observed = inspectCheckSnapshot(id, root);
  // Claim/owner and result publication can cross one observation. Refresh only an incomplete snapshot.
  return observed.state === "incomplete" ? inspectCheckSnapshot(id, root) : observed;
}
function inspectCheckSnapshot(id: string, root: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(id)) throw new Error("Invalid check run id");
  const directory = join(root, id), intent = readCheckRecord(join(directory, "run.json"));
  if (!intent || intent["id"] !== id || intent["version"] !== 1) throw new Error("Run intent unavailable or invalid");
  const result = readCheckRecord(join(directory, "result.json"));
  if (result) {
    if (result["run_id"] !== id || !["passed", "warning", "failed"].includes(String(result["status"]))) throw new Error("Run result identity mismatch");
    const availability = readCheckPayloadAvailability(directory, result);
    return { run_id: id, state: "terminal" as const, status: result["status"], result,
      ...(availability ? { payload_availability: availability } : {}) };
  }
  const commands: Array<Record<string, unknown>> = [];
  const plan = object(intent["plan"]), order = plan["execution_order"];
  if (!Array.isArray(order) || order.some(value => typeof value !== "string")) throw new Error("Invalid persisted plan");
  for (const pack of order as string[]) {
    const packDirectory = join(directory, digest(pack).slice(7));
    let names: string[];
    try { names = readdirSync(packDirectory); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    for (const name of names.filter(name => /^command-[0-9]+$/u.test(name)).sort()) {
      const commandDirectory = join(packDirectory, name), request = readCheckRecord(join(commandDirectory, "request.json"));
      if (!request) { commands.push({ pack_id: pack, command: name, state: "outcome-unknown" }); continue; }
      const observation = observeCommand(commandDirectory, digest(request));
      commands.push({ pack_id: pack, command: name, ...observation });
    }
  }
  const owner = intent["owner"] && typeof intent["owner"] === "object" ? object(intent["owner"]) : {};
  const pid = Number(owner["pid"]), fingerprint = owner["fingerprint"];
  const active = Number.isSafeInteger(pid) && pid > 0 && typeof fingerprint === "string" && processLiveFingerprint(pid) === fingerprint;
  const failure = readCheckRecord(join(directory, "failure.json"));
  if (failure && failure["id"] !== id) throw new Error("Run failure identity mismatch");
  const queued = intent["state"] === "queued" && intent["owner"] === null && !failure && !existsSync(join(directory, "worker.claim"));
  const state: "running" | "queued" | "incomplete" = active ? "running" : queued ? "queued" : "incomplete";
  return { run_id: id, state, status: "outcome-unknown", orchestrator_failure: failure, commands };
}
