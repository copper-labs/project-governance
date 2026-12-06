/** The deployment owner provisions this read-only Mac registration outside contributor worktrees. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileDigest, object } from "./core.ts";
import { identifier, type VerificationEnvironment } from "./verification-response.ts";

export class RegistrationError extends Error {}
const registrations = "/Library/ProjectGovernance/registrations";
function protectedPath(path: string, maxBytes?: number) {
  if (realpathSync(path) !== path) throw new RegistrationError("Verification installation contains a path alias");
  const paths: string[] = [];
  for (let p = path; ; p = dirname(p)) {
    paths.push(p);
    const st = lstatSync(p);
    if (st.uid !== 0 || (st.mode & 0o022) !== 0 || (p === path && maxBytes !== undefined ? !st.isFile() || st.nlink !== 1 || (st.mode & 0o6000) !== 0 || st.size > maxBytes : !st.isDirectory()))
      throw new RegistrationError("Verification installation requires protected files");
    if (p === "/") break;
  }
  verifyAccessGrants(paths);
}

export function verifyAccessGrants(paths: string[]) {
  // Darwin ACL entries can grant writes even when POSIX mode bits look read-only.
  const acl = execFileSync("/bin/ls",["-lde",...paths],{encoding:"utf8",env:{LC_ALL:"C"},timeout:3000});
  if (acl.split("\n").some(line => /^\s*\d+: /u.test(line) && !/^\s*\d+: (?:user|group):[^\s]+ (?:inherited )?deny [a-z_,]+$/u.test(line))) throw new RegistrationError("Verification installation contains an unsupported access grant");

}
export function legacyVerificationRegistration(workspace: string) {
  if (process.platform !== "darwin") throw new RegistrationError("Verification provisioning requires a supported host");
  const directory = join(registrations,createHash("sha256").update(workspace).digest("hex"));
  // A corrupt existing enrollment still owns its checkout and must fail closed.
  for (const part of [dirname(registrations), registrations, directory]) {
    const stat = lstatSync(part, { throwIfNoEntry: false });
    if (!stat) {
      protectedPath(dirname(part));
      return null;
    }
    if (!stat.isDirectory() || stat.uid !== 0 || (stat.mode & 0o022) !== 0)
      throw new RegistrationError("Verification enrollment directory is invalid");
  }
  const path = join(directory,"verification.json"), executable = join(directory,"connector");
  protectedPath(path, 16384);
  protectedPath(executable, 128 * 1024 * 1024);
  const raw = object(JSON.parse(readFileSync(path,"utf8")), "verification registration");
  return enrolledConnector(raw,workspace,executable);
}

export function enrolledConnector(raw: Record<string,unknown>,workspace: string,executable: string) {
  const st = statSync(workspace,{bigint:true});
  if (Object.keys(raw).length !== 8) throw new RegistrationError("Unexpected verification registration fields");
  if (raw.version !== 1 || raw.workspace !== workspace || raw.workspaceDevice !== String(st.dev)
    || raw.workspaceInode !== String(st.ino) || typeof raw.registry !== "string" || !isAbsolute(raw.registry) || !identifier(raw.project)
    || (raw.environment !== "qualified" && raw.environment !== "rehearsal")) throw new RegistrationError("Verification registration differs from this checkout or protocol");

  if (!(lstatSync(executable).mode & 0o111) || raw.sha256 !== fileDigest(executable)) throw new RegistrationError("Verification connector pin differs");
  return { executable, registry: raw.registry, project: raw.project, environment: raw.environment as VerificationEnvironment };
}
