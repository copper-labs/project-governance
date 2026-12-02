import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { existsSync, lstatSync, mkdirSync } from "node:fs";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { digest, text } from "./core.ts";
import { readDesktopStoreName } from "./desktop-application-state.ts";

export const RUNTIME_MAINTENANCE_MESSAGE = "Runtime admission stopped for maintenance";
export interface InstallationStartupReader { token:string; owner:string; revision:number; directory:string }
export type DesktopStoreSelection = { projectId: string; name: string; digest: string; sourceDigest: string; backupDigest: string };
const selectReaders = "SELECT token,revision,owner FROM readers ORDER BY token";

function lowerRuntimeVersion(candidate: string, installed: string) {
  const [next, ...nextPreview] = candidate.split("-"), [current, ...currentPreview] = installed.split("-");
  const left = next!.split(".").map(BigInt), right = current!.split(".").map(BigInt);
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index]! < right[index]!;
  if (!nextPreview.length || !currentPreview.length) return nextPreview.length > currentPreview.length;
  const numbers = /^\d+$/u;
  const labels = nextPreview.join("-").split("."), prior = currentPreview.join("-").split(".");
  for (let index = 0; index < Math.min(labels.length, prior.length); index++) {
    const a = labels[index]!, b = prior[index]!;
    if (a === b) continue;
    if (numbers.test(a) && numbers.test(b)) { if (BigInt(a) !== BigInt(b)) return BigInt(a) < BigInt(b); continue; }
    if (numbers.test(a) !== numbers.test(b)) return numbers.test(a);
    return a < b;
  }
  return labels.length < prior.length;
}

type RuntimeArchiveIdentity = Pick<ReturnType<typeof inspectRuntimeGeneration>, "archiveDigest" | "runtimeVersion">;

export function assertDesktopSuccessor(candidate: RuntimeArchiveIdentity, previous: RuntimeArchiveIdentity) {
  if (candidate.archiveDigest === previous.archiveDigest) throw new Error("desktop-upgrade-successor-required");
  if (lowerRuntimeVersion(candidate.runtimeVersion, previous.runtimeVersion)) throw new Error("desktop-upgrade-older-version");
}

