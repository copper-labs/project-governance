/** Trusted desktop enrollment replaces only recognized generated Git wiring.
 * Authored hooks remain untouched; canonical check handlers still enforce every supported stage. */
import { execFileSync } from "node:child_process";
import { closeSync, fsyncSync, linkSync, openSync, realpathSync, mkdirSync, mkdtempSync, lstatSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { enrollDesktopProject, type DesktopEnrollment } from "./desktop-api-v1.ts";
import { type DesktopRuntime, desktopRuntimeFromReader, withDesktopRuntime, activeDesktopRuntime, desktopRuntimeReader, desktopWorktreeIdentity } from "./desktop-runtime.ts";
import { assertDesktopIdentityStorage, desktopCheckoutIdentityExists, publishDesktopCheckoutIdentity, readDesktopCheckoutAlias } from "./desktop-checkout-identity.ts";
import { observeFilesystemObject } from "./filesystem-object.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { withEnrolledWorkContext } from "../../harness/src/store/location.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { GIT_HOOKS, gitHookLauncher, type GitHook } from "./git-hooks.ts";
import { durableJson, digest } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { main } from "./cli.ts";
import { DESKTOP_CHECK_POLICY_REQUIRED, desktopCheckSandboxFromEnvironment, desktopCheckToolsFromHook, requireDesktopCheckPolicy, validateDesktopCheckPolicyDigest } from "./desktop-check-sandbox.ts";
import { assertDesktopGitConfiguration, assertDesktopGitHookEnvironment, desktopGitEnvironment } from "./desktop-git-configuration.ts";

interface DesktopHookRegistration {
  version: 1; enrollment: DesktopEnrollment; runtime: DesktopRuntime; node: string; directory: string;
  previousHooksPath: string | null;
  checkPolicyDigest?: string;
}
const quote = (v: string) => `'${v.replaceAll("'", "'\\''")}'`;
const gitOutput = (root: string, args: string[], isolatedChecks = false) => execFileSync("/usr/bin/git", ["-C", root, ...args], {
  ...(isolatedChecks ? { env: desktopGitEnvironment({}) } : {}),
  encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"],
});
const git = (root: string, args: string[], isolatedChecks = false) => gitOutput(root, args, isolatedChecks).trim();
function configured(root: string, sharedOnly = false, isolatedChecks = false) {
  try { return gitOutput(root, ["config", ...(sharedOnly ? ["--local"] : []), "--null", "--get", "core.hooksPath"], isolatedChecks).slice(0, -1); }
  catch (error) { if ((error as { status?: number }).status === 1) return null; throw error; }
}
function hookText(registration: DesktopHookRegistration, hook: GitHook) {
  const entry = join(registration.runtime.directory, "node_modules/@organta/project-governance/dist/engine/src/desktop-hook-entry.js");
  const policy = registration.checkPolicyDigest === undefined ? "" : ` ${quote("--check-policy=" + registration.checkPolicyDigest)}`;
  return `#!/bin/sh\n# Managed desktop governance hook; no project-local runtime.\nset -eu\nexec ${quote(registration.node)} ${quote(entry)} ${quote(join(registration.directory, "registration.json"))}${policy} ${quote(hook)} "$@"\n`;
}
function checkOutside(root: string, path: string) {
  const rel = relative(root, path);
  if (!(rel === ".." || rel.startsWith("../") || isAbsolute(rel))) throw new Error("desktop-hook-authority-inside-project");
}

function canonicalHookDirectory(path: string) {
  const name = basename(path);
  if (!isAbsolute(path) || !name || name === "." || name === ".." || path.endsWith("/") || /[\x00-\x1f\x7f]/u.test(path))
    throw new Error("desktop-hook-directory-invalid");
  return join(realpathSync(dirname(path)), name);
}

function assertAdoptableHooks(directory: string, managed = false) {
  try {
    if (realpathSync(directory) !== directory) throw new Error("desktop-existing-hook-alias");
    for (const name of managed ? [] : readdirSync(directory).filter(name => !name.endsWith(".sample"))) {
      if (!GIT_HOOKS.includes(name as GitHook) || narrativeFile(directory, name) !== gitHookLauncher(name as GitHook))
        throw new Error("desktop-authored-hooks-require-reconciliation");
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
}

const policyPath = (binding: DesktopEnrollment) => join(dirname(binding.database), "desktop-check-policy.json");

function repositoryCheckPolicy(binding: DesktopEnrollment): string | undefined {
  const path = policyPath(binding), stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile()) throw new Error("desktop-check-policy-invalid");
  const record = JSON.parse(narrativeFile(dirname(path), path));
  if (record.repository !== binding.commonFilesystemIdentity || record.version !== 1)
    throw new Error("desktop-check-policy-registration-changed");
  const digest = validateDesktopCheckPolicyDigest(record.digest);
  if (!digest) throw new Error("desktop-check-policy-invalid");
  return digest;
}

/** Publish a complete, immutable requirement before switching the hook pointer. */
function bindRepositoryCheckPolicy(binding: DesktopEnrollment, digest: string): void {
  const current = repositoryCheckPolicy(binding);
  if (current === digest) return;
  if (current !== undefined) throw new Error("desktop-check-policy-registration-changed");
  const path = policyPath(binding), directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `.check-policy-${randomUUID()}`);
  durableJson(temporary, { version: 1, repository: binding.commonFilesystemIdentity, digest });
  try {
    try { linkSync(temporary, path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || repositoryCheckPolicy(binding) !== digest) throw error;
    }
    const fd = openSync(directory, "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } finally { unlinkSync(temporary); }
}

function assertGeneratedHooks(registration: DesktopHookRegistration, exact: boolean) {
  const { directory } = registration;
  if (exact && readdirSync(directory).some(name => name !== "registration.json" && !GIT_HOOKS.includes(name as GitHook)))
    throw new Error("desktop-unregistered-hook");
  for (const hook of GIT_HOOKS) {
    const stat = lstatSync(join(directory, hook));
    if (!stat.isFile() || !(stat.mode & 0o100) || narrativeFile(directory, hook) !== hookText(registration, hook))
      throw new Error("desktop-hook-content-changed");
  }
}

function readHookRegistration(root: string, isolatedChecks: boolean) {
  const directory = configured(root, false, isolatedChecks);
  if (!directory || !isAbsolute(directory) || realpathSync(directory) !== directory) throw new Error("desktop-managed-hooks-required");
  checkOutside(root, directory);
  const registration = JSON.parse(narrativeFile(directory, "registration.json")) as DesktopHookRegistration;
  if (registration.version !== 1 || registration.directory !== directory) throw new Error("desktop-hook-registration-mismatch");
  return registration;
}

/** An older registration can recover its keys once the trusted operator confirms the original checkout. */
export function inspectLegacyCheckoutRepair(projectId: string, runtime: DesktopRuntime, hooksDirectory: string, generations: RuntimeGenerations,
    resuming = false) {
  const { root, registry } = runtime;
  if (process.platform !== "darwin" || !resuming && desktopCheckoutIdentityExists(registry, root))
    throw new Error("desktop-checkout-repair-unavailable");
  const registration = readHookRegistration(root, true);
  const { enrollment: old, runtime: owner, node, directory, checkPolicyDigest } = registration;
  const destination = canonicalHookDirectory(hooksDirectory);
  if (dirname(directory) !== dirname(destination) || old.projectId !== projectId ||
      old.context.worktree !== root || owner.root !== root || owner.registry !== registry || owner.kind !== "desktop" ||
      !isAbsolute(node) || /[\x00-\x1f\x7f]/u.test(node) ||
      !(owner.revision === runtime.revision && owner.directory === runtime.directory ||
        owner.revision === runtime.revision - 1 && owner.directory === generations.state().previous ||
        Number.isSafeInteger(owner.revision) && owner.revision >= 1 && owner.revision < runtime.revision &&
          generations.hasActivation(owner.revision, owner.directory)))
    throw new Error("desktop-checkout-repair-owner-changed");
  const installed = inspectRuntimeGeneration(owner.directory);
  if (installed.directory !== owner.directory || installed.lockDigest !== owner.lockDigest)
    throw new Error("desktop-checkout-repair-owner-changed");
  if (checkPolicyDigest !== undefined) assertDesktopGitConfiguration(root);
  assertGeneratedHooks(registration, true);

  const current = enrollDesktopProject(projectId, root, null);
  const common = current.commonDirectory;
  assertDesktopIdentityStorage(registry, root, common);
  if (old.linked || current.linked || old.commonDirectory !== common || old.database !== current.database ||
      old.worktreeId !== digest(old.context.locator) ||
      repositoryCheckPolicy(old) !== validateDesktopCheckPolicyDigest(checkPolicyDigest))
    throw new Error("desktop-checkout-repair-owner-changed");
  const filesystemParts = /^(-?[0-9]+):([0-9]+):([0-9]+):(-?[0-9]+):([0-9]+):([0-9]+)$/u;
  const priorParts = filesystemParts.exec(old.filesystemIdentity);
  const currentParts = filesystemParts.exec(current.filesystemIdentity);
  const objects = { rootObject: observeFilesystemObject(root), commonObject: observeFilesystemObject(common) };
  if (!priorParts || !currentParts || !objects.rootObject || !objects.commonObject ||
      old.commonFilesystemIdentity !== priorParts.slice(4, 7).join(":") ||
      old.filesystemIdentity === current.filesystemIdentity ||
      old.context.locator.replace(/^fs:-?[0-9]+:/u, "") !== current.context.locator.replace(/^fs:-?[0-9]+:/u, "") ||
      old.context.locator.split(":").slice(0, 3).join(":") !== `fs:${priorParts[4]}:${priorParts[5]}` ||
      priorParts[2] !== objects.rootObject.inode || priorParts[3] !== objects.rootObject.birth ||
      priorParts[5] !== objects.commonObject.inode || priorParts[6] !== objects.commonObject.birth ||
      currentParts[2] !== priorParts[2] || currentParts[3] !== priorParts[3] ||
      currentParts[5] !== priorParts[5] || currentParts[6] !== priorParts[6])
    throw new Error("desktop-checkout-repair-object-changed");

  const rootIdentity = priorParts.slice(1, 4).join(":");
  const existing = readDesktopCheckoutAlias(registry, root, common, common);
  if (existing && (existing.rootIdentity !== rootIdentity || existing.commonIdentity !== old.commonFilesystemIdentity ||
      existing.locator !== old.context.locator))
    throw new Error("desktop-checkout-repair-object-changed");
  const selection = { root, registry, revision: runtime.revision, directory: runtime.directory, lockDigest: runtime.lockDigest };
  return { confirmation: digest({ registration, selection, destination, current, objects }), objects, registration,
    projectIdentity: [priorParts[1], priorParts[2], priorParts[4], priorParts[5]].join(":"),
    rootIdentity };
}

/** Publish the original keys through the same enrollment owner after rechecking the confirmed preview. */
export function saveLegacyCheckoutIdentity(projectId: string, runtime: DesktopRuntime, hooksDirectory: string, generations: RuntimeGenerations,
    confirmation: string, requestedPolicy?: string) {
  const repair = inspectLegacyCheckoutRepair(projectId, runtime, hooksDirectory, generations, true);
  const { enrollment, checkPolicyDigest } = repair.registration;
  if (repair.confirmation !== confirmation || requestedPolicy !== undefined && requestedPolicy !== checkPolicyDigest)
    throw new Error("desktop-checkout-repair-confirmation-changed");
  const common = enrollment.commonDirectory;
  publishDesktopCheckoutIdentity({ registry: runtime.registry, root: runtime.root, admin: common, common,
    rootIdentity: repair.rootIdentity, commonIdentity: enrollment.commonFilesystemIdentity, locator: enrollment.context.locator,
  }, objects => {
    if (digest(objects) !== digest(repair.objects) ||
        inspectLegacyCheckoutRepair(projectId, runtime, hooksDirectory, generations, true).confirmation !== confirmation)
      throw new Error("desktop-checkout-repair-confirmation-changed");
  });
  if (!desktopCheckoutIdentityExists(runtime.registry, runtime.root)) throw new Error("desktop-checkout-repair-unavailable");
  return checkPolicyDigest;
}

function inspectHookConfiguration(workspace: string, expectedRuntime?: DesktopRuntime, isolatedChecks = false,
    preparation?: { hookRoot: string; registry: string; previousPrimary?: string; observePriorPrimary?: boolean }) {
  const root = realpathSync(workspace), registration = readHookRegistration(root, isolatedChecks);
  const { directory } = registration;
  validateDesktopCheckPolicyDigest(registration.checkPolicyDigest);
  const ownerRoot = registration.enrollment.context.worktree;
  // A trusted enrollment can read a prior launcher in its own hook root without executing its Node.
  const relocated = registration.node !== realpathSync(process.execPath);
  const canRelocate = preparation?.hookRoot === dirname(directory) && typeof registration.node === "string" &&
    isAbsolute(registration.node) && !/[\x00-\x1f\x7f]/u.test(registration.node);
  if (relocated && !canRelocate || registration.runtime.root !== ownerRoot) throw new Error("desktop-hook-registration-mismatch");
  const registry = expectedRuntime?.registry ?? preparation?.registry ?? desktopRuntimeReader()?.registry;
  if (registry !== undefined && registration.runtime.registry !== registry)
    throw new Error(isolatedChecks && preparation ? "desktop-check-policy-registration-changed" : "desktop-hook-runtime-changed");
  const owner = enrollDesktopProject(registration.enrollment.projectId, ownerRoot, registry);
  if (owner.worktreeId !== registration.enrollment.worktreeId || owner.filesystemIdentity !== registration.enrollment.filesystemIdentity ||
      owner.database !== registration.enrollment.database) throw new Error("desktop-hook-project-changed");
  const enrollment = root === ownerRoot ? owner : enrollDesktopProject(owner.projectId, root, registry);
  const required = repositoryCheckPolicy(enrollment);
  if (required !== registration.checkPolicyDigest &&
      !(preparation && required !== undefined && registration.checkPolicyDigest === undefined))
    throw new Error(DESKTOP_CHECK_POLICY_REQUIRED);
  if (root !== ownerRoot) {
    if (!enrollment.linked || enrollment.commonDirectory !== owner.commonDirectory ||
        enrollment.commonFilesystemIdentity !== owner.commonFilesystemIdentity) throw new Error("desktop-hook-registration-mismatch");
    if (ownerRoot !== preparation?.previousPrimary && configured(ownerRoot, false, isolatedChecks) !== directory) {
      // Inventory can observe a linked checkout's prior dependency while execution still requires its active owner.
      if (!preparation?.observePriorPrimary || enrollment.commonDirectory !== join(ownerRoot, ".git"))
        throw new Error("desktop-hook-registration-mismatch");
      try {
        assertDesktopGitConfiguration(ownerRoot);
        const active = inspectHookConfiguration(ownerRoot, undefined, isolatedChecks,
          { hookRoot: preparation.hookRoot, registry: preparation.registry });
        if (active.registration.enrollment.context.worktree !== ownerRoot || dirname(active.registration.directory) !== preparation.hookRoot ||
            active.enrollment.projectId !== owner.projectId || active.runtime.revision < registration.runtime.revision ||
            active.runtime.revision === registration.runtime.revision && digest(active.runtime) !== digest(registration.runtime))
          throw new Error("desktop-hook-owner-changed");
      } catch (cause) { throw new Error("desktop-hook-registration-mismatch", { cause }); }
    }
  }
  const runtime = { ...registration.runtime, root };
  if (expectedRuntime && digest(runtime) !== digest(expectedRuntime)) throw new Error("desktop-hook-runtime-changed");
  assertGeneratedHooks(registration, isolatedChecks || relocated);
  return { registration, enrollment, runtime };
}

/** Revalidate the complete registered hook set immediately before commit or hook execution. */
export function inspectDesktopHooks(workspace: string, expectedRuntime?: DesktopRuntime, isolatedChecks = false) {
  return inspectHookConfiguration(workspace, expectedRuntime, isolatedChecks).registration;
}

/** Observe a verified Git dependency, including a launcher from an earlier installation. */
export function observeDesktopHookLauncher(projectId: string, workspace: string, registry: string, hookRoot: string) {
  const root = realpathSync(workspace);
  if (root !== workspace || realpathSync(hookRoot) !== hookRoot || realpathSync(registry) !== registry)
    throw new Error("desktop-hook-observation-scope-changed");
  assertDesktopGitConfiguration(root);
  const effectiveHookPath = () => configured(root, false, true);
  const selected = effectiveHookPath();
  if (!selected || dirname(selected) !== hookRoot) throw new Error("desktop-hook-observation-scope-changed");
  const { registration, enrollment } = inspectHookConfiguration(root, undefined, true, { hookRoot, registry, observePriorPrimary: true });
  if (enrollment.projectId !== projectId || selected !== registration.directory)
    throw new Error("desktop-hook-observation-scope-changed");
  // Compare the exact value, including whitespace, after checking the registered hook bytes.
  assertDesktopGitConfiguration(root);
  if (effectiveHookPath() !== selected)
    throw new Error("desktop-hook-observation-scope-changed");
  return { node: registration.node };
}

/** Existing desktop receipts or hook configuration identify a legacy desktop enrollment. */
export function hasLegacyDesktopEnrollment(root: string, commonDirectory: string, linked: boolean): boolean {
  const state = join(commonDirectory, "harness");
  if ([join(state, "desktop-check-policy.json"), join(state, "desktop-requests")].some(path =>
    lstatSync(path, { throwIfNoEntry: false }) !== undefined)) return true;
  for (const checkout of linked ? [root, dirname(commonDirectory)] : [root]) {
    const path = configured(checkout, false, true);
    if (path && isAbsolute(path) && existsDesktopRegistration(path)) return true;
  }
  return false;
}

/** A direct API caller cannot fall back to the legacy path for a policy-enrolled repository. */
export function registeredDesktopCheckPolicy(binding: DesktopEnrollment): string | undefined {
  const policy = repositoryCheckPolicy(binding);
  if (policy !== undefined) return policy;
  const root = binding.context.worktree;
  const checkouts = binding.linked ? [root, dirname(binding.commonDirectory)] : [root];
  for (const checkout of checkouts) {
    const path = configured(checkout, false, true);
    if (path && isAbsolute(path) && existsDesktopRegistration(path)) {
      const { registration, enrollment } = inspectHookConfiguration(checkout, undefined, true);
      if (enrollment.commonFilesystemIdentity === binding.commonFilesystemIdentity && registration.checkPolicyDigest !== undefined)
        return registration.checkPolicyDigest;
    }
  }
  return undefined;
}

/** Reuse the active primary owner while retaining valid linked registration provenance. */
function adoptPrimaryHooks(enrollment: DesktopEnrollment, runtime: DesktopRuntime, previous: string | null, hookRoot: string,
    policy: string | undefined, publishIdentity: () => void) {
  const root = enrollment.context.worktree, primary = dirname(enrollment.commonDirectory);
  if (!enrollment.linked || primary === root || enrollment.commonDirectory !== join(primary, ".git")) return;
  const isolated = policy !== undefined;
  if (isolated) assertDesktopGitConfiguration(primary);
  const primaryHooks = configured(primary, false, isolated);
  if (!primaryHooks || !isAbsolute(primaryHooks) || !existsDesktopRegistration(primaryHooks)) return;
  const { registration: owner, enrollment: enrolled } = inspectHookConfiguration(primary, undefined, isolated, { hookRoot, registry: runtime.registry });
  if (owner.node !== realpathSync(process.execPath) && (owner.checkPolicyDigest !== undefined || primaryHooks === previous))
    throw new Error("desktop-hook-primary-reenrollment-required");
  if (owner.checkPolicyDigest === undefined) return;
  if (primaryHooks === previous) return;
  if (enrolled.commonDirectory !== enrollment.commonDirectory || digest({ ...owner.runtime, root }) !== digest(runtime) ||
      policy !== undefined && policy !== owner.checkPolicyDigest) throw new Error("desktop-check-policy-registration-changed");
  if (previous) {
    const { registration: prior, runtime: priorRuntime } = inspectHookConfiguration(root, undefined, isolated,
      { hookRoot, registry: runtime.registry, previousPrimary: primary });
    if ((prior.enrollment.context.worktree !== root && prior.enrollment.context.worktree !== primary) ||
        prior.enrollment.projectId !== enrollment.projectId || prior.runtime.registry !== runtime.registry ||
        prior.runtime.revision > runtime.revision || prior.runtime.revision === runtime.revision && digest(priorRuntime) !== digest(runtime) ||
        prior.checkPolicyDigest !== undefined && prior.checkPolicyDigest !== policy)
      throw new Error("desktop-check-policy-registration-changed");
  } else assertAdoptableHooks(git(root, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"], isolated));
  if (git(root, ["config", "--bool", "extensions.worktreeConfig"], isolated) !== "true")
    throw new Error("desktop-worktree-local-hook-config-required");
  publishIdentity();
  if (configured(root, false, isolated) !== previous) throw new Error("desktop-hook-owner-changed");
  git(root, ["config", "--worktree", "core.hooksPath", primaryHooks], isolated);
  return inspectDesktopHooks(root, runtime, isolated);
}

function saveCheckoutIdentity(binding: DesktopEnrollment, registry: string) {
  const root = binding.context.worktree, common = binding.commonDirectory;
  const { gitDirectory } = desktopWorktreeIdentity(root, common, registry);
  publishDesktopCheckoutIdentity({ registry, root, admin: gitDirectory, common, locator: binding.context.locator,
    commonIdentity: binding.commonFilesystemIdentity,
    rootIdentity: binding.filesystemIdentity.slice(0, -binding.commonFilesystemIdentity.length - 1),
  }, () => {
    if (digest(enrollDesktopProject(binding.projectId, root, registry)) !== digest(binding))
      throw new Error("desktop-enrollment-changed");
  });
}

/** Called by trusted enrollment only. Unknown/custom hook owners require explicit reconciliation. */
export function installDesktopHooks(enrollment: DesktopEnrollment, runtime: DesktopRuntime, directory: string, requestedCheckPolicy?: string) {
  const existingPolicy = repositoryCheckPolicy(enrollment);
  let checkPolicyDigest = validateDesktopCheckPolicyDigest(requestedCheckPolicy) ?? existingPolicy;
  if (existingPolicy !== undefined && checkPolicyDigest !== existingPolicy) throw new Error("desktop-check-policy-registration-changed");
  const root = enrollment.context.worktree;
  if (runtime.root !== root || digest(activeDesktopRuntime(root)) !== digest(runtime)) throw new Error("desktop-hook-runtime-project-mismatch");
  const publishIdentity = () => saveCheckoutIdentity(enrollment, runtime.registry);
  const isolated = checkPolicyDigest !== undefined;
  if (isolated) assertDesktopGitConfiguration(root);
  directory = canonicalHookDirectory(directory);
  const node = realpathSync(process.execPath), hookRoot = dirname(directory);
  checkOutside(root, directory);
  const previousHooksPath = configured(root, false, isolated);
  if (isolated && previousHooksPath === null && configured(root) !== null) throw new Error("desktop-authored-hooks-require-reconciliation");
  const inherited = adoptPrimaryHooks(enrollment, runtime, previousHooksPath, hookRoot, checkPolicyDigest, publishIdentity);
  if (inherited) return inherited;
  const oldDirectory = previousHooksPath ? (isAbsolute(previousHooksPath) ? previousHooksPath : join(root, previousHooksPath))
    : git(root, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"], isolated);
  let managed = false;
  if (existsDesktopRegistration(oldDirectory)) {
    const { registration: prior, runtime: effective } = inspectHookConfiguration(root, undefined, isolated, { hookRoot, registry: runtime.registry });
    if (prior.enrollment.context.worktree !== root) {
      if (prior.node !== node) throw new Error("desktop-hook-primary-reenrollment-required");
      if (digest(effective) !== digest(runtime)) throw new Error("desktop-hook-runtime-changed");
      if (checkPolicyDigest !== undefined && prior.checkPolicyDigest !== checkPolicyDigest) throw new Error("desktop-check-policy-registration-changed");
      publishIdentity();
      return prior;
    }
    if (prior.checkPolicyDigest !== undefined && checkPolicyDigest !== undefined && prior.checkPolicyDigest !== checkPolicyDigest)
      throw new Error("desktop-check-policy-registration-changed");
    const sameRuntime = digest(effective) === digest(runtime);
    if (prior.runtime.registry !== runtime.registry || prior.enrollment.projectId !== enrollment.projectId ||
        (!sameRuntime && prior.runtime.revision >= runtime.revision))
      throw new Error("desktop-hook-upgrade-owner-changed");
    if (sameRuntime && prior.node === node && (checkPolicyDigest === undefined || prior.checkPolicyDigest === checkPolicyDigest)) {
      publishIdentity();
      return prior;
    }
    checkPolicyDigest ??= prior.checkPolicyDigest;
    managed = true;
    if (previousHooksPath === directory || lstatSync(directory, { throwIfNoEntry: false })) {
      directory += `-owner-${digest({ node, runtime, enrollment, policy: checkPolicyDigest ?? null }).slice(7, 31)}`;
    }
  }
  assertAdoptableHooks(oldDirectory, managed);
  let worktreeConfig = false;
  try { worktreeConfig = git(root, ["config", "--bool", "extensions.worktreeConfig"], isolated) === "true"; }
  catch (error) { if ((error as { status?: number }).status !== 1) throw error; }
  if (enrollment.linked && !worktreeConfig) throw new Error("desktop-worktree-local-hook-config-required");
  const registration: DesktopHookRegistration = { version: 1, enrollment, runtime, directory,
    node, previousHooksPath, ...(checkPolicyDigest === undefined ? {} : { checkPolicyDigest }) };
  publishHookRegistration(registration);
  publishIdentity();
  if (configured(root, false, isolated) !== previousHooksPath) throw new Error("desktop-hook-owner-changed");
  if (checkPolicyDigest !== undefined) bindRepositoryCheckPolicy(enrollment, checkPolicyDigest);
  git(root, ["config", worktreeConfig ? "--worktree" : "--local", "core.hooksPath", directory], isolated);
  return inspectDesktopHooks(root, runtime, isolated);
}

/** Publish complete generated hooks before Git can refer to the directory. */
function publishHookRegistration(registration: DesktopHookRegistration) {
  const { directory } = registration, parent = dirname(directory);
  if (!lstatSync(directory, { throwIfNoEntry: false })) {
    const temporary = mkdtempSync(join(parent, ".hooks-"));
    try {
      durableJson(join(temporary, "registration.json"), registration);
      for (const hook of GIT_HOOKS) {
        const path = join(temporary, hook);
        writeFileSync(path, hookText(registration, hook), { flag: "wx", mode: 0o700, flush: true });
      }
      const prepared = openSync(temporary, "r");
      try { fsyncSync(prepared); } finally { closeSync(prepared); }
      try { renameSync(temporary, directory); }
      catch (error) { if (!["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
      const fd = openSync(parent, "r");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    } finally { rmSync(temporary, { recursive: true, force: true }); }
  }
  if (realpathSync(directory) !== directory) throw new Error("desktop-hook-directory-alias");
  if (!existsDesktopRegistration(directory)) throw new Error("desktop-hook-preparation-incomplete");
  const prior = JSON.parse(narrativeFile(directory, "registration.json")) as DesktopHookRegistration;
  // The original pointer records first publication. It does not change ownership if this set is reused.
  if (digest({ ...prior, previousHooksPath: registration.previousHooksPath }) !== digest(registration))
    throw new Error("desktop-hook-registration-mismatch");
  assertGeneratedHooks(registration, true);
}

function existsDesktopRegistration(directory: string) {
  try { return lstatSync(join(directory, "registration.json")).isFile(); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}

/** Native Git invokes the canonical hook handler under the registered central generation. */
export async function desktopGitHook(registrationPath: string, hook: string, args: string[], launcherPolicy?: string) {
  if (!GIT_HOOKS.includes(hook as GitHook)) throw new Error("desktop-hook-unsupported");
  const commitHook = hook === "pre-commit" || hook === "commit-msg";
  const checkSandbox = launcherPolicy !== undefined && !commitHook ? undefined : desktopCheckSandboxFromEnvironment();
  const root = realpathSync(process.cwd());
  const claimed = readHookRegistration(root, checkSandbox !== undefined);
  if (registrationPath !== join(claimed.directory, "registration.json") || claimed.node !== realpathSync(process.execPath))
    throw new Error("desktop-hook-path-mismatch");
  assertGeneratedHooks(claimed, checkSandbox !== undefined);
  if (validateDesktopCheckPolicyDigest(claimed.checkPolicyDigest) !== launcherPolicy)
    throw new Error("desktop-check-policy-registration-changed");
  if (launcherPolicy !== undefined && commitHook) {
    requireDesktopCheckPolicy(launcherPolicy, checkSandbox);
    assertDesktopGitHookEnvironment(root);
  }
  if (checkSandbox !== undefined) assertDesktopGitConfiguration(root);
  const registry = new RuntimeGenerations(claimed.runtime.registry);
  const reader = { kind: "desktop" as const, registry: claimed.runtime.registry,
    ...registry.acquire(`desktop-hook:${hook}:${process.pid}`) };
  try {
    const actual = desktopRuntimeFromReader(root, reader);
    if (digest(actual) !== digest({ ...claimed.runtime, root })) throw new Error("desktop-hook-generation-changed");
    const { registration, enrollment } = inspectHookConfiguration(root, actual, checkSandbox !== undefined);
    if (registrationPath !== join(registration.directory, "registration.json")) throw new Error("desktop-hook-path-mismatch");
    if (registration.checkPolicyDigest !== launcherPolicy) throw new Error("desktop-check-policy-registration-changed");
    return await withDesktopRuntime(actual.root, reader, () => withEnrolledWorkContext(enrollment.context,
      enrollment.database, () => main(["hook", hook, ...args])), checkSandbox,
      checkSandbox === undefined ? undefined : desktopCheckToolsFromHook());
  } finally { try { registry.release(reader.token, reader.owner); } finally { registry.close(); } }
}
