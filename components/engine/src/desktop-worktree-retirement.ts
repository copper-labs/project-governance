/** Source-side checks for retiring a linked checkout. Host ownership and use are checked separately. */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, opendirSync, readSync,
  readdirSync, realpathSync, renameSync, type BigIntStats } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { cleanIntegrationTip, inspectDesktopBranchCheckout, type DesktopIntegrationTip } from "./desktop-integration.ts";
import { assertDesktopGitConfiguration, DESKTOP_GIT_EXECUTABLE, desktopAbsentWorktreeRegistration, desktopGitEnvironment, desktopWorktreeLockReason,
  desktopWorktreeRelocationPending } from "./desktop-git-configuration.ts";
import { lockPrivateDirectory, observeAllocationInode, observeFilesystemObject, type FilesystemObjectIdentity } from "./filesystem-object.ts";
import { assertDesktopWorktreeEvidenceIdle } from "./desktop-worktree-evidence.ts";
import { assertDesktopWorktreeRetirementTask, type DesktopWorktreeRetirementTask } from "./cowork-tasks.ts";
import { assertDesktopIdentityStorage, publishRetiredCheckoutEvidence, readDesktopCheckoutAlias,
  type RetiredCheckoutEvidence } from "./desktop-checkout-identity.ts";
import { checkRetentionRegistryIdentity } from "./check-payload.ts";

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const maxEntries = 50_000;
const maxDocumentBytes = 1024 * 1024;
const maxDocumentProofBytes = 64 * 1024 * 1024;
const documentMismatch = "desktop-worktree-retirement-document-bytes-unconfirmed";
const inventoryLimit = "desktop-worktree-retirement-inventory-limit";
const unclassified = "desktop-worktree-retirement-unclassified-files";
const reconcile = "desktop-worktree-retirement-location-unconfirmed";
const operationId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

function inventoryTrackedFiles(root: string, paths: Iterable<string>, deadline = performance.now() + 5_000,
    inspectFile?: (path: string, info: BigIntStats) => void) {
  const tracked = new Set(paths);
  tracked.delete("");
  if (tracked.size > maxEntries) throw new Error(inventoryLimit);
  const parents = new Set<string>();
  for (const path of tracked) {
    if (path.startsWith("/") || /(?:^|\/)(?:\.{1,2}|\.git)(?:\/|$)/u.test(path)) throw new Error(unclassified);
    for (let directory = dirname(path); directory !== "." && !parents.has(directory); directory = dirname(directory)) {
      parents.add(directory);
      if (parents.size + tracked.size > maxEntries || performance.now() > deadline) throw new Error(inventoryLimit);
    }
  }
  const original = lstatSync(root, { bigint: true });
  const pending = [""];
  let entries = 0, files = 0, apparentBytes = 0n, allocatedBytes = 0n;
  while (pending.length) {
    const parent = pending.pop()!;
    const directory = opendirSync(join(root, parent));
    try {
      for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
        if (++entries > maxEntries || performance.now() > deadline) throw new Error(inventoryLimit);
        const path = parent ? join(parent, entry.name) : entry.name;
        const info = lstatSync(join(root, path), { bigint: true });
        if (entry.name.includes("\uFFFD") || info.dev !== original.dev) throw new Error(unclassified);
        if (path === ".git" && info.isFile() && info.nlink === 1n) continue;
        if (info.isDirectory() && parents.has(path)) { pending.push(path); continue; }
        if (!info.isFile() || info.nlink !== 1n || !tracked.delete(path)) throw new Error(unclassified);
        inspectFile?.(path, info);
        files++;
        apparentBytes += info.size;
        allocatedBytes += info.blocks * 512n;
      }
    } finally { directory.closeSync(); }
  }
  const current = lstatSync(root, { bigint: true });
  if (tracked.size || current.dev !== original.dev || current.ino !== original.ino || current.birthtimeNs !== original.birthtimeNs)
    throw new Error("desktop-worktree-retirement-source-changed");
  return { files, apparentBytes: apparentBytes.toString(), allocatedBytes: allocatedBytes.toString() };
}

/** Report only whether the current Git content is safe to consider. This never grants deletion authority. */
export function inspectDesktopWorktreeRetirement(source: DesktopIntegrationTip, integratedRef: string, ownedLock?: string,
    integratedProof = source.commit) {
  if (![source.ref, integratedRef].every(ref => ref.startsWith("refs/heads/")) ||
      source.ref === integratedRef || !oid.test(source.commit) || !oid.test(integratedProof))
    throw new Error("desktop-worktree-retirement-input-invalid");
  const checkout = cleanIntegrationTip(source, "source", ownedLock);
  const common = checkout.text("rev-parse", "--path-format=absolute", "--git-common-dir");
  const admin = checkout.text("rev-parse", "--absolute-git-dir");
  if (dirname(admin) !== join(common, "worktrees")) throw new Error("desktop-worktree-retirement-linked-required");
  if (lstatSync(join(common, "info", "grafts"), { throwIfNoEntry: false }))
    throw new Error("desktop-worktree-retirement-grafted-history");
  const destination = checkout.text("show-ref", "--hash", "--verify", "--", integratedRef);
  if (!oid.test(destination)) throw new Error("desktop-worktree-retirement-target-unavailable");
  try {
    checkout.git("merge-base", "--is-ancestor", source.commit, destination);
    if (integratedProof !== source.commit) checkout.git("merge-base", "--is-ancestor", integratedProof, destination);
  }
  catch (error) {
    if ((error as { status?: number }).status === 1) throw new Error("desktop-worktree-retirement-unintegrated");
    throw error;
  }
  const paths = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(checkout.git("ls-files", "-z"));
  const inventory = inventoryTrackedFiles(checkout.root, paths.split("\0"));
  const current = cleanIntegrationTip(source, "source", ownedLock);
  if (current.text("rev-parse", "--absolute-git-dir") !== admin ||
      current.text("show-ref", "--hash", "--verify", "--", integratedRef) !== destination)
    throw new Error("desktop-worktree-retirement-source-changed");
  return { ...inventory, sourceCommit: source.commit, integratedCommit: destination };
}

