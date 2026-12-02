import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { digest } from "./core.ts";

export function desktopApplicationState(registry: string, projectId: string, repositoryIdentity: string) {
  return join(dirname(registry), "application-projects", digest({ projectId, repositoryIdentity }).slice(7));
}

export function readDesktopStoreName(database: DatabaseSync, projectId: string, generation: string | null) {
  if (!generation || !database.prepare("SELECT 1 FROM sqlite_master WHERE name='desktop_store_paths' AND type='table'").get()) return null;
  const name = database.prepare("SELECT name FROM desktop_store_paths WHERE generation=? AND project_id=?").get(generation, projectId)?.name;
  if (name === undefined) return null;
  if (typeof name !== "string" || !/^harness-upgrade-[a-f0-9-]{36}\.db$/u.test(name)) throw new Error("desktop-store-selection-invalid");
  return name;
}

/** The registry changes the database selection atomically with the executable generation. */
export function desktopApplicationDatabase(registry: string, projectId: string, repositoryIdentity: string) {
  const database = new DatabaseSync(registry, { readOnly: true, timeout: 5000 });
  try {
    database.exec("BEGIN");
    const generation = database.prepare("SELECT directory FROM current WHERE id=1").get()?.directory;
    const name = readDesktopStoreName(database, projectId, typeof generation === "string" ? generation : null);
    return join(desktopApplicationState(registry, projectId, repositoryIdentity), name ?? "harness.db");
  } finally { database.close(); }
}
