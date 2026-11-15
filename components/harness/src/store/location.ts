/** Resolve canonical task storage and worktree identity for CLI and enrolled host operations.
 * Trusted async bindings prevent a desktop call from rediscovering another project store. */
import { AsyncLocalStorage } from "node:async_hooks";
import { spawnSync } from "node:child_process";
import { resolve, join, isAbsolute } from "node:path";
import { statSync, realpathSync } from "node:fs";
/** A trusted adapter binds one canonical project store for the whole async operation. */
const enrolledContext = new AsyncLocalStorage<{ context: WorkContext; database: string }>();
export function withEnrolledWorkContext<T>(context: WorkContext, database: string, operation: () => T): T {
    if (!isAbsolute(context.worktree) || !isAbsolute(database) || !context.locator.startsWith("fs:"))
        throw new Error("Invalid enrolled work context");
    return enrolledContext.run({ context: { ...context }, database }, operation);
}
function explicitContext(cwd: string) {
    const bound = enrolledContext.getStore();
    if (bound && realpathSync(cwd) !== bound.context.worktree) throw new Error("Enrolled worktree mismatch");
    return bound;
}
/** Identity reads may inherit their caller's whole-operation deadline; no separate clock is added. */
function identityGit(cwd: string, args: string[], deadlineAt?: number) {
    const timeout = deadlineAt === undefined ? undefined : Math.ceil(deadlineAt - performance.now());
    if (timeout !== undefined && timeout <= 0) throw new Error("Worktree identity deadline exceeded");
    const result = spawnSync("git", args, { cwd, encoding: "utf8", ...(timeout === undefined ? {} : { timeout }) });
    if (deadlineAt !== undefined && (performance.now() >= deadlineAt || (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT"))
        throw new Error("Worktree identity deadline exceeded");
    return result;
}
export function defaultDbPath(cwd: string, deadlineAt?: number): string {
    const bound = explicitContext(cwd);
    if (bound) return bound.database;
    const r = identityGit(cwd, ["rev-parse", "--git-common-dir"], deadlineAt);
    return r.status === 0 ? join(isAbsolute(r.stdout.trim()) ? r.stdout.trim() : resolve(cwd, r.stdout.trim()), "harness", "harness.db") : resolve(cwd, ".harness", "harness.db");
}
export interface WorkContext {
    worktree: string;
    branch: string | null;
    locator: string;
}
export function workContext(cwd: string, deadlineAt?: number): WorkContext {
    const bound = explicitContext(cwd);
    if (bound) return { ...bound.context };
    const git = (args: string[]) => identityGit(cwd, args, deadlineAt);
    const top = git(["rev-parse", "--show-toplevel"]), branch = git(["symbolic-ref", "--short", "-q", "HEAD"]), admin = git(["rev-parse", "--absolute-git-dir"]);
    const worktree = realpathSync(top.status === 0 ? top.stdout.trim() : cwd);
    const st = statSync(admin.status === 0 ? admin.stdout.trim() : worktree);
    // The local filesystem identity survives path moves and changes on checkout recreation.
    return { worktree, branch: branch.status === 0 ? branch.stdout.trim() : null, locator: `fs:${st.dev}:${st.ino}:${st.birthtimeMs}` };
}
/** Missing host identity is unknown. A subprocess PID is never a conversation identity. */
export function sessionId(explicit?: string): string | null {
    return explicit?.trim() || process.env["HARNESS_SESSION"]?.trim() || process.env["CODEX_THREAD_ID"]?.trim() || null;
}
