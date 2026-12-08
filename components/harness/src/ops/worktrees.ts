import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, lstatSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { resourceRegistryPath } from "../store/resource-location.ts";
import { DatabaseSync } from "node:sqlite";
import { filesystemLocator } from "../store/location.ts";
import { resolveTarget } from "./authority.ts";

function missing(error: unknown) { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }
/** A registration may survive while something unrelated occupies its old path. */
function pointsToAdmin(path: string, admin: string) {
    try {
        const pointer = readFileSync(join(path, ".git"), "utf8").replace(/\r?\n$/u, "");
        return pointer.startsWith("gitdir: ") && realpathSync(resolve(path, pointer.slice(8))) === admin;
    } catch { return false; }
}
function identity(path: string) { return filesystemLocator(statSync(path)); }

export interface Ownership {
    locator: string; admin: string; commonId: string; path: string; task: string; createdHead: string; createdBranch: string | null;
    state: "claimed" | "ready" | "kept" | "offered"; reason: string; until: string | null; recipient: string | null;
}

/** A missing external checkout still has a local registration. Only retire a confirmed missing/replaced registration. */
function outstanding(record: Ownership, storeDirectory: string | null): boolean {
    try {
        const original = dirname(dirname(record.admin));
        const local = storeDirectory ? dirname(storeDirectory) : undefined;
        // A copy of the default repository store cannot inherit the original repository's obligations.
        if (local && basename(storeDirectory!) === "harness" && existsSync(join(local, "HEAD")) &&
            existsSync(join(local, "objects")) && identity(local) !== record.commonId) return false;
        const candidates = local ? [local, original] : [original];
        const common = candidates.find(path => existsSync(path) && identity(path) === record.commonId);
        if (!common) return true;
        try { return identity(join(common, "worktrees", basename(record.admin))) === record.locator; }
        catch (error) { if (missing(error)) return false; throw error; }
    } catch { return true; }
}

export class WorktreeOwnership {
    private readonly db: DatabaseSync;
    private readonly directory: string | null;
    constructor(db: DatabaseSync, directory: string | null) { this.db = db; this.directory = directory; }
    rows(task?: string): Ownership[] {
        if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='worktree_owner'").get()) return [];
        const rows = task ? this.db.prepare("SELECT * FROM worktree_owner WHERE task=?").all(task)
            : this.db.prepare("SELECT * FROM worktree_owner").all();
        return rows as unknown as Ownership[];
    }
    save(record: Ownership) {
        this.db.exec(`CREATE TABLE IF NOT EXISTS worktree_owner (
            locator TEXT PRIMARY KEY, admin TEXT NOT NULL, commonId TEXT NOT NULL, path TEXT NOT NULL, task TEXT NOT NULL,
            state TEXT NOT NULL, reason TEXT NOT NULL, until TEXT, recipient TEXT, createdHead TEXT NOT NULL, createdBranch TEXT) STRICT`);
        this.db.prepare("INSERT OR REPLACE INTO worktree_owner VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(record.locator, record.admin,
            record.commonId, record.path, record.task, record.state, record.reason, record.until, record.recipient, record.createdHead, record.createdBranch);
    }
    /** Inspect current work and retained generations from the surviving common ledger. */
    assertWorkflowRetirable(paths: string[]) {
        const engine = this.db.prepare("SELECT value FROM meta WHERE key='engine_schema'").get();
        if (engine && !["1","2","3"].includes(String(engine.value))) throw Error("Retain checkout: workflow ledger version is unknown");
        const hasRuns = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='engine_run'").get();
        if (!hasRuns && engine) throw Error("Retain checkout: workflow ledger is incomplete");
        if (!hasRuns) return;
        const select = this.db.prepare(`SELECT id,state FROM engine_run WHERE json_extract(binding,'$.recipe.workspace')=?
          OR substr(json_extract(binding,'$.recipe.workspace'),1,length(?)+1)=?||'/'`);
        const runs = new Map(paths.flatMap(path => select.all(path,path,path).map(row => [String(row.id),String(row.state)] as const)));
        if (!runs.size) return;
        const blockers = new Set([...runs].filter(([,state]) => ["queued","running","reconciling"].includes(state)).map(([id]) => id));
        let registry: DatabaseSync | undefined;
        try {
            const path = resourceRegistryPath();
            if (!lstatSync(path).isFile()) throw Error("Registry unavailable");
            registry = new DatabaseSync(path, {readOnly:true});
            if (registry.prepare("PRAGMA user_version").get()?.user_version !== 2) throw Error("Unsupported registry");
            for (const row of registry.prepare("SELECT operation FROM resources WHERE state='held'").all())
                if (runs.has(String(row.operation))) blockers.add(String(row.operation));
            const unresolved = this.db.prepare("SELECT 1 FROM engine_stage WHERE run_id=? AND state IN ('pending','running','unknown') LIMIT 1");
            const settled = registry.prepare(`SELECT 1 FROM events WHERE
              (kind='released' AND json_extract(data,'$.leases[0].operation')=?) OR
              (kind='device-handoff' AND json_extract(data,'$.before[0].operation')=?) LIMIT 1`);
            for (const [id,state] of runs) {
                if (state==="unknown" && (unresolved.get(id) || !settled.get(id,id))) blockers.add(id);
            }
        } catch { throw Error("Retain checkout: host resource ownership could not be verified"); }
        finally { registry?.close(); }
        if (blockers.size) throw Error("Retain checkout: observe or hand off workflow " + [...blockers].sort().join(", "));
    }
    abandoned(row: Ownership) {
        if (row.state !== "claimed" && row.state !== "offered") return false;
        const owner = this.db.prepare("SELECT status FROM task WHERE task_id=? ORDER BY version DESC LIMIT 1").get(row.task);
        return owner?.["status"] === "accepted" || owner?.["status"] === "cancelled";
    }
    unresolved(task: string) {
        return this.rows(task).filter(r => (r.state === "claimed" || r.state === "offered" || overdue(r)) && outstanding(r, this.directory));
    }
    reminder() {
        const rows = this.rows();
        let count = 0;
        for (const row of rows) {
            if ((row.state === "ready" || overdue(row) || this.abandoned(row)) && outstanding(row, this.directory)) count++;
        }
        return count ? { count, next: "Inspect harness worktree list from a surviving checkout before cleanup." } : undefined;
    }
}

