/** Read canonical check and plan evidence before any worktree relocation. */
import { lstatSync, opendirSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { checkRunRoot } from "./check-run.ts";
import { checkPayloadDirectory, checkPayloadId, assertCheckPayloadFilesIntact, assertCheckPayloadIdle, bindCheckPayloadInventory } from "./check-payload.ts";
import { verifyDetachedReaderReleased } from "./check-payload-retirement.ts";
import { readCheckPayloadAvailability, readCheckRecord } from "./check-status.ts";
import { commandProcesses } from "./command-owner-recovery.ts";
import { readDesktopCheckoutAlias } from "./desktop-checkout-identity.ts";
import type { FilesystemObjectIdentity } from "./filesystem-object.ts";
import { assertPlanOriginalHoldsSettled } from "./plan-original-holds.ts";

const unknown = "desktop-worktree-retirement-evidence-unconfirmed";
const scanLimit = "desktop-worktree-retirement-evidence-scan-limit";

function within(parent: string, child: string) {
  const offset = relative(parent, child);
  return !isAbsolute(offset) && offset !== ".." && !offset.startsWith("../");
}

export function assertDesktopWorktreeEvidenceIdle(state: string, checkout: string, repository: string,
    admin: FilesystemObjectIdentity, binding?: { adminPath: string; relocated?: { path: string; checkout: FilesystemObjectIdentity } }) {
  const relocated = binding?.relocated;
  if ([checkout, repository, relocated?.path].some(path => path && (within(state, path) || within(path, state))) ||
      (relocated && lstatSync(checkout, { throwIfNoEntry: false }))) throw new Error(unknown);
  checkPayloadDirectory(state);
  const root = checkRunRoot(state);
  for (const path of [dirname(root), root]) {
    if (!lstatSync(path, { throwIfNoEntry: false })) return;
    checkPayloadDirectory(path);
  }
  const deadline = performance.now() + 5_000;
  let matching = 0;
  const checkDeadline = () => { if (performance.now() > deadline) throw new Error(scanLimit); };
  assertPlanOriginalHoldsSettled(root, admin, checkDeadline);
  const locators = new Map<string, string>();
  const checkoutBinding = binding && { root: checkout, readLocator(registry: string) {
    const cached = locators.get(registry);
    if (cached !== undefined) return cached;
    const alias = readDesktopCheckoutAlias(registry, checkout, binding.adminPath, repository, relocated?.checkout);
    if (!alias) throw new Error("Detached check checkout registration is unavailable");
    locators.set(registry, alias.locator);
    return alias.locator;
  } };
  let processes: ReadonlySet<number> | undefined;
  using directory = opendirSync(root);
  for (let entry = directory.readSync(); entry; entry = directory.readSync()) {
    checkDeadline();
    if (!checkPayloadId.test(entry.name)) continue;
    const path = join(root, entry.name);
    checkPayloadDirectory(path);
    const original = readCheckRecord(join(path, "run.json"), 2 * 1024 * 1024);
    if (!original || original.id !== entry.name || original.version !== 1 || typeof original.root !== "string" || !isAbsolute(original.root))
      throw new Error(unknown);
    if (original.root !== checkout) continue;
    if (++matching > 4096) throw new Error(scanLimit);
    const inventory = bindCheckPayloadInventory(root, entry.name, checkout);
    // The caller has proved the same checkout and Git administration identity at the staged path.
    if (inventory.state !== "bound" || inventory.workspaceAvailable === !!relocated) throw new Error(unknown);
    const owner = inventory.intent.owner as { pid?: number; fingerprint?: string } | undefined;
    if (!owner || typeof owner.pid !== "number" || !Number.isSafeInteger(owner.pid) || owner.pid < 2 ||
        typeof owner.fingerprint !== "string" || !owner.fingerprint) throw new Error(unknown);
    processes ??= new Set(commandProcesses().map(process => process.pid));
    if (processes.has(owner.pid)) throw new Error("desktop-worktree-retirement-evidence-in-use");
    assertCheckPayloadIdle(inventory.directory, processes);
    if (inventory.holds.length) throw new Error("desktop-worktree-retirement-evidence-held");
    if (verifyDetachedReaderReleased(inventory, checkoutBinding) === "historical") continue;
    const availability = readCheckPayloadAvailability(inventory.directory, inventory.result);
    if (availability && availability.state !== "expired") throw new Error(unknown);
    if (!availability) assertCheckPayloadFilesIntact(inventory);
  }
  checkDeadline();
}
