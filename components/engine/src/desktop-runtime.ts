/** Desktop invocation binds the existing immutable-generation registry without a project launcher.
 * Detached children retain that same owner; legacy CLI/provider selection keeps its original path. */
import { AsyncLocalStorage } from "node:async_hooks";
import { realpathSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { resourceRegistryPath } from "./resources.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import type { RuntimeReader } from "./runtime-reader.ts";
import { desktopCheckTools, validateDesktopCheckSandbox } from "./desktop-check-sandbox.ts";
import { desktopCheckoutIdentityExists, readDesktopCheckoutAlias } from "./desktop-checkout-identity.ts";

const invocation = new AsyncLocalStorage<{ reader: RuntimeReader; runtime: DesktopRuntime; resources: string; checkSandbox: string | undefined; checkTools: Record<string, string> }>();
export interface DesktopRuntime {
  kind: "desktop";
  root: string;
  lockDigest: string;
  version: string;
  registry: string;
  revision: number;
  directory: string;
}

/** Enrollment and retention must resolve the same Git directory without inherited overrides. */
export function desktopWorktreeIdentity(workspace: string, commonDirectory?: string,
    registry: string | null | undefined = invocation.getStore()?.runtime.registry):
    { gitDirectory: string; locator: string; rootIdentity?: string; commonIdentity?: string } {
  const gitPath = (...args: string[]) => realpathSync(execFileSync("/usr/bin/git", ["-C", workspace, "rev-parse", ...args], {
    encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  }).trim());
  const gitDirectory = gitPath("--absolute-git-dir");
  if (registry && desktopCheckoutIdentityExists(registry, workspace)) {
    const alias = readDesktopCheckoutAlias(registry, workspace, gitDirectory, commonDirectory ?? gitPath("--path-format=absolute", "--git-common-dir"));
    if (!alias) throw new Error("desktop-checkout-identity-changed");
    return { gitDirectory, ...alias };
  }
  const info = statSync(gitDirectory);
  return { gitDirectory, locator: `fs:${info.dev}:${info.ino}:${info.birthtimeMs}` };
}

/** Verify a serialized child obligation before running any project command from its package. */
export function desktopRuntimeFromReader(workspace: string, reader: RuntimeReader,
  implementation = fileURLToPath(import.meta.url)): DesktopRuntime {
  if (reader.kind !== "desktop") throw new Error("desktop-runtime-reader-required");
  const registry = new RuntimeGenerations(reader.registry);
  try {
    const state = registry.state();
    if (state.maintenance || state.directory !== reader.directory || state.revision !== reader.revision ||
        !state.readers.some(row => row.token === reader.token && row.owner === reader.owner && row.revision === reader.revision)) {
      throw new Error("desktop-runtime-reader-changed");
    }
    const installed = inspectRuntimeGeneration(reader.directory);
    const moduleRoot = join(installed.directory, "node_modules/@organta/project-governance/dist/engine/src");
    const child = relative(moduleRoot, realpathSync(implementation));
    if (!child || child === ".." || child.startsWith("../") || isAbsolute(child)) throw new Error("desktop-runtime-package-mismatch");
    return { kind: "desktop", root: realpathSync(workspace), registry: realpathSync(reader.registry),
      directory: installed.directory, revision: state.revision, lockDigest: String(installed.lockDigest),
      version: installed.runtimeVersion };
  } finally { registry.close(); }
}

/** The entry owns admission; operation code cannot select another installed generation. */
export function withDesktopRuntime<T>(workspace: string, reader: RuntimeReader, operation: () => T, checkSandbox?: string, toolEnvironment = process.env): T {
  const runtime = desktopRuntimeFromReader(workspace, reader);
  checkSandbox = validateDesktopCheckSandbox(checkSandbox);
  const checkTools = checkSandbox === undefined ? {} : desktopCheckTools(toolEnvironment);
  const resources = toolEnvironment.PROJECT_GOVERNANCE_HOST_RESOURCES ?? resourceRegistryPath();
  if (!isAbsolute(resources) || /[\x00-\x1f]/u.test(resources)) throw new Error("desktop-resource-registry-path-invalid");
  return invocation.run({ reader: { ...reader, registry: runtime.registry, directory: runtime.directory }, runtime, resources, checkSandbox, checkTools }, operation);
}

export function desktopRuntimeResources() { return invocation.getStore()?.resources ?? resourceRegistryPath(); }
export function desktopRuntimeReader() { return invocation.getStore()?.reader; }
export function desktopRuntimeCheckSandbox() { return invocation.getStore()?.checkSandbox; }
export function desktopRuntimeCheckTools() { return invocation.getStore()?.checkTools ?? {}; }
export function activeDesktopRuntime(workspace: string) {
  const current = invocation.getStore();
  if (!current) return null;
  if (realpathSync(workspace) !== current.runtime.root) throw new Error("desktop-runtime-workspace-mismatch");
  return { ...current.runtime };
}
