import type { DiagnosticEpisode, DiagnosticOwner, DiagnosticAttempt, DiagnosticProbe } from "./diagnostic-types.ts";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { WorktreeOwnership } from "../../harness/src/ops/worktrees.ts";
import { workContext } from "../../harness/src/store/location.ts";
import { usesDevice } from "./resources.ts";
import { Store } from "../../harness/src/store/store.ts";
import { SCHEMA_VERSION } from "../../harness/src/store/schema.ts";
import { withinScope } from "../../harness/src/ops/authority.ts";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { canonical, digest, object, text } from "./core.ts";
import { DeviceHandoffBlocked, recipeDigest, type RunBinding, type RunState, type StageResult, type StageState } from "./workflow-types.ts";
import { validateWorkflowGrant, validateWorkflowGrantIdentity, validateWorkflowGrantUse, type WorkflowGrant, type WorkflowGrantRecord } from "./workflow-grant.ts";

export interface WorkflowRun {
  id: string; binding: RunBinding; state: RunState; revision: number;
  owner: string | null; cancelRequested: boolean; createdAt: string; updatedAt: string;
}
export interface WorkflowStage { id: string; state: StageState; result: StageResult | null }
export interface WorkflowRunFacts {
  runId: string; state: RunState;
  stages: Array<{ id: string; state: StageState; resultDigest: string | null; exitCode: number | null;
    cleanup: "confirmed" | "unknown" | null; log: string | null }>;
}
export interface WorkflowFacts {
  status: "observed" | "unavailable";
  byAction: Map<string, WorkflowRunFacts>;
  unavailable: string[];
  omitted: string[];
}
const STAGE_STATES = new Set(["pending", "running", "succeeded", "failed", "cancelled", "blocked", "unknown"]);
const RUN_STATES = new Set(["queued", "running", "reconciling", "succeeded", "failed", "cancelled", "blocked", "unknown"]);

/** Observe bounded original workflow outcomes without opening the writable constructor or collecting results. */
export function readWorkflowFacts(path: string, selected: { workspace: string; taskId: string;
  actions: Array<{ actionId: string; taskVersion: number }> }): WorkflowFacts {
  const facts: WorkflowFacts = { status: "unavailable", byAction: new Map(), unavailable: [],
    omitted: ["Workflow facts inspect only the latest 64 recorded runs; earlier runs and uncollected results remain unknown."] };
  let db: DatabaseSync | undefined;
  try {
    if (selected.actions.length > 64 || new Set(selected.actions.map(action => action.actionId)).size !== selected.actions.length ||
      selected.actions.some(action => !action.actionId || !Number.isSafeInteger(action.taskVersion) || action.taskVersion < 1))
      throw new Error("Invalid selected workflow actions");
    const workspace = realpathSync(selected.workspace), stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || realpathSync(path) !== path) throw new Error("Workflow store is not canonical");
    db = new DatabaseSync(path, { readOnly: true });
    db.exec("PRAGMA busy_timeout=100; BEGIN");
    if (Number(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value) !== SCHEMA_VERSION ||
      !["1", "2", "3"].includes(String(db.prepare("SELECT value FROM meta WHERE key='engine_schema'").get()?.value))) {
      facts.unavailable.push("workflow-schema-unavailable"); return facts;
    }
    const columns: Record<string, string[]> = { engine_run: ["id", "binding", "state"], engine_stage: ["run_id", "id", "state", "result"],
      action: ["action_id", "task_id", "task_version"] };
    for (const [table, required] of Object.entries(columns)) {
      const present = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row => String(row.name)));
      if (required.some(column => !present.has(column))) { facts.unavailable.push("workflow-tables-unavailable"); return facts; }
    }
    const actions = new Map(selected.actions.map(action => [action.actionId, action.taskVersion]));
    // Reverse rowid traversal bounds discovery without adding an index or scanning older recipes.
    const window = db.prepare(`SELECT rowid AS cursor,id,state,
      CASE WHEN json_valid(binding) THEN json_extract(binding,'$.actionId') END AS action_id,
      CASE WHEN json_valid(binding) THEN json_extract(binding,'$.taskId') END AS task_id,
      CASE WHEN json_valid(binding) THEN json_extract(binding,'$.taskVersion') END AS task_version,
      CASE WHEN json_valid(binding) THEN json_extract(binding,'$.recipe.workspace') END AS workspace
      FROM engine_run ORDER BY rowid DESC LIMIT 64`).all();
    if (window.length === 64 && db.prepare("SELECT rowid FROM engine_run WHERE rowid<? ORDER BY rowid DESC LIMIT 1").get(Number(window[63]!.cursor)))
      facts.omitted.push("Additional earlier workflow runs exist; their count, bindings and outcomes were not inspected.");
    const stages = db.prepare("SELECT id,state,result FROM engine_stage INDEXED BY sqlite_autoindex_engine_stage_1 WHERE run_id=? ORDER BY rowid LIMIT 129");
    const originalAction = db.prepare("SELECT task_id,task_version FROM action WHERE action_id=?");
    for (const row of window) {
      const actionId = String(row.action_id), version = actions.get(actionId);
      if (version === undefined || row.task_id !== selected.taskId || row.task_version !== version || row.workspace !== workspace) continue;
      const action = originalAction.get(actionId);
      if (!action || action.task_id !== selected.taskId || action.task_version !== version) continue;
      if (facts.byAction.has(actionId)) { facts.byAction.delete(actionId); facts.unavailable.push(`workflow-action-ambiguous:${actionId}`); continue; }
      if (facts.unavailable.includes(`workflow-action-ambiguous:${actionId}`)) continue;
      try {
        if (!RUN_STATES.has(String(row.state))) throw new Error("Invalid workflow state");
        const retained = stages.all(String(row.id));
        if (!retained.length || retained.length > 128) throw new Error("Incomplete workflow stages");
        const stageFacts = retained.map(stage => {
          if (!STAGE_STATES.has(String(stage.state))) throw new Error("Invalid stage state");
          const result = stage.result === null ? null : object(JSON.parse(String(stage.result)));
          if (result && (result.state !== stage.state || !["confirmed", "unknown"].includes(String(result.cleanup)) ||
            result.exitCode !== null && !Number.isSafeInteger(result.exitCode) || typeof result.log !== "string")) throw new Error("Invalid stage result");
          return { id: String(stage.id), state: String(stage.state) as StageState, resultDigest: result ? digest(result) : null,
            exitCode: result?.exitCode === null || !result ? null : Number(result.exitCode),
            cleanup: result ? result.cleanup as "confirmed" | "unknown" : null, log: result ? String(result.log) : null };
        });
        facts.byAction.set(actionId, { runId: String(row.id), state: String(row.state) as RunState, stages: stageFacts });
      } catch { facts.unavailable.push(`workflow-result-unavailable:${actionId}`); }
    }
    for (const actionId of actions.keys()) if (!facts.byAction.has(actionId) &&
      !facts.unavailable.some(reason => reason.endsWith(`:${actionId}`))) facts.unavailable.push(`workflow-not-observed-in-window:${actionId}`);
    facts.status = "observed";
    db.exec("COMMIT");
    return facts;
  } catch { facts.byAction.clear(); facts.unavailable.push("workflow-facts-unavailable"); return facts; }
  finally { db?.close(); }
}
const RUN_EDGES: Record<RunState, RunState[]> = {
  queued: ["running", "cancelled", "blocked"], running: ["reconciling", "succeeded", "failed", "cancelled", "blocked", "unknown"],
  reconciling: ["succeeded", "failed", "cancelled", "unknown"], unknown: ["reconciling"],
  succeeded: [], failed: [], cancelled: [], blocked: [],
};