function utcDate() { return new Date().toISOString().slice(0, 10); }
export function overdue(record: Ownership) { return record.state === "kept" && !!record.until && record.until <= utcDate(); }
export function reviewDate(value: string | undefined) {
    if (!value || !/^\d{4}-\d\d-\d\d$/u.test(value) || !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value || value <= utcDate()) throw new Error("Choose a future UTC calendar date for --until");
    return value;
}

export function registeredWorktrees(root: string) {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    const common = realpathSync(resolve(root, git("rev-parse", "--path-format=absolute", "--git-common-dir").replace(/\r?\n$/u, "")));
    const commonId = identity(common);
    const raw = git("worktree", "list", "--porcelain", "-z");
    const adminByPath = new Map<string, string | null>();
    const dir = join(common, "worktrees");
    if (existsSync(dir)) for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const admin = join(dir, entry.name);
        try {
            const back = readFileSync(join(admin, "gitdir"), "utf8").replace(/\r?\n$/u, "");
            const key = resolveTarget(dirname(resolve(admin, back)), root);
            adminByPath.set(key, adminByPath.has(key) ? null : admin);
        } catch (error) { if (!missing(error)) throw error; }
    }
    return raw.split("\0\0").filter(Boolean).map((entry, i) => {
        const fields = entry.split("\0");
        const field = (key: string) => fields.find(s => s.startsWith(key + " "))?.slice(key.length + 1);
        const path = field("worktree");
        if (!path) throw new Error("Incomplete Git worktree inventory");
        const key = resolveTarget(path, root);
        const admin = i ? adminByPath.get(key) : undefined;
        return {
            path, key, primary: i === 0, head: field("HEAD") ?? null, branch: field("branch")?.replace(/^refs\/heads\//u, "") ?? null,
            locked: fields.some(s => s === "locked" || s.startsWith("locked ")), prunable: fields.some(s => s === "prunable" || s.startsWith("prunable ")),
            available: i === 0 ? existsSync(path) : Boolean(admin && pointsToAdmin(path, admin)), admin, locator: admin ? identity(admin) : undefined, commonId
        };
    });
}

export function selectedWorktree(root: string, path: string) {
    const target = resolveTarget(path, root);
    const row = registeredWorktrees(root).find(r => r.key === target);
    if (!row || row.primary || !row.admin || !row.locator) throw new Error("An exact registered linked checkout in this repository is required");
    return { ...row, admin: row.admin, locator: row.locator };
}