export interface RetirementIntent {
  version: 1;
  operation: string;
  source: DesktopIntegrationTip;
  integratedRef: string;
  integratedCommit: string;
  common: string;
  admin: string;
  checkout: FilesystemObjectIdentity;
  administration: FilesystemObjectIdentity;
  repository: FilesystemObjectIdentity;
  allocation: FilesystemObjectIdentity;
  evidenceState: string;
  evidenceStorage: FilesystemObjectIdentity;
  evidenceEnrollment?: Pick<RetiredCheckoutEvidence, "registry" | "registryIdentity" | "registryObject" | "locator">;
  task?: DesktopWorktreeRetirementTask;
}

function assertRetirementEvidenceIdle(intent: RetirementIntent, staged?: string) {
  assertDesktopWorktreeEvidenceIdle(intent.evidenceState, intent.source.root, intent.common, intent.administration, {
    adminPath: intent.admin, ...(staged && { relocated: { path: staged, checkout: intent.checkout } }),
  });
}

function assertRetirementTaskReady({ task, common, source }: Pick<RetirementIntent, 'task' | 'common' | 'source'>) {
  if (!task) return;
  const directory = join(common, "harness"), database = join(directory, "harness.db");
  if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory() || realpathSync(directory) !== directory)
    throw new Error("desktop-retirement-task-store-unconfirmed");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const item = lstatSync(database + suffix, { throwIfNoEntry: false });
    if (item ? !item.isFile() || item.nlink !== 1 : suffix === "") throw new Error("desktop-retirement-task-store-unconfirmed");
  }
  assertDesktopWorktreeRetirementTask(database, source.root, source.ref, task);
}

const lockReason = (intent: RetirementIntent) => `desktop-retirement:${intent.operation}`;
const retainedReferenceError = "desktop-worktree-retirement-reference-unconfirmed";

function retainedReference(intent: RetirementIntent) {
  if (intent.version !== 1 || !operationId.test(intent.operation) || !oid.test(intent.source.commit))
    throw new Error(retainedReferenceError);
  return `refs/ply/retirements/${intent.operation}`;
}

function filesystemIdentity(path: string) {
  const state = observeFilesystemObject(path);
  if (!state) throw new Error(reconcile);
  return state;
}

function sameObject(path: string, expected: FilesystemObjectIdentity) {
  const current = filesystemIdentity(path);
  return current.volume === expected.volume && current.inode === expected.inode && current.birth === expected.birth;
}

function retirementRepository(intent: RetirementIntent, workspace: string) {
  assertDesktopGitConfiguration(workspace);
  const options = {
    env: desktopGitEnvironment({}), timeout: 5000, maxBuffer: maxDocumentBytes + 1,
  };
  if (!sameObject(intent.common, intent.repository) ||
      !execFileSync(DESKTOP_GIT_EXECUTABLE, ["rev-parse", "--path-format=absolute", "--git-common-dir"],
        { ...options, cwd: workspace, stdio: "pipe" }).equals(Buffer.from(intent.common + "\n")))
    throw new Error(retainedReferenceError);
  const git = (args: string[], input?: string, bounds?: { maxBuffer: number; timeout: number }, lease?: number) => execFileSync(DESKTOP_GIT_EXECUTABLE,
    ["--git-dir", intent.common, "--literal-pathspecs", "--no-optional-locks", ...args],
    { ...options, ...bounds, cwd: "/", input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe",
      ...(lease === undefined ? [] : [lease])] });
  const reference = retainedReference(intent);
  const present = () => {
    if (!sameObject(intent.common, intent.repository)) throw new Error(retainedReferenceError);
    try { git(["show-ref", "--exists", reference]); }
    catch (error) {
      if ((error as { status?: number }).status === 2) return false;
      throw error;
    }
    const output = git(["for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)", reference]);
    if (!output.equals(Buffer.from(`${reference}\0${intent.source.commit}\0\n`)))
      throw new Error(retainedReferenceError);
    return true;
  };
  return { git, present, reference };
}

function readDocumentDigest(path: string, original: BigIntStats, buffer: Buffer) {
  // macOS O_NOFOLLOW_ANY refuses a raced symlink anywhere in the opened path.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | 0x20000000);
  const matches = (info: BigIntStats) => info.isFile() && info.nlink === 1n &&
    info.dev === original.dev && info.ino === original.ino && info.birthtimeNs === original.birthtimeNs &&
    info.size === original.size && info.mtimeNs === original.mtimeNs && info.ctimeNs === original.ctimeNs;
  try {
    if (!matches(fstatSync(fd, { bigint: true }))) throw new Error(documentMismatch);
    let read = 0, count: number;
    const size = Number(original.size);
    while (read < size && (count = readSync(fd, buffer, read, size - read, read)) > 0) read += count;
    if (read !== size || !matches(fstatSync(fd, { bigint: true })) || !matches(lstatSync(path, { bigint: true })))
      throw new Error(documentMismatch);
    return createHash("sha256").update(buffer.subarray(0, size)).digest("hex");
  } finally { closeSync(fd); }
}

