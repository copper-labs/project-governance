import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const { cut, marker, candidate, entry, args, resources } = JSON.parse(process.argv[2]);
const park = () => {
  fs.writeFileSync(marker, cut, { flag: "wx", mode: 0o600, flush: true });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20000);
  throw new Error("Apply test owner was not interrupted at its barrier");
};

if (cut === "registry-refused") {
  const module = pathToFileURL(args[0] + "/node_modules/@organta/project-governance/dist/engine/src/").href;
  const { ResourceRegistry } = await import(module + "resources.js");
  const acquire = ResourceRegistry.prototype.acquire;
  ResourceRegistry.prototype.acquire = function (claims, owner, operation) {
    if (owner.startsWith("task-proposal-apply:"))
      throw new Error("fixture refused resource acquisition");
    return acquire.call(this, claims, owner, operation);
  };
} else if (cut === "intent-committed" || cut === "workspace-taken") {
  const takeWorkspace = cut === "workspace-taken" ? async () => {
    const module = pathToFileURL(args[0] + "/node_modules/@organta/project-governance/dist/engine/src/").href;
    const { ResourceRegistry } = await import(module + "resources.js");
    const { workspaceClaim } = await import(module + "workspace-claims.js");
    return () => {
      const registry = new ResourceRegistry(resources);
      try {
        const lease = registry.acquire([workspaceClaim([args[3]], "writer", "fixture-race")], "fixture-race", "fixture-race");
        fs.writeFileSync(marker, JSON.stringify(lease), { flag: "wx", mode: 0o600 });
      } finally { registry.close(); }
    };
  } : null;
  const pauseOrTake = takeWorkspace ? await takeWorkspace() : park;
  let inserted = false;
  const probe = new DatabaseSync(":memory:");
  const prototype = Object.getPrototypeOf(probe.prepare("SELECT 1"));
  probe.close();
  const run = prototype.run, exec = DatabaseSync.prototype.exec;
  prototype.run = function (...args) {
    const result = run.apply(this, args);
    if (this.sourceSQL.startsWith("INSERT INTO ledger(") && args[2] === "local-proposal-apply-intent") inserted = true;
    return result;
  };
  DatabaseSync.prototype.exec = function (sql) {
    const result = exec.call(this, sql);
    if (inserted && sql === "COMMIT") {
      inserted = false;
      pauseOrTake();
    }
    return result;
  };
} else if (cut === "file-renamed") {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (to === candidate) park();
  };
  syncBuiltinESMExports();
} else throw new Error("Unknown apply test barrier");

const { applyDesktopLocalProposal } = await import(pathToFileURL(entry).href);
applyDesktopLocalProposal(...args);
throw new Error("Apply did not visit the selected test barrier");
