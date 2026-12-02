/** A durable refusal competes for the same exclusive claim as the detached check worker. */
import { closeSync, fsyncSync, linkSync, openSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Store } from "../../harness/src/store/store.ts";
import { digest, durableJson } from "./core.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { narrativeFile } from "./narrative-inputs.ts";

export interface DesktopCheckReservation { id: string; requestDigest: string }

function queueRefusal(reservation: DesktopCheckReservation) {
  return { version: 1, kind: "desktop-check-not-started", id: reservation.id, requestDigest: reservation.requestDigest };
}

export function desktopQueuedCheckWasWithdrawn(directory: string, reservation: DesktopCheckReservation) {
  // Only the exact durable withdrawal proves no checker started. Other claims stay unresolved.
  try {
    if (digest(JSON.parse(narrativeFile(directory, "worker.claim", 1024))) !== digest(queueRefusal(reservation))) return false;
  } catch { return false; }
  // A concurrent observer may see the link before the publisher syncs it.
  const fd = openSync(directory, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
  return true;
}

export function withdrawDesktopQueuedCheck(directory: string, reservation: DesktopCheckReservation) {
  const intent = join(directory, `.withdraw-${randomUUID()}.json`);
  durableJson(intent, queueRefusal(reservation));
  try {
    try { linkSync(intent, join(directory, "worker.claim")); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    return desktopQueuedCheckWasWithdrawn(directory, reservation);
  } finally { rmSync(intent, { force: true }); }
}

/** Only call after durable evidence proves this run was never sent to a checker. */
export function recordDesktopCheckNotStarted(store: Store, registryPath: string, taskId: string, id: string) {
  const eventId = digest({ kind: "check-not-started", id });
  store.atomic(() => {
    const previous = store.readEvent(eventId);
    if (previous) {
      if (previous.taskId !== taskId || previous.kind !== "check-not-started")
        throw new Error("desktop-check-withdrawal-conflict");
      return;
    }
    if (!store.readTask(taskId)) throw new Error("desktop-check-withdrawal-task-unavailable");
    store.appendEvent(taskId, "check-not-started", { runId: id }, eventId);
  });
  // Retry can finish releasing the exact reservation after an interruption here.
  const registry = new RuntimeGenerations(registryPath);
  try { registry.releaseUnstartedCheck(id); } finally { registry.close(); }
}
