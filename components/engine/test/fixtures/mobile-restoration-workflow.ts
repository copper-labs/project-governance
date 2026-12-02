import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const mobileRestorationSources = [
  "target-lifecycle.mjs",
  "project.yml",
  "replay.mjs",
  "App/RestoreApp.swift",
  "UITests/RestoreQueueTests.swift",
  "GovernanceMobileRestore.xcodeproj/project.pbxproj",
  "GovernanceMobileRestore.xcodeproj/xcshareddata/xcschemes/GovernanceMobileRestore.xcscheme",
];
export const mobileRestorationWorkflow = "simulator-lifecycle";
export const mobileRestorationProduct = "GovernanceMobileRestore.zip";
export const mobileRestorationTest = "RestoreQueueTests/testRestoresQueuedEditsOnceAndInOrder()";

export function writeMobileRestorationWorkflow(project: string, runtime: string, node: string, extraInputs: string[] = []) {
  const policy = join(project, "config/governance");
  mkdirSync(join(policy, "workflows"), { recursive: true });
  const script = "target-lifecycle.mjs", simulator = "$SIMULATOR";
  const local = { cwd: ".", effect: "local" }, read = { cwd: ".", effect: "read" };
  writeFileSync(join(policy, "operations.json"), JSON.stringify({ version: 1, operations: {
    boot: { ...local, argv: ["/usr/bin/xcrun", "simctl", "boot", simulator] },
    wait: { ...read, argv: [node, script, "ready", simulator, runtime] },
    inspect: { ...read, argv: [node, script, "inspect", simulator, runtime] },
    restore: { ...local, argv: ["/usr/bin/xcodebuild", "test", "-project", "GovernanceMobileRestore.xcodeproj",
      "-scheme", "GovernanceMobileRestore", "-destination", `platform=iOS Simulator,id=${simulator}`, "-parallel-testing-enabled", "NO"] },
    package: { ...local, argv: [node, script, "package"] },
    shutdown: { ...local, argv: [node, script, "shutdown", simulator, runtime] },
  } }));
  writeFileSync(join(policy, "workflows", mobileRestorationWorkflow + ".json"), JSON.stringify({ version: 1,
    inputs: [...mobileRestorationSources, ...extraInputs], resources: ["ios-simulator:" + simulator],
    deadlineMs: 380000, claims: ["Restore queued edits and package the checked app"],
    simulatorTestStage: "restore", releaseArtifact: { stage: "package", name: mobileRestorationProduct },
    stages: [{ id: "boot", operation: "boot", deadlineMs: 20000 },
      { id: "wait", operation: "wait", dependsOn: ["boot"], deadlineMs: 80000 },
      { id: "inspect", operation: "inspect", dependsOn: ["wait"], deadlineMs: 10000 },
      { id: "restore", operation: "restore", dependsOn: ["inspect"], deadlineMs: 300000 },
      { id: "package", operation: "package", dependsOn: ["restore"], deadlineMs: 15000 },
      { id: "shutdown", operation: "shutdown", cleanup: true, deadlineMs: 28000 }],
  }));
}