/** Preserve the bytes of every file within the preview limit without scanning transcript Markdown. */
function assertRetainedDocumentBytes(intent: RetirementIntent, root: string) {
  if (process.platform !== "darwin") throw new Error(documentMismatch);
  const { git } = retirementRepository(intent, root);
  const deadline = performance.now() + 5000;
  const readGit = (args: string[], maxBuffer: number, input?: string) => {
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 1) throw new Error(inventoryLimit);
    try { return git(args, input, { maxBuffer, timeout: remaining }); }
    catch (cause) {
      const bounded = ["ENOBUFS", "ETIMEDOUT"].includes((cause as NodeJS.ErrnoException).code ?? "");
      throw new Error(bounded ? inventoryLimit : documentMismatch, { cause });
    }
  };
  const inventory = readGit(["ls-tree", "-r", "-l", "-z", "--full-tree", intent.source.commit], 16 * 1024 * 1024);
  let entries: string[];
  try { entries = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(inventory).split("\0"); }
  catch (cause) { throw new Error(documentMismatch, { cause }); }
  const tree = new Map<string, { id: string; size: number }>();
  for (const entry of entries) {
    if (!entry) continue;
    const tab = entry.indexOf("\t");
    const metadata = /^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64}) +(\d+)$/u.exec(entry.slice(0, tab));
    const path = entry.slice(tab + 1);
    const size = Number(metadata?.[2]);
    if (tab < 0 || !metadata || !Number.isSafeInteger(size) || !path || tree.has(path)) throw new Error(documentMismatch);
    tree.set(path, { id: metadata[1]!, size });
    if (tree.size > maxEntries) throw new Error(inventoryLimit);
  }
  const buffer = Buffer.alloc(maxDocumentBytes);
  const expected = new Map<string, { size: number; digest: string }>();
  let scannedBytes = 0;
  inventoryTrackedFiles(root, tree.keys(), deadline, (path, info) => {
    const { size, id } = tree.get(path)!;
    if (info.size > BigInt(maxDocumentBytes) && size > maxDocumentBytes) return;
    if (info.size !== BigInt(size)) throw new Error(documentMismatch);
    scannedBytes += size;
    if (scannedBytes > maxDocumentProofBytes) throw new Error(inventoryLimit);
    const digest = readDocumentDigest(join(root, path), info, buffer);
    const equivalent = expected.get(id);
    if (equivalent && (equivalent.digest !== digest || equivalent.size !== size)) throw new Error(documentMismatch);
    expected.set(id, { size, digest });
  });
  if (!expected.size) return [...tree.keys()];
  const contents = readGit(["cat-file", "--batch"], scannedBytes + expected.size * 128, [...expected.keys()].join("\n") + "\n");
  let offset = 0;
  for (const [id, { size, digest }] of expected) {
    const header = Buffer.from(`${id} blob ${size}\n`);
    const start = offset + header.length, end = start + size;
    if (!contents.subarray(offset, start).equals(header) || contents[end] !== 10 ||
        createHash("sha256").update(contents.subarray(start, end)).digest("hex") !== digest)
      throw new Error(documentMismatch);
    offset = end + 1;
  }
  if (offset !== contents.length) throw new Error(documentMismatch);
  return [...tree.keys()];
}

/** Move effects and private ref effects share the host's persisted operation identity. */
function setRetainedReference(intent: RetirementIntent, workspace: string, retain: boolean, lease?: number) {
  const { git, present, reference } = retirementRepository(intent, workspace);
  if (present() === retain) return;
  const { source, integratedRef, integratedCommit } = intent;
  if (!oid.test(integratedCommit) || ![source.ref, integratedRef].every(ref =>
    ref.startsWith("refs/heads/") && !/[\s\x00-\x1f\x7f]/u.test(ref)))
    throw new Error(retainedReferenceError);
  const transaction = retain
    ? `verify ${source.ref} ${source.commit}\nverify ${integratedRef} ${integratedCommit}\noption no-deref\ncreate ${reference} ${source.commit}\n`
    : `option no-deref\ndelete ${reference} ${source.commit}\n`;
  git(["-c", "core.hooksPath=/dev/null", "-c", "core.fsync=reference", "-c", "core.fsyncMethod=fsync",
    "update-ref", "--stdin"], transaction, undefined, lease);
  if (present() !== retain) throw new Error(retainedReferenceError);
}

function assertRetainedObjectsLocal(common: string) {
  const objects = join(common, "objects");
  if (!lstatSync(objects).isDirectory() || lstatSync(join(objects, "info", "alternates"), { throwIfNoEntry: false }))
    throw new Error("desktop-worktree-retirement-external-object-store");
}

