import { test } from "node:test";
import assert from "node:assert/strict";
import { desktopCheckHookEnvironment, validateDesktopCheckSandbox } from "../src/desktop-check-sandbox.ts";

test("desktop check sandbox refuses malformed or unsupported launch values", () => {
  const profile = "(version 1) (deny default)";
  assert.equal(validateDesktopCheckSandbox(undefined), undefined);
  for (const input of ["", " \n ", "x".repeat(32_769), "a\0b"]) {
    assert.throws(() => validateDesktopCheckSandbox(input), /desktop-check-sandbox-invalid/u);
  }
  if (process.platform === "darwin") {
    assert.equal(validateDesktopCheckSandbox(profile), profile);
    assert.deepEqual(desktopCheckHookEnvironment(profile), { PROJECT_GOVERNANCE_CHECK_SANDBOX: profile });
  } else {
    assert.throws(() => validateDesktopCheckSandbox(profile), /desktop-check-sandbox-invalid/u);
  }
  assert.deepEqual(desktopCheckHookEnvironment(undefined), {});
});
