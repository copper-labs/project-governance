/** Admit only non-executable repository settings for desktop-managed Git work.
 * Read the actual checkout configuration without following includes or using inherited Git settings. */
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const MAX_CONFIGURATION_BYTES = 256 * 1024;
const GIT = "/usr/bin/git";
const parserEnvironment = { PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
export const DESKTOP_GIT_CONFIGURATION_REFUSED = "desktop-git-configuration-refused";
export const DESKTOP_GIT_CONFIGURATION_UNAVAILABLE = "desktop-git-configuration-unavailable";
export const DESKTOP_GIT_IDENTITY_REQUIRED = "desktop-git-identity-required";
export const DESKTOP_GIT_HOOKS_REFUSED = "desktop-git-hooks-refused";
export const DESKTOP_GIT_ENVIRONMENT_REFUSED = "desktop-git-environment-refused";
export const DESKTOP_GIT_REFUSALS = [DESKTOP_GIT_CONFIGURATION_REFUSED, DESKTOP_GIT_CONFIGURATION_UNAVAILABLE,
  DESKTOP_GIT_IDENTITY_REQUIRED, DESKTOP_GIT_HOOKS_REFUSED, DESKTOP_GIT_ENVIRONMENT_REFUSED] as readonly string[];
export const DESKTOP_GIT_EXECUTABLE = GIT;
const boolean = /^(?:true|false|yes|no|on|off|1|0)?$/iu;
const enabled = /^(?:true|yes|on|1)?$/iu;
const settings = new Map<string, RegExp>([
  ["core.repositoryformatversion", /^[01]$/u],
  ["core.filemode", boolean],
  ["core.bare", /^(?:false|no|off|0)$/iu],
  ["core.logallrefupdates", /^(?:true|false|yes|no|on|off|1|0|always)?$/iu],
  ["core.ignorecase", boolean],
  ["core.precomposeunicode", boolean],
  ["core.symlinks", boolean],
  ["core.quotepath", boolean],
  ["core.autocrlf", /^(?:true|false|yes|no|on|off|1|0|input)?$/iu],
  ["core.eol", /^(?:lf|crlf|native)$/iu],
  ["core.hookspath", /^.+$/u], // The commit owner verifies the actual registered hook path and bytes.
  ["extensions.worktreeconfig", boolean],
  ["extensions.objectformat", /^(?:sha1|sha256)$/u],
  ["commit.gpgsign", /^(?:false|no|off|0)$/iu],
  ["user.name", /^.+$/u],
  ["user.email", /^.+$/u],
]);
const routingSetting = /^(?:branch\..+\.(?:remote|merge|pushremote|vscode-merge-base)|remote\..+\.(?:url|pushurl|fetch|push))$/u;

class GitConfigurationRefusal extends Error {}
function refused(): never { throw new GitConfigurationRefusal(DESKTOP_GIT_CONFIGURATION_REFUSED); }

function readGitFile(path: string, optional = false): Buffer | undefined {
  const before = lstatSync(path, { throwIfNoEntry: false });
  if (!before && optional) return undefined;
  if (!before?.isFile() || before.nlink !== 1 || before.size > MAX_CONFIGURATION_BYTES) refused();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) throw new Error("Git configuration moved during inspection");
    const bytes = Buffer.alloc(opened.size);
    const received = readSync(fd, bytes);
    const after = fstatSync(fd);
    if (received !== opened.size || after.size !== opened.size || after.ctimeMs !== opened.ctimeMs) throw new Error("Git configuration changed during inspection");
    return bytes;
  } finally { closeSync(fd); }
}

function gitFileLine(path: string): string {
  const value = new TextDecoder("utf-8", { fatal: true }).decode(readGitFile(path)).replace(/\r?\n$/u, "");
  if (!value || /[\x00-\x1f\x7f]/u.test(value)) refused();
  return value;
}

function inspectCheckout(workspace: string, previousWorkspace?: string) {
  const dotgit = join(realpathSync(workspace), ".git"), entry = lstatSync(dotgit);
  if (entry.isDirectory()) {
    if (lstatSync(join(dotgit, "commondir"), { throwIfNoEntry: false })) refused();
    return { common: dotgit, admin: dotgit, backlink: dotgit };
  }
  const pointer = gitFileLine(dotgit);
  if (!pointer.startsWith("gitdir: ")) refused();
  const admin = resolve(dirname(dotgit), pointer.slice("gitdir: ".length));
  const common = resolve(admin, gitFileLine(join(admin, "commondir")));
  const backlink = resolve(admin, gitFileLine(join(admin, "gitdir")));
  if (realpathSync(admin) !== admin || realpathSync(common) !== common || dirname(admin) !== join(common, "worktrees") ||
      backlink !== dotgit && (!previousWorkspace || backlink !== join(previousWorkspace, ".git"))) refused();
  return { common, admin, backlink };
}

/** Read the exact interrupted move without executing Git or allowing a third backlink. */
export function desktopWorktreeRelocationPending(workspace: string, previousWorkspace: string, common: string, admin: string) {
  const link = inspectCheckout(workspace, previousWorkspace);
  return link.common === common && link.admin === admin && link.backlink === join(previousWorkspace, ".git");
}

export function desktopAbsentWorktreeRegistration(workspace: string, common: string, admin: string) {
  return dirname(admin) === join(common, "worktrees") && realpathSync(admin) === admin &&
    resolve(admin, gitFileLine(join(admin, "commondir"))) === common &&
    resolve(admin, gitFileLine(join(admin, "gitdir"))) === join(workspace, ".git");
}

