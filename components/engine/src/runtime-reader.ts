/** Retain the existing generation while detached native work may still execute or be resumed.
 * Desktop invocation context and installed launchers share one registry and release protocol. */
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
