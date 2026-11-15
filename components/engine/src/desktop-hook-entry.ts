#!/usr/bin/env node
/** Native Git entry delegates only supported hooks through the validated desktop registration.
 * Every failure blocks the operation; it never falls back to an older project installation. */
import { desktopGitHook } from "./desktop-hooks.ts";
const [registration, hook, ...args] = process.argv.slice(2);
try {
  if (!registration || !hook) throw new Error("desktop-hook-arguments-required");
  process.exitCode = await desktopGitHook(registration, hook, args);
} catch {
  process.stderr.write("Desktop governance hook is unavailable; reconcile its registration before committing.\n");
  process.exitCode = 1;
}