function retirementPaths(source: string, operation: string) {
  if (!operationId.test(operation) || !isAbsolute(source) || resolve(source) !== source || source === "/")
    throw new Error("desktop-worktree-retirement-input-invalid");
  const parent = dirname(source), staged = join(parent, `retiring-${operation}`);
  const info = lstatSync(parent);
  if (source === staged || !info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
    throw new Error("desktop-worktree-retirement-allocation-unavailable");
  return { parent, staged };
}

/** Capture the exact relocation intent. The host persists this value under its checkout reservation. */
export function prepareDesktopWorktreeRetirement(source: DesktopIntegrationTip, integratedRef: string,
    operation: string, evidenceState: string, task?: DesktopWorktreeRetirementTask, registry?: string): RetirementIntent {
  return prepareWorktreeRetirement(source, integratedRef, operation, evidenceState, {
    ...(task && { task }), ...(registry !== undefined && { enrollment: { registry, locator: task?.locator } }),
  });
}

export function prepareWorktreeRetirement(source: DesktopIntegrationTip, integratedRef: string,
    operation: string, evidenceState: string, options: {
      task?: DesktopWorktreeRetirementTask;
      enrollment?: { registry: string; locator: string | undefined };
      integratedProof?: string;
    }): RetirementIntent {
  const { task, enrollment, integratedProof } = options;
  const { parent, staged } = retirementPaths(source.root, operation);
  if (lstatSync(staged, { throwIfNoEntry: false })) throw new Error(reconcile);
  const { integratedCommit } = inspectDesktopWorktreeRetirement(source, integratedRef, undefined, integratedProof);
  const git = inspectDesktopBranchCheckout(source, "source");
  const common = git.text("rev-parse", "--path-format=absolute", "--git-common-dir");
  const admin = git.text("rev-parse", "--absolute-git-dir");
  assertRetainedObjectsLocal(common);
  const checkout = filesystemIdentity(source.root), allocation = filesystemIdentity(parent);
  if (checkout.volume !== allocation.volume) throw new Error("desktop-worktree-retirement-allocation-unavailable");
  const administration = filesystemIdentity(admin), evidenceStorage = filesystemIdentity(evidenceState);
  let evidenceEnrollment: RetirementIntent["evidenceEnrollment"];
  if (enrollment) {
    const { registry, locator } = enrollment;
    assertDesktopIdentityStorage(registry, source.root, common, evidenceState);
    const alias = readDesktopCheckoutAlias(registry, source.root, admin, common);
    if (!alias || alias.locator !== locator) throw new Error("desktop-retired-checkout-evidence-unconfirmed");
    const registryIdentity = checkRetentionRegistryIdentity(registry), registryObject = filesystemIdentity(registry);
    if (checkRetentionRegistryIdentity(registry) !== registryIdentity) throw new Error("desktop-retired-checkout-evidence-unconfirmed");
    evidenceEnrollment = { registry, registryIdentity, registryObject, locator: alias.locator };
  }
  const intent: RetirementIntent = { version: 1, operation, source: { ...source }, integratedRef, integratedCommit, common, admin, checkout, allocation,
    administration, repository: filesystemIdentity(common), evidenceState, evidenceStorage,
    ...(evidenceEnrollment && { evidenceEnrollment }), ...(task && { task: { ...task } }) };
  using lease = lockRetirementAllocation(intent);
  if (observeAllocationInode(lease.fd, checkout.inode) !== "present") throw new Error("desktop-worktree-retirement-checkout-unconfirmed");
  assertRetirementEvidenceIdle(intent);
  assertRetirementTaskReady(intent);
  const repository = retirementRepository(intent, source.root);
  if (repository.present()) throw new Error(retainedReferenceError);
  if (task || enrollment) {
    assertNoObservedWorktreeReaders(source.root, admin);
    removalAdministration(intent, repository.git);
  }
  return intent;
}

/** A location is confirmed only when both the directory and native Git registration match. */
export function observeDesktopWorktreeRetirement(intent: RetirementIntent) {
  if (intent.version !== 1) throw new Error("desktop-worktree-retirement-input-invalid");
  try { return observeRetirementLocation(intent); }
  catch (cause) { throw new Error(reconcile, { cause }); }
}

function observeRetirementLocation(intent: RetirementIntent, allowUnlockedStaging = false) {
  const { parent, staged } = retirementPaths(intent.source.root, intent.operation);
  const original = lstatSync(intent.source.root, { throwIfNoEntry: false });
  const held = lstatSync(staged, { throwIfNoEntry: false });
  if (!!original === !!held || !(original ?? held)?.isDirectory() || !sameObject(parent, intent.allocation))
    throw new Error(reconcile);
  const root = original ? intent.source.root : staged;
  const alternative = original ? staged : intent.source.root;
  if (!sameObject(root, intent.checkout) || !sameObject(intent.common, intent.repository) ||
      !sameObject(intent.admin, intent.administration)) throw new Error(reconcile);
  const lock = desktopWorktreeLockReason(intent.admin);
  if (lock !== undefined && lock !== lockReason(intent)) throw new Error(reconcile);
  if (desktopWorktreeRelocationPending(root, alternative, intent.common, intent.admin)) {
    if (!lock) throw new Error(reconcile);
    return { state: "interrupted" as const, staged, root, registered: alternative };
  }
  if (!original && !lock && !allowUnlockedStaging) throw new Error(reconcile);
  const git = inspectDesktopBranchCheckout({ ...intent.source, root }, "source", lock);
  if (git.text("rev-parse", "--path-format=absolute", "--git-common-dir") !== intent.common ||
      git.text("rev-parse", "--absolute-git-dir") !== intent.admin)
    throw new Error(reconcile);
  return { state: original ? "original" as const : "staged" as const, staged, locked: !!lock };
}

function worktreeGit(root: string, args: string[], lease?: number) {
  return execFileSync(DESKTOP_GIT_EXECUTABLE, ["worktree", ...args], {
    cwd: root, env: desktopGitEnvironment({}), timeout: 10_000, maxBuffer: 64 * 1024,
    stdio: lease === undefined ? "pipe" : ["ignore", "pipe", "pipe", lease],
  });
}

function updateRetirementLock(intent: RetirementIntent, locked: boolean, lease?: number) {
  const root = intent.source.root;
  let failure: unknown;
  try { worktreeGit(root, [...(locked ? ["lock", "--reason", lockReason(intent)] : ["unlock"]), "--", root], lease); }
  catch (cause) { failure = cause; }
  const current = observeDesktopWorktreeRetirement(intent);
  if (current.state !== "original" || current.locked !== locked) throw new Error(reconcile, { cause: failure });
  return current;
}

function moveAndVerify(intent: RetirementIntent, from: string, to: string, rollback = false, lease?: number) {
  let failure: unknown;
  if (desktopWorktreeLockReason(intent.admin) !== lockReason(intent)) throw new Error(reconcile);
  if (!rollback) {
    const path = (value: string) => value.normalize("NFD").toLowerCase();
    const target = `worktree ${path(to)}\0`;
    if (worktreeGit(from, ["list", "--porcelain", "-z"]).toString("utf8").split("\0\0")
      .some(entry => path(entry).startsWith(target))) throw new Error(reconcile);
  }
  if (lstatSync(to, { throwIfNoEntry: false })) throw new Error(reconcile);
  try {
    if (rollback) renameSync(from, to); // Git already points at the destination of this rollback.
    // Git requires two force flags to move a locked worktree. Only the exact lock above is authorized.
    else worktreeGit(from, ["move", "--force", "--force", "--", from, to], lease);
  } catch (cause) { failure = cause; }
  const moved = observeDesktopWorktreeRetirement(intent);
  if (moved.state !== (to === intent.source.root ? "original" : "staged"))
    throw new Error(reconcile, { cause: failure });
  return moved;
}

/** Move only the confirmed checkout. Replay reads a completed move instead of issuing it again. */
export function stageDesktopWorktreeRetirement(intent: RetirementIntent) {
  return withRemovalExclusion(intent, lease => stageWorktreeRetirement(intent, lease));
}

function stageWorktreeRetirement(intent: RetirementIntent, lease: number) {
  const location = observeDesktopWorktreeRetirement(intent);
  if (location.state === "staged") {
    assertRetainedObjectsLocal(intent.common);
    if (!retirementRepository(intent, location.staged).present()) throw new Error(retainedReferenceError);
    assertRetainedDocumentBytes(intent, location.staged);
    return location;
  }
  if (location.state === "interrupted") throw new Error(reconcile);
  const { integratedCommit } = inspectDesktopWorktreeRetirement(intent.source, intent.integratedRef, lockReason(intent));
  if (integratedCommit !== intent.integratedCommit) throw new Error("desktop-worktree-retirement-target-changed");
  const verified = observeDesktopWorktreeRetirement(intent);
  if (verified.state !== "original") throw new Error(reconcile);
  assertRetainedObjectsLocal(intent.common);
  assertRetainedDocumentBytes(intent, intent.source.root);
  if (!sameObject(intent.evidenceState, intent.evidenceStorage)) throw new Error("desktop-worktree-retirement-evidence-unconfirmed");
  assertRetirementEvidenceIdle(intent);
  assertRetirementTaskReady(intent);
  if (intent.task || intent.evidenceEnrollment) {
    assertNoObservedWorktreeReaders(intent.source.root, intent.admin);
    removalAdministration(intent, retirementRepository(intent, intent.source.root).git);
  }
  setRetainedReference(intent, intent.source.root, true, lease);
  if (!verified.locked) updateRetirementLock(intent, true, lease);
  return moveAndVerify(intent, intent.source.root, location.staged, false, lease);
}

/** Restoration admits late local files and never replaces an occupied original path. */
export function restoreDesktopWorktreeRetirement(intent: RetirementIntent) { return restoreWorktree(intent); }

function restoreWorktree(intent: RetirementIntent, lease?: number) {
  let location = observeDesktopWorktreeRetirement(intent);
  if (location.state === "interrupted")
    location = moveAndVerify(intent, location.root, location.registered, true, lease);
  if (location.state === "staged") location = moveAndVerify(intent, location.staged, intent.source.root, false, lease);
  if (location.state !== "original") throw new Error(reconcile);
  if (location.locked) location = updateRetirementLock(intent, false, lease);
  setRetainedReference(intent, intent.source.root, false, lease);
  return location;
}

function removalAdministration(intent: RetirementIntent, git: ReturnType<typeof retirementRepository>["git"]) {
  const files = new Set(["HEAD", "ORIG_HEAD", "commondir", "gitdir", "index", "locked", "logs/HEAD", "COMMIT_EDITMSG"]);
  const directories = new Set(["logs", "refs"]);
  const removal = [intent.admin], commits = new Set<string>();
  const add = (commit: string) => {
    if (!oid.test(commit) || commit.length !== intent.source.commit.length) throw new Error(reconcile);
    if (!/^0+$/u.test(commit)) commits.add(commit);
  };
  const device = lstatSync(intent.admin, { bigint: true }).dev;
  for (const path of [...readdirSync(intent.admin), ...["logs", "refs"].flatMap(directory => {
    const root = join(intent.admin, directory), entry = lstatSync(root, { throwIfNoEntry: false });
    if (!entry) return [];
    if (!entry.isDirectory()) throw new Error(reconcile);
    return readdirSync(root).map(name => `${directory}/${name}`);
  })]) {
    const full = join(intent.admin, path), info = lstatSync(full, { bigint: true });
    if (info.dev !== device || info.uid !== BigInt(process.getuid?.() ?? -1) ||
        !(directories.has(path) ? info.isDirectory() : files.has(path) && info.isFile() && info.nlink === 1n))
      throw new Error("desktop-worktree-retirement-unknown-git-data");
    removal.push(full);
    if (path !== "ORIG_HEAD" && path !== "logs/HEAD" && path !== "COMMIT_EDITMSG") continue;
    if (info.size > 1024n * 1024n) throw new Error(inventoryLimit);
    const fd = openSync(full, constants.O_RDONLY | constants.O_NONBLOCK | 0x20000000 /* O_NOFOLLOW_ANY */);
    let bytes: Buffer;
    try {
      const opened = fstatSync(fd, { bigint: true });
      if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size || opened.ctimeNs !== info.ctimeNs)
        throw new Error(reconcile);
      bytes = Buffer.alloc(Number(info.size) + 1);
      const size = readSync(fd, bytes, 0, bytes.length, 0);
      if (BigInt(size) !== info.size || fstatSync(fd, { bigint: true }).ctimeNs !== info.ctimeNs) throw new Error(reconcile);
      bytes = bytes.subarray(0, size);
    } finally { closeSync(fd); }
    if (path === "COMMIT_EDITMSG") {
      // Git leaves this file after a successful commit and can also use it to hold an unsaved draft.
      let commit: Buffer;
      try { commit = git(["cat-file", "commit", intent.source.commit], undefined, { maxBuffer: 2 * 1024 * 1024, timeout: 5000 }); }
      catch (cause) {
        const bounded = ["ENOBUFS", "ETIMEDOUT"].includes((cause as NodeJS.ErrnoException).code ?? "");
        throw new Error(bounded ? inventoryLimit : reconcile, { cause });
      }
      const start = commit.indexOf("\n\n");
      if (start < 0 || !bytes.equals(commit.subarray(start + 2)))
        throw new Error("desktop-worktree-retirement-unique-git-data");
    } else if (path === "ORIG_HEAD") add(bytes.toString("ascii").trim());
    else for (const line of bytes.toString("utf8").trimEnd().split("\n")) {
      const match = /^([a-f0-9]+) ([a-f0-9]+) /u.exec(line);
      if (!match) throw new Error(reconcile);
      add(match[1]!); add(match[2]!);
    }
  }
  if (commits.size && git(["rev-list", "--max-count=1", "--stdin"], `^${intent.source.commit}\n${[...commits].join("\n")}\n`).length)
    throw new Error("desktop-worktree-retirement-unique-git-history");
  return removal;
}

