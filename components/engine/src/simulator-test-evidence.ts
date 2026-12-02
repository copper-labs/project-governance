import { execFileSync } from "node:child_process";
import { constants, cpSync, lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { digest, object } from "./core.ts";
import { commandEnvironment } from "./process-owner.ts";
import { runtimeTree } from "./runtime-tree.ts";

interface SimulatorTestIdentity {
  device: string;
  osVersion: string;
  osBuild: string;
  testId: string;
}

export type SimulatorTestRejectionReason = "simulator-result-destination-mismatch" | "simulator-result-test-unqualified";

export class SimulatorTestRejection extends Error {
  readonly reason: SimulatorTestRejectionReason;
  constructor(reason: SimulatorTestRejectionReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

type SimulatorRuntime = { identifier: string; version: string; buildversion: string; isAvailable: boolean };
type SimulatorDevices = Record<string, Array<{ udid: string; isAvailable: boolean }>>;

export function assertSimulatorInventoryTarget(simulator: string, expected: { os_version: string; os_build: string },
    runtimes: SimulatorRuntime[], devices: SimulatorDevices) {
  const candidates = runtimes.filter(row => row.isAvailable && row.identifier.startsWith("com.apple.CoreSimulator.SimRuntime.iOS-") &&
    devices[row.identifier]?.some(device => device.isAvailable && device.udid.toLowerCase() === simulator.toLowerCase()));
  // CoreSimulator reports a device under a runtime identifier shared by multiple builds.
  // The public inventory cannot tell us which build that device will use in this case.
  if (candidates.length > 1) throw new Error("desktop-release-workflow-simulator-ambiguous");
  const [runtime] = candidates;
  if (runtime?.version !== expected.os_version || runtime.buildversion !== expected.os_build)
    throw new Error("desktop-release-workflow-simulator-unavailable");
}

export function readSimulatorInventoryTarget(simulator: string, expected: { os_version: string; os_build: string },
    stageEnvironment: Record<string, string> = {}) {
  const env = commandEnvironment(stageEnvironment);
  const list = (kind: string) => JSON.parse(execFileSync("/usr/bin/xcrun", ["simctl", "list", kind, "--json"],
    { env, encoding: "utf8", timeout: 10000, maxBuffer: 2 * 1024 * 1024 }));
  assertSimulatorInventoryTarget(simulator, expected, list("runtimes").runtimes, list("devices").devices);
}

function one(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new SimulatorTestRejection("simulator-result-test-unqualified", "Expected one original XCTest observation");
  return value[0];
}

/** Decode one native test execution. Workflow authority and candidate proof are checked by its owner. */
export function simulatorTestObservation(summary: unknown, readDetails: () => unknown, expected: SimulatorTestIdentity) {
  const report = object(summary);
  const assertDevice = (value: unknown) => {
    const device = object(value);
    if (typeof device.deviceId !== "string" || device.deviceId.toLowerCase() !== expected.device.toLowerCase() ||
        device.platform !== "iOS Simulator" || device.osVersion !== expected.osVersion || device.osBuildNumber !== expected.osBuild)
      throw new SimulatorTestRejection("simulator-result-destination-mismatch", "The original XCTest destination differs from the approved simulator");
  };
  assertDevice(object(one(report.devicesAndConfigurations)).device);
  if (report.result !== "Passed" || report.totalTestCount !== 1 || report.passedTests !== 1 ||
      report.failedTests !== 0 || report.skippedTests !== 0 || report.expectedFailures !== 0)
    throw new SimulatorTestRejection("simulator-result-test-unqualified", "The original XCTest did not pass cleanly");
  const details = readDetails(), test = object(details);
  assertDevice(one(test.devices));
  if (test.testIdentifier !== expected.testId)
    throw new SimulatorTestRejection("simulator-result-test-unqualified", "The original XCTest identifier differs");
  if (test.testResult !== "Passed")
    throw new SimulatorTestRejection("simulator-result-test-unqualified", "The original XCTest did not pass cleanly");

  const run = object(one(test.testRuns));
  if (run.nodeType !== "Device" || run.result !== "Passed")
    throw new SimulatorTestRejection("simulator-result-test-unqualified", "The original XCTest execution did not pass cleanly");
  if (typeof run.nodeIdentifier !== "string" || run.nodeIdentifier.toLowerCase() !== expected.device.toLowerCase())
    throw new SimulatorTestRejection("simulator-result-destination-mismatch", "The original XCTest execution differs from the approved simulator");
  const configuration = object(one(run.children));
  // Xcode reports a single unparameterized execution on the configuration leaf.
  // Expanded repetition, arguments, or conflicting attempts do not qualify in this lane.
  if (configuration.nodeType !== "Test Plan Configuration" || configuration.result !== "Passed" ||
      (configuration.children !== undefined && (!Array.isArray(configuration.children) || configuration.children.length)))
    throw new SimulatorTestRejection("simulator-result-test-unqualified", "The original XCTest must run exactly once");
  return { ...expected, attempts: 1, evidenceDigest: digest({ summary, details }) };
}

/** Select only the original result bundle held in the workflow's private artifact directory. */
export function readSimulatorTestObservation(directory: string, bundle: string, expected: SimulatorTestIdentity,
    stageEnvironment: Record<string, string> = {}) {
  directory = realpathSync(directory);
  const selected = resolve(directory, bundle), child = relative(directory, selected);
  if (!child || child === ".." || child.startsWith("../") || isAbsolute(child) ||
      !child.endsWith(".xcresult") || realpathSync(selected) !== selected || !lstatSync(selected).isDirectory())
    throw new Error("Original XCTest result bundle is outside the artifact directory or unavailable");
  const contents = runtimeTree(selected).digest;
  const scratch = mkdtempSync(join(realpathSync(tmpdir()), "governance-xctest-readback-"));
  try {
    // xcresulttool may write indexes during a read. Give it a private copy and preserve the original.
    const copy = join(scratch, "readback.xcresult");
    cpSync(selected, copy, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
    if (runtimeTree(copy).digest !== contents) throw new Error("Original XCTest result changed during readback");
    const read = (kind: string, options: string[] = []) => JSON.parse(execFileSync("/usr/bin/xcrun",
      ["xcresulttool", "get", "test-results", kind, "--path", copy, "--compact", ...options],
      { env: commandEnvironment(stageEnvironment),
        encoding: "utf8", timeout: 15000, maxBuffer: 1024 * 1024 }));
    // Skips can leave no details for the required test. Classify the native summary first.
    try {
      const observed = simulatorTestObservation(read("summary"), () => read("test-details", ["--test-id", expected.testId]), expected);
      return { ...observed, bundleDigest: contents };
    } finally {
      if (runtimeTree(selected).digest !== contents) throw new Error("Original XCTest result changed during readback");
    }
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
