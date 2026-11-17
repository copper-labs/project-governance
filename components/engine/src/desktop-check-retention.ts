/** Trusted G1 storage calls bind to the running controller and its private evidence root. */
import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative } from "node:path";
import { checkRunRoot } from "./check-run.ts";
import { checkPayloadDirectory } from "./check-payload.ts";
import { applyCheckPayloadRetention, CheckRetentionPreviewChanged, previewCheckPayloadRetention } from "./check-payload-policy.ts";
import { activeDesktopRuntime, desktopRuntimeCheckSandbox } from "./desktop-runtime.ts";
import { assertDesktopGitConfiguration, assertDesktopGitEnvironment, DESKTOP_GIT_EXECUTABLE, desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { requireDesktopCheckPolicy } from "./desktop-check-sandbox.ts";
import { inspectDesktopHooks } from "./desktop-hooks.ts";
import type { DesktopEnrollment } from "./desktop-api-v1.ts";

export const desktopRetentionOperations = ["check.retention.preview", "check.retention.apply"] as const;
type RetentionOperation = typeof desktopRetentionOperations[number];
export function isDesktopRetentionOperation(operation: unknown): operation is RetentionOperation {
  return desktopRetentionOperations.some(value => value === operation);
}

export const desktopRetentionRefusals = ["desktop-retention-request-invalid", "desktop-retention-unavailable", "desktop-retention-preview-changed"] as const;
type Refusal = typeof desktopRetentionRefusals[number];
type Result = { state: "empty" } | ({ state: "preview" } & ReturnType<typeof previewCheckPayloadRetention>) |
  ({ state: "applied" } & ReturnType<typeof applyCheckPayloadRetention>);
export type DesktopRetentionReply = { status: "succeeded"; result: Result; error?: never } |
  { status: "failed"; error: { code: Refusal }; result?: never };
const refused = (code: Refusal) => ({ status: "failed" as const, error: { code } });

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return path === "" || (path !== ".." && !path.startsWith("../") && !isAbsolute(path));
}

function checkoutRoots(workspace: string) {
  const rows = execFileSync(DESKTOP_GIT_EXECUTABLE, ["-C", workspace, "worktree", "list", "--porcelain", "-z"], {
    encoding: "utf8", timeout: 5000, maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], env: desktopGitEnvironment({}),
  }).split("\0").filter(row => row.startsWith("worktree ")).map(row => row.slice("worktree ".length));
  if (!rows.length || rows.some(path => !isAbsolute(path))) throw new Error("Worktree roots are unconfirmed");
  return rows.map(path => {
    try { return realpathSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return path; throw error; }
  });
}

function retentionScope(binding: DesktopEnrollment) {
  const workspace = binding.context.worktree;
  const runtime = activeDesktopRuntime(workspace), profile = desktopRuntimeCheckSandbox();
  if (!runtime || !profile) throw new Error("Retention requires the isolated desktop controller");
  assertDesktopGitEnvironment();
  assertDesktopGitConfiguration(workspace);
  const hooks = inspectDesktopHooks(workspace, runtime, true);
  if (!hooks.checkPolicyDigest) throw new Error("Retention requires the registered check policy");
  requireDesktopCheckPolicy(hooks.checkPolicyDigest, profile);
  const state = process.env.XDG_STATE_HOME;
  if (!state || !isAbsolute(state) || realpathSync(state) !== state || dirname(state) === state)
    throw new Error("Retention requires private desktop storage");
  checkPayloadDirectory(state);
  for (const protectedPath of [workspace, binding.commonDirectory, runtime.directory, runtime.registry, ...checkoutRoots(workspace)]) {
    if (contains(state, protectedPath) || contains(protectedPath, state))
      throw new Error("Retention storage overlaps protected state");
  }
  const root = checkRunRoot(), parent = dirname(root);
  for (const directory of [parent, root]) {
    if (!lstatSync(directory, { throwIfNoEntry: false })) return null;
    checkPayloadDirectory(directory);
  }
  return { root, workspace, registry: runtime.registry };
}

/** Parameters carry the reviewed identity only. Callers cannot provide paths, runs, dates or limits. */
export function desktopCheckRetentionOperation(binding: DesktopEnrollment, input: Record<string, unknown>, operation: RetentionOperation): DesktopRetentionReply {
  const preview = operation === "check.retention.preview";
  const params = input.params;
  if (input.taskId !== undefined || input.expectedRevision !== undefined || !params || typeof params !== "object" || Array.isArray(params))
    return refused("desktop-retention-request-invalid");
  const keys = Object.keys(params);
  const identity = (params as Record<string, unknown>).preview;
  if (preview ? keys.length !== 0 : keys.length !== 1 || typeof identity !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(identity))
    return refused("desktop-retention-request-invalid");
  let scope: ReturnType<typeof retentionScope>;
  try { scope = retentionScope(binding); }
  catch { return refused("desktop-retention-unavailable"); }
  if (preview) {
    if (!scope) return { status: "succeeded" as const, result: { state: "empty" as const } };
    try {
      return { status: "succeeded" as const, result: { state: "preview" as const, ...previewCheckPayloadRetention(scope) } };
    } catch { return refused("desktop-retention-unavailable"); }
  }
  if (!scope) return refused("desktop-retention-preview-changed");
  try {
    const applied = applyCheckPayloadRetention({ ...scope, preview: identity as string });
    return { status: "succeeded" as const,
      result: { state: "applied" as const, ...applied, results: applied.results.map(row => row.state === "deferred"
        ? { state: row.state, runId: row.runId, reason: "retirement-unconfirmed" } : row) } };
  } catch (error) {
    if (error instanceof CheckRetentionPreviewChanged) return refused("desktop-retention-preview-changed");
    throw error;
  }
}
