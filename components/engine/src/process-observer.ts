/** Preserve the existing observer on ordinary hosts; use a read-only helper when macOS denies ps.
 * A failed observation remains unknown, never permission to declare an owned process absent. */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function processObservation(kind: "snapshot" | "list", pid?: number): string {
  const args = kind === "snapshot" ? ["-p", String(pid), "-o", "lstart=,stat="] : ["-axo", "pid=,ppid=,pgid=,stat="];
  try { return execFileSync("/bin/ps", args, { encoding: "utf8", timeout: kind === "snapshot" ? 2000 : 5000, maxBuffer: 8 * 1024 * 1024 }); }
  catch (error) {
    if (process.platform !== "darwin" || (error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    const helper = fileURLToPath(new URL("../assets/native/process-observer", import.meta.url));
    return execFileSync(helper, kind === "snapshot" ? [kind, String(pid)] : [kind], {
      encoding: "utf8", timeout: kind === "snapshot" ? 2000 : 5000, maxBuffer: 8 * 1024 * 1024,
    });
  }
}
