import { createHash } from "node:crypto";

const CHECK_SANDBOX = "PROJECT_GOVERNANCE_CHECK_SANDBOX";
const CHECK_TOOLS = "PROJECT_GOVERNANCE_CHECK_TOOLS";
const toolKeys = ["PATH", "DEVELOPER_DIR", "SDKROOT", "TOOLCHAINS"];

/** Tool locations belong to the sandboxed checker, not the trusted Git process. */
export function desktopCheckTools(environment: NodeJS.ProcessEnv): Record<string, string> {
  const tools: Record<string, string> = {};
  for (const key of toolKeys) {
    const value = environment[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.includes("\0") || Buffer.byteLength(value) > 16_384)
      throw new Error("desktop-check-tools-invalid");
    tools[key] = value;
  }
  return tools;
}

export function desktopCheckToolsFromHook(): Record<string, string> {
  const value = process.env[CHECK_TOOLS];
  if (value === undefined) return {};
  if (Buffer.byteLength(value) > 65_536) throw new Error("desktop-check-tools-invalid");
  return desktopCheckTools(JSON.parse(value));
}

/** Trusted desktop launch input. Check pack configuration cannot select or replace it. */
export function validateDesktopCheckSandbox(profile: string | undefined): string | undefined {
  if (profile === undefined) return undefined;
  if (process.platform !== "darwin" || !profile.trim() || profile.includes("\0") || Buffer.byteLength(profile) > 32_768)
    throw new Error("desktop-check-sandbox-invalid");
  return profile;
}

export function desktopCheckSandboxFromEnvironment(environment: NodeJS.ProcessEnv = process.env): string | undefined {
  return validateDesktopCheckSandbox(environment[CHECK_SANDBOX]);
}

export const DESKTOP_CHECK_POLICY_REQUIRED = "desktop-check-policy-required";

export function desktopCheckPolicyDigest(profile: string): string {
  return "sha256:" + createHash("sha256").update(profile).digest("hex");
}

export function validateDesktopCheckPolicyDigest(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(value))
    throw new Error("desktop-check-policy-invalid");
  return value;
}

export function requireDesktopCheckPolicy(required: string | undefined, profile: string | undefined): void {
  if (required !== undefined && (profile === undefined || desktopCheckPolicyDigest(profile) !== required))
    throw new Error(DESKTOP_CHECK_POLICY_REQUIRED);
}

/** Only the registered Git hook chain inherits the desktop launch input. */
export function desktopCheckHookEnvironment(profile: string | undefined, tools: Record<string, string> = {}): Record<string, string> {
  return profile === undefined ? {} : { [CHECK_SANDBOX]: profile, [CHECK_TOOLS]: JSON.stringify(tools) };
}
