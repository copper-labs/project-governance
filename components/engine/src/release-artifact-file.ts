import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, writeSync } from "node:fs";
import { object } from "./core.ts";

export const MAX_RELEASE_ARTIFACT_BYTES = 512 * 1024 * 1024;
export interface ReleaseArtifactFile { name: string; digest: string; bytes: number }

export function releaseArtifactName(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value))
    throw new Error("Invalid release artifact name");
  return value;
}

export function releaseArtifactFile(value: unknown): ReleaseArtifactFile {
  const row = object(value, "release artifact");
  if (Object.keys(row).length !== 3 || typeof row.digest !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(row.digest) ||
      typeof row.bytes !== "number" || !Number.isSafeInteger(row.bytes) || row.bytes < 1 || row.bytes > MAX_RELEASE_ARTIFACT_BYTES)
    throw new Error("Invalid release artifact identity");
  return { name: releaseArtifactName(row.name), digest: row.digest, bytes: row.bytes };
}

/** Hash one owned file and optionally copy exactly the bytes read to a private destination. */
export function readReleaseArtifact(path: string, name: string,
    options: { copy?: number; startedAt?: string; endedAt?: string; deadline?: number; sealed?: true } = {}): ReleaseArtifactFile {
  releaseArtifactName(name);
  if (realpathSync(path) !== path) throw new Error("Release artifact uses an alias");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.uid !== BigInt(process.getuid?.() ?? Number(before.uid)) ||
        before.size < 1n || before.size > BigInt(MAX_RELEASE_ARTIFACT_BYTES) || options.sealed && (before.mode & 0o777n) !== 0o400n)
      throw new Error("Release artifact is not a bounded owned file");
    if (options.startedAt && options.endedAt) {
      const from = Date.parse(options.startedAt), until = Date.parse(options.endedAt);
      const created = Number(before.birthtimeMs), modified = Number(before.mtimeMs);
      if (![from, until, created, modified].every(Number.isFinite) || until < from ||
          created < from - 1000 || created > until + 1000 || modified > until + 1000)
        throw new Error("Release artifact is outside its native command window");
    }
    const hash = createHash("sha256"), buffer = Buffer.alloc(128 * 1024);
    let bytes = 0, count: number;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      bytes += count;
      if (bytes > MAX_RELEASE_ARTIFACT_BYTES || options.deadline !== undefined && Date.now() >= options.deadline)
        throw new Error("Release artifact exceeds read allowance");
      const chunk = buffer.subarray(0, count);
      hash.update(chunk);
      if (options.copy !== undefined && writeSync(options.copy, chunk) !== count) throw new Error("Release artifact short write");
    }
    const after = fstatSync(fd, { bigint: true }), selected = lstatSync(path, { bigint: true });
    if (realpathSync(path) !== path || selected.dev !== before.dev || selected.ino !== before.ino || selected.nlink !== 1n ||
        selected.size !== before.size || selected.mtimeNs !== before.mtimeNs || selected.ctimeNs !== before.ctimeNs ||
        before.size !== BigInt(bytes) || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs)
      throw new Error("Release artifact changed during read");
    return { name, digest: `sha256:${hash.digest("hex")}`, bytes };
  } finally { closeSync(fd); }
}
