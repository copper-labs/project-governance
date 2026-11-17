/** Move a checked candidate into a managed checkout while Git holds the two confirmed refs. */
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { DESKTOP_GIT_EXECUTABLE, assertDesktopGitConfiguration, desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { assertCleanIntegrationFiles, cleanIntegrationTip, type DesktopIntegrationTip } from "./desktop-integration.ts";

const env = desktopGitEnvironment({});
const refOid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const operationId = /^[a-f0-9-]{36}$/u;

function git(root: string, args: string[], input?: Buffer) {
  return execFileSync(DESKTOP_GIT_EXECUTABLE, args, { cwd: root, env: { ...env, GIT_OPTIONAL_LOCKS: "0" }, input, timeout: 60_000,
    maxBuffer: 128 * 1024 * 1024, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
}

interface Update { operation: string; source: DesktopIntegrationTip; target: DesktopIntegrationTip; commit: string; tree: string }

function prepare(update: Update) {
  const { operation, source, target, commit, tree } = update;
  if (!operationId.test(operation) || ![source.commit, target.commit, commit, tree].every(oid => refOid.test(oid)) ||
      !source.ref.startsWith("refs/heads/") || !target.ref.startsWith("refs/heads/") || /[\s\x00-\x1f\x7f]/u.test(source.ref + target.ref))
    throw new Error("desktop-integration-apply-input-invalid");
  const from = cleanIntegrationTip(target, "target"), origin = cleanIntegrationTip(source, "source");
  if (from.text("rev-parse", "--path-format=absolute", "--git-common-dir") !== origin.text("rev-parse", "--path-format=absolute", "--git-common-dir"))
    throw new Error("desktop-integration-repository-mismatch");
  if (from.text("rev-parse", `${commit}^{tree}`) !== tree) throw new Error("desktop-integration-apply-tree-changed");
  from.git("merge-base", "--is-ancestor", target.commit, commit);
  from.git("merge-base", "--is-ancestor", source.commit, commit);
  // Binary and mode changes are included. Git apply checks both the index and the working files.
  return git(target.root, ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--binary", "--full-index", target.commit, commit, "--"]);
}

/** An ignored or untracked path can obstruct a change without appearing in Git status. */
export function assertNoLocalCollision({ target, commit }: Pick<Update, "target" | "commit">) {
  const paths = (...args: string[]) => new TextDecoder("utf-8", { fatal: true }).decode(git(target.root, args)).split("\0").filter(Boolean)
    .map(path => path.replace(/\/$/u, "").normalize("NFD").toLowerCase());
  const changed = new Set(paths("diff", "--name-only", "--no-renames", "-z", target.commit, commit, "--"));
  const parents = (path: string) => path.split("/").slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join("/"));
  const changedParents = new Set([...changed].flatMap(parents));
  if (paths("ls-files", "--others", "--directory", "-z").some(path => changed.has(path) || changedParents.has(path) || parents(path).some(parent => changed.has(parent))))
    throw new Error("desktop-integration-local-file-collision");
}

async function updateRefs(update: Update, apply: () => void) {
  const { target, source, commit, operation } = update;
  // The normal hooks checked the candidate. This plumbing command adds no project hook execution.
  const child = spawn(DESKTOP_GIT_EXECUTABLE, ["-c", "core.hooksPath=/dev/null", "update-ref", "--create-reflog", "-m", `desktop integration ${operation}`, "--stdin"], {
    cwd: target.root, env, stdio: ["pipe", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  // A missing Git executable or closed stdin is observed via the acknowledged transaction and exit.
  child.stdin.on("error", () => {});
  let diagnostics = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { diagnostics = (diagnostics + chunk).slice(-8192); });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  let committing = false;
  try {
    child.stdin.write(`start\nverify ${source.ref} ${source.commit}\nupdate HEAD ${commit} ${target.commit}\nprepare\n`);
    if ((await lines.next()).value !== "start: ok" || (await lines.next()).value !== "prepare: ok") {
      throw new Error(`desktop-integration-ref-changed${diagnostics ? `\n${diagnostics.trim()}` : ""}`);
    }
    // Updating HEAD lets Git hold the checked-out ref and HEAD itself. Confirm the symbolic target
    // after taking those locks, before a file is eligible to change.
    if (git(target.root, ["symbolic-ref", "HEAD"]).toString().trim() !== target.ref)
      throw new Error("desktop-integration-target-changed");
    apply();
    committing = true;
    child.stdin.end("commit\n");
    if ((await lines.next()).value !== "commit: ok" || (await closed)[0] !== 0)
      throw new Error("desktop-integration-destination-unresolved");
  } finally {
    if (!committing && !child.stdin.writableEnded) child.stdin.end("abort\n");
    // Ensure Git has released any locks before the owner reads back the destination.
    await closed.catch(() => {});
  }
}

export async function applyDesktopIntegration(update: Update, markWriting: () => void) {
  const patch = prepare(update), { target, commit, tree } = update;
  await updateRefs(update, () => {
    assertDesktopGitConfiguration(target.root);
    assertCleanIntegrationFiles((...args) => git(target.root, args), "target");
    // The ref transaction fences Git refs. An external editor or build can still race file writes.
    assertNoLocalCollision(update);
    markWriting();
    git(target.root, ["apply", "--index", "--binary", "--allow-empty", "--whitespace=nowarn", "-"], patch);
    if (git(target.root, ["write-tree"]).toString().trim() !== tree)
      throw new Error("desktop-integration-destination-unresolved");
  });
  verifyDesktopIntegrationApplied(update);
  return { commit, tree };
}

/** The exact native reflog entry distinguishes this operation from another writer landing the same commit. */
export function verifyDesktopIntegrationApplied({ target, commit, tree, operation }: Update) {
  assertDesktopGitConfiguration(target.root);
  const read = (...args: string[]) => git(target.root, args).toString("utf8").trim();
  if (read("symbolic-ref", "HEAD") !== target.ref || read("rev-parse", "HEAD^{commit}", "HEAD^{tree}") !== `${commit}\n${tree}` ||
      read("reflog", "show", "-1", "--format=%H%x00%gs", target.ref) !== `${commit}\0desktop integration ${operation}`)
    throw new Error("desktop-integration-destination-unresolved");
}

/** A previous write can be superseded even when the checkout now matches the original tip. */
export function hasIntegrationReflogEntry({ target, operation }: Pick<Update, "target" | "operation">) {
  if (!operationId.test(operation)) throw new Error("desktop-integration-apply-input-invalid");
  return git(target.root, ["reflog", "show", "-1", "--format=%H", `--grep-reflog=^desktop integration ${operation}$`, target.ref]).length > 0;
}
