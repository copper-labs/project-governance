#!/usr/bin/env node
/** Native Git entry delegates only supported hooks through the validated desktop registration.
 * Every failure blocks the operation; it never falls back to an older project installation. */
import { desktopGitHook } from "./desktop-hooks.ts";
import { DESKTOP_CHECK_POLICY_REQUIRED, validateDesktopCheckPolicyDigest } from "./desktop-check-sandbox.ts";
import { DESKTOP_GIT_ENVIRONMENT_REFUSED } from "./desktop-git-configuration.ts";
const [registration, ...args] = process.argv.slice(2);
try {
  const launcherPolicy = args[0]?.startsWith("--check-policy=") ? validateDesktopCheckPolicyDigest(args.shift()!.slice("--check-policy=".length)) : undefined;
  const hook = args.shift();
  if (!registration || !hook) throw new Error("desktop-hook-arguments-required");
  process.exitCode = await desktopGitHook(registration, hook, args, launcherPolicy);
} catch (error) {
  const code = error instanceof Error ? error.message : "";
  if (code === DESKTOP_CHECK_POLICY_REQUIRED)
    process.stderr.write("This checkout requires a managed desktop commit with its registered check policy.\n");
  else if (code === DESKTOP_GIT_ENVIRONMENT_REFUSED)
    process.stderr.write("Desktop governance rejected the Git hook environment. Retry the commit from the desktop app.\n");
  else process.stderr.write("Desktop governance hook is unavailable; reconcile its registration before committing.\n");
  process.exitCode = 1;
}
