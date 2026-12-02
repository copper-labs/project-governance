/** Retain the existing generation while detached native work may still execute or be resumed.
 * Desktop invocation context and installed launchers share one registry and release protocol. */
import { randomUUID } from "node:crypto";
import { localMachineIdentity } from "./machine-identity.ts";
import { desktopRuntimeReader } from "./desktop-runtime.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { startupHookAdmission } from "./startup-hook-admission.ts";

export interface RuntimeReader {
  kind?: "desktop"; registry: string; token: string; owner: string; revision: number; directory: string;
}
/** Reserve before detached dispatch; a missing worker acknowledgment never frees its generation. */
export function retainRuntimeReader(owner: string, hook?: { workspace: string; stage: string }): RuntimeReader | null {
  const desktop = desktopRuntimeReader();
  if (desktop) {
    const generations = new RuntimeGenerations(desktop.registry);
    try { return { kind: "desktop", registry: desktop.registry, ...generations.retain(desktop.token, desktop.owner, owner) }; }
    finally { generations.close(); }
  }
  const registry = process.env.GOVERNANCE_GENERATION_REGISTRY;
  const token = process.env.GOVERNANCE_GENERATION_TOKEN;
  const parent = process.env.GOVERNANCE_GENERATION_OWNER;
  if (!registry && !token && !parent) return null;
  if (!registry || !token || !parent) throw new Error("Incomplete runtime generation binding");
  const generations = new RuntimeGenerations(registry);
  try {
    // Only native commit checks inherit startup maintenance, never arbitrary detached work.
    const maintenanceToken = hook ? startupHookAdmission(
      ["hook", hook.stage, ...(hook.stage === "commit-msg" ? ["captured-commit-message"] : [])],
      hook.workspace, registry, generations.state().maintenance) : undefined;
    return { registry, ...generations.retain(token, parent, owner, maintenanceToken) };
  }
  finally { generations.close(); }
}
export function releaseRuntimeReader(reader: RuntimeReader | null, confirmedReplay = false): void {
  if (!reader) return;
  const generations = new RuntimeGenerations(reader.registry);
  try { if (confirmedReplay) generations.releaseConfirmed(reader.token, reader.owner, reader.revision); else generations.release(reader.token, reader.owner); }
  finally { generations.close(); }
}

/** A replacement can release only exact local controller readers whose process is gone. */
export function acquireDesktopControllerReader(registry: RuntimeGenerations, projectId: string) {
  const machine = process.platform === "darwin" ? localMachineIdentity() : null;
  if (!machine) return registry.acquire(`desktop:${projectId}:${randomUUID()}`);
  const controller = /^desktop-controller:(machine:sha256:[a-f0-9]{64}):([1-9][0-9]*):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
  for (const row of registry.state().readers) {
    const match = controller.exec(String(row.owner)), pid = Number(match?.[2]);
    if (match?.[1] !== machine || !Number.isSafeInteger(pid) || pid < 2 || pid > 2 ** 31 - 1 ||
        typeof row.token !== "string" || typeof row.owner !== "string" || !Number.isSafeInteger(row.revision)) continue;
    try { process.kill(pid, 0); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") registry.releaseConfirmed(row.token, row.owner, Number(row.revision));
    }
  }
  return registry.acquire(`desktop-controller:${machine}:${process.pid}:${randomUUID()}`);
}