export function worktreeReport(root: string, ownership: WorktreeOwnership | undefined, sizes: boolean, schemaUnavailable = false) {
    const byId = new Map((ownership?.rows() ?? []).map(o => [o.locator, o]));
    const rows = registeredWorktrees(root).map(r => {
        const o = r.locator ? byId.get(r.locator) : undefined;
        let diskKiB: number | null = null;
        if (sizes && r.available) {
            try {
                const stdout = execFileSync("du", ["-skx", r.path], { encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "ignore"] });
                const size = Number(/^\d+/u.exec(stdout)?.[0]);
                if (Number.isSafeInteger(size)) diskKiB = size;
            } catch { /* unreadable, timed out, or unsupported */ }
        }
        return {
            path: r.path, branch: r.branch, head: r.head, locked: r.locked, prunable: r.prunable, available: r.available,
            status: r.primary ? "primary" : schemaUnavailable ? "ownership-unknown" : !r.locator ? "unavailable" : o ? overdue(o) ? "overdue" : ownership?.abandoned(o) ? "closed-owner" : o.state : "unattributed",
            owner: o?.task ?? null, createdHead: o?.createdHead ?? null, createdBranch: o?.createdBranch ?? null, reason: o?.reason ?? null, until: o?.until ?? null, offeredTo: o?.recipient ?? null,
            ...(sizes ? { diskKiB } : {})
        };
    });
    if (sizes) rows.sort((a, b) => (b.diskKiB ?? -1) - (a.diskKiB ?? -1));
    return { ok: true, worktrees: rows, removal: "Active users, retained files and preservation of commits require independent host checks." };
}

export type Disposition = "claim" | "ready" | "keep" | "offer" | "accept";
export function changeOwner(store: import("../store/store.ts").Store, root: string, workspaceId: string, session: string,
    verb: Disposition, path: string, flags: { task?: string; reason?: string; until?: string; to?: string }) {
    const target = selectedWorktree(root, path);
    return store.atomic(() => {
        const binding = store.boundAttempt(session, workspaceId);
        if (!binding || (flags.task && flags.task !== binding.taskId)) throw new Error("Use the session and checkout bound to the owning task");
        const task = store.readTask(binding.taskId);
        if (!task || task.version !== binding.taskVersion) throw new Error("Resume the current task revision first");
        const previous = store.worktrees.rows().find(r => r.locator === target.locator);
        const id = task.taskId;
        const reason = flags.reason?.trim();
        if ((verb === "claim" || verb === "keep") && (!reason || reason.length > 1000)) throw new Error("Supply a short --reason (up to 1000 characters)");
        if ((verb === "claim" || verb === "accept") && task.status !== "open") throw new Error("An open task must take responsibility");
        let next: Ownership = {
            locator: target.locator, admin: target.admin, commonId: target.commonId, path: target.path,
            task: id, createdHead: previous?.createdHead ?? target.head ?? "", createdBranch: previous ? previous.createdBranch : target.branch, state: "claimed", reason: reason ?? previous?.reason ?? "", until: null, recipient: null
        };
        if (verb === "claim") {
            if (!target.head || !target.available || target.prunable) throw new Error("The linked checkout must be available to claim");
            if (previous && (previous.task !== id || !["claimed","ready"].includes(previous.state))) throw new Error("Already owned; the current owner must offer a handoff");
        } else {
            if (!previous) throw new Error("No task has claimed this worktree");
            if (verb === "accept") {
                if (previous.state !== "offered" || previous.recipient !== id) throw new Error("No handoff offered to this task");
            } else {
                if (previous.task !== id) throw new Error("Only the owning task can change disposition");
                if (verb === "keep") next = { ...next, state: "kept", until: reviewDate(flags.until) };
                if (verb === "ready") {
                    store.worktrees.assertWorkflowRetirable([...new Set([previous.path,target.path,target.key])]);
                    next.state = "ready";
                }
                if (verb === "offer") {
                    if (!flags.to || flags.to === id || store.readTask(flags.to)?.status !== "open") throw new Error("Choose a different open recipient task");
                    next = { ...next, state: "offered", recipient: flags.to };
                }
            }
        }
        store.worktrees.save(next);
        return {
            ok: true, owner: next.task, path: next.path, state: next.state, until: next.until, offeredTo: next.recipient,
            ...(verb === "ready" ? { next: "Check live sessions, jobs, commits and files. Repeat harness worktree pre-remove from a surviving checkout immediately before Git removal." } : {})
        };
    });
}