function assertNoObservedWorktreeReaders(...paths: string[]) {
  const result = spawnSync("/usr/sbin/lsof", ["-nP", "-F", "p", ...paths.flatMap(path => ["+D", path])], {
    cwd: "/", env: { PATH: "/usr/bin:/bin:/usr/sbin", LC_ALL: "C" }, timeout: 5000, maxBuffer: 64 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.stdout?.length) throw new Error("desktop-worktree-retirement-observed-reader");
  if (result.error || result.signal || result.status !== 1 || result.stderr?.length) throw new Error(reconcile);
}

function lockRetirementAllocation(intent: RetirementIntent) {
  const { parent } = retirementPaths(intent.source.root, intent.operation);
  if (!sameObject(parent, intent.allocation) || realpathSync.native(parent) !== parent) throw new Error(reconcile);
  const lease = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY | 0x20000000);
  try {
    const opened = fstatSync(lease, { bigint: true });
    if (String(opened.ino) !== intent.allocation.inode || String(opened.birthtimeNs) !== intent.allocation.birth ||
        !sameObject(parent, intent.allocation)) throw new Error(reconcile);
    lockPrivateDirectory(lease);
    return { fd: lease, [Symbol.dispose]: () => closeSync(lease) };
  } catch (error) { closeSync(lease); throw error; }
}