/** Workflow records share the canonical task database; no duplicate mutable task model exists. */
export class WorkflowStore {
  readonly #db: DatabaseSync;
  readonly path: string;
  constructor(path: string) {
    this.path = path;
    if (path === ":memory:") throw new Error("workflow execution requires a persistent ledger");
    const continuity = new Store(path); continuity.close();
    this.#db = new DatabaseSync(path);
    this.#db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL");
    try {
      this.#atomic(() => {
        const version = this.#db.prepare("SELECT value FROM meta WHERE key='engine_schema'").get();
        if (version && !["1", "2", "3"].includes(String(version["value"]))) throw new Error("unsupported engine schema; preserve the store");
        this.#db.exec(`
          CREATE TABLE IF NOT EXISTS engine_action_binding (
            action_id TEXT PRIMARY KEY REFERENCES action(action_id), binding_digest TEXT NOT NULL
          ) STRICT;
          CREATE TABLE IF NOT EXISTS engine_workflow_grant (
            id TEXT PRIMARY KEY, record TEXT NOT NULL
          ) STRICT;
          CREATE TABLE IF NOT EXISTS engine_run (
            id TEXT PRIMARY KEY, operation_id TEXT UNIQUE NOT NULL, binding TEXT NOT NULL,
            state TEXT NOT NULL, revision INTEGER NOT NULL, owner TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL
          ) STRICT;
          CREATE TABLE IF NOT EXISTS engine_stage (
            run_id TEXT NOT NULL REFERENCES engine_run(id), id TEXT NOT NULL, state TEXT NOT NULL, result TEXT,
            PRIMARY KEY(run_id,id)
          ) STRICT;
          CREATE TABLE IF NOT EXISTS engine_event (
            sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, run_id TEXT NOT NULL REFERENCES engine_run(id),
            at TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL
          ) STRICT;
          CREATE TABLE IF NOT EXISTS engine_projection (
            scope TEXT PRIMARY KEY, generation INTEGER NOT NULL, watermark INTEGER NOT NULL, incomplete INTEGER NOT NULL,
            withdrawals TEXT NOT NULL
          ) STRICT;
          INSERT INTO meta VALUES('engine_schema','2') ON CONFLICT(key) DO UPDATE SET value=CASE WHEN value='3' THEN '3' ELSE '2' END;
        `);
        this.#db.exec("INSERT OR IGNORE INTO engine_projection VALUES('repository',1,0,1,'[]')");
        // All canonical fact/intent mutations invalidate optional projections in the same transaction,
        // including writes performed through the existing continuity API or another process.
        for (const table of ["task", "task_item", "action", "artifact", "evidence", "task_artifact"]) {
          for (const change of ["INSERT", "UPDATE", "DELETE"]) {
            this.#db.exec(`CREATE TRIGGER IF NOT EXISTS engine_projection_${table}_${change}
              AFTER ${change} ON ${table} BEGIN
                UPDATE engine_projection SET generation=generation+1,incomplete=1 WHERE scope='repository';
              END;`);
          }
        }
      });
    } catch (error) { this.#db.close(); throw error; }
  }

  #atomic<T>(fn: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); this.#db.exec("COMMIT"); return result; }
    catch (error) { try { this.#db.exec("ROLLBACK"); } catch { /* Preserve the original transaction failure. */ } throw error; }
  }

  #event(runId: string, kind: string, data: unknown): void {
    this.#db.prepare("INSERT INTO engine_event(id,run_id,at,kind,data) VALUES(?,?,?,?,?)")
      .run(randomUUID(), runId, new Date().toISOString(), kind, canonical(data));
    // Constant-size intent invalidation cannot grow an unbounded mandatory outbox.
    this.#db.prepare("INSERT INTO engine_projection VALUES('repository',1,0,1,'[]') ON CONFLICT(scope) DO UPDATE SET generation=generation+1,incomplete=1").run();
  }

  // A distinct binding digest makes legacy engines fail closed for these actions
  // without disabling their unrelated runs in the shared repository ledger.
  #bindingDigest(binding: RunBinding): string {
    if (binding.recipe.takeCustodyFrom) return digest({contract:"device-custody-1",binding});
    return binding.authorityRef.startsWith("workspace-workflow:")
      ? digest({ contract: "workspace-workflow-1", binding }) : digest(binding);
  }

  /** Slow Git and file checks precede the write lock; mutable authority is rechecked inside it. */
  #preflight(binding: RunBinding): string | null {
    if (!binding.authorityRef.startsWith("workspace-workflow:")) return null;
    const record = this.readWorkflowGrant(binding.authorityRef.slice("workspace-workflow:".length));
    if (!record) throw new Error("No matching workspace workflow grant");
    const task = this.#db.prepare("SELECT session FROM task WHERE task_id=? ORDER BY version DESC LIMIT 1").get(binding.taskId);
    validateWorkflowGrantUse(record, binding.recipe, typeof task?.session === "string" ? task.session : null);
    return record.grantDigest;
  }

  #current(binding: RunBinding, requireBinding = true, checkedGrantDigest: string | null = null): void {
    if (binding.recipe.takeCustodyFrom && /^(?:workspace-workflow|operator-cycle):/u.test(binding.authorityRef))
      throw Error("Receiving device custody requires an exact task action");
    const task = this.#db.prepare("SELECT version,status,session,worktree,branch FROM task WHERE task_id=? ORDER BY version DESC LIMIT 1").get(binding.taskId);
    const action = this.#db.prepare("SELECT * FROM action WHERE action_id=?").get(binding.actionId);
    if (!task || task["version"] !== binding.taskVersion || task["status"] !== "open") throw new Error("workflow task is stale or not open");
    if (!action || action["task_id"] !== binding.taskId || action["task_version"] !== binding.taskVersion ||
        action["policy_revision"] !== binding.recipe.policyRevision || !["authorized", "prepared", "in-progress"].includes(String(action["status"]))) {
      throw new Error("workflow action is not authorized for this task/policy");
    }
    if (action["operation"] !== "check" || action["destination"] !== null) {
      throw new Error("workflow requires a local check action");
    }
    if (binding.authorityRef.startsWith("workspace-workflow:")) {
      const grant = this.readWorkflowGrant(binding.authorityRef.slice("workspace-workflow:".length));
      if (!grant || grant.grant.database !== realpathSync(this.path) || typeof task.worktree !== "string" ||
          realpathSync(task.worktree) !== grant.grant.workspace || task.branch !== grant.grant.identity.branch)
        throw new Error("No matching workspace workflow grant");
      if (checkedGrantDigest !== grant.grantDigest) throw new Error("Workflow grant changed after preflight");
      validateWorkflowGrantUse(grant, binding.recipe, typeof task.session === "string" ? task.session : null, Date.now(), false);
    }
    if (requireBinding) {
      const approved = this.#db.prepare("SELECT binding_digest FROM engine_action_binding WHERE action_id=?").get(binding.actionId);
      if (!approved || approved["binding_digest"] !== this.#bindingDigest(binding)) throw new Error("workflow does not match the host-approved action binding");
    }
    const scope = JSON.parse(String(action["scope"])) as string[];
    const recipe = binding.recipe;
    if (!withinScope(recipe.workspace, scope, recipe.workspace) ||
        Object.values(recipe.operations).some(op => !withinScope(op.cwd, scope, recipe.workspace)) ||
        recipe.inputs.some(input => !withinScope(resolve(recipe.workspace, input.path), scope, recipe.workspace))) {
      throw new Error("workflow exceeds authorized action scope");
    }
  }

  /** Trusted-host entry only: persist the reviewed envelope, never promote a task-cycle event. */
  authorizeWorkflowGrant(grant: WorkflowGrant, issuer: { taskId: string; taskVersion: number }): WorkflowGrantRecord {
    validateWorkflowGrant(grant); validateWorkflowGrantIdentity(grant);
    if (grant.database !== realpathSync(this.path)) throw new Error("Workflow grant belongs to another store");
    return this.#atomic(() => {
      const task = this.#db.prepare("SELECT version,status,session,worktree,branch FROM task WHERE task_id=? ORDER BY version DESC LIMIT 1").get(issuer.taskId);
      if (!task || task.version !== issuer.taskVersion || task.status !== "open" || task.session !== grant.sessionId ||
          typeof task.worktree !== "string" || realpathSync(task.worktree) !== grant.workspace || task.branch !== grant.identity.branch) throw new Error("Workflow grant issuer task changed");
      const id = digest({ workspace: grant.workspace, enrollmentId: grant.enrollmentId });
      const previous = this.readWorkflowGrant(id);
      if (previous) {
        if (previous.grantDigest !== digest(grant) || previous.revokedAt) throw new Error("Workflow enrollment already differs or is revoked");
        return previous;
      }
      const record: WorkflowGrantRecord = { id, revision: 1, grant, grantDigest: digest(grant),
        issuedByTaskId: issuer.taskId, issuedByTaskVersion: issuer.taskVersion, createdAt: new Date().toISOString(),
        revokedAt: null, revocationAuthority: null };
      this.#db.prepare("INSERT INTO engine_workflow_grant VALUES(?,?)").run(id, canonical(record));
      return record;
    });
  }

  /** Receipts carry this locator; only the stored envelope supplies authority. */
  readWorkflowGrant(id: string): WorkflowGrantRecord | null {
    const row = this.#db.prepare("SELECT record FROM engine_workflow_grant WHERE id=?").get(id);
    return row ? JSON.parse(String(row.record)) as WorkflowGrantRecord : null;
  }

  /** Revocation reaches every task using the grant and leaves cleanup available. */
  revokeWorkflowGrant(id: string, authorityRef: string): WorkflowGrantRecord {
    text(authorityRef, "workflow grant revocation authority");
    return this.#atomic(() => {
      const record = this.readWorkflowGrant(id);
      if (!record) throw new Error("Unknown workspace workflow grant");
      if (!record.revokedAt) {
        record.revokedAt = new Date().toISOString(); record.revocationAuthority = authorityRef;
        this.#db.prepare("UPDATE engine_workflow_grant SET record=? WHERE id=?").run(canonical(record), id);
      }
      return record;
    });
  }

  /** Trusted host adapter binds one authorized action to exact commands, inputs and run identity. */
  authorizeWorkflow(binding: RunBinding): void {
    text(binding.authorityRef, "host authority reference"); text(binding.operationId, "operation id");
    if (recipeDigest(binding.recipe) !== binding.recipeDigest) throw new Error("recipe digest mismatch");
    const checkedGrantDigest = this.#preflight(binding);
    this.#atomic(() => {
      this.#current(binding, false, checkedGrantDigest);
      const hash = this.#bindingDigest(binding);
      const prior = this.#db.prepare("SELECT binding_digest FROM engine_action_binding WHERE action_id=?").get(binding.actionId);
      if (prior && prior["binding_digest"] !== hash) throw new Error("action already bound to a different workflow");
      this.#db.prepare("INSERT OR IGNORE INTO engine_action_binding VALUES(?,?)").run(binding.actionId, hash);
    });
  }

  /** Submission persists exact identity before a worker exists; retries attach to the same run. */
  submit(binding: RunBinding): WorkflowRun {
    // Exact replay only observes an existing run; claim still requires live authority.
    const prior = this.#db.prepare("SELECT id FROM engine_run WHERE operation_id=?").get(binding.operationId);
    const checkedGrantDigest = prior ? null : this.#preflight(binding);
    return this.#atomic(() => this.#submit(binding, checkedGrantDigest));
  }

  #submit(binding: RunBinding, checkedGrantDigest: string | null): WorkflowRun {
    text(binding.authorityRef, "host authority reference"); text(binding.operationId, "operation id");
    if (recipeDigest(binding.recipe) !== binding.recipeDigest) throw new Error("recipe digest mismatch");
    const encoded = canonical(JSON.parse(JSON.stringify(binding)));
      const prior = this.#db.prepare("SELECT id,binding FROM engine_run WHERE operation_id=?").get(binding.operationId);
      if (prior) {
        if (prior["binding"] !== encoded) throw new Error("workflow submission identity conflict");
        return this.read(String(prior["id"]));
      }
      this.#current(binding, true, checkedGrantDigest);
      if (usesDevice(binding.recipe.resources) && this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='worktree_owner'").get() &&
          this.#db.prepare("SELECT 1 FROM worktree_owner WHERE state='ready' LIMIT 1").get()) {
        const locator=workContext(binding.recipe.workspace).locator;
        if (this.#db.prepare("SELECT 1 FROM worktree_owner WHERE state='ready' AND (locator=? OR path=? OR substr(?,1,length(path)+1)=path||'/')").get(locator,binding.recipe.workspace,binding.recipe.workspace))
          throw Error("Checkout is ready for removal; its owner must reclaim it before a new device workflow");
      }
      const id = randomUUID(), now = new Date().toISOString();
      this.#db.prepare("INSERT INTO engine_run VALUES(?,?,?,'queued',1,NULL,0,?,?)").run(id, binding.operationId, encoded, now, now);
      for (const stage of binding.recipe.stages) this.#db.prepare("INSERT INTO engine_stage VALUES(?,?,'pending',NULL)").run(id, stage.id);
      const physical = binding.recipe.resources.some(key=>key.startsWith("ios-device:")) && binding.recipe.resources.some(key=>key.startsWith("ios-app:"));
      const checkout = physical ? workContext(binding.recipe.workspace) : null;
      this.#event(id, "submitted", { recipeDigest: binding.recipeDigest, actionId: binding.actionId,
        ...(checkout ? {checkout:{locator:checkout.locator,path:checkout.worktree}} : {}) });
      return this.read(id);
  }

  read(id: string): WorkflowRun {
    const row = this.#db.prepare("SELECT * FROM engine_run WHERE id=?").get(id);
    if (!row) throw new Error("unknown workflow run");
    return { id, binding: JSON.parse(String(row["binding"])) as RunBinding, state: String(row["state"]) as RunState,
      revision: Number(row["revision"]), owner: row["owner"] === null ? null : String(row["owner"]),
      cancelRequested: row["cancel_requested"] === 1, createdAt: String(row["created_at"]), updatedAt: String(row["updated_at"]) };
  }

  /** Compare-and-set makes two observers harmless; no stale worker can advance a newer owner. */
  claim(id: string, expectedRevision: number, owner: string, admit?: () => void): WorkflowRun {
    text(owner, "worker owner");
    const checkedGrantDigest = this.#preflight(this.read(id).binding);
    return this.#atomic(() => {
      const run = this.read(id); this.#current(run.binding, true, checkedGrantDigest);
      if (run.state !== "queued" || run.revision !== expectedRevision || run.owner !== null) throw new Error("workflow already claimed or stale");
      if (admit) {
        if (run.cancelRequested) throw Error("Device wait cancelled");
        admit();
      }
      this.#db.prepare("UPDATE engine_run SET state='running',owner=?,revision=revision+1,updated_at=? WHERE id=?")
        .run(owner, new Date().toISOString(), id);
      this.#event(id, "claimed", { owner }); return this.read(id);
    });
  }

  /** The device worker holds its OS-backed per-run lock. A stage intent always precedes dispatch. */
  resetUndispatchedDevice(id: string, owner: string, binding: string) {
    return this.#atomic(() => {
      const run = this.read(id);
      if (run.state !== "running" || run.owner !== owner || digest(run.binding) !== binding ||
          this.stages(id).some(stage => stage.state !== "pending" || stage.result))
        throw Error("Device workflow already crossed the dispatch boundary");
      this.#db.prepare("UPDATE engine_run SET state='queued',owner=NULL,revision=revision+1 WHERE id=?").run(id);
      this.#event(id, "resumed-before-dispatch", {});
      return this.read(id);
    });
  }

  assertDeviceCaller(binding:RunBinding, locator:string, session:string | null) {
    const attempt=this.#db.prepare(`SELECT a.task_id,a.task_version FROM workspace w
      JOIN binding b ON b.workspace_id=w.workspace_id JOIN attempt a ON a.attempt_id=b.attempt_id
      WHERE w.locator=? AND b.session=?`).get(locator,session);
    if (!attempt || attempt.task_id!==binding.taskId || attempt.task_version!==binding.taskVersion)
      throw new DeviceHandoffBlocked("Resume the receiving task in its bound checkout before recovering the device");
  }

  retiredDeviceRecord(donor: WorkflowRun, recipient: string) {
    const task=this.#db.prepare("SELECT version,status FROM task WHERE task_id=? ORDER BY version DESC LIMIT 1").get(donor.binding.taskId);
    if (!task || !["accepted","cancelled"].includes(String(task.status))) throw new DeviceHandoffBlocked("The original task is still open or unknown");
    const choice=this.#latestDeviceOffer(donor.id,true);
    if (choice && choice.recipient!==recipient) throw new DeviceHandoffBlocked("The original task named a different recipient");
    const offer=this.#latestDeviceOffer(donor.id);
    if (offer && offer.recipient!==recipient) {
      const previous=this.read(offer.recipient);
      // An explicit donor choice persists. An abandoned automatic offer never strands the next task.
      if (!offer.evidence.retirement || (!previous.cancelRequested && previous.state==="queued" &&
          Date.parse(previous.createdAt)+previous.binding.recipe.deadlineMs>Date.now()))
        throw new DeviceHandoffBlocked("A different recipient already holds the device offer");
    }
    const workspace=donor.binding.recipe.workspace;
    const records=new WorktreeOwnership(this.#db,null).rows().filter(r=>workspace===r.path || workspace.startsWith(r.path+"/"));
    const record=records[0];
    if(records.length!==1 || !record || record.task!==donor.binding.taskId || !["claimed","ready"].includes(record.state))
      throw new DeviceHandoffBlocked("The original checkout has no unique retired owner or has another disposition");
    const submitted=this.#db.prepare("SELECT data FROM engine_event WHERE run_id=? AND kind='submitted' ORDER BY sequence LIMIT 1").get(donor.id);
    const original=submitted && JSON.parse(String(submitted.data)).checkout;
    const history=original ? [original] : this.#db.prepare(`SELECT DISTINCT w.locator,a.worktree AS path FROM attempt a
      JOIN workspace w ON w.workspace_id=a.workspace_id WHERE a.task_id=? AND a.task_version=? AND a.created_at<=?
      AND (a.worktree=? OR substr(?,1,length(a.worktree)+1)=a.worktree||'/')`).all(donor.binding.taskId,donor.binding.taskVersion,donor.createdAt,workspace,workspace);
    if(history.length!==1 || history[0].locator!==record.locator || history[0].path!==record.path)
      throw new DeviceHandoffBlocked("The original run cannot be tied to this exact Git checkout");
    return {taskVersion:Number(task.version),status:String(task.status),record};
  }

  offerDevice(id: string, recipient: string, evidence: Record<string,unknown>, validate: () => void) {
    this.#atomic(() => {
      validate();
      this.#event(id,"device-offer",{recipient,evidence});
      this.#event(recipient,"device-offer-ready",{donor:id});
    });
  }

  #latestDeviceOffer(id: string, donorChoiceOnly = false) {
    const filter = donorChoiceOnly ? " AND CASE WHEN json_valid(data) THEN json_type(data,'$.evidence.auth')='object' ELSE 1 END" : "";
    const row = this.#db.prepare("SELECT data FROM engine_event WHERE run_id=? AND kind='device-offer'"+filter+" ORDER BY sequence DESC LIMIT 1").get(id);
    if (!row) return null;
    try {
      const offer = object(JSON.parse(String(row.data)));
      const recipient = text(offer.recipient, "device offer recipient");
      const evidence = object(offer.evidence);
      if (evidence.auth !== undefined) object(evidence.auth);
      else text(evidence.retirement, "device retirement");
      return {recipient,evidence};
    } catch {
      throw new DeviceHandoffBlocked("Recorded device offer evidence is incomplete");
    }
  }

  deviceOffer(id: string, recipient: string): Record<string,unknown> | null {
    const offer = this.#latestDeviceOffer(id);
    return offer?.recipient === recipient ? offer.evidence : null;
  }

  assertWaitAuthority(binding: RunBinding) {
    const task=this.#db.prepare("SELECT version,status FROM task WHERE task_id=? ORDER BY version DESC LIMIT 1").get(binding.taskId);
    const action=this.#db.prepare("SELECT status FROM action WHERE action_id=?").get(binding.actionId);
    if (task?.version!==binding.taskVersion || task.status!=="open" || !["authorized","prepared","in-progress"].includes(String(action?.status)))
      throw Error("Device wait task or action is no longer current");
  }

  recordDeviceOfferBlocker(id: string, reason: string) {
    this.#atomic(() => {
      const run=this.read(id);
      if (run.state!=="queued" || !run.binding.recipe.takeCustodyFrom) return;
      const previous=this.#recordDeviceWait(id,run.binding.recipe.takeCustodyFrom);
      if (previous?.recovery!==reason) this.#event(id,"device-offer-blocked",{reason});
    });
  }

  #recordDeviceWait(id: string, blocker: string) {
    const previous = this.deviceWait(id);
    if (previous?.blocker !== blocker) this.#event(id,"waiting-for-device",{blocker});
    return previous;
  }

  recordDeviceWait(id: string, blocker: string) {
    this.#atomic(() => this.#recordDeviceWait(id,blocker));
  }

  deviceWait(id: string): { blocker: string; recovery?:string } | null {
    const row = this.#db.prepare("SELECT data FROM engine_event WHERE run_id=? AND kind='waiting-for-device' ORDER BY sequence DESC LIMIT 1").get(id);
    const detail=this.#db.prepare("SELECT kind,data FROM engine_event WHERE run_id=? AND kind IN ('device-offer-blocked','device-offer-ready') ORDER BY sequence DESC LIMIT 1").get(id);
    const recovery=detail?.kind==="device-offer-blocked" ? JSON.parse(String(detail.data)).reason : undefined;
    return row ? {...JSON.parse(String(row.data)),...(recovery?{recovery}:{})} : null;
  }

  /** An interrupted two-store commit already moved a live app. Preserve its real owner for recovery. */
  retainInheritedDevice(id:string, owner:string, binding:string, reason:string) {
    return this.#atomic(() => {
      const run = this.read(id);
      if (run.state!=="queued" || run.owner || digest(run.binding)!==binding || this.stages(id).some(s=>s.state!=="pending"))
        throw Error("Inherited device workflow already advanced");
      for (const spec of run.binding.recipe.stages) if (!spec.cleanup)
        this.#db.prepare("UPDATE engine_stage SET state='blocked' WHERE run_id=? AND id=?").run(id,spec.id);
      this.#db.prepare("UPDATE engine_run SET state='unknown',owner=?,revision=revision+1,updated_at=? WHERE id=?").run(owner,new Date().toISOString(),id);
      this.#event(id,"resource-cleanup-blocked",{reason});
      return this.read(id);
    });
  }

  /** A startup refusal may close only an untouched queued run; it grants no execution authority. */
  blockUnstarted(id: string, bindingDigest: string, reason: string, retireUnstartedGrant?: () => void): WorkflowRun {
    text(reason, "startup refusal reason");
    return this.#atomic(() => {
      const run = this.read(id);
      if (digest(run.binding) !== bindingDigest || run.state !== "queued" || run.owner !== null ||
          this.stages(id).some(stage => stage.state !== "pending")) throw new Error("Workflow already started or binding changed");
      retireUnstartedGrant?.();
      const outcome = retireUnstartedGrant && run.cancelRequested ? "cancelled" : "blocked";
      this.#db.prepare("UPDATE engine_stage SET state=? WHERE run_id=?").run(outcome,id);
      this.#db.prepare("UPDATE engine_run SET state=?,revision=revision+1,updated_at=? WHERE id=?").run(outcome,new Date().toISOString(),id);
      this.#event(id,"startup-blocked",{reason});
      return this.read(id);
    });
  }

  stage(id: string, owner: string, stageId: string, next: StageState, result: StageResult | null = null): void {
    const binding = this.read(id).binding;
    const checkedGrantDigest = next === "running" && !binding.recipe.stages.find(s => s.id === stageId)?.cleanup
      ? this.#preflight(binding) : null;
    this.#atomic(() => {
      const run = this.read(id);
      if (run.owner !== owner || run.state !== "running") throw new Error("stale workflow owner");
      const spec = run.binding.recipe.stages.find(s => s.id === stageId);
      if (!spec) throw new Error("unknown stage");
      const prior = this.stages(id).find(s => s.id === stageId)!;
      if (next === "running") {
        if (prior.state !== "pending") throw new Error("stage cannot be replayed");
        if (!spec.cleanup) {
          this.#current(run.binding, true, checkedGrantDigest);
          if (run.cancelRequested) throw new Error("workflow cancellation requested");
          if (spec.dependsOn.some(dep => this.stages(id).find(s => s.id === dep)?.state !== "succeeded")) throw new Error("stage dependency is not satisfied");
        }
      } else if (prior.state !== "running" && !(prior.state === "pending" && ["blocked", "cancelled"].includes(next))) {
        throw new Error("illegal stage transition");
      }
      if (result && result.state !== next) throw new Error("stage result/state mismatch");
      this.#db.prepare("UPDATE engine_stage SET state=?,result=? WHERE run_id=? AND id=?").run(next, result ? canonical(result) : null, id, stageId);
      this.#event(id, `stage:${next}`, { stageId, result });
    });
  }

  /** Reserve cleanup-only continuation after external worker/command absence verification. */
  claimPendingCleanup(id: string, revision: number, stagesDigest: string, worker: { pid: number; fingerprint: string }): WorkflowRun {
    if (!Number.isSafeInteger(worker.pid) || worker.pid < 2 || !worker.fingerprint) throw new Error("Cleanup worker identity required");
    return this.#atomic(() => {
      const run = this.read(id), stages = this.stages(id);
      if (!run.owner || run.state !== "unknown" || run.revision !== revision || digest(stages) !== stagesDigest)
        throw new Error("Cleanup continuation is stale or already reserved");
      if (stages.some(stage => ["running", "unknown"].includes(stage.state) || stage.result?.cleanup === "unknown"))
        throw new Error("Original command effects remain unresolved");
      for (const stage of stages) {
        if (stage.state === "pending" && !run.binding.recipe.stages.find(spec => spec.id === stage.id)!.cleanup)
          this.#db.prepare("UPDATE engine_stage SET state='blocked' WHERE run_id=? AND id=?").run(id, stage.id);
      }
      this.#db.prepare("UPDATE engine_run SET state='running',revision=revision+1,updated_at=? WHERE id=?")
        .run(new Date().toISOString(), id);
      this.#event(id, "cleanup-continuation-reserved", { revision, stagesDigest, worker });
      return this.read(id);
    });
  }

  /** Commit an owner-absence verifier's observations atomically; this grants no dispatch authority. */
  recordWorkerRecovery(id: string, expectedRevision: number, expectedStagesDigest: string,
    bindingDigest: string, evidenceDigest: string, observations: Array<{ id: string; result: StageResult }>): WorkflowRun {
    if (!/^sha256:[a-f0-9]{64}$/u.test(evidenceDigest)) throw new Error("Worker recovery evidence digest required");
    return this.#atomic(() => {
      const run = this.read(id), stages = this.stages(id);
      if (!run.owner || !["running", "unknown"].includes(run.state) || run.revision !== expectedRevision ||
          digest(run.binding) !== bindingDigest || digest(stages) !== expectedStagesDigest)
        throw new Error("Worker recovery observation is stale or mismatched");
      const seen = new Set<string>();
      for (const observation of observations) {
        const prior = stages.find(stage => stage.id === observation.id);
        if (seen.has(observation.id) || !prior || !["running", "unknown"].includes(prior.state))
          throw new Error("Worker recovery cannot replace settled or unstarted stages");
        seen.add(observation.id);
        const result = observation.result;
        if (!["succeeded", "failed", "cancelled", "unknown"].includes(result.state) ||
            (result.state !== "unknown" && result.cleanup !== "confirmed") ||
            (result.state === "succeeded" && result.inputValidity !== "valid"))
          throw new Error("Worker recovery result remains unverified");
      }
      for (const observation of observations) {
        this.#db.prepare("UPDATE engine_stage SET state=?,result=? WHERE run_id=? AND id=?")
          .run(observation.result.state, canonical(observation.result), id, observation.id);
      }
      // Pending cleanup and resource obligations remain unresolved until separately reconciled.
      this.#db.prepare("UPDATE engine_run SET state='unknown',revision=revision+1,updated_at=? WHERE id=?")
        .run(new Date().toISOString(), id);
      this.#event(id, "worker-recovery-observed", { evidenceDigest, observations });
      return this.read(id);
    });
  }

  transition(id: string, owner: string, expectedRevision: number, next: RunState): WorkflowRun {
    return this.#atomic(() => {
      const run = this.read(id);
      if (run.owner !== owner || run.revision !== expectedRevision || !RUN_EDGES[run.state].includes(next)) throw new Error("illegal or stale workflow transition");
      if (["succeeded", "failed", "cancelled"].includes(next)) {
        const stages = this.stages(id);
        if (stages.some(s => ["pending", "running", "unknown"].includes(s.state) || s.result?.cleanup === "unknown")) throw new Error("workflow effects remain unresolved");
        if (next === "succeeded" && stages.some(s => s.state !== "succeeded" || s.result?.inputValidity !== "valid")) throw new Error("workflow proof incomplete");
      }
      this.#db.prepare("UPDATE engine_run SET state=?,revision=revision+1,updated_at=? WHERE id=?").run(next, new Date().toISOString(), id);
      this.#event(id, `run:${next}`, {}); return this.read(id);
    });
  }

  cancel(id: string, authorityRef: string): void {
    text(authorityRef, "cancellation authority");
    this.#atomic(() => {
      this.read(id); this.#db.prepare("UPDATE engine_run SET cancel_requested=1 WHERE id=?").run(id);
      this.#event(id, "cancel-requested", { authorityRef });
    });
  }

  /** Fence the final registry commit against changed recovery state without doing slow observation under this lock. */
  withResourceReleaseSnapshot<T>(id: string, expected: string, release: () => T): T {
    return this.#atomic(() => {
      if (digest({run:this.read(id),stages:this.stages(id),cleanupWorker:this.cleanupWorker(id)})!==expected)
        throw new Error("Workflow changed before resource release");
      return release();
    });
  }

  cleanupWorker(id: string): { pid: number; fingerprint: string } | null {
    const row = this.#db.prepare("SELECT data FROM engine_event WHERE run_id=? AND kind='cleanup-continuation-reserved' ORDER BY sequence DESC LIMIT 1").get(id);
    if (!row) return null;
    const worker = JSON.parse(String(row["data"])).worker;
    if (!worker || !Number.isSafeInteger(worker.pid) || worker.pid < 2 || typeof worker.fingerprint !== "string" || !worker.fingerprint)
      throw new Error("Cleanup worker identity is unconfirmed");
    return worker;
  }

  stages(id: string): WorkflowStage[] {
    return this.#db.prepare("SELECT id,state,result FROM engine_stage WHERE run_id=? ORDER BY rowid").all(id)
      .map(r => ({ id: String(r["id"]), state: String(r["state"]) as StageState, result: r["result"] === null ? null : JSON.parse(String(r["result"])) as StageResult }));
  }
  /** A native observation remains attached to its original run even when device logs rotate. */
  androidRemoval(id:string): {subject:string;record:import("./android-removal-record.ts").AndroidRemovalRecord}|null {
    const row=this.#db.prepare("SELECT data FROM engine_event WHERE run_id=? AND kind='android-package-removed' ORDER BY sequence LIMIT 1").get(id);
    return row ? JSON.parse(String(row.data)) : null;
  }
  rememberAndroidRemoval(id:string, snapshot:string, subject:string, record:import("./android-removal-record.ts").AndroidRemovalRecord) {
    this.withResourceReleaseSnapshot(id,snapshot,()=>{
      const existing=this.androidRemoval(id);
      if (existing && digest(existing)!==digest({subject,record})) throw Error("Android removal history changed");
      if (!existing) this.#event(id,"android-package-removed",{subject,record});
    });
  }

  recordCleanupBlocker(id:string,owner:string,reason:string):void {
    this.#atomic(()=>{
      const run=this.read(id);
      if(run.owner!==owner || run.state!=="running")throw Error("Cleanup observation owner differs");
      this.#event(id,"resource-cleanup-blocked",{reason:reason.slice(0,512)});
    });
  }
  cleanupBlocker(id:string):unknown {
    if(this.read(id).state!=="unknown")return null;
    const row=this.#db.prepare("SELECT data FROM engine_event WHERE run_id=? AND kind='resource-cleanup-blocked' AND sequence > COALESCE((SELECT MAX(sequence) FROM engine_event WHERE run_id=? AND kind IN ('claimed','cleanup-continuation-reserved')),0) ORDER BY sequence DESC LIMIT 1").get(id,id);
    return row?JSON.parse(String(row.data)):null;
  }
  events(id: string, after = 0): unknown[] {
    return this.#db.prepare("SELECT sequence,at,kind,data FROM engine_event WHERE run_id=? AND sequence>? ORDER BY sequence LIMIT 100").all(id, after)
      .map(r => {
        const data = JSON.parse(String(r["data"]));
        return { ...r, data: r.kind === "device-offer" ? { recipient:data.recipient, subject:data.evidence.subject } : data };
      });
  }
  projectionStatus(): { generation: number; watermark: number; complete: boolean } {
    const row = this.#db.prepare("SELECT generation,watermark,incomplete FROM engine_projection WHERE scope='repository'").get()!;
    return { generation: Number(row["generation"]), watermark: Number(row["watermark"]), complete: row["incomplete"] === 0 };
  }

  /** A provider acknowledgment cannot erase an invalidation committed during projection. */
  acknowledgeProjection(generation: number): boolean {
    if (!Number.isSafeInteger(generation) || generation < 1) throw new Error("invalid projection generation");
    return this.#atomic(() => {
      const current = this.projectionStatus();
      if (current.generation !== generation) return false;
      this.#db.prepare("UPDATE engine_projection SET watermark=?,incomplete=0 WHERE scope='repository' AND generation=?").run(generation, generation);
      return true;
    });
  }

  /** Read admission is deliberately separate from creating a diagnostic schema. */
  diagnosticRead(id: string): DiagnosticEpisode | null {
    if (!this.#db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='engine_diagnostic'").get()) return null;
    const row = this.#db.prepare("SELECT record FROM engine_diagnostic WHERE id=?").get(id);
    return row ? JSON.parse(String(row["record"])) as DiagnosticEpisode : null;
  }

  /** First diagnostic write migrates atomically. Ordinary opens preserve schema 2 or 3. */
  claimDiagnostic(initial: DiagnosticEpisode, owner: DiagnosticOwner, alive: (owner: DiagnosticOwner) => boolean): DiagnosticEpisode {
    return this.#atomic(() => {
      const prior = this.diagnosticRead(initial.id);
      if (prior && prior.requestDigest !== initial.requestDigest) throw new Error("Diagnostic identity changed; a catalog edit cannot reset the allowance");
      if (prior?.closedReason) return prior;
      if (prior?.owner && prior.owner.token !== owner.token && alive(prior.owner)) throw new Error("Diagnostic coordinator already owned");
      const record = { ...(prior ?? initial), owner, revision: (prior?.revision ?? 0) + 1 };
      this.#db.exec("CREATE TABLE IF NOT EXISTS engine_diagnostic(id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT");
      this.#db.prepare("INSERT INTO engine_diagnostic VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record").run(record.id, canonical(record));
      this.#db.exec("UPDATE meta SET value='3' WHERE key='engine_schema'");
      return record;
    });
  }

  #diagnosticOwned(id: string, owner: string, revision: number): DiagnosticEpisode {
    const record = this.diagnosticRead(id);
    if (!record || record.owner?.token !== owner || record.revision !== revision || record.closedReason) throw new Error("Diagnostic owner is stale");
    return record;
  }

  /** Check existing host grants without minting or rebinding an action. */
  validateWorkflowBinding(binding: RunBinding): void { this.#current(binding, true, this.#preflight(binding)); }

  /** Reserve the aggregate slot and native child in one transaction before any process dispatch. */
  reserveDiagnosticProbe(id: string, owner: string, revision: number, probe: DiagnosticProbe,
    selection: Pick<DiagnosticAttempt, "method" | "decisionReceiptId" | "provider">): DiagnosticEpisode {
    const checkedGrantDigest = this.#preflight(probe.binding);
    return this.#atomic(() => {
      const record = this.#diagnosticOwned(id, owner, revision);
      if (Date.now() >= record.deadline || record.attempts.length >= 3 ||
          record.attempts.some(attempt => attempt.probeId === probe.id || attempt.recipeDigest === probe.binding.recipeDigest)) throw new Error("Diagnostic allowance exhausted or probe repeated");
      this.#current(probe.binding, true, checkedGrantDigest);
      if (this.#db.prepare("SELECT id FROM engine_run WHERE operation_id=?").get(probe.binding.operationId)) throw new Error("Diagnostic child already exists outside this reservation");
      const child = this.#submit(probe.binding, checkedGrantDigest);
      record.attempts.push({ probeId: probe.id, recipeDigest: probe.binding.recipeDigest, childRunId: child.id, ...selection });
      record.revision++;
      this.#db.prepare("UPDATE engine_diagnostic SET record=? WHERE id=?").run(canonical(record), id);
      return record;
    });
  }

  /** Retain abstentions and failed treatments even when no child is submitted. */
  recordDiagnosticDecision(id: string, owner: string, revision: number, receiptId: string): DiagnosticEpisode {
    return this.#atomic(() => {
      const record = this.#diagnosticOwned(id, owner, revision);
      if (!/^[a-f0-9]{32}$/u.test(receiptId)) throw new Error("Invalid decision receipt");
      if (!record.decisions.includes(receiptId)) record.decisions.push(receiptId);
      if (record.decisions.length > 3) throw new Error("Diagnostic selection-call limit exceeded");
      record.revision++;
      this.#db.prepare("UPDATE engine_diagnostic SET record=? WHERE id=?").run(canonical(record), id);
      return record;
    });
  }

  /** Closing/releasing ownership never changes the failed parent or erases retained attempts. */
  finishDiagnostic(id: string, owner: string, revision: number, reason: string | null): DiagnosticEpisode {
    return this.#atomic(() => {
      const record = this.#diagnosticOwned(id, owner, revision);
      record.owner = null; record.closedReason = reason; record.revision++;
      this.#db.prepare("UPDATE engine_diagnostic SET record=? WHERE id=?").run(canonical(record), id);
      return record;
    });
  }

  close(): void { this.#db.close(); }
}
