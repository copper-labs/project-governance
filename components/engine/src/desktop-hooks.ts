/** Trusted desktop enrollment replaces only recognized generated Git wiring.
 * Authored hooks remain untouched; canonical check handlers still enforce every supported stage. */
import { execFileSync } from "node:child_process";
import { realpathSync, mkdirSync, lstatSync, readdirSync } from "node:fs";
import { dirname, join, relative, isAbsolute } from "node:path";
import { enrollDesktopProject, type DesktopEnrollment } from "./desktop-api-v1.ts";
import { type DesktopRuntime, desktopRuntimeFromReader, withDesktopRuntime, activeDesktopRuntime } from "./desktop-runtime.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { GIT_HOOKS, gitHookLauncher, type GitHook } from "./git-hooks.ts";
import { durableJson, durableText, digest } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { main } from "./cli.ts";

interface DesktopHookRegistration {
  version: 1; enrollment: DesktopEnrollment; runtime: DesktopRuntime; node: string; directory: string;
  previousHooksPath: string | null;
}
const quote = (v: string) => `'${v.replaceAll("'", "'\\''")}'`;
const git = (root: string, args: string[]) => execFileSync("/usr/bin/git", ["-C", root, ...args], {
  encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"],
}).trim();
function configured(root: string) {
  try { return git(root, ["config", "--get", "core.hooksPath"]); }
  catch (error) { if ((error as { status?: number }).status === 1) return null; throw error; }
}
function hookText(registration: DesktopHookRegistration, hook: GitHook) {
  const entry = join(registration.runtime.directory, "node_modules/@organta/project-governance/dist/engine/src/desktop-hook-entry.js");
  return `#!/bin/sh\n# Managed desktop governance hook; no project-local runtime.\nset -eu\nexec ${quote(registration.node)} ${quote(entry)} ${quote(join(registration.directory, "registration.json"))} ${quote(hook)} "$@"\n`;
}
function checkOutside(root: string, path: string) {
  const rel = relative(root, path);
  if (!(rel === ".." || rel.startsWith("../") || isAbsolute(rel))) throw new Error("desktop-hook-authority-inside-project");
}

/** Revalidate the complete registered hook set immediately before commit or hook execution. */
export function inspectDesktopHooks(workspace: string, expectedRuntime?: DesktopRuntime) {
  const root = realpathSync(workspace), directory = configured(root);
  if (!directory || !isAbsolute(directory) || realpathSync(directory) !== directory) throw new Error("desktop-managed-hooks-required");
  checkOutside(root, directory);
  const registration = JSON.parse(narrativeFile(directory, "registration.json")) as DesktopHookRegistration;
  if (registration.version !== 1 || registration.directory !== directory || registration.node !== realpathSync(process.execPath) ||
      registration.enrollment.context.worktree !== root || registration.runtime.root !== root) throw new Error("desktop-hook-registration-mismatch");
  const current = enrollDesktopProject(registration.enrollment.projectId, root);
  if (current.worktreeId !== registration.enrollment.worktreeId || current.filesystemIdentity !== registration.enrollment.filesystemIdentity ||
      current.database !== registration.enrollment.database) throw new Error("desktop-hook-project-changed");
  if (expectedRuntime && digest(registration.runtime) !== digest(expectedRuntime)) throw new Error("desktop-hook-runtime-changed");
  for (const hook of GIT_HOOKS) {
    const path = join(directory, hook), stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || !(stat.mode & 0o100) || narrativeFile(directory, hook) !== hookText(registration, hook)) {
      throw new Error("desktop-hook-content-changed");
    }
  }
  return registration;
}