function withRemovalExclusion<T>(intent: RetirementIntent, run: (lease: number) => T): T {
  using lease = lockRetirementAllocation(intent);
  return run(lease.fd);
}

function removalProfile(paths: Iterable<string>) {
  const allowed = [...paths];
  if (allowed.some(path => /[\x00-\x1f\x7f]/u.test(path) || realpathSync.native(path) !== path)) throw new Error(reconcile);
  const profile = '(version 1)(allow default)(deny file-write*)(allow file-write* (literal "/dev/null"))' +
    `(allow file-write-unlink ${allowed.map(path => `(literal ${JSON.stringify(path)})`).join(" ")})`;
  if (Buffer.byteLength(profile) > 16 * 1024 * 1024) throw new Error(inventoryLimit);
  return profile;
}

function sandboxedWorktreeRemove(intent: RetirementIntent, primary: string, staged: string, profile: string, lease: number) {
  return spawnSync("/usr/bin/sandbox-exec", ["-f", "/dev/stdin", DESKTOP_GIT_EXECUTABLE, "--git-dir", intent.common,
    "-c", "core.hooksPath=/dev/null", "worktree", "remove", "--", staged], {
    cwd: primary, env: { ...desktopGitEnvironment({}), GIT_OPTIONAL_LOCKS: "0" }, input: profile, timeout: 30_000,
    killSignal: "SIGKILL", maxBuffer: 64 * 1024, stdio: ["pipe", "pipe", "pipe", lease],
  });
}

