/** Keep durable desktop checkout keys tied to observed filesystem objects across device renumbering. */
import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, linkSync, lstatSync, openSync, realpathSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { readCheckRecord } from "./check-status.ts";
import { digest, durableJson } from "./core.ts";
import { observeFilesystemObject, type FilesystemObjectIdentity } from "./filesystem-object.ts";

const ownerOnly = (mode: number) => (mode & 0o077) === 0;
const legacyIdentity = /^-?[0-9]+:[0-9]+:[0-9]+$/u;
const legacyLocator = /^fs:-?[0-9]+:[0-9]+:[0-9]+(?:\.[0-9]+)?$/u;

export function assertDesktopIdentityStorage(registry: string, ...protectedRoots: string[]) {
  const directory = dirname(identityPath(registry, "checkout", ""));
  const inside = (root: string, path: string) => {
    const rel = relative(root, path);
    return rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel);
  };
  if (protectedRoots.some(root => inside(root, directory) || inside(directory, root)))
    throw new Error("desktop-checkout-identity-directory-overlaps-project");
}

function identityPath(registry: string, kind: "repository" | "checkout", key: string) {
  const control = dirname(registry);
  if (!isAbsolute(registry) || resolve(registry) !== registry || realpathSync(control) !== control)
    throw new Error("desktop-checkout-registry-invalid");
  const registryInfo = lstatSync(registry, { throwIfNoEntry: false });
  if (registryInfo && (!registryInfo.isFile() || registryInfo.nlink !== 1)) throw new Error("desktop-checkout-registry-invalid");
  const directory = join(control, "checkout-identities");
  const state = lstatSync(directory, { throwIfNoEntry: false });
  if (state && (!state.isDirectory() || state.uid !== process.getuid?.() || !ownerOnly(state.mode)))
    throw new Error("desktop-checkout-identity-directory-unsafe");
  return join(directory, `${kind}-${digest({ registry, key }).slice(7)}.json`);
}

export const desktopCheckoutIdentityExists = (registry: string, root: string) =>
  Boolean(lstatSync(identityPath(registry, "checkout", root), { throwIfNoEntry: false }));

function readAnchor(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.uid !== process.getuid?.() || !ownerOnly(info.mode))
    throw new Error("desktop-checkout-identity-record-unsafe");
  const record = readCheckRecord(path, 4096);
  if (!record || record.version !== 1) throw new Error("desktop-checkout-identity-record-invalid");
  return record;
}

function matchObject(path: string, expected: unknown) {
  const current = observeFilesystemObject(path);
  if (!current || expected === undefined || digest(current) !== digest(expected))
    throw new Error("desktop-checkout-identity-changed");
}

export function readDesktopRepositoryAlias(registry: string, common: string): string | undefined {
  const record = readAnchor(identityPath(registry, "repository", common));
  if (!record) return;
  if (record.common !== common || typeof record.identity !== "string" || !legacyIdentity.test(record.identity))
    throw new Error("desktop-checkout-identity-record-invalid");
  matchObject(common, record.object);
  return record.identity;
}

export function readDesktopCheckoutAlias(registry: string, root: string, admin: string, common: string) {
  const record = readAnchor(identityPath(registry, "checkout", root));
  if (!record) return;
  if (record.root !== root || record.admin !== admin || record.common !== common ||
      typeof record.rootIdentity !== "string" || !legacyIdentity.test(record.rootIdentity) ||
      typeof record.locator !== "string" || !legacyLocator.test(record.locator))
    throw new Error("desktop-checkout-identity-record-invalid");
  const commonIdentity = readDesktopRepositoryAlias(registry, common);
  if (!commonIdentity || record.commonIdentity !== commonIdentity) throw new Error("desktop-checkout-identity-changed");
  matchObject(root, record.rootObject);
  if (admin !== common) matchObject(admin, record.adminObject);
  return { locator: record.locator, rootIdentity: record.rootIdentity, commonIdentity };
}

/** Publish aliases once. Two trusted setups may agree on a record, but cannot replace it. */
function publishAnchor(path: string, record: Record<string, unknown>) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  durableJson(temporary, record);
  try {
    try { linkSync(temporary, path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || digest(readAnchor(path)) !== digest(record)) throw error;
    }
    const directory = openSync(dirname(path), "r");
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } finally { unlinkSync(temporary); }
}

/** Called after trusted setup verifies the enrollment and the generated Git hook owner. */
export function publishDesktopCheckoutIdentity(input: {
  registry: string; root: string; admin: string; common: string; rootIdentity: string; commonIdentity: string; locator: string;
}, verify: (objects: { rootObject: FilesystemObjectIdentity; commonObject: FilesystemObjectIdentity }) => void) {
  const { registry, root, admin, common, rootIdentity, commonIdentity, locator } = input;
  if (!legacyIdentity.test(rootIdentity) || !legacyIdentity.test(commonIdentity) || !legacyLocator.test(locator))
    throw new Error("desktop-checkout-identity-record-invalid");
  if (readDesktopCheckoutAlias(registry, root, admin, common)) return;
  const commonObject = observeFilesystemObject(common), rootObject = observeFilesystemObject(root);
  if (!commonObject || !rootObject) return;
  const adminObject = admin === common ? commonObject : observeFilesystemObject(admin);
  if (!adminObject) return;
  verify({ rootObject, commonObject });
  publishAnchor(identityPath(registry, "repository", common), { version: 1, common, object: commonObject, identity: commonIdentity });
  publishAnchor(identityPath(registry, "checkout", root), { version: 1, root, admin, common, rootIdentity, commonIdentity, locator,
    rootObject, ...(admin !== common && { adminObject }) });
}

/** Only trusted creation may clear a prior identity for an absent managed checkout. */
export function clearAbsentCheckoutIdentity(registry: string, root: string, common: string) {
  const path = identityPath(registry, "checkout", root), record = readAnchor(path);
  if (!record) return;
  if (record.root !== root || record.common !== common || record.adminObject === undefined ||
      typeof record.admin !== "string" || dirname(record.admin) !== join(common, "worktrees") ||
      lstatSync(root, { throwIfNoEntry: false })) throw new Error("desktop-worktree-prior-checkout-uncertain");
  if (lstatSync(record.admin, { throwIfNoEntry: false })) {
    const current = observeFilesystemObject(record.admin);
    if (!current || digest(current) === digest(record.adminObject)) throw new Error("desktop-worktree-prior-checkout-uncertain");
  }
  if (lstatSync(root, { throwIfNoEntry: false }) || digest(readAnchor(path)) !== digest(record))
    throw new Error("desktop-worktree-prior-checkout-uncertain");
  unlinkSync(path);
  const dir = openSync(dirname(path), "r");
  try { fsyncSync(dir); } finally { closeSync(dir); }
}
