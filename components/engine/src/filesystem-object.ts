/** A durable macOS identity pairs the volume UUID with the exact filesystem object. */
import { execFileSync, spawnSync } from "node:child_process";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const stableVolume = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\n$/u;
const packagedObserver = fileURLToPath(new URL("../assets/native/process-observer", import.meta.url));
const developmentObserver = fileURLToPath(new URL("../../../dist/engine/assets/native/process-observer", import.meta.url));

export interface FilesystemObjectIdentity { volume: string; inode: string; birth: string }

/** The inherited open file description keeps the lock after the helper exits. */
export function lockPrivateDirectory(fd: number) {
  if (process.platform !== "darwin") throw new Error("Native directory exclusion is unavailable");
  const helper = import.meta.url.endsWith(".ts") ? developmentObserver : packagedObserver;
  execFileSync(helper, ["lock-directory"], { stdio: ["ignore", "pipe", "pipe", fd], timeout: 2000, maxBuffer: 128,
    env: { PATH: "/usr/bin:/bin" } });
}

/** Use the still-open allocation to choose the volume, independent of either checkout path. */
export function observeAllocationInode(fd: number, inode: string) {
  const helper = import.meta.url.endsWith(".ts") ? developmentObserver : packagedObserver;
  const { status, error, signal } = spawnSync(helper, ["lookup-apfs-inode", inode], {
    stdio: ["ignore", "ignore", "ignore", fd], timeout: 2000, env: { PATH: "/usr/bin:/bin" },
  });
  if (error || signal) return "unknown";
  return status === 0 ? "absent" : status === 1 ? "present" : "unknown";
}

/** Compare the device number only within this observation, where it detects a remount or substitution. */
export function observeFilesystemObject(path: string, observer?: string): FilesystemObjectIdentity | undefined {
  if (process.platform !== "darwin") return;
  if (!observer && import.meta.url.endsWith(".ts")) {
    if (!existsSync(developmentObserver)) return;
    observer = developmentObserver;
  }
  if (realpathSync(path) !== path) throw new Error("Filesystem object path is not canonical");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const pinned = fstatSync(fd, { bigint: true });
    if (!pinned.isFile() && !pinned.isDirectory()) throw new Error("Filesystem object must be a regular file or directory");
    if (pinned.ino <= 0n || pinned.birthtimeNs <= 0n) return;
    let output: string;
    try {
      output = execFileSync(observer ?? packagedObserver, ["volume"], {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore", fd], timeout: 2000, maxBuffer: 128,
        env: { PATH: "/usr/bin:/bin" },
      });
    } catch (error) {
      // An older source build or unsupported volume has no witness to offer.
      if ((error as { status?: number }).status === 2) return;
      throw new Error("Filesystem volume observation failed", { cause: error });
    }
    const volume = stableVolume.exec(output);
    const live = lstatSync(path, { bigint: true });
    if (!volume || live.dev !== pinned.dev || live.ino !== pinned.ino ||
        live.birthtimeNs !== pinned.birthtimeNs || realpathSync(path) !== path)
      throw new Error("Filesystem object changed during volume observation");
    return { volume: volume[1]!, inode: String(pinned.ino), birth: String(pinned.birthtimeNs) };
  } finally { closeSync(fd); }
}
