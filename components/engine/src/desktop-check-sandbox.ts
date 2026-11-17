const CHECK_SANDBOX = "PROJECT_GOVERNANCE_CHECK_SANDBOX";

/** Trusted desktop launch input. Check pack configuration cannot select or replace it. */
export function validateDesktopCheckSandbox(profile: string | undefined): string | undefined {
  if (profile === undefined) return undefined;
  if (process.platform !== "darwin" || !profile.trim() || profile.includes("\0") || Buffer.byteLength(profile) > 32_768)
    throw new Error("desktop-check-sandbox-invalid");
  return profile;
}

export function desktopCheckSandboxFromEnvironment(): string | undefined {
  return validateDesktopCheckSandbox(process.env[CHECK_SANDBOX]);
}

/** Only the registered Git hook chain inherits the desktop launch input. */
export function desktopCheckHookEnvironment(profile: string | undefined): Record<string, string> {
  return profile === undefined ? {} : { [CHECK_SANDBOX]: profile };
}
