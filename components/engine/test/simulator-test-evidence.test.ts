import { test } from "node:test";
import assert from "node:assert/strict";
import { assertSimulatorInventoryTarget, simulatorTestObservation } from "../src/simulator-test-evidence.ts";
import { parseRecipe } from "../src/workflow-types.ts";

function observation() {
  const expected = { device: "A7E4FFC4-C91C-4A97-A84D-BB76B019DF22", osVersion: "27.0", osBuild: "24A434",
    testId: "RestoreQueueTests/testRestoresQueuedEditsOnceAndInOrder()" };
  const device = { deviceId: expected.device, osVersion: expected.osVersion, osBuildNumber: expected.osBuild, platform: "iOS Simulator" };
  const summary = { result: "Passed", totalTestCount: 1, passedTests: 1, failedTests: 0, skippedTests: 0, expectedFailures: 0,
    devicesAndConfigurations: [{ device: { ...device } }] };
  const configuration = { nodeType: "Test Plan Configuration", result: "Passed" };
  const details = { testIdentifier: expected.testId, testResult: "Passed", devices: [{ ...device }],
    testRuns: [{ nodeType: "Device", nodeIdentifier: expected.device, result: "Passed", children: [configuration] }] };
  return { expected, summary, details, device, configuration };
}

const observe = (summary: unknown, details: unknown, expected: ReturnType<typeof observation>["expected"]) =>
  simulatorTestObservation(summary, () => details, expected);

test("the native observation accepts one passing XCTest on the exact simulator and runtime build", () => {
  const { summary, details, expected } = observation();
  const result = observe(summary, details, expected);
  assert.deepEqual({ ...result, evidenceDigest: null }, { ...expected, attempts: 1, evidenceDigest: null });
  assert.match(result.evidenceDigest, /^sha256:[a-f0-9]{64}$/u);
});

test("available builds that share the selected simulator runtime identifier cannot authorize either build", () => {
  const { device } = observation().expected;
  const identifier = "com.apple.CoreSimulator.SimRuntime.iOS-26-5";
  const older = { identifier, version: "26.5", buildversion: "23F73", isAvailable: true };
  const newer = { ...older, buildversion: "23F77" };
  const devices = { [identifier]: [{ udid: device.toLowerCase(), isAvailable: true }] };
  for (const os_build of [older.buildversion, newer.buildversion]) {
    const expected = { os_version: "26.5", os_build };
    assert.throws(() => assertSimulatorInventoryTarget(device, expected, [older, newer], devices), /simulator-ambiguous/);
  }
  const expected = { os_version: "26.5", os_build: newer.buildversion };
  assert.doesNotThrow(() => assertSimulatorInventoryTarget(device, expected, [{ ...older, isAvailable: false }, newer], devices));
  assert.throws(() => assertSimulatorInventoryTarget(device, expected, [older], devices), /simulator-unavailable/);
  assert.throws(() => assertSimulatorInventoryTarget(device, expected, [newer], {}), /simulator-unavailable/);
});

test("the native stage owns the simulator destination and output paths", () => {
  const { device } = observation().expected;
  const workspace = process.cwd();
  const parse = (...extra: string[]) => parseRecipe({ version: 1, id: "simulator", workspace, inputs: [],
    resources: [`ios-simulator:${device}`], operations: { run: { argv: ["/usr/bin/xcodebuild", "test",
      "-destination", `platform=iOS Simulator,id=${device}`, ...extra], cwd: workspace, effect: "local" } },
    stages: [{ id: "test", operation: "run", deadlineMs: 2000 }], deadlineMs: 3000, policyRevision: "fixture",
    claims: ["Native test completed"], simulatorTestStage: "test" });
  assert.equal(parse().simulatorTestStage, "test");
  for (const extra of ["-destination=other", "-resultBundlePath=/tmp/old.xcresult", "-derivedDataPath=/tmp/old", "-xctestrun=/tmp/old"])
    assert.throws(() => parse(extra), /reserved destination/);
});

test("a desktop, different simulator or runtime, ambiguous device, or different test cannot satisfy the observation", () => {
  const { summary, details, expected, device } = observation();
  const otherDevice = "BBF673D4-EC9E-41FA-B8B9-DCE6ABDB871E";
  const mismatch = { reason: "simulator-result-destination-mismatch" };
  for (const wrong of [{ platform: "macOS" }, { deviceId: otherDevice }, { osVersion: "27.1" }, { osBuildNumber: "24A435" }]) {
    assert.throws(() => observe(summary, { ...details, devices: [{ ...device, ...wrong }] }, expected),
      mismatch);
    assert.throws(() => simulatorTestObservation({ ...summary, skippedTests: 1, devicesAndConfigurations: [{ device: { ...device, ...wrong } }] },
      () => assert.fail("A wrong destination needs no detail read"), expected), mismatch);
  }
  assert.throws(() => observe(summary, { ...details, testRuns: [{ ...details.testRuns[0], nodeIdentifier: otherDevice }] }, expected), mismatch);
  assert.throws(() => observe({ ...summary, devicesAndConfigurations: [{ device }, { device }] }, details, expected), /one original/);
  assert.throws(() => observe(summary, { ...details, testIdentifier: expected.testId.slice(0, -2) }, expected), /identifier differs/);
});

test("a skipped, failed, repeated or incomplete XCTest stays unqualified", () => {
  const { summary, details, expected, configuration } = observation();
  for (const result of ["Failed", "Expected Failure", "Skipped", "unknown"])
    assert.throws(() => observe(summary, { ...details, testResult: result }, expected), /did not pass cleanly/);
  assert.throws(() => simulatorTestObservation({ ...summary, skippedTests: 1 }, () => assert.fail("A skipped test needs no detail read"), expected),
    { reason: "simulator-result-test-unqualified" });
  assert.throws(() => observe(summary, { ...details, testRuns: [] }, expected), /one original/);
  const withConfigurations = (children: object[]) => ({ ...details, testRuns: [{ ...details.testRuns[0], children }] });
  assert.throws(() => observe(summary, withConfigurations([configuration, { ...configuration }]), expected), /one original/);
  const repetitions = [{ nodeType: "Repetition", result: "Failed" }, { nodeType: "Repetition", result: "Passed" }];
  assert.throws(() => observe(summary, withConfigurations([{ ...configuration, children: repetitions }]), expected), /exactly once/);
});
