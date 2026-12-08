import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

/** The host registry has one location across repository and package versions. */
export function resourceRegistryPath(): string {
  const state = process.env["XDG_STATE_HOME"] ?? join(homedir(), ".local", "state");
  if (!isAbsolute(state)) throw new Error("XDG_STATE_HOME must be absolute");
  return join(state, "project-governance", "resources", "registry.sqlite");
}