/** Installation coordination only; task state and execution authority remain in their existing ledgers. */
export class RuntimeGenerations {
  readonly #db: DatabaseSync;
  static observeReaders(path: string) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const version = Number(db.prepare("PRAGMA user_version").get()!["user_version"]);
      if (![1, 2, 3, 4, 5, 6, 7, 8].includes(version)) throw new Error("Unsupported installation protocol");
      if (!db.prepare("SELECT id FROM current WHERE id=1").get()) throw new Error("Unknown installation registry");
      return db.prepare(selectReaders).all();
    } finally { db.close(); }
  }
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error("Generation registry cannot be a symlink");
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; BEGIN IMMEDIATE");
      const version = this.#db.prepare("PRAGMA user_version").get()!["user_version"];
      if (![0, 1, 2, 3, 4, 5, 6, 7, 8].includes(Number(version))) throw new Error("Unsupported installation protocol");
      if (version === 0) {
        if (this.#db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().length) throw new Error("Unknown installation registry");
        this.#db.exec(`CREATE TABLE current (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, directory TEXT, previous TEXT, written INTEGER NOT NULL);
          INSERT INTO current VALUES(1,0,NULL,NULL,0);
          CREATE TABLE readers (token TEXT PRIMARY KEY, revision INTEGER NOT NULL, owner TEXT NOT NULL);
          PRAGMA user_version=1;`);
      }
      if (version === 0 || version === 1) this.#db.exec("CREATE TABLE maintenance (id INTEGER PRIMARY KEY CHECK(id=1), token TEXT NOT NULL, owner TEXT NOT NULL);");
      if (Number(version) < 3) this.#db.exec("CREATE TABLE activations (operation TEXT PRIMARY KEY, revision INTEGER NOT NULL, directory TEXT NOT NULL);");
      if (Number(version) < 4) this.#db.exec("CREATE TABLE finalizations (token TEXT PRIMARY KEY, owner TEXT NOT NULL, revision INTEGER NOT NULL, receipt TEXT NOT NULL); PRAGMA user_version=4;");
      if (Number(version) < 5) this.#db.exec(`ALTER TABLE activations RENAME TO prior_activations;
        CREATE TABLE activations (operation TEXT PRIMARY KEY, revision INTEGER NOT NULL, directory TEXT);
        INSERT INTO activations SELECT * FROM prior_activations; DROP TABLE prior_activations; PRAGMA user_version=5;`);
      if (Number(version) < 6) this.#db.exec("CREATE TABLE repair_requirements (token TEXT PRIMARY KEY, owner TEXT NOT NULL, digest TEXT NOT NULL); PRAGMA user_version=6;");
      if (Number(version) < 7) this.#db.exec(`CREATE TABLE completion_requirements (token TEXT NOT NULL, owner TEXT NOT NULL, kind TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(token,kind));
        INSERT INTO completion_requirements SELECT token,owner,'preservedInputsDigest',digest FROM repair_requirements;
        DROP TABLE repair_requirements; PRAGMA user_version=7;`);
      this.#db.exec("COMMIT");
    } catch (error) { try { this.#db.exec("ROLLBACK"); } catch {} this.#db.close(); throw error; }
  }
  close() { this.#db.close(); }
  state() {
    const row = this.#db.prepare("SELECT * FROM current WHERE id=1").get()!;
    return { revision: Number(row.revision), directory: row.directory as string | null,
      previous: row.previous as string | null, written: row.written === 1,
      maintenance: this.#db.prepare("SELECT token,owner FROM maintenance WHERE id=1").get() ?? null,
      readers: this.#db.prepare(selectReaders).all() };
  }
  #transaction<T>(operation: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try { const result = operation(); this.#db.exec("COMMIT"); return result; }
    catch (error) { try { this.#db.exec("ROLLBACK"); } catch { /* Preserve the original transaction failure. */ } throw error; }
  }
  /** Persist a single application-owned project binding with no repository mutation. */
  bindDesktopProject(projectId: string, repositoryIdentity: string, reader: InstallationStartupReader, initialize: () => void) {
    this.#transaction(() => {
      const state = this.state();
      if (state.maintenance || reader.revision !== state.revision || !state.readers.some(row =>
          row.token === reader.token && row.owner === reader.owner && row.revision === reader.revision))
        throw new Error("desktop-runtime-reader-changed");
      this.#db.exec(`CREATE TABLE IF NOT EXISTS application_projects (
        project_id TEXT PRIMARY KEY, repository_identity TEXT NOT NULL UNIQUE
      ) STRICT`);
      const prior = this.desktopProjectIdentity(projectId);
      if (prior) {
        if (prior !== repositoryIdentity) throw new Error("desktop-project-identity-changed");
        return;
      }
      if (this.desktopProjectOwner(repositoryIdentity)) throw new Error("desktop-project-already-registered");
      if (this.#db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='desktop_legacy_readers'").get() &&
          this.#db.prepare(`SELECT 1 FROM desktop_legacy_readers l JOIN readers r ON l.token=r.token
            WHERE l.repository_identity=? LIMIT 1`).get(repositoryIdentity))
        throw new Error("desktop-legacy-reader-active");
      initialize();
      this.#db.prepare("INSERT INTO application_projects VALUES(?,?)").run(projectId, repositoryIdentity);
      this.#db.prepare("UPDATE current SET written=1 WHERE id=1").run();
    });
  }
  /** Bind the compatibility entry's reader before it can create a legacy request or install hooks. */
  bindLegacyDesktopReader(identity: string, reader: InstallationStartupReader) {
    this.#transaction(() => {
      const state = this.state();
      if (state.maintenance || reader.revision !== state.revision || !state.readers.some(row =>
          row.token === reader.token && row.owner === reader.owner && row.revision === reader.revision))
        throw new Error("desktop-runtime-reader-changed");
      if (this.desktopProjectOwner(identity)) throw new Error("desktop-application-project-required");
      this.#db.exec(`CREATE TABLE IF NOT EXISTS desktop_legacy_readers (
        token TEXT PRIMARY KEY REFERENCES readers(token) ON DELETE CASCADE, repository_identity TEXT NOT NULL
      ) STRICT`);
      this.#db.prepare("INSERT INTO desktop_legacy_readers VALUES(?,?)").run(reader.token, identity);
    });
  }
  static desktopProjectOwner(path: string, identity: string): string | null {
    const db = new DatabaseSync(path, { readOnly: true });
    try { return this.projectOwner(db, identity); } finally { db.close(); }
  }
  private desktopProjectOwner(identity: string) { return RuntimeGenerations.projectOwner(this.#db, identity); }
  private static projectOwner(db: DatabaseSync, identity: string): string | null {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='application_projects'").get()) return null;
    const row = db.prepare("SELECT project_id FROM application_projects WHERE repository_identity=?").get(identity);
    return row ? String(row.project_id) : null;
  }
  desktopProjectIdentity(projectId: string): string | null {
    if (!this.#db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='application_projects'").get()) return null;
    const row = this.#db.prepare("SELECT repository_identity FROM application_projects WHERE project_id=?").get(projectId);
    return row ? String(row.repository_identity) : null;
  }
  desktopProjects(): Array<{ projectId: string; repositoryIdentity: string }> {
    if (!this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='application_projects' AND type='table'").get()) return [];
    return this.#db.prepare("SELECT project_id AS projectId, repository_identity AS repositoryIdentity FROM application_projects ORDER BY project_id")
      .all() as Array<{ projectId: string; repositoryIdentity: string }>;
  }

  desktopStoreName(projectId: string, generation = this.state().directory): string | null {
    return readDesktopStoreName(this.#db, projectId, generation);
  }

  activation(operation: string) {
    return this.#db.prepare("SELECT revision,directory FROM activations WHERE operation=?").get(operation) ?? null;
  }
  hasActivation(revision: number, directory: string) {
    return !!this.#db.prepare("SELECT 1 FROM activations WHERE revision=? AND directory=? LIMIT 1").get(revision, directory);
  }
  desktopArchiveSuperseded(archive: string) {
    return !!this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='desktop_superseded_archives'").get() &&
      !!this.#db.prepare(`SELECT 1 FROM desktop_superseded_archives WHERE archive=?
        AND COALESCE(retry_revision,-1) <> (SELECT revision FROM current WHERE id=1)`).get(archive);
  }
  activate(directory: string, expectedRevision: number, maintenanceToken?: string, operation?: string, desktop = false,
    stores: readonly DesktopStoreSelection[] = []) {
    const verified = inspectRuntimeGeneration(directory);
    const current = desktop ? this.state().directory : null;
    const previous = current ? inspectRuntimeGeneration(current) : null;
    return this.#transaction(() => {
      const state = this.state();
      if (state.maintenance && state.maintenance.token !== maintenanceToken) throw new Error("Installation maintenance ownership required");
      if (state.revision !== expectedRevision || state.readers.length) throw new Error("Activation requires current revision and drained readers");
      if (state.directory === verified.directory) return state;
      if (this.desktopArchiveSuperseded(verified.archiveDigest)) throw new Error("desktop-upgrade-superseded-archive");
      if (!desktop && (this.#hasDesktopStoreCopies(state.directory) || this.#hasDesktopStoreCopies(verified.directory)))
        throw new Error("desktop-runtime-storage-selection-required");
      if (desktop) {
        if (!maintenanceToken || !operation || !previous || state.directory !== previous.directory || !state.maintenance)
          throw new Error("Desktop replacement requires backed maintenance");
        assertDesktopSuccessor(verified, previous);
        // Keep the archive identity even after its extracted files are retired.
        this.#db.exec("CREATE TABLE IF NOT EXISTS desktop_superseded_archives (archive TEXT PRIMARY KEY, retry_revision INTEGER) STRICT");
        this.#db.prepare("INSERT OR REPLACE INTO desktop_superseded_archives VALUES(?,NULL)").run(previous.archiveDigest);
        this.#selectDesktopStores(previous.directory, verified.directory, maintenanceToken, stores);
      }
      this.#db.prepare("UPDATE current SET revision=revision+1,previous=directory,directory=?,written=0 WHERE id=1").run(verified.directory);
      if (operation) this.#db.prepare("INSERT INTO activations VALUES(?,?,?)").run(operation, state.revision + 1, verified.directory);
      return this.state();
    });
  }
  #selectDesktopStores(previous: string, candidate: string, token: string, stores: readonly DesktopStoreSelection[]) {
    const existing = this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='desktop_store_paths' AND type='table'").get();
    if (!existing && !stores.length) return;
    const projects = new Set(this.desktopProjects().map(project => project.projectId));
    const names = new Map(stores.map(store => [store.projectId, store.name]));
    if (names.size !== stores.length || stores.some(store => !projects.has(store.projectId) || store.name !== `harness-upgrade-${token}.db` ||
        [store.digest, store.sourceDigest, store.backupDigest].some(value => !/^sha256:[a-f0-9]{64}$/u.test(value))))
      throw new Error("desktop-store-selection-invalid");
    this.#db.exec(`CREATE TABLE IF NOT EXISTS desktop_store_paths (
      generation TEXT NOT NULL, project_id TEXT NOT NULL, name TEXT NOT NULL, copy_digest TEXT NOT NULL,
      source_digest TEXT NOT NULL, backup_digest TEXT NOT NULL, PRIMARY KEY(generation,project_id)) STRICT`);
    this.#db.prepare("DELETE FROM desktop_store_paths WHERE generation=?").run(candidate);
    this.#db.prepare(`INSERT INTO desktop_store_paths
      SELECT ?,project_id,name,copy_digest,source_digest,backup_digest FROM desktop_store_paths WHERE generation=?`).run(candidate, previous);
    const assign = this.#db.prepare("INSERT OR REPLACE INTO desktop_store_paths VALUES(?,?,?,?,?,?)");
    for (const store of stores)
      assign.run(candidate, store.projectId, store.name, store.digest, store.sourceDigest, store.backupDigest);
    this.#selectStorageProtocol(candidate);
  }
  #hasDesktopStoreCopies(generation: string | null) {
    return generation !== null &&
      !!this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='desktop_store_paths' AND type='table'").get() &&
      !!this.#db.prepare("SELECT 1 FROM desktop_store_paths WHERE generation=? LIMIT 1").get(generation);
  }
  #selectStorageProtocol(generation: string | null) {
    if (!this.#db.prepare("SELECT 1 FROM sqlite_master WHERE name='desktop_store_paths' AND type='table'").get()) return;
    // An older runtime must refuse admission while it would otherwise open a superseded task database.
    this.#db.exec(this.#hasDesktopStoreCopies(generation) ? "PRAGMA user_version=8" : "PRAGMA user_version=7");
  }
  acquire(owner: string, maintenanceToken?: string) {
    return this.#acquire(owner,maintenanceToken,false);
  }
  reserveStartupTask(taskId:string,expected?:{token:string;revision:number;directory:string;owner:string}) {
    if(!/^sha256:[a-f0-9]{64}$/u.test(taskId))throw new Error("Invalid startup task identity");
    if(expected && (expected.owner!==`startup-task:${taskId}` || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(expected.token)))throw new Error("Invalid planned startup reader");
    return this.#acquire(`startup-task:${taskId}`,undefined,true,expected);
  }
  #acquire(owner:string,maintenanceToken:string|undefined,reuse:boolean,expected?:{token:string;revision:number;directory:string}) {
    text(owner, "runtime reader owner");
    return this.#transaction(() => {
      const state = this.state();
      if (state.maintenance && state.maintenance.token !== maintenanceToken) throw new Error(RUNTIME_MAINTENANCE_MESSAGE);
      if (!state.directory) throw new Error("No active generation");
      if(expected && (expected.revision!==state.revision || expected.directory!==state.directory))throw new Error("Planned startup generation changed");
      if(reuse) {
        const existing=this.#db.prepare("SELECT token,revision FROM readers WHERE owner=?").all(owner);
        if(existing.length>1 || (existing[0] && existing[0].revision!==state.revision))throw new Error("Startup reader identity requires reconciliation");
        if(existing[0]) {
          if(expected && existing[0].token!==expected.token)throw new Error("Planned startup reader changed");
          return {token:String(existing[0].token),revision:state.revision,directory:state.directory,owner};
        }
      }
      const token = expected?.token??randomUUID();
      this.#db.prepare("INSERT INTO readers VALUES(?,?,?)").run(token, state.revision, owner);
      return { token, revision: state.revision, directory: state.directory, owner };
    });
  }
  markWritten(token: string, owner: string) {
    return this.#transaction(() => {
      const row = this.#db.prepare("SELECT revision FROM readers WHERE token=? AND owner=?").get(token, owner);
      if (!row || row.revision !== this.state().revision) throw new Error("Current reader required before writes");
      this.#db.prepare("UPDATE current SET written=1 WHERE id=1").run();
    });
  }
  retain(parentToken: string, parentOwner: string, owner: string, maintenanceToken?: string) {
    text(owner, "runtime reader owner");
    return this.#transaction(() => {
      const parent = this.#db.prepare("SELECT revision FROM readers WHERE token=? AND owner=?").get(parentToken, parentOwner);
      const state = this.state();
      if (state.maintenance && state.maintenance.token !== maintenanceToken) throw new Error(RUNTIME_MAINTENANCE_MESSAGE);
      if (!parent || parent.revision !== state.revision || !state.directory) throw new Error("Current parent reader required");
      const token = randomUUID();
      this.#db.prepare("INSERT INTO readers VALUES(?,?,?)").run(token, state.revision, owner);
      // Detached work can outlive its caller; reservation itself crosses the possible-write boundary.
      this.#db.prepare("UPDATE current SET written=1 WHERE id=1").run();
      return { token, revision: state.revision, directory: state.directory, owner };
    });
  }
  release(token: string, owner: string) {
    if (this.#db.prepare("DELETE FROM readers WHERE token=? AND owner=?").run(token, owner).changes !== 1) throw new Error("Runtime reader ownership mismatch");
  }
  /** Recovery verified that the reserved native check never obtained its execution claim. */
  releaseUnstartedCheck(id: string) {
    if (!/^[a-f0-9-]{36}$/u.test(id)) throw new Error("Invalid check reservation");
    this.#db.prepare("DELETE FROM readers WHERE owner=?").run(`check:${id}`);
  }
  /** A cooperating chat releases its reservation, never another command's runtime access. */
  relinquishStartupReader(reader: InstallationStartupReader, expectedCurrent: {revision:number;directory:string} = reader) {
    if (!/^startup-task:sha256:[a-f0-9]{64}$/u.test(reader.owner)) throw new Error("Startup reader required");
    return this.#transaction(() => {
      const state = this.state();
      if (state.maintenance) throw new Error("Startup relinquishment cannot cross active maintenance");
      if (state.revision !== expectedCurrent.revision || state.directory !== expectedCurrent.directory || state.revision < reader.revision ||
        (state.revision === reader.revision && state.directory !== reader.directory))
        throw new Error("Startup relinquishment generation changed");
      const held = state.readers.filter(row => row.owner === reader.owner || row.token === reader.token);
      if (held.length > 1 || (held[0] && (state.revision !== reader.revision || held[0].token !== reader.token || held[0].owner !== reader.owner || held[0].revision !== reader.revision)))
        throw new Error("Startup relinquishment reader changed");
      // An interruption after this ledger commits can replay against the retained exact task binding.
      if (held[0]) this.#db.prepare("DELETE FROM readers WHERE token=? AND owner=? AND revision=?").run(reader.token, reader.owner, reader.revision);
    });
  }
  /** A startup handoff consumes the reader without ending the task's ownership obligation. */
  retireStartupReader(reader: { token: string; owner: string; revision: number; directory: string }): boolean {
    if (!/^startup-task:sha256:[a-f0-9]{64}$/u.test(reader.owner)) throw new Error("Startup reader required");
    return this.#transaction(() => {
      if (this.state().maintenance?.owner === `startup-update:${digest(reader)}`) return false;
      const maintenance=this.state().maintenance;
      if(maintenance && this.#db.prepare("SELECT 1 FROM completion_requirements WHERE token=? AND owner=? AND kind='startupHandoff' AND digest=?")
        .get(String(maintenance.token),String(maintenance.owner),digest(reader)))return false;
      const row = this.#db.prepare("SELECT owner,revision FROM readers WHERE token=?").get(reader.token);
      if (row && (row.owner !== reader.owner || row.revision !== reader.revision)) throw new Error("Startup reader ownership changed");
      if (row) this.#db.prepare("DELETE FROM readers WHERE token=? AND owner=? AND revision=?").run(reader.token, reader.owner, reader.revision);
      return true;
    });
  }
  /** A confirmed cleanup may be replayed; an existing reader must still match its exact reservation. */
  releaseConfirmed(token: string, owner: string, revision: number): boolean {
    return this.#transaction(() => {
      const row = this.#db.prepare("SELECT owner,revision FROM readers WHERE token=?").get(token);
      if (!row) return false;
      if (row.owner !== owner || row.revision !== revision) throw new Error("Runtime reader ownership mismatch");
      this.#db.prepare("DELETE FROM readers WHERE token=? AND owner=? AND revision=?").run(token, owner, revision);
      return true;
    });
  }
  rollback(expectedRevision: number, maintenanceToken?: string, operation?: string, legacy = false, maintenanceOwner?: string) {
    return this.#transaction(() => {
      const state = this.state();
      if (state.maintenance?.token !== maintenanceToken || maintenanceOwner !== undefined && state.maintenance?.owner !== maintenanceOwner)
        throw new Error("Installation maintenance ownership required");
      if (maintenanceToken) this.assertNoRepair(maintenanceToken);
      if (state.revision !== expectedRevision || state.readers.length || state.written || (!state.previous && !(legacy && operation && state.maintenance))) throw new Error("Rollback unavailable; drain and forward-repair after writes");
      if (state.previous) inspectRuntimeGeneration(state.previous);
      if (state.directory && this.#db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='desktop_superseded_archives'").get()) {
        const archive = inspectRuntimeGeneration(state.directory).archiveDigest;
        this.#db.prepare("INSERT OR REPLACE INTO desktop_superseded_archives VALUES(?,?)").run(archive, state.revision + 1);
      }
      this.#db.prepare("UPDATE current SET revision=revision+1,directory=previous,previous=NULL,written=0 WHERE id=1").run();
      this.#selectStorageProtocol(state.previous);
      if (operation) this.#db.prepare("INSERT INTO activations VALUES(?,?,?)").run(operation, state.revision + 1, state.previous);
      return this.state();
    });
  }
  beginMaintenance(owner: string, expectedRevision: number, operationToken?: string) {
    text(owner, "maintenance owner");
    if (operationToken !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(operationToken))
      throw new Error("Maintenance operation token must be a UUID v4");
    return this.#transaction(() => {
      const state = this.state();
      if (operationToken && state.maintenance?.token === operationToken && state.maintenance.owner === owner && state.revision === expectedRevision)
        return { token: operationToken, owner, revision: state.revision };
      if (operationToken && this.#db.prepare("SELECT 1 FROM finalizations WHERE token=?").get(operationToken))
        throw new Error("Maintenance operation already finalized");
      if (state.maintenance || state.revision !== expectedRevision) throw new Error("Maintenance already owned or revision changed");
      const token = operationToken ?? randomUUID();
      this.#db.prepare("INSERT INTO maintenance VALUES(1,?,?)").run(token, owner);
      return { token, owner, revision: state.revision };
    });
  }
  /** Preserve the explicit operation's exclusion while exchanging its sole native parent reader. */
  handoffInstallationReader(token:string,owner:string,reader:InstallationStartupReader,replayOnly=false) {
    if(!/^startup-task:sha256:[a-f0-9]{64}$/u.test(reader.owner) || !reader.token || !reader.directory || !Number.isSafeInteger(reader.revision))
      throw new Error("Exact installation startup reader required");
    return this.#transaction(()=>{
      const state=this.state(),identity=digest(reader);
      if(state.maintenance?.token!==token || state.maintenance.owner!==owner ||
        state.revision!==reader.revision || state.directory!==reader.directory)
        throw new Error("Installation handoff ownership or generation changed");
      const prior=this.#db.prepare("SELECT owner,digest FROM completion_requirements WHERE token=? AND kind='startupHandoff'").get(token);
      if(prior) {
        if(prior.owner!==owner || prior.digest!==identity || state.readers.length)throw new Error("Installation handoff replay differs");
        return;
      }
      if(replayOnly)throw new Error("Absent parent recovery requires an already consumed installation handoff");
      const held=state.readers[0];
      if(state.readers.length!==1 || held?.token!==reader.token || held.owner!==reader.owner || held.revision!==reader.revision)
        throw new Error("Installation handoff requires the sole recorded parent reader");
      this.#db.prepare("INSERT INTO completion_requirements VALUES(?,?,'startupHandoff',?)").run(token,owner,identity);
      this.#db.prepare("DELETE FROM readers WHERE token=? AND owner=? AND revision=?").run(reader.token,reader.owner,reader.revision);
    });
  }
  cancelInstallationHandoff(token:string,owner:string,reader:InstallationStartupReader,closed=false) {
    return this.#transaction(()=>{
      const state=this.state(),receipt={kind:"installation-cancelled",startupReader:reader};
      const prior=this.#db.prepare("SELECT owner,revision,receipt FROM finalizations WHERE token=?").get(token);
      if(prior) {
        if(prior.owner!==owner || prior.revision!==reader.revision || digest(JSON.parse(String(prior.receipt)))!==digest(receipt))
          throw new Error("Installation cancellation replay differs");
        return reader;
      }
      if(state.revision!==reader.revision || state.directory!==reader.directory ||
        state.maintenance?.token!==token || state.maintenance.owner!==owner)
        throw new Error("Installation cancellation requires the original drained generation");
      const requirements=this.#db.prepare("SELECT owner,kind,digest FROM completion_requirements WHERE token=?").all(token);
      const unconsumed=!requirements.length && state.readers.some(row=>row.token===reader.token && row.owner===reader.owner && row.revision===reader.revision);
      const retiredBeforeConsumption=closed && !requirements.length && !state.readers.some(row=>row.token===reader.token || row.owner===reader.owner);
      if(!unconsumed && !retiredBeforeConsumption && (state.readers.length || requirements.length!==1 || requirements[0]?.kind!=="startupHandoff" || requirements[0].owner!==owner || requirements[0].digest!==digest(reader)))
        throw new Error("Installation cancellation requires the exact handoff before activation");
      if(!unconsumed && !closed)this.#db.prepare("INSERT INTO readers VALUES(?,?,?)").run(reader.token,reader.revision,reader.owner);
      this.#db.prepare("INSERT INTO finalizations VALUES(?,?,?,?)").run(token,owner,state.revision,JSON.stringify(receipt));
      this.#db.prepare("DELETE FROM maintenance WHERE token=? AND owner=?").run(token,owner);
      return reader;
    });
  }
  /** Exchange exactly one parent reservation for exclusion in a single SQLite transaction. */
  beginStartupMaintenance(reader:{token:string;owner:string;revision:number;directory:string},operationToken:string) {
    if(!/^startup-task:sha256:[a-f0-9]{64}$/u.test(reader.owner) || !reader.token || !Number.isSafeInteger(reader.revision) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(operationToken))
      throw new Error("Exact startup reservation and operation token required");
    const owner=`startup-update:${digest(reader)}`;
    return this.#transaction(()=>{
      const state=this.state();
      if(state.revision!==reader.revision || state.directory!==reader.directory)throw new Error("Startup generation changed");
      if(state.maintenance?.token===operationToken && state.maintenance.owner===owner && !state.readers.length)
        return {token:operationToken,owner,revision:state.revision};
      if(state.maintenance || this.#db.prepare("SELECT 1 FROM finalizations WHERE token=?").get(operationToken))
        throw new Error("Startup maintenance already owned or finalized");
      const held=state.readers[0];
      if(state.readers.length!==1 || held?.token!==reader.token || held.owner!==reader.owner || held.revision!==reader.revision)
        throw new Error("Startup update requires the sole recorded parent reservation");
      this.#db.prepare("INSERT INTO maintenance VALUES(1,?,?)").run(operationToken,owner);
      this.#db.prepare("DELETE FROM readers WHERE token=? AND owner=? AND revision=?").run(reader.token,reader.owner,reader.revision);
      return {token:operationToken,owner,revision:state.revision};
    });
  }
  /** Restore the original reservation only before activation, without reopening an admission gap. */
  cancelStartupMaintenance(reader:{token:string;owner:string;revision:number;directory:string},operationToken:string,restoration?:string) {
    const owner=`startup-update:${digest(reader)}`,restored={...reader,revision:reader.revision+(restoration?2:0)};
    const receipt=restoration?{kind:"startup-restored",reader:restored,previousReader:reader,restoration}:{kind:"startup-cancelled",reader};
    return this.#transaction(()=>{
      const state=this.state();
      if(state.revision!==restored.revision || state.directory!==reader.directory)
        throw new Error("Startup cancellation requires the original generation");
      if(restoration){
        const activation=this.activation(restoration);
        if(!activation || activation.revision!==state.revision || activation.directory!==state.directory || state.previous!==null)
          throw new Error("Startup restoration identity differs");
      }
      const prior=this.#db.prepare("SELECT owner,revision,receipt FROM finalizations WHERE token=?").get(operationToken);
      if(prior){
        if(prior.owner!==owner || prior.revision!==state.revision || digest(JSON.parse(String(prior.receipt)))!==digest(receipt))
          throw new Error("Startup cancellation receipt differs");
        return restored;
      }
      if(state.maintenance?.token!==operationToken || state.maintenance.owner!==owner || state.readers.length)
        throw new Error("Startup cancellation requires exact drained maintenance");
      if(restoration && state.written)throw new Error("Startup restoration cannot discard writes");
      this.assertNoRepair(operationToken);
      this.#db.prepare("INSERT INTO readers VALUES(?,?,?)").run(restored.token,restored.revision,restored.owner);
      this.#db.prepare("INSERT INTO finalizations VALUES(?,?,?,?)").run(operationToken,owner,state.revision,JSON.stringify(receipt));
      this.#db.prepare("DELETE FROM maintenance WHERE id=1 AND token=? AND owner=?").run(operationToken,owner);
      return restored;
    });
  }
  /** After verified commit/readback, retain hook evidence and atomically restore the parent's reader. */
  finishStartupMaintenance(reader:{token:string;owner:string;revision:number;directory:string},operationToken:string,
    receipt:{lockDigest:string;readback:string;workspace:string;commit:string}) {
    if(!/^sha256:[a-f0-9]{64}$/u.test(receipt.lockDigest) || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(receipt.commit) ||
      !receipt.workspace || !receipt.readback)throw new Error("Verified startup completion identity required");
    const owner=`startup-update:${digest(reader)}`,savedReceipt={...receipt,startupReader:reader};
    return this.#transaction(()=>{
      const state=this.state();
      if(state.revision!==reader.revision+1 || !state.directory || state.directory===reader.directory)
        throw new Error("Startup completion requires the activated successor generation");
      const restored={...reader,revision:state.revision,directory:state.directory};
      const prior=this.#db.prepare("SELECT owner,revision,receipt FROM finalizations WHERE token=?").get(operationToken);
      if(prior){
        if(prior.owner!==owner || prior.revision!==state.revision || digest(JSON.parse(String(prior.receipt)))!==digest(savedReceipt))
          throw new Error("Startup completion receipt differs");
        return {reader:restored,state,replayed:true};
      }
      if(state.maintenance?.token!==operationToken || state.maintenance.owner!==owner || state.readers.length)
        throw new Error("Startup completion requires owned drained maintenance");
      this.assertNoRepair(operationToken);
      this.#db.prepare("INSERT INTO readers VALUES(?,?,?)").run(restored.token,restored.revision,restored.owner);
      this.#db.prepare("INSERT INTO finalizations VALUES(?,?,?,?)").run(operationToken,owner,state.revision,JSON.stringify(savedReceipt));
      this.#db.prepare("DELETE FROM maintenance WHERE id=1 AND token=? AND owner=?").run(operationToken,owner);
      return {reader:restored,state:this.state(),replayed:false};
    });
  }
  requireRepair(token: string, owner: string, digest: string) {
    return this.requireCompletion(token, owner, "preservedInputsDigest", digest);
  }
  requireCompletion(token: string, owner: string, kind: "preservedInputsDigest" | "hostInstructionsDigest" | "legacyHistoryDigest", digest: string) {
    text(digest, "completion requirement digest");
    return this.#transaction(() => {
      const existing = this.#db.prepare("SELECT owner,digest FROM completion_requirements WHERE token=? AND kind=?").get(token, kind);
      if (existing) {
        if (existing.owner !== owner || existing.digest !== digest) throw new Error("Completion requirement identity differs");
        return;
      }
      const state = this.state();
      if (state.maintenance?.token !== token || state.maintenance.owner !== owner || state.readers.length) throw new Error("Completion requirement needs owned drained maintenance");
      this.#db.prepare("INSERT INTO completion_requirements VALUES(?,?,?,?)").run(token, owner, kind, digest);
    });
  }
  assertNoRepair(token: string) {
    if (this.#db.prepare("SELECT token FROM completion_requirements WHERE token=? AND kind='preservedInputsDigest'").get(token)) throw new Error("Forward repair preservation readback required");
    if (this.#db.prepare("SELECT token FROM completion_requirements WHERE token=? AND kind='legacyHistoryDigest'").get(token)) throw new Error("Legacy history readback required");
    if (this.#db.prepare("SELECT token FROM completion_requirements WHERE token=?").get(token)) throw new Error("Host instruction completion readback required");
  }
  endMaintenance(token: string, owner: string) {
    this.assertNoRepair(token);
    if (this.#db.prepare("DELETE FROM maintenance WHERE id=1 AND token=? AND owner=?").run(token, owner).changes !== 1) throw new Error("Maintenance ownership mismatch");
  }
  finalization(token: string, owner: string): { revision: number; receipt: { lockDigest: string; readback: string; workspace: string; preservedInputsDigest?: string; hostInstructionsDigest?: string; legacyHistoryDigest?: string } } | null {
    const row = this.#db.prepare("SELECT revision,receipt FROM finalizations WHERE token=? AND owner=?").get(token, owner);
    return row ? { revision: Number(row.revision), receipt: JSON.parse(String(row.receipt)) } : null;
  }
  finishMaintenance(token: string, owner: string, revision: number, receipt: { lockDigest: string; readback: string; workspace: string; preservedInputsDigest?: string; hostInstructionsDigest?: string; legacyHistoryDigest?: string }, startupReader?:InstallationStartupReader) {
    return this.#transaction(() => {
      const state = this.state();
      if (state.revision !== revision || state.readers.length || state.written) throw new Error("Activation readback no longer identifies a drained pre-write generation");
      for (const requirement of this.#db.prepare("SELECT owner,kind,digest FROM completion_requirements WHERE token=?").all(token)) {
        const observed = requirement.kind === "startupHandoff" && startupReader ? digest(startupReader) : requirement.kind === "preservedInputsDigest" ? receipt.preservedInputsDigest : requirement.kind === "hostInstructionsDigest" ? receipt.hostInstructionsDigest : requirement.kind === "legacyHistoryDigest" ? receipt.legacyHistoryDigest : undefined;
        if (requirement.owner !== owner || requirement.digest !== observed) throw new Error(requirement.kind === "preservedInputsDigest" ? "Forward repair preservation readback required" : requirement.kind === "legacyHistoryDigest" ? "Legacy history readback required" : "Host instruction completion readback required");
      }
      if(startupReader) {
        const held=this.#db.prepare("SELECT owner,digest FROM completion_requirements WHERE token=? AND kind='startupHandoff'").get(token);
        if(held?.owner!==owner || held.digest!==digest(startupReader) || state.revision!==startupReader.revision+1 ||
          !state.directory || state.directory===startupReader.directory)throw new Error("Installation successor reader differs");
        this.#db.prepare("INSERT INTO readers VALUES(?,?,?)").run(startupReader.token,state.revision,startupReader.owner);
      }
      if (this.#db.prepare("DELETE FROM maintenance WHERE id=1 AND token=? AND owner=?").run(token, owner).changes !== 1) throw new Error("Maintenance ownership mismatch");
      this.#db.prepare("INSERT INTO finalizations VALUES(?,?,?,?)").run(token, owner, revision, JSON.stringify({...receipt,...(startupReader?{startupReader}:{})}));
      return this.state();
    });
  }
}