/** Called by trusted enrollment only. Unknown/custom hook owners require explicit reconciliation. */
export function installDesktopHooks(enrollment: DesktopEnrollment, runtime: DesktopRuntime, directory: string) {
  const root = enrollment.context.worktree;
  if (runtime.root !== root || digest(activeDesktopRuntime(root)) !== digest(runtime)) throw new Error("desktop-hook-runtime-project-mismatch");
  directory = join(realpathSync(dirname(directory)), directory.split("/").at(-1)!);
  checkOutside(root, directory);
  if (configured(root) === directory) return inspectDesktopHooks(root, runtime);
  const previousHooksPath = configured(root);
  const oldDirectory = previousHooksPath ? (isAbsolute(previousHooksPath) ? previousHooksPath : join(root, previousHooksPath))
    : git(root, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]);
  let managed = false;
  if (existsDesktopRegistration(oldDirectory)) {
    const prior = inspectDesktopHooks(root);
    if (prior.runtime.registry !== runtime.registry || prior.enrollment.projectId !== enrollment.projectId || prior.runtime.revision >= runtime.revision)
      throw new Error("desktop-hook-upgrade-owner-changed");
    managed = true;
  }
  try {
    if (realpathSync(oldDirectory) !== oldDirectory) throw new Error("desktop-existing-hook-alias");
    for (const name of managed ? [] : readdirSync(oldDirectory).filter(name => !name.endsWith(".sample"))) {
      if (!GIT_HOOKS.includes(name as GitHook) || narrativeFile(oldDirectory, name) !== gitHookLauncher(name as GitHook)) {
        throw new Error("desktop-authored-hooks-require-reconciliation");
      }
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const admin = git(root, ["rev-parse", "--path-format=absolute", "--git-dir"]);
  let worktreeConfig = false;
  try { worktreeConfig = git(root, ["config", "--bool", "extensions.worktreeConfig"]) === "true"; }
  catch (error) { if ((error as { status?: number }).status !== 1) throw error; }
  if (admin !== enrollment.commonDirectory && !worktreeConfig) throw new Error("desktop-worktree-local-hook-config-required");
  mkdirSync(directory, { mode: 0o700 });
  if (realpathSync(directory) !== directory) throw new Error("desktop-hook-directory-alias");
  const registration: DesktopHookRegistration = { version: 1, enrollment, runtime, directory,
    node: realpathSync(process.execPath), previousHooksPath };
  // Complete the new owner before switching Git. An interrupted configuration change cannot disable checks.
  durableJson(join(directory, "registration.json"), registration);
  for (const hook of GIT_HOOKS) {
    durableText(join(directory, hook), hookText(registration, hook));
    execFileSync("/bin/chmod", ["700", join(directory, hook)]);
  }
  if (configured(root) !== previousHooksPath) throw new Error("desktop-hook-owner-changed");
  git(root, ["config", worktreeConfig ? "--worktree" : "--local", "core.hooksPath", directory]);
  return inspectDesktopHooks(root, runtime);
}

function existsDesktopRegistration(directory: string) {
  try { return lstatSync(join(directory, "registration.json")).isFile(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}

/** Native Git invokes the canonical hook handler under the registered central generation. */
export async function desktopGitHook(registrationPath: string, hook: string, args: string[]) {
  if (!GIT_HOOKS.includes(hook as GitHook)) throw new Error("desktop-hook-unsupported");
  const claimed = JSON.parse(narrativeFile(dirname(registrationPath), registrationPath)) as DesktopHookRegistration;
  const registration = inspectDesktopHooks(process.cwd(), claimed.runtime);
  if (registrationPath !== join(registration.directory, "registration.json")) throw new Error("desktop-hook-path-mismatch");
  const registry = new RuntimeGenerations(registration.runtime.registry);
  const reader = { kind: "desktop" as const, registry: registration.runtime.registry,
    ...registry.acquire(`desktop-hook:${hook}:${process.pid}`) };
  try {
    const actual = desktopRuntimeFromReader(registration.enrollment.context.worktree, reader);
    if (digest(actual) !== digest(registration.runtime)) throw new Error("desktop-hook-generation-changed");
    return await withDesktopRuntime(actual.root, reader, () => withEnrolledWorkContext(registration.enrollment.context,
      registration.enrollment.database, () => main(["hook", hook, ...args])));
  } finally { try { registry.release(reader.token, reader.owner); } finally { registry.close(); } }
}