export function desktopWorktreeLockReason(admin: string) {
  return readGitFile(join(admin, "locked"), true)?.toString("utf8").replace(/\n$/u, "");
}

function inspectConfig(bytes: Buffer): boolean {
  const parsed = execFileSync(GIT, ["config", "--file", "-", "--no-includes", "--null", "--list"], {
    cwd: "/", env: parserEnvironment, input: bytes, timeout: 5000, maxBuffer: MAX_CONFIGURATION_BYTES * 2,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let worktreeConfig = false;
  for (const entry of new TextDecoder("utf-8", { fatal: true }).decode(parsed).split("\0").filter(Boolean)) {
    const newline = entry.indexOf("\n");
    const key = newline < 0 ? entry : entry.slice(0, newline), value = newline < 0 ? "" : entry.slice(newline + 1);
    if (/[\x00-\x1f\x7f]/u.test(key + value) ||
        !(settings.get(key)?.test(value) ?? routingSetting.test(key))) refused();
    if (key === "extensions.worktreeconfig") worktreeConfig = enabled.test(value);
  }
  return worktreeConfig;
}

export function assertDesktopGitConfiguration(workspace: string): void {
  try {
    const { common, admin } = inspectCheckout(workspace);
    if (inspectConfig(readGitFile(join(common, "config"))!)) {
      const local = readGitFile(join(admin, "config.worktree"), true);
      if (local) inspectConfig(local);
    }
  } catch (error) {
    if (error instanceof GitConfigurationRefusal) throw error;
    throw new Error(DESKTOP_GIT_CONFIGURATION_UNAVAILABLE);
  }
}

export function isDesktopGitOverride(name: string): boolean {
  return name.startsWith("GIT_") || /^XCRUN_/iu.test(name) || ["DEVELOPER_DIR", "SDKROOT", "TOOLCHAINS"].includes(name);
}

/** Remove overrides that could select other configuration, metadata, or helper executables. */
export function desktopGitEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [name, value] of Object.entries(environment)) {
    if (value !== undefined && !isDesktopGitOverride(name)) clean[name] = value;
  }
  return { ...clean, ...parserEnvironment, PATH: `${parserEnvironment.PATH}${clean.PATH ? ":" + clean.PATH : ""}`,
    GIT_ATTR_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1",
    GIT_CONFIG_COUNT: "5", GIT_CONFIG_KEY_0: "maintenance.auto", GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "gc.auto", GIT_CONFIG_VALUE_1: "0", GIT_CONFIG_KEY_2: "user.useConfigOnly", GIT_CONFIG_VALUE_2: "true",
    GIT_CONFIG_KEY_3: "core.attributesFile", GIT_CONFIG_VALUE_3: "/dev/null",
    GIT_CONFIG_KEY_4: "core.excludesFile", GIT_CONFIG_VALUE_4: "/dev/null" };
}

export function assertDesktopGitEnvironment(environment: NodeJS.ProcessEnv = process.env): void {
  const { PATH: prefix, ...expected } = desktopGitEnvironment({});
  if ((environment.PATH !== prefix && !environment.PATH?.startsWith(prefix + ":")) ||
      Object.entries(expected).some(([name, value]) => environment[name] !== value) ||
      Object.keys(environment).some(name => isDesktopGitOverride(name) && !Object.hasOwn(expected, name)))
    throw new Error(DESKTOP_GIT_ENVIRONMENT_REFUSED);
}

/** Git adds its own temporary index for selected commits. Keep that candidate bound to the checkout. */
export function assertDesktopGitHookEnvironment(workspace: string): void {
  const { admin } = inspectCheckout(workspace);
  const environment = { ...process.env };
  if (environment.GIT_DIR !== undefined && resolve(workspace, environment.GIT_DIR) !== admin)
    throw new Error(DESKTOP_GIT_ENVIRONMENT_REFUSED);
  const index = environment.GIT_INDEX_FILE;
  if (index !== undefined) {
    const path = index && resolve(workspace, index);
    const file = path ? lstatSync(path, { throwIfNoEntry: false }) : undefined;
    if (!path || dirname(path) !== admin || !/^(?:index(?:\.lock)?|next-index-[0-9]+\.lock)$/u.test(basename(path)) || !file?.isFile() || file.nlink !== 1)
      throw new Error(DESKTOP_GIT_ENVIRONMENT_REFUSED);
  }
  // Git prepends its helper directory to PATH before invoking a hook.
  const helperPrefix = environment.GIT_EXEC_PATH ? environment.GIT_EXEC_PATH + ":" : undefined;
  if (helperPrefix && environment.PATH?.startsWith(helperPrefix)) environment.PATH = environment.PATH.slice(helperPrefix.length);
  for (const name of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_EXEC_PATH", "GIT_AUTHOR_DATE", "GIT_AUTHOR_EMAIL", "GIT_AUTHOR_NAME", "GIT_EDITOR", "GIT_PREFIX", "GIT_REFLOG_ACTION", "SDKROOT"])
    delete environment[name];
  assertDesktopGitEnvironment(environment);
  // A hook uses the fixed system Git again.
  process.env.PATH = environment.PATH!;
  delete process.env.GIT_EXEC_PATH;
  delete process.env.GIT_REFLOG_ACTION;
  delete process.env.SDKROOT;
}

export function assertDesktopGitIdentity(workspace: string): void {
  try {
    for (const identity of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
      execFileSync(GIT, ["var", identity], { cwd: workspace, env: desktopGitEnvironment({}),
        timeout: 5000, maxBuffer: 4096, stdio: ["ignore", "pipe", "pipe"] });
    }
  } catch { throw new Error(DESKTOP_GIT_IDENTITY_REQUIRED); }
}