function finishRegistrationRemoval(intent: RetirementIntent, primary: string, staged: string, lease: number) {
  const { git, present } = retirementRepository(intent, primary);
  if (lstatSync(intent.source.root, { throwIfNoEntry: false }) || lstatSync(staged, { throwIfNoEntry: false }) ||
      !sameObject(intent.admin, intent.administration) || !present() ||
      !desktopAbsentWorktreeRegistration(staged, intent.common, intent.admin) || desktopWorktreeLockReason(intent.admin) !== undefined)
    throw new Error(reconcile);
  assertCheckoutInodeRemoved(intent, lease);
  const registrations = git(["worktree", "list", "--porcelain", "-z"]).toString("utf8").split("\0\0");
  if (!registrations.some(entry => {
    const fields = entry.split("\0");
    return fields[0] === `worktree ${staged}` && fields.includes(`HEAD ${intent.source.commit}`) &&
      fields.includes(`branch ${intent.source.ref}`);
  })) throw new Error(reconcile);
  if (!sameObject(intent.evidenceState, intent.evidenceStorage)) throw new Error("desktop-worktree-retirement-evidence-unconfirmed");
  assertRetirementEvidenceIdle(intent, staged);
  assertRetirementTaskReady(intent);
  assertNoObservedWorktreeReaders(intent.admin);
  const profile = removalProfile([dirname(intent.admin), ...removalAdministration(intent, git)]);
  if (lstatSync(intent.source.root, { throwIfNoEntry: false }) || lstatSync(staged, { throwIfNoEntry: false })) throw new Error(reconcile);
  const admin = sandboxedWorktreeRemove(intent, primary, staged, profile, lease);
  const outcome = settleDesktopWorktreeRemoval(intent, primary);
  if (outcome.state !== "removed") throw new Error(reconcile, { cause: admin.error });
  return outcome;
}

/** Physical removal and the saved commit can be independently checked after loss of the reply. */
export function observeDesktopWorktreeRemoval(intent: RetirementIntent, primary: string) {
  const { parent, staged } = retirementPaths(intent.source.root, intent.operation);
  const { git, present } = retirementRepository(intent, primary);
  if (!sameObject(parent, intent.allocation) || !present()) throw new Error(reconcile);
  if ([intent.source.root, staged, intent.admin].some(path => lstatSync(path, { throwIfNoEntry: false })))
    return { state: "unresolved" as const };
  const registered = git(["worktree", "list", "--porcelain", "-z"]).toString("utf8").split("\0");
  const spelling = (path: string) => path.normalize("NFD").toLowerCase();
  if ([intent.source.root, staged].some(path => registered.some(field => spelling(field) === `worktree ${spelling(path)}`)))
    return { state: "unresolved" as const };
  // Keep completion durable before the host releases its reservation.
  for (const path of [parent, intent.common, ...(lstatSync(dirname(intent.admin), { throwIfNoEntry: false }) ? [dirname(intent.admin)] : [])]) {
    const directory = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | 0x20000000);
    try { fsyncSync(directory); } finally { closeSync(directory); }
  }
  return { state: "removed" as const, commit: intent.source.commit };
}

function assertCheckoutInodeRemoved(intent: RetirementIntent, lease: number) {
  if (intent.checkout.volume !== intent.allocation.volume) throw new Error(reconcile);
  const state = observeAllocationInode(lease, intent.checkout.inode);
  if (state === "present") throw new Error("desktop-worktree-retirement-checkout-moved");
  if (state !== "absent") throw new Error("desktop-worktree-retirement-checkout-unconfirmed");
}

function settleDesktopWorktreeRemoval(intent: RetirementIntent, primary: string) {
  const outcome = observeDesktopWorktreeRemoval(intent, primary);
  if (outcome.state !== "removed" || !intent.evidenceEnrollment) return outcome;
  try {
    publishRetiredCheckoutEvidence({ ...intent.evidenceEnrollment, root: intent.source.root, common: intent.common,
      repository: intent.repository, evidenceState: intent.evidenceState, evidenceStorage: intent.evidenceStorage }, intent);
    return { ...outcome, evidenceProof: "saved" as const };
  } catch {
    return { ...outcome, evidenceProof: "unavailable" as const };
  }
}

/** Reopening reuses the original path and creates an independent branch at the pinned commit. */
export function lockDesktopWorktreeReopening(intent: RetirementIntent, primary: string, destination: string, operation: string, base: string) {
  if (destination !== intent.source.root || operation !== intent.operation || base !== intent.source.commit ||
      intent.source.ref === `refs/heads/ply/${operation}`) throw new Error(reconcile);
  const lease = lockRetirementAllocation(intent);
  try {
    const { staged } = retirementPaths(destination, operation);
    if (lstatSync(staged, { throwIfNoEntry: false }) || !retirementRepository(intent, primary).present())
      throw new Error(reconcile);
    if (!lstatSync(destination, { throwIfNoEntry: false }) &&
        observeDesktopWorktreeRemoval(intent, primary).state !== "removed") throw new Error(reconcile);
    return lease;
  } catch (error) { lease[Symbol.dispose](); throw error; }
}

/** Only for a host owner that has durably recorded its decision to remove this staged checkout. */
export function removeDesktopWorktreeRetirement(intent: RetirementIntent, primary: string, beforeRemoving: () => void) {
  return withRemovalExclusion(intent, lease => removeWorktree(intent, primary, beforeRemoving, lease));
}

