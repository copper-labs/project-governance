/** The desktop release and native evidence owners bind the same clean staged Git tree. */
import { execFileSync } from "node:child_process";
import { assertDesktopGitConfiguration, DESKTOP_GIT_EXECUTABLE, desktopGitEnvironment } from "./desktop-git-configuration.ts";

const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
export type StagedCandidate = { head: string; tree: string };

export function desktopStagedGit(workspace: string, args: readonly string[], maxBuffer = 16 * 1024 * 1024) {
  return execFileSync(DESKTOP_GIT_EXECUTABLE, args, { cwd: workspace, env: desktopGitEnvironment({}),
    encoding: "utf8", timeout: 10000, maxBuffer });
}

export function desktopStagedCandidate(workspace: string): StagedCandidate {
  assertDesktopGitConfiguration(workspace);
  const git = (...args: string[]) => desktopStagedGit(workspace, args).trim();
  const head = git("rev-parse", "--verify", "HEAD^{commit}"), tree = git("write-tree");
  if (!objectId.test(head) || !objectId.test(tree) || git("ls-files", "-v", "-z").split("\0").some(line => /^[Sa-z] /u.test(line)) ||
      git("ls-files", "--others", "-z", "--") || git("ls-files", "--stage").split("\n").some(line => /^(?:120000|160000) /u.test(line)))
    throw new Error("desktop-staged-candidate-unavailable");
  git("diff", "--quiet", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", "--");
  if (git("rev-parse", "--verify", "HEAD^{commit}") !== head || git("write-tree") !== tree)
    throw new Error("desktop-staged-candidate-unavailable");
  return { head, tree };
}
