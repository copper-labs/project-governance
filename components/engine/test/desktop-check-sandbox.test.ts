import { test } from "node:test";
import assert from "node:assert/strict";
import { desktopCheckHookEnvironment, desktopCheckPolicyDigest, desktopCheckTools, requireDesktopCheckPolicy,
  validateDesktopCheckPolicyDigest, validateDesktopCheckSandbox } from "../src/desktop-check-sandbox.ts";

test("desktop check sandbox refuses malformed or unsupported launch values", () => {
  const profile = "(version 1) (deny default)";
  assert.equal(validateDesktopCheckSandbox(undefined), undefined);
  for (const input of ["", " \n ", "x".repeat(32_769), "a\0b"]) {
    assert.throws(() => validateDesktopCheckSandbox(input), /desktop-check-sandbox-invalid/u);
  }
  if (process.platform === "darwin") {
    assert.equal(validateDesktopCheckSandbox(profile), profile);
    const tools = desktopCheckTools({ PATH: "/project-tools", DEVELOPER_DIR: "/xcode", GIT_CONFIG_GLOBAL: "/ignored" });
    assert.deepEqual(tools, { PATH: "/project-tools", DEVELOPER_DIR: "/xcode" });
    assert.deepEqual(desktopCheckHookEnvironment(profile, tools), { PROJECT_GOVERNANCE_CHECK_SANDBOX: profile,
      PROJECT_GOVERNANCE_CHECK_TOOLS: JSON.stringify(tools) });
  } else {
    assert.throws(() => validateDesktopCheckSandbox(profile), /desktop-check-sandbox-invalid/u);
  }
  assert.deepEqual(desktopCheckHookEnvironment(undefined), {});
});

test("a registered check policy binds exact profile bytes and cannot be omitted", () => {
  const profile = "(version 1)\n(deny default)\n";
  const digest = desktopCheckPolicyDigest(profile);
  assert.equal(validateDesktopCheckPolicyDigest(digest), digest);
  assert.equal(validateDesktopCheckPolicyDigest(undefined), undefined);
  assert.throws(() => validateDesktopCheckPolicyDigest(null), /desktop-check-policy-invalid/u);
  assert.throws(() => validateDesktopCheckPolicyDigest(digest.toUpperCase()), /desktop-check-policy-invalid/u);
  requireDesktopCheckPolicy(digest, profile);
  requireDesktopCheckPolicy(undefined, undefined);
  assert.throws(() => requireDesktopCheckPolicy(digest, undefined), /desktop-check-policy-required/u);
  assert.throws(() => requireDesktopCheckPolicy(digest, profile.trimEnd()), /desktop-check-policy-required/u);
});
