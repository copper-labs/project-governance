/** Authenticate the optional CLI provider before executing any of its code. */
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, lstatSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, sep } from "node:path";
import { object } from "./core.ts";
import { identifier } from "./verification-response.ts";
import { verificationGit } from "./verification-task.ts";
import { RegistrationError, verifyAccessGrants } from "./verification-registration.ts";
import { verificationReply } from "./verification-transport.ts";

// Populated only from independently qualified release artifacts. No caller-supplied pin.
const releasePin: string | undefined = undefined;
const maxProviderBytes = 32 * 1024 * 1024;

export function readPinnedProvider(path: string, pin: string | undefined): Buffer {
  if (realpathSync(path) !== path) throw new Error("Aliased verification provider");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if ((stat.uid !== process.getuid?.() && stat.uid !== 0) || (stat.mode & 0o6022) !== 0 || !stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > maxProviderBytes)
      throw new Error("Invalid verification provider file");
    const source = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < source.length) {
      const length = readSync(fd, source, offset, source.length - offset, offset);
      if (!length) throw new Error("Incomplete verification provider");
      offset += length;
    }
    const hash = createHash("sha256").update(source).digest("hex");
    if (pin !== hash) throw new RegistrationError("This Governance release does not recognize the installed CLI provider.");
    return source;
  } finally { closeSync(fd); }
}

export async function bindUserProvider(source: Buffer, workspace: string, signal?: AbortSignal) {
  const { dev, ino } = statSync(workspace, { bigint: true });
  const client = { source, checkout: { dev, ino } };
  const reply = object(await verificationReply(client, { version:1, operation:"binding", workspace }, signal));
  const repository = reply.repository;
  if (Object.keys(reply).length !== 5 || reply.version !== 1 || reply.workspace !== workspace ||
      !identifier(reply.project) || typeof repository !== "string" || repository.length > 512 ||
      !/^[a-z0-9][a-z0-9.-]*(?:\/[A-Za-z0-9][A-Za-z0-9_.-]*){2,}$/u.test(repository) ||
      (reply.environment !== "qualified" && reply.environment !== "rehearsal"))
    throw new Error("Provider could not bind this checkout");
  return { project:reply.project, environment:reply.environment, executable:client } as const;
}

export function userVerificationRegistration(workspace: string, signal?: AbortSignal) {
  const home = realpathSync(userInfo().homedir);
  const path = join(home, "Library/Application Support/ProjectGovernance/verification/connector.cjs");
  if (path.startsWith(workspace + sep) || workspace === sep) throw new Error("Provider inside checkout");
  const paths = [path];
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    paths.push(dir);
    const st = lstatSync(dir);
    if (!st.isDirectory() || (st.uid !== process.getuid?.() && st.uid !== 0) || (st.mode & 0o022) !== 0)
      throw new RegistrationError("CLI provider requires a private installation");
    if (dir === home) break;
  }
  const source = readPinnedProvider(path, releasePin);
  verifyAccessGrants(paths);
  if (verificationGit(workspace, ["rev-parse", "--show-toplevel"]).trimEnd() !== workspace)
    throw new RegistrationError("Run verification from the checkout root");
  return bindUserProvider(source, workspace, signal);
}
