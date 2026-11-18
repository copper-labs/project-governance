/** Compare exact branch tips for the trusted desktop preview without updating either checkout. */
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { assertDesktopGitConfiguration, DESKTOP_GIT_EXECUTABLE, desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { gitOperationAdmission } from "./git-operation-admission.ts";

export interface DesktopIntegrationTip {
  root: string;
  ref: string;
  commit: string;
}

type IntegrationDisposition = { disposition: "already-integrated" | "fast-forward" | "merge"; tree: string } |
  { disposition: "conflict"; paths: string[]; pathCount: number } | { disposition: "unrelated" };

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const environment = { ...desktopGitEnvironment({}), GIT_OPTIONAL_LOCKS: "0" };
type IntegrationSide = "target" | "source" | "candidate";

/** Can be reused while the integration owns HEAD.lock. This query never refreshes the index. */
export function assertCleanIntegrationFiles(git: (...args: string[]) => Buffer, side: IntegrationSide) {
  const tracked = git("ls-files", "-v", "-z").toString("utf8").split("\0");
  const index = git("ls-files", "--stage", "-z").toString("utf8").split("\0");
  if (index.some(entry => entry.startsWith("160000 "))) throw new Error("desktop-integration-submodules-unavailable");
  if (tracked.some(entry => /^[Sa-z] /u.test(entry)) ||
      git("status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=all").length)
    throw new Error(`desktop-integration-${side}-dirty`);
}

export function inspectDesktopBranchCheckout(tip: DesktopIntegrationTip, side: IntegrationSide, ownedLock?: string) {
  assertDesktopGitConfiguration(tip.root);
  const git = gitOperationAdmission(tip.root, environment, DESKTOP_GIT_EXECUTABLE);
  if (git.root !== tip.root || git.branch !== tip.ref || git.head !== tip.commit)
    throw new Error(`desktop-integration-${side}-changed`);
  const entries = git.git("worktree", "list", "--porcelain", "-z").toString("utf8").split("\0\0");
  const owners = entries.filter(entry => entry.split("\0").includes(`branch ${tip.ref}`));
  if (owners.length !== 1 || !owners[0]?.startsWith(`worktree ${tip.root}\0`) ||
      owners[0].split("\0").some(field => /^(?:locked|prunable)(?: |$)/u.test(field) &&
        !(ownedLock && field === `locked ${ownedLock}`)))
    throw new Error(`desktop-integration-${side}-unavailable`);
  return git;
}

export function cleanIntegrationTip(tip: DesktopIntegrationTip, side: IntegrationSide, ownedLock?: string) {
  const checkout = inspectDesktopBranchCheckout(tip, side, ownedLock);
  assertCleanIntegrationFiles(checkout.git, side);
  return checkout;
}

function comparison(root: string, args: string[]) {
  const result = spawnSync(DESKTOP_GIT_EXECUTABLE, args, { cwd: root, env: environment,
    timeout: 15000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  if (result.error || (result.status !== 0 && result.status !== 1)) throw new Error("desktop-integration-comparison-unavailable");
  return result;
}

function compareTips(target: DesktopIntegrationTip, source: DesktopIntegrationTip,
  git: ReturnType<typeof cleanIntegrationTip>): IntegrationDisposition {
  const isAncestor = (ancestor: string, descendant: string) => comparison(target.root, ["merge-base", "--is-ancestor", ancestor, descendant]).status === 0;
  if (isAncestor(source.commit, target.commit))
    return { disposition: "already-integrated", tree: git.text("rev-parse", `${target.commit}^{tree}`) };
  if (isAncestor(target.commit, source.commit))
    return { disposition: "fast-forward", tree: git.text("rev-parse", `${source.commit}^{tree}`) };
  if (comparison(target.root, ["merge-base", target.commit, source.commit]).status === 1)
    return { disposition: "unrelated" };
  const merged = comparison(target.root, ["merge-tree", "--write-tree", "--no-messages", "--name-only", "-z", target.commit, source.commit]);
  const [tree, ...records] = merged.stdout.toString("latin1").split("\0");
  if (!tree || !oid.test(tree) || records.pop() !== "" || (merged.status === 0 && records.length))
    throw new Error("desktop-integration-comparison-unavailable");
  if (merged.status === 0) return { disposition: "merge", tree };
  // Keep path text out of executable Git arguments and bound it for display.
  const unique = [...new Set(records.filter(Boolean))];
  const paths = unique.slice(0, 20).map(path => Buffer.from(path, "latin1").toString("utf8").replace(/[\x00-\x1f\x7f]/gu, "�").slice(0, 512));
  return { disposition: "conflict", paths, pathCount: unique.length };
}

/** Compare exact commits. Git may write immutable tree objects but leaves refs, indexes and files alone. */
export function planDesktopIntegration(target: DesktopIntegrationTip, source: DesktopIntegrationTip) {
  if (target.root === source.root || target.ref === source.ref || [target, source].some(tip =>
    !tip.ref.startsWith("refs/heads/") || !oid.test(tip.commit))) throw new Error("desktop-integration-input-invalid");
  const targetGit = cleanIntegrationTip(target, "target"), sourceGit = cleanIntegrationTip(source, "source");
  const common = targetGit.text("rev-parse", "--path-format=absolute", "--git-common-dir");
  if (common !== sourceGit.text("rev-parse", "--path-format=absolute", "--git-common-dir"))
    throw new Error("desktop-integration-repository-mismatch");
  if (lstatSync(join(common, "info", "grafts"), { throwIfNoEntry: false }))
    throw new Error("desktop-integration-grafted-history-unavailable");
  const result = compareTips(target, source, targetGit);
  cleanIntegrationTip(target, "target");
  cleanIntegrationTip(source, "source");
  return { ...result, target, source };
}