function removeWorktree(intent: RetirementIntent, primary: string, beforeRemoving: () => void, lease: number) {
  const location = observeDesktopWorktreeRetirement(intent);
  if (location.state !== "staged") throw new Error(reconcile);
  const { staged } = location, source = { ...intent.source, root: staged };
  const { integratedCommit } = inspectDesktopWorktreeRetirement(source, intent.integratedRef, lockReason(intent));
  if (integratedCommit !== intent.integratedCommit) throw new Error("desktop-worktree-retirement-target-changed");
  assertRetainedObjectsLocal(intent.common);
  const { git, present } = retirementRepository(intent, primary);
  // Validate the admin records now so unique local history prevents even checkout removal.
  removalProfile([dirname(intent.admin), ...removalAdministration(intent, git)]);
  if (!sameObject(intent.evidenceState, intent.evidenceStorage)) throw new Error("desktop-worktree-retirement-evidence-unconfirmed");
  assertRetirementEvidenceIdle(intent, staged);
  assertRetirementTaskReady(intent);
  assertNoObservedWorktreeReaders(staged, intent.admin);
  if (observeDesktopWorktreeRetirement(intent).state !== "staged" || !present()) throw new Error(reconcile);
  beforeRemoving();
  const tracked = assertRetainedDocumentBytes(intent, staged);
  const allowed = new Set([staged, join(staged, ".git")]);
  for (const path of tracked) {
    for (let full = join(staged, path); !allowed.has(full); full = dirname(full)) {
      if (!full.startsWith(staged + "/")) throw new Error(reconcile);
      allowed.add(full);
    }
  }
  const workingProfile = removalProfile(allowed);
  removalAdministration(intent, git);
  if (!sameObject(intent.evidenceState, intent.evidenceStorage)) throw new Error("desktop-worktree-retirement-evidence-unconfirmed");
  assertRetirementEvidenceIdle(intent, staged);
  assertRetirementTaskReady(intent);
  assertNoObservedWorktreeReaders(staged, intent.admin);
  if (observeDesktopWorktreeRetirement(intent).state !== "staged" || !present()) throw new Error(reconcile);
  git(["worktree", "unlock", "--", staged], undefined, undefined, lease);
  // Git can unlink administration even when deleting the working tree fails. Keep it protected
  // during the first native call. The expected admin unlink denial need not be parsed.
  const working = sandboxedWorktreeRemove(intent, primary, staged, workingProfile, lease);
  if (lstatSync(staged, { throwIfNoEntry: false }) || lstatSync(intent.source.root, { throwIfNoEntry: false }))
    throw new Error(reconcile, { cause: working.error });
  return finishRegistrationRemoval(intent, primary, staged, lease);
}

/** After a lost reply, restore only a confirmed intact checkout and never repeat deletion. */
export function reconcileDesktopWorktreeRemoval(intent: RetirementIntent, primary: string) {
  return withRemovalExclusion(intent, lease => {
    const { parent, staged } = retirementPaths(intent.source.root, intent.operation);
    if (![intent.source.root, staged].some(path => lstatSync(path, { throwIfNoEntry: false }))) {
      if (lstatSync(intent.admin, { throwIfNoEntry: false })) return finishRegistrationRemoval(intent, primary, staged, lease);
      assertCheckoutInodeRemoved(intent, lease);
      return settleDesktopWorktreeRemoval(intent, primary);
    }
    // This validates both the regular .git link and the administration backlink before any relock.
    const location = observeRetirementLocation(intent, true);
    if (location.state === "interrupted") return { state: "unresolved" as const };
    const root = location.state === "staged" ? staged : intent.source.root;
    if (dirname(root) !== parent) throw new Error(reconcile);
    const { git } = retirementRepository(intent, root);
    const paths = new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(
      git(["ls-tree", "-rz", "--name-only", intent.source.commit], undefined, { maxBuffer: 16 * 1024 * 1024, timeout: 5000 }),
    ).split("\0").filter(Boolean);
    if (paths.length > maxEntries || paths.some(path => {
      if (isAbsolute(path) || path.split("/").includes("..")) return true;
      const full = join(root, path);
      return !lstatSync(full, { throwIfNoEntry: false })?.isFile() || realpathSync.native(full) !== full;
    })) return { state: "unresolved" as const };
    if (location.state === "staged" && !location.locked) git(["worktree", "lock", "--reason", lockReason(intent), "--", staged],
      undefined, undefined, lease);
    const restored = restoreWorktree(intent, lease);
    if (restored.state !== "original" || restored.locked) throw new Error(reconcile);
    return { state: "restored" as const, commit: intent.source.commit };
  });
}

/** Read text preview bytes from the recorded commit, even when its checkout is absent. */
export function readDesktopWorktreeRetirementFile(intent: RetirementIntent, primary: string, path: string): Buffer {
  const unavailable = "desktop-worktree-retirement-document-unavailable";
  if (intent.version !== 1 || !oid.test(intent.source.commit) || !intent.source.ref.startsWith("refs/heads/") ||
      !path || Buffer.byteLength(path) > 8192 || /[\\\x00-\x1f]/u.test(path) ||
      path.split("/").some(part => !part || part === "." || part === ".."))
    throw new Error(unavailable);

  try {
    const { git, present } = retirementRepository(intent, primary);
    if (!present()) throw new Error(unavailable);
    const entry = git(["ls-tree", "-z", "--full-tree", intent.source.commit, "--", path]);
    const tab = entry.indexOf(9);
    const metadata = tab < 0 ? undefined : /^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})$/u.exec(entry.subarray(0, tab).toString("ascii"));
    if (!metadata || !entry.subarray(tab + 1).equals(Buffer.from(path + "\0"))) throw new Error(unavailable);
    const object = metadata[1]!;
    const size = git(["cat-file", "-s", object]).toString("ascii").trimEnd();
    if (!/^\d+$/u.test(size) || Number(size) > maxDocumentBytes) throw new Error(unavailable);
    const content = git(["cat-file", "blob", object]);
    if (content.length !== Number(size)) throw new Error(unavailable);
    if (!present()) throw new Error(unavailable);
    return content;
  } catch (cause) { throw new Error(unavailable, { cause }); }
}
