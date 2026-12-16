#!/usr/bin/env node
import { coworkErrorCode } from "./cowork-errors.ts";
import { coworkFileIdentity } from "./cowork-files.ts";
import { coworkCommand } from "./cowork-command.ts";
import { rearmDeviceWaiters } from "./workflow-worker.ts";
import { resourceRegistryPath } from "./resources.ts";
import { workflowResourceReleaseCommand } from "./workflow-resource-release.ts";
import { evaluationCommand } from "./evaluation-command.ts";
import { RELEASE_VERSION } from "./release-version.ts";
import { durableJson } from "./core.ts";
import { checkSummary } from "./check-summary.ts";
import { checkOutput } from "./check-output.ts";
import { checkObservationContext } from "./check-observation-context.ts";
import { continuityCommand } from "../../harness/src/cli.ts";
import { resumeStoppedWorkflowCleanup } from "./workflow-cleanup-continuation.ts";
import { recoverStoppedWorkflow } from "./workflow-worker-recovery.ts";
import { startupCommand, startupExitCode } from "./startup-command.ts";
import { runtimeOperationCommand } from "./runtime-operation-command.ts";
import { stageRuntimeOperation } from "./runtime-stage-operation.ts";
import { resourceStatusCommand } from "./resource-status.ts";
import { runtimeMigrationPlan } from "./runtime-migration-plan.ts";
import { legacyJobInventory } from "./legacy-job-inventory.ts";
import { archiveLegacyHistory, inspectLegacyHistoryArchive } from "./legacy-history-archive.ts";
import { runtimeMaintenanceCommand } from "./runtime-maintenance-command.ts";
import { workflowDiagnoseCommand } from "./workflow-diagnose.ts";
import { withDecisionCancellation } from "./decision-cancellation.ts";
import { verificationCommand } from "./verification-command.ts";
import { decisionDoctor } from "./decision-doctor.ts";
import { PROVIDER_COMMANDS, providerJobCommand } from "./provider-job-command.ts";
import { resourceMaintenance } from "./resource-maintenance.ts";
import { providerTelemetry } from "./provider-telemetry.ts";
import { providerGuidance, startupGuidance } from "./provider-guidance.ts";
import { skillReadCommand } from "./skill-read-command.ts";
import { hostInstructionCommand } from "./host-instruction-command.ts";
import { runtimeCompletionCommand } from "./runtime-completion-command.ts";
import { hostInstructionBackupScope } from "./host-instruction-backup.ts";
import { COMPILED_HOST_BLOCK } from "./provider-guidance.ts";
import { initializeDocumentation } from "./documentation-installation.ts";
import { routeDocumentation } from "./documentation.ts";
import { runtimeDoctor } from "./runtime-doctor.ts";
import { kmpDoctorFindings } from "./checkers/kmp-doctor.ts";
import { decisionTelemetryCommand } from "./decision-history.ts";
import { contextStateRoot } from "./context-command.ts";
import { installGitHooks, planGitHookInstallation } from "./git-hook-installation.ts";
import { hookCheckArguments, prePushCheckArguments, PrePushBaseError } from "./git-hooks.ts";
import { inspectRuntimeGeneration } from "./runtime-inspection.ts";
import { invokeRuntimeGeneration, RuntimeInvocationError } from "./runtime-invocation.ts";
import { contextRouteCommand } from "./context-route-command.ts";
import { presentContextRoute } from "./context-route-presentation.ts";
import { contextIndexCommand } from "./context-index-command.ts";
import { ContextRouteError, CONTEXT_ROUTE_HELP } from "./context-route-errors.ts";
import { associatePromptTask, contextObservationStatus, importContextUsage, recordContextObservation } from "./context-observations.ts";
import { workContext } from "../../harness/src/store/location.ts";
import { contextDoctor } from "./context-doctor.ts";
import { workflowObservationCommand } from "./decision-workflow-observation.ts";
import { repositoryMap } from "./repository-map.ts";
import { parseArgs } from "node:util";
import { contextCommand, contextEvaluationCommand } from "./context-command.ts";
import { stageRuntimeArchive } from "./runtime-staging.ts";
import { compiledRuntimeLock } from "./runtime-lock.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { workflowCommand, workflowExitCode } from "./workflow-command.ts";
import { fileURLToPath } from "node:url";
import { realpathSync, existsSync } from "node:fs";
import { resolveChangeScope, ValidationSubject } from "./change-subject.ts";
import { loadSubjectPacks } from "./pack-configuration.ts";
import { buildPlan } from "./planning.ts";
import { join, resolve, dirname, basename } from "node:path";
import { checkTelemetry, reviewCheckRun } from "./check-telemetry.ts";
import { checkRunRoot, defaultCheckTimeoutMs } from "./check-run.ts";
import { requestCheckCancellation } from "./check-cancellation.ts";
import { inspectCheckRun } from "./check-status.ts";
import { CheckRecoveryRefusal, reconcileCheckRun } from "./check-recovery.ts";
import { dispatchChecks } from "./check-worker.ts";
import { narrativeInputs } from "./narrative-inputs.ts";
import { PackagedCheckerAssets } from "./checker-assets.ts";
import { checkDecisionAdvice, type CheckAdviceOptions } from "./decision-check-advice.ts";
import { resolveTaskContext, taskBindingReceipt } from "./decision-task-binding.ts";
import { resolveDecisionScope } from "./decision-scope.ts";
import { implementationPlanCommand } from "./implementation-plan-command.ts";
import { readTaskFacts, resolvePlanReference } from "./task-facts.ts";
import { captureReleaseEvaluation } from "./release-evaluation-capture.ts";
import { implementationPlanFindings, parseImplementationPlan } from "./implementation-plan.ts";
import { updateImplementationProgress } from "./plan-progress.ts";
import { worktreeBytes } from "./change-subject.ts";
import { lintAdapterCommand } from "./lint-adapter.ts";
import { lintCoverage, lintIgnoredPathMatches, lintPlanBlockers } from "./lint-coverage.ts";
import { installLintSetup } from "./lint-installation.ts";
import { readReleaseEvaluation, releaseEvaluationMarkdown } from "./release-evaluation.ts";
import { apiReviewCommand } from "./api-review-command.ts";

/** Public argument parsing rejects conflicting subjects before reading a candidate. */
export function prepareCommand(args: string[], root: string, builtinDirectory: string, command: "plan" | "check" = "plan", capture?: { session: string; candidate: Array<{ path: string; expected: string }> }) {
  const { values, positionals } = parseArgs({ args, strict: true, allowPositionals: false, options: {
    stage: { type: "string" }, mode: { type: "string", default: "impacted" }, staged: { type: "boolean" },
    "changed-path": { type: "string", multiple: true }, "base-ref": { type: "string" }, "candidate-ref": { type: "string" }, "direct-base": { type: "boolean" }, pack: { type: "string", multiple: true },
    json: { type: "boolean" }, summary: { type: "boolean" },
    "decision-task": { type: "string" }, "decision-revision": { type: "string" },
    "decision-context": { type: "string" },
    "compare-run": { type: "string" },
    "implementation-plan": { type: "string" }, batch: { type: "string" },
    "decision-purpose": { type: "string" }, "review-rules": { type: "string" },
    ...(command === "check" ? { "json-output": { type: "string" as const }, "expected-status": { type: "string" as const }, trigger: { type: "string" as const }, detach: { type: "boolean" as const }, "timeout-seconds": { type: "string" as const }, "commit-message-file": { type: "string" as const }, "pr-body-file": { type: "string" as const }, "pr-title": { type: "string" as const } } : {}),
  } });
  if (positionals.length) throw new Error("Unexpected arguments");
  const trigger = values["trigger"] ?? "manual";
  const expected = values["expected-status"];
  if (typeof trigger !== "string" || (expected !== undefined && typeof expected !== "string")) throw new Error("Invalid check observation context");
  const observation = checkObservationContext(trigger, expected);
  const jsonOutput = values["json-output"];
  if (jsonOutput !== undefined && (typeof jsonOutput !== "string" || !jsonOutput.trim() || values.detach)) throw new Error("JSON output requires a path and a foreground check");
  const timeout = values["timeout-seconds"];
  const deadlineMs = timeout === undefined ? defaultCheckTimeoutMs(values.stage) : Number(timeout) * 1000;
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0 || deadlineMs > 86400000) throw new Error("Invalid timeout");
  const mode = values.mode, stage = values.stage ?? null, paths = values["changed-path"] ?? [], packs = values.pack ?? [];
  const baseRef = values["base-ref"] ?? process.env["GOVERNANCE_BASE_REF"]?.trim(), candidateRef = values["candidate-ref"];
  if (candidateRef !== undefined && (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(candidateRef) || /^0+$/u.test(candidateRef))) throw new Error("Candidate reference must be an exact commit object ID");
  if (candidateRef && (mode === "all" || values.staged || paths.length || stage === "commit-msg")) throw new Error("Committed candidate cannot combine with all, staged, changed paths or commit-message scope");
  if (mode !== "all" && mode !== "impacted") throw new Error("--mode must be all or impacted");
  if (!stage && (!packs.length || mode === "all")) throw new Error("--stage is required for this selection");
  if (mode === "all" && (values.staged || paths.length || baseRef)) throw new Error("All mode cannot combine with a comparison scope");
  if (values.staged && (paths.length || baseRef || stage !== "pre-commit")) throw new Error("Staged scope requires pre-commit and cannot combine with paths or a base");
  if (values["direct-base"] && (stage !== "release" || !baseRef || values.staged || mode === "all")) {
    throw new Error("Direct base comparison is valid only for the release stage with --base-ref and cannot combine with --staged or --mode all");
  }
  const directBase = values["direct-base"] === true || (stage === "release" && mode === "impacted" && Boolean(baseRef));
  const verifyCandidate = () => {
    if (!capture) return;
    if (capture.candidate.length !== paths.length || new Set(paths).size !== paths.length ||
        capture.candidate.some(item => !paths.includes(item.path) || coworkFileIdentity(root, item.path) !== item.expected))
      throw new Error("cowork-check-candidate-conflict");
  };
  verifyCandidate();
  const scope = resolveChangeScope(root, { all: mode === "all" || stage === "commit-msg", staged: values.staged ?? (stage === "pre-commit" && !paths.length && !baseRef && !candidateRef),
    paths, ...(baseRef ? { baseRef } : {}), ...(candidateRef ? { candidateRef } : {}), ...(directBase ? { directBase: true } : {}) });
  verifyCandidate();
  if (capture && scope.records.some(record => {
    const expected = capture.candidate.find(item => item.path === record.path)?.expected;
    return expected === undefined || (record.after ? record.after.kind !== "worktree" || record.after.identity !== expected : expected !== "absent");
  })) throw new Error("cowork-check-capture-conflict");
  const subject = new ValidationSubject(root, scope), registry = loadSubjectPacks(subject, builtinDirectory);
  const narrative = command === "check" ? narrativeInputs(root, {
    ...(typeof values["commit-message-file"] === "string" ? { commitFile: values["commit-message-file"] } : {}),
    ...(typeof values["pr-body-file"] === "string" ? { prFile: values["pr-body-file"] } : {}),
    ...(typeof values["pr-title"] === "string" ? { prTitle: values["pr-title"] } : {}),
  }) : {};
  const decisionOptions: CheckAdviceOptions = {
    ...(values["compare-run"] === undefined ? {} : { compareRun: values["compare-run"] }),
    ...(values["decision-task"] === undefined ? {} : { taskId: values["decision-task"] }),
    ...(values["decision-revision"] === undefined ? {} : { revision: values["decision-revision"] }),
    ...(values["decision-purpose"] === undefined ? {} : { purpose: values["decision-purpose"] }),
    ...(values["review-rules"] === undefined ? {} : { reviewRules: values["review-rules"] }),
  };
  const binding = resolveTaskContext(root, { ...decisionOptions, ...(capture ? { session: capture.session } : {}),
    ...(values["decision-context"] ? { path: values["decision-context"] } : {}) });
  decisionOptions.binding = taskBindingReceipt(binding);
  if (binding.context) {
    decisionOptions.context = binding.context;
    resolveDecisionScope(root, decisionOptions, decisionOptions.context);
  }
  const workId = command === "check" ? process.env["GOVERNANCE_WORK_ID"] ?? "" : "";
  // A rename removes the old owner's path as well as adding the new owner's path.
  const changedPaths = scope.records.flatMap(record => record.previous_path ? [record.path, record.previous_path] : [record.path]);
  const plan = buildPlan(registry, { stage, mode, changedPaths, explicitPackIds: packs, ignoredPathMatches: lintIgnoredPathMatches(subject, scope, registry) });
  const lint = lintPlanBlockers(subject, registry, stage, changedPaths, plan.selected_packs, scope.mode === "all", scope);
  plan.blockers.push(...lint); if (lint.length) { plan.status = "blocked"; plan.execution_order = []; }
  let progress: { path: string; batch: string; digest: string; items: string[] } | null = null;
  if (Boolean(values["implementation-plan"]) !== Boolean(values.batch)) throw new Error("Implementation plan and batch must be supplied together");
  if (values["implementation-plan"] && values.batch) {
    const path = values["implementation-plan"], parsed = parseImplementationPlan(path, worktreeBytes(root, path).bytes.toString("utf8"));
    const batch = parsed.declaration.batches.find(batch => batch.id === values.batch);
    if (!batch || implementationPlanFindings(subject, path, registry).length) throw new Error("Declared implementation batch is unresolved");
    const items = batch.items.filter(item => item.check?.stage === stage);
    if (!items.length || items.some(item => item.check!.packs.some(id => !plan.selected_packs.includes(id)))) throw new Error("Check selection does not fulfill the batch's declared verification");
    progress = { path, batch: batch.id, digest: parsed.digest, items: items.map(item => item.id) };
  }
  return { plan, progress, scope, subject, registry, narrative, workId, decisionOptions, deadlineMs, ...observation, jsonOutput: typeof jsonOutput === "string" ? jsonOutput : null, summary: values.summary === true, detach: values["detach"] === true };
}

export function dispatchPreparedChecks(prepared: ReturnType<typeof prepareCommand>) {
  return dispatchChecks(prepared.registry, prepared.plan, {
      subject: prepared.subject, scope: prepared.scope, assets: new PackagedCheckerAssets(), packIds: new Set(Object.keys(prepared.registry)),
      stage: prepared.plan.stage ?? "", asOf: new Date().toISOString(), workId: prepared.workId, ...prepared.narrative,
    }, { deadlineMs: prepared.deadlineMs, ...(prepared.decisionOptions.context ? { decisionContext: prepared.decisionOptions.context } : {}),
      ...(prepared.decisionOptions.binding ? { taskBinding: prepared.decisionOptions.binding } : {}),
      ...checkObservationContext(prepared.trigger, prepared.expectedStatus) });
}

export function planCommand(args: string[], root: string, builtinDirectory: string) {
  const prepared = prepareCommand(args, root, builtinDirectory);
  return { ...prepared.plan, change_scope: prepared.scope };
}
export async function main(args = process.argv.slice(2)): Promise<number> {
  try {
    const command = args[0];
    if (command === "--help" || command === "-h" || command === "help") {
      if (args.length !== 1) throw new Error("Top-level help accepts no arguments");
      console.log(`Usage: project-governance <command> [options]

Checks:
  plan --stage <stage> --mode impacted|all [--summary] [--compare-run <run-id>]
  check --stage <stage> --mode impacted|all [--summary] [--json-output <path>]
    [--candidate-ref <commit-oid> --base-ref <ref> [--direct-base]]
    [--implementation-plan <docs/exec-plans/path.md> --batch <id>]
  api-review spec --spec <path> [--format markdown|json]
  api-review diff (--base <path> --current <path> | --base-ref <ref>) [--policy <path>] [--spec-dir <dir>] [--format markdown|json|spec]
  implementation-plan inspect --path <plan> --batch <id>
  implementation-plan update --path <plan> --request <json> [--staged|--base-ref <ref>]
  task-facts --session <exact-session-id>
  lint setup [--root <path>] [--include-dependencies] [--apply --plan-digest <digest>]
  verify [status] [--protected] [--candidate ID]  Run a check or read its service receipt
  verify --help                       Installed verification guide and onboarding
  doctor --capability lint|verify
  release-evaluation report --manifest <json> [--format json|markdown]   Governance runtime comparison
  release-evaluation capture --request <json> --output-directory <outside-checkout>
  check-output --run <id> [--log-pilot deterministic|jev]
  check-status --run <run-id> [--full] | check-cancel --run <run-id>
  check-output --run <run-id>
  check-reconcile --run <run-id>
  hook <hook-name> [hook arguments]

Project setup and context:
  doctor | docs | hooks
  init | update | repair     Use the versioned installation request contract
  context-route | context-packet | context-index | source-map | skill-read
  harness --help            Task, history and continuity commands

Operations:
  evaluate --request-file <local JSON>
  telemetry | context-evaluate | resource-status | resource-maintenance
  workflow-release-resources  Record exact local owner cleanup before workflow reconciliation
  workflow-bind --request <json> --receipt <json>
  workflow-device-offer --receiver <run> [--authorization <bound donor receipt>] --archive <original input root>
  workflow-wait | workflow-diagnose | workflow-recover-observation | workflow-resume-cleanup
  command-resume-cleanup | command-recover | command-reconcile
    --directory <command-directory> --digest <request-digest> [--authority <authority>]
  runtime-stage | runtime-run | runtime-inspect | runtime-complete
  runtime-maintenance | runtime-backup | runtime-migration-plan | runtime-host-plan
  runtime-inspect-legacy | runtime-archive-legacy | runtime-legacy-jobs
  startup | startup-help | provider-help | host-instructions

Use the owning command contract for structured request fields.
  --version                 Print the runtime version
  --help, -h, help           Show this help without opening project state`);
      return 0;
    }
    if (command === "verify") return verificationCommand(args.slice(1));
    if (command === "cowork") {
      try { console.log(JSON.stringify(await coworkCommand(args.slice(1), process.cwd()))); return 0; }
      catch (error) {
        const code = error instanceof ContextRouteError ? error.code : coworkErrorCode(error);
        console.log(JSON.stringify({ status: "failed", code, retry: "inspect-before-retry" })); return 2;
      }
    }
    if (command === "evaluate") { const value = await evaluationCommand(args.slice(1), process.cwd()); console.log(JSON.stringify(value.result)); return value.exitCode; }
    if (command === "harness") {
      // The canonical parser owns global flags and help as well as task/history operations.
      const status = continuityCommand(args.slice(1), {groups: ["governance", "worktree", "task", "resume", "checkpoint", "context", "artifact", "budget", "paths", "status", "reconcile", "usage", "export", "import", "events"], observeBinding: associatePromptTask, resolvePlanReference});
      if (status === 0 && process.env.GOVERNANCE_GENERATION_TOKEN && !args.includes("--help") &&
          (args[1]==="resume" || args[1]==="task" && args[2]==="create")) {
        try { rearmDeviceWaiters(resourceRegistryPath(),join(checkRunRoot(),"..","workflows")); }
        catch { /* A recorded wait remains available for its original runner. */ }
      }
      return status;
    }
    if (command === "task-facts") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: { session: { type: "string" } } });
      if (!values.session) throw new Error("Exact native session required for read-only task facts");
      const facts = readTaskFacts(process.cwd(), values.session);
      console.log(JSON.stringify({ ...facts, association: { ...facts.association, source: "explicit-session-argument" } })); return 0;
    }
    if (command === "implementation-plan") { console.log(JSON.stringify(implementationPlanCommand(args.slice(1), process.cwd()))); return 0; }
    if (command === "api-review") { const res = apiReviewCommand(args.slice(1), process.cwd()); console.log(res.output); return res.exitCode; }
    if (command === "lint-adapter") { const result = await lintAdapterCommand(args.slice(1)); console.log(JSON.stringify(result.value)); return result.exitCode; }
    if (command === "lint" && args[1] === "setup") {
      const { values } = parseArgs({ args: args.slice(2), strict: true, allowPositionals: false, options: {
        root: { type: "string", multiple: true }, stage: { type: "string", multiple: true }, apply: { type: "boolean" }, "plan-digest": { type: "string" }, "include-dependencies": { type: "boolean" },
      } });
      console.log(JSON.stringify(installLintSetup(process.cwd(), { ...(values.root ? { roots: values.root } : {}), ...(values.stage ? { stages: values.stage } : {}), apply: values.apply ?? false,
        ...(values["plan-digest"] ? { expectedDigest: values["plan-digest"] } : {}), includeDependencies: values["include-dependencies"] ?? false }))); return 0;
    }
    if (command === "release-evaluation" && args[1] === "report") {
      const { values } = parseArgs({ args: args.slice(2), strict: true, allowPositionals: false, options: { manifest: { type: "string" }, format: { type: "string", default: "json" } } });
      if (!values.manifest || !["json", "markdown"].includes(values.format)) throw new Error("Evaluation manifest and json or markdown format required");
      const report = readReleaseEvaluation(contextStateRoot(process.cwd()), values.manifest);
      console.log(values.format === "markdown" ? releaseEvaluationMarkdown(report) : JSON.stringify(report)); return 0;
    }
    if (command === "release-evaluation" && args[1] === "capture") {
      const { values } = parseArgs({ args: args.slice(2), strict: true, allowPositionals: false,
        options: { request: { type: "string" }, "output-directory": { type: "string" } } });
      if (!values.request || !values["output-directory"]) throw new Error("Explicit outcome request and new outside-checkout output directory required");
      console.log(JSON.stringify(captureReleaseEvaluation(process.cwd(), values.request, values["output-directory"]))); return 0;
    }
    if (command === "hook") {
      const root = realpathSync(process.cwd()), hook = args[1] ?? "", hookArgs = args.slice(2);
      const checkArgs = hook === "pre-push" ? await prePushCheckArguments(root, hookArgs) : hookCheckArguments(root, hook, hookArgs);
      return main(["check", "--trigger", "hook", ...checkArgs]);
    }
    if (command === "docs") {
      if (args[1] === "init") {
        const { values } = parseArgs({ args: args.slice(2), strict: true, allowPositionals: false, options: { "dry-run": { type: "boolean" } } });
        const result = initializeDocumentation(process.cwd(), values["dry-run"] ?? false);
        console.log(JSON.stringify(result)); return result.status === "failed" ? 1 : 0;
      }
      if (args[1] !== "route") throw new Error("Unsupported documentation command");
      const { values } = parseArgs({ args: args.slice(2), strict: true, allowPositionals: false,
        options: { capability: { type: "string" }, symbol: { type: "string" }, json: { type: "boolean" } } });
      if ((values.capability === undefined) === (values.symbol === undefined)) throw new Error("Select exactly one capability or symbol");
      const root = realpathSync(process.cwd()), subject = new ValidationSubject(root, resolveChangeScope(root, { all: true }));
      const result = routeDocumentation(subject, values.capability !== undefined ? { capability: values.capability } : { symbol: values.symbol! });
      console.log(values.json ? JSON.stringify(result) : `status=${result.status} query_kind=${result.query_kind} match_count=${result.match_count}`);
      return result.status === "invalid" ? 1 : 0;
    }
    if (command === "doctor") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: { capability: { type: "string" }, registry: { type: "string" } } });
      if (!values.capability) {
        const registry = values.registry ?? process.env.GOVERNANCE_GENERATION_REGISTRY;
        if (!registry) throw new Error("Installation doctor requires --registry or a managed runtime invocation");
        const result = runtimeDoctor(process.cwd(), registry);
        console.log(JSON.stringify(result)); return result.status === "passed" ? 0 : 1;
      }
      if (values.capability === "verify" && !values.registry) return verificationCommand([], true);
      if (values.capability === "decisions" && !values.registry) {
        const result = decisionDoctor(realpathSync(process.cwd()));
        console.log(JSON.stringify(result)); return result.status === "passed" ? 0 : 1;
      }
      if (values.capability === "context" && !values.registry) {
        const result = contextDoctor(realpathSync(process.cwd())); console.log(JSON.stringify(result)); return result.status === "configured" ? 0 : 2;
      }
      if (!["kmp-surface-validation", "lint"].includes(values.capability) || values.registry) throw new Error("Unsupported capability doctor arguments");
      const root = realpathSync(process.cwd()), subject = new ValidationSubject(root, resolveChangeScope(root, { all: true }));
      const packs = loadSubjectPacks(subject, fileURLToPath(new URL("../assets/packs/", import.meta.url)));
      if (values.capability === "lint") { const result = lintCoverage(subject, packs); console.log(JSON.stringify(result)); return ["ready", "empty", "not-adopted"].includes(result.status) ? 0 : 2; }
      const findings = kmpDoctorFindings(subject, packs);
      console.log(JSON.stringify({ version: 1, capability: values.capability, status: findings.length ? "failed" : "passed", findings })); return findings.length ? 1 : 0;
    }
    if (command === "hooks") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false,
        options: { apply: { type: "boolean" }, configure: { type: "boolean" } } });
      const root = realpathSync(process.cwd());
      const result = values.apply ? installGitHooks(root, { configure: values.configure ?? false }) : planGitHookInstallation(root);
      console.log(JSON.stringify(result)); return result.ready ? 0 : 2;
    }
    if (command === "runtime-run") {
      const separator = args.indexOf("--");
      if (separator < 0) throw new Error("Runtime invocation requires an argument separator");
      const { values } = parseArgs({ args: args.slice(1, separator), strict: true, allowPositionals: false,
        options: { registry: { type: "string" }, workspace: { type: "string" } } });
      if (!values.registry || !values.workspace) throw new Error("Registry and workspace required");
      const operation=args[separator+1];
      if(operation === "startup") {
        const result = await startupCommand(args.slice(separator+2),{registry:values.registry,workspace:values.workspace});
        console.log(JSON.stringify(result));
        return startupExitCode(result);
      }
      if(operation === "update" || operation === "repair") {
        // The coordinator owns maintenance; a normal invocation reader would block its drain.
        console.log(JSON.stringify(await runtimeOperationCommand(operation,args.slice(separator+2),
          {registry:values.registry,workspace:values.workspace})));
        return 0;
      }
      return await invokeRuntimeGeneration(values.registry, args.slice(separator + 1), values.workspace);
    }
    if(command === "startup") {
      const result = await startupCommand(args.slice(1));
      console.log(JSON.stringify(result));return startupExitCode(result);
    }
    if (command === "context-index") { console.log(JSON.stringify(contextIndexCommand(args.slice(1), process.cwd()), null, 2)); return 0; }
    if (command === "context-route") {
      if (args.length === 2 && args[1] === "--help") { console.log(CONTEXT_ROUTE_HELP); return 0; }
      const full = args.includes("--json"), routeArgs = args.slice(1).filter(arg => arg !== "--json");
      const result = await withDecisionCancellation(options => contextRouteCommand(routeArgs, process.cwd(), undefined, undefined, options));
      console.log(JSON.stringify(full ? result.value : presentContextRoute(result.value)));
      return result.exitCode ?? (result.value.ready ? 0 : 2);
    }
    if (command === "source-map") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false,
        options: { staged: { type: "boolean" }, base: { type: "string" } } });
      if (values.staged && values.base) throw new Error("Staged mapping cannot select another base");
      const scope = resolveChangeScope(process.cwd(), values.staged ? { staged: true } : { baseRef: values.base ?? "HEAD" });
      const result = repositoryMap(new ValidationSubject(process.cwd(), scope));
      console.log(JSON.stringify({ ...result, source: { base: scope.base_ref, mode: scope.mode, changes: scope.subject_digest } }));
      return result.issues.length ? 2 : 0;
    }
    if (command === "workflow-bind") {
      const adapterUrl = new URL("../assets/host/workflow-host-binding.mjs", import.meta.url);
      const adapter = await import(adapterUrl.href);
      try {
        const { values } = parseArgs({ args: args.slice(1), strict: true, options: {
          request: { type: "string" }, receipt: { type: "string" },
        } });
        if (!values.request || !values.receipt) throw new Error("Workflow binding requires --request and --receipt");
        const path = resolve(values.request);
        const request = JSON.parse(narrativeFile(dirname(path), basename(path)));
        if (typeof request?.workspace !== "string" || !request.workspace.trim()) throw new Error("Workflow binding requires a workspace path");
        if (realpathSync(request.workspace) !== realpathSync(process.cwd())) throw new Error("Workflow binding requires the current worktree root");
        const packageRoot = realpathSync(fileURLToPath(new URL("../../../", import.meta.url)));
        if (request.runtimePackage && realpathSync(request.runtimePackage) !== packageRoot) throw new Error("Workflow binding must use the invoked runtime package");
        const host = await adapter.loadHost(packageRoot);
        const result = await adapter.bindConfiguredWorkflow(host, request, values.receipt);
        console.log(JSON.stringify({ status: result.status, approvalRoute: result.approvalRoute,
          actionId: result.binding.actionId, authorityRef: result.binding.authorityRef,
          operationId: result.binding.operationId, replayed: result.replayed, receipt: resolve(values.receipt) }));
        return 0;
      } catch (error) {
        console.error(JSON.stringify(adapter.workflowBindingRefusal(error)));
        return 1;
      }
    }
    if (command === "workflow-device-offer") {
      const { workflowDeviceOfferCommand } = await import("./device-custody-command.ts");
      const result=await workflowDeviceOfferCommand(args.slice(1));
      console.log(JSON.stringify(result)); return "held" in result ? 2 : 0;
    }
    if (command === "workflow-diagnose") {
      const response = await withDecisionCancellation(options => workflowDiagnoseCommand(args.slice(1), options));
      console.log(JSON.stringify(response.value)); return response.exitCode ?? 1;
    }
    if (command === "workflow-wait" || command === "workflow-status") {
      const response = await withDecisionCancellation(options => workflowObservationCommand(command, args.slice(1), options));
      console.log(JSON.stringify(response.value));
      return response.exitCode ?? workflowExitCode(response.value.run.state);
    }
    if (command === "startup-help") {
      if(args.length!==1)throw new Error("Startup help accepts no arguments");
      console.log(startupGuidance());return 0;
    }
    if(command === "skill-read") {
      console.log(JSON.stringify(skillReadCommand(args.slice(1))));return 0;
    }
    if (command === "provider-help") {
      if (args.length !== 1) throw new Error("Provider help accepts no arguments");
      console.log(providerGuidance()); return 0;
    }
    if (command === "host-instructions") {
      const result = hostInstructionCommand(args.slice(1), process.cwd());
      console.log(JSON.stringify(result)); return 0;
    }
    if (command === "resource-status") {
      console.log(JSON.stringify(resourceStatusCommand(args.slice(1)))); return 0;
    }
    if (command === "workflow-release-resources") {
      console.log(JSON.stringify(await workflowResourceReleaseCommand(args.slice(1)))); return 0;
    }
    if (command === "resource-maintenance") {
      console.log(JSON.stringify(resourceMaintenance(args.slice(1))));
      return 0;
    }
    if (PROVIDER_COMMANDS.includes(command ?? "")) {
      const response = await providerJobCommand(command!, args.slice(1));
      console.log(JSON.stringify(response.result));
      return response.exitCode;
    }
    if (command === "workflow-recover-observation" || command === "workflow-resume-cleanup") {
      const allowRotated = command === "workflow-resume-cleanup";
      const baseOptions = {
        "worker-directory": { type: "string" as const },
        database: { type: "string" as const },
        run: { type: "string" as const },
        revision: { type: "string" as const },
      };
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false,
        options: allowRotated
          ? { ...baseOptions, "allow-rotated-android-broadcast": { type: "boolean" as const } }
          : baseOptions });
      if (!values["worker-directory"] || !values.database || !values.run || !values.revision ||
          !/^\d+$/u.test(String(values.revision)) || !Number.isSafeInteger(Number(values.revision)))
        throw new Error("Worker directory, database, run and current revision required");
      const result = allowRotated
        ? await resumeStoppedWorkflowCleanup(String(values["worker-directory"]), String(values.database), String(values.run), Number(values.revision),
            "allow-rotated-android-broadcast" in values && values["allow-rotated-android-broadcast"] ? { allowRotatedAndroidBroadcast: true } : undefined)
        : await recoverStoppedWorkflow(String(values["worker-directory"]), String(values.database), String(values.run), Number(values.revision));
      console.log(JSON.stringify(result));
      return workflowExitCode(result.run.state);
    }
    if (["workflow-submit", "workflow-status", "workflow-cancel", "workflow-reconcile-cleanup"].includes(command ?? "")) {
      const result = workflowCommand(command!, args.slice(1));
      console.log(JSON.stringify(result));
      return workflowExitCode(result.run.state);
    }
    if (command === "runtime-inspect-legacy") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: { directory: { type: "string" }, digest: { type: "string" } } });
      if (!values.directory || !values.digest) throw new Error("Archive directory and expected receipt digest required");
      console.log(JSON.stringify(inspectLegacyHistoryArchive(values.directory,values.digest))); return 0;
    }
    if (command === "runtime-archive-legacy") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: { workspace: { type: "string" }, store: { type: "string" }, destination: { type: "string" } } });
      if (!values.workspace || !values.store || !values.destination) throw new Error("Legacy workspace, store and archive destination required");
      console.log(JSON.stringify(archiveLegacyHistory(values.workspace,values.store,values.destination))); return 0;
    }
    if (command === "runtime-legacy-jobs") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: { workspace: { type: "string" }, store: { type: "string" } } });
      if (!values.workspace || !values.store) throw new Error("Legacy workspace and store required");
      console.log(JSON.stringify(legacyJobInventory(values.workspace,values.store))); return 0;
    }
    if (command === "runtime-migration-plan") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: { workspace: { type: "string" } } });
      if (!values.workspace) throw new Error("Migration workspace required");
      console.log(JSON.stringify(runtimeMigrationPlan(values.workspace))); return 0;
    }
    if (command === "runtime-host-plan") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false,
        options: { workspace: { type: "string" } } });
      if (!values.workspace) throw new Error("Host instruction workspace required");
      console.log(JSON.stringify(hostInstructionBackupScope(values.workspace, COMPILED_HOST_BLOCK))); return 0;
    }
    if (command === "runtime-maintenance" || command === "runtime-backup") {
      console.log(JSON.stringify(await runtimeMaintenanceCommand(command, args.slice(1)))); return 0;
    }
    if (command === "runtime-complete") {
      console.log(JSON.stringify(await runtimeCompletionCommand(args.slice(1)))); return 0;
    }
    if (command === "runtime-inspect") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false,
        options: { directory: { type: "string" } } });
      if (!values.directory) throw new Error("Runtime generation directory required");
      console.log(JSON.stringify(inspectRuntimeGeneration(values.directory)));
      return 0;
    }
    if (command === "init" || command === "update" || command === "repair") {
      console.log(JSON.stringify(await runtimeOperationCommand(command,args.slice(1)))); return 0;
    }
    if (command === "runtime-stage") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: {
        "lock-file": { type: "string" }, archive: { type: "string" }, destination: { type: "string" }, "operation-directory": { type: "string" },
      } });
      if (!values["lock-file"] || !values.archive || Boolean(values.destination) === Boolean(values["operation-directory"])) throw new Error("Lock file, archive and exactly one staging destination or operation directory are required");
      const lock = compiledRuntimeLock(JSON.parse(narrativeFile(process.cwd(), values["lock-file"])));
      console.log(JSON.stringify(values["operation-directory"] ? stageRuntimeOperation(values.archive, lock, values["operation-directory"]) : stageRuntimeArchive(values.archive, lock, values.destination!))); return 0;
    }
    if (command === "context-evaluate") {
      const result = await withDecisionCancellation(options => contextEvaluationCommand(args.slice(1), process.cwd(), options));
      console.log(JSON.stringify(result.value)); return result.exitCode ?? 0;
    }
    if (command === "context-packet") {
      const result = await withDecisionCancellation(options => contextCommand(args.slice(1), process.cwd(), undefined, options));
      console.log(JSON.stringify(result.value)); return result.exitCode ?? 0;
    }
    if (command === "--version") { console.log(`project-governance ${RELEASE_VERSION}`); return 0; }
    if (command === "telemetry") {
      if (args[1] === "context") {
        const workspace = workContext(process.cwd()).worktree;
        const operation = args[2] ?? "status";
        const { values } = parseArgs({ args: args.slice(3), strict: true, allowPositionals: false, options: {
          since: { type: "string" }, entry: { type: "string" }, transcript: { type: "string" }, path: { type: "string" }, "source-workspace": { type: "string" }, disposition: { type: "string" }, evidence: { type: "string" },
        } });
        if (operation === "status" && Object.keys(values).every(key => key === "since")) {
          const since = values.since === undefined ? undefined : Date.parse(values.since);
          if (since !== undefined && !Number.isFinite(since)) throw new Error("Invalid --since timestamp");
          console.log(JSON.stringify(contextObservationStatus(workspace, since))); return 0;
        }
        if (!values.entry) throw new Error("Context observation requires --entry ID");
        if (operation === "import" && values.transcript) { console.log(JSON.stringify(importContextUsage(workspace, values.entry, values.transcript))); return 0; }
        if (operation === "expansion" && values.path) { console.log(JSON.stringify(recordContextObservation(workspace, values.entry, { kind: "expansion", path: values.path,
          ...(values["source-workspace"] ? { sourceWorkspace: values["source-workspace"] } : {}) }))); return 0; }
        if (operation === "outcome" && values.evidence && ["accepted", "reopened"].includes(values.disposition ?? "")) {
          console.log(JSON.stringify(recordContextObservation(workspace, values.entry, { kind: "outcome", disposition: values.disposition as "accepted" | "reopened", evidence: values.evidence }))); return 0;
        }
        throw new Error("Use telemetry context status|import|expansion|outcome with explicit entry references");
      }
      if (args[1] === "review") {
        const { values } = parseArgs({ args: args.slice(2), strict: true, allowPositionals: false, options: { "run-id": { type: "string" }, disposition: { type: "string" } } });
        if (!values["run-id"] || !values.disposition) throw new Error("Run ID and disposition required");
        console.log(JSON.stringify(reviewCheckRun(checkRunRoot(), process.cwd(), values["run-id"], values.disposition))); return 0;
      }
      if (args[1] === "providers") {
        const { values } = parseArgs({ args: args.slice(2), strict: true, allowPositionals: false, options: { manifest: { type: "string" } } });
        if (!values.manifest) throw new Error("Provider telemetry manifest required");
        console.log(JSON.stringify(providerTelemetry(JSON.parse(narrativeFile(process.cwd(), values.manifest))))); return 0;
      }
      if (args[1] === "decisions") {
        const response = await withDecisionCancellation(options => decisionTelemetryCommand(args.slice(2), process.cwd(), options));
        console.log(JSON.stringify(response.value)); return response.exitCode ?? 0;
      }
      if (args[1] !== "status") throw new Error("Unsupported telemetry command");
      const parsed = parseArgs({ args: args.slice(2), strict: true, options: { since: { type: "string" }, stage: { type: "string" }, "runtime-version": { type: "string" }, trigger: { type: "string" } } });
      console.log(JSON.stringify(checkTelemetry(checkRunRoot(), process.cwd(), { ...parsed.values, ...(parsed.values["runtime-version"] ? { runtimeVersion: parsed.values["runtime-version"] } : {}) }))); return 0;
    }
    if (command === "check-reconcile") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, allowPositionals: false, options: { run: { type: "string" } } });
      if (!values.run) throw new Error("Run ID is required");
      try { console.log(JSON.stringify(reconcileCheckRun(values.run))); return 0; }
      catch (error) {
        console.log(JSON.stringify({ state: "refused", run_id: values.run, reason: error instanceof CheckRecoveryRefusal
          ? error.message : "Check recovery evidence is unavailable or invalid; inspect the retained run and command receipts." })); return 2;
      }
    }
    if (command === "check-output") {
      const { values } = parseArgs({ args: args.slice(1), strict: true, options: { run: { type: "string" }, "log-pilot": { type: "string" } } });
      if (!values.run) throw new Error("Run ID is required");
      if (values["log-pilot"] && !["deterministic", "jev"].includes(values["log-pilot"])) throw new Error("Log pilot arm must be deterministic or jev");
      const pilot = values["log-pilot"] as "deterministic" | "jev" | undefined;
      const response = await withDecisionCancellation(options => checkOutput(values.run!, realpathSync(process.cwd()), { ...options, ...(pilot ? { pilot: { purpose: "long-log-filtering", arm: pilot } } : {}) }));
      console.log(JSON.stringify(response.value));
      return response.exitCode ?? (response.value?.status === "failed" ? 1 : response.value?.state === "terminal" ? 0 : 2);
    }
    if (command === "check-status" || command === "check-cancel") {
      const parsed = parseArgs({ args: args.slice(1), strict: true, options: { run: { type: "string" },
        ...(command === "check-status" ? { full: { type: "boolean" as const } } : {}) } });
      if (!parsed.values.run) throw new Error("Run ID is required");
      const observed = inspectCheckRun(parsed.values.run);
      if (command === "check-cancel" && observed.state !== "terminal") {
        requestCheckCancellation(join(checkRunRoot(), parsed.values.run), parsed.values.run, "operator:cli");
        console.log(JSON.stringify({ run_id: parsed.values.run, status: "cancellation-requested" })); return 0;
      }
      // Reconnection should not replay the full archived output into the agent's context.
      const presentation = command === "check-status" && !parsed.values.full && observed.state === "terminal"
        ? { ...observed, result: checkSummary(observed.result) } : observed;
      console.log(JSON.stringify(presentation));
      return observed.state === "terminal" ? (observed.status === "failed" ? 1 : 0) : 2;
    }
    if (command !== "plan" && command !== "check") throw new Error("Unsupported command");
    const prepared = prepareCommand(args.slice(1), realpathSync(process.cwd()), fileURLToPath(new URL("../assets/packs/", import.meta.url)), command);
    if (command === "plan") {
      const advice = await withDecisionCancellation(options => checkDecisionAdvice(prepared, prepared.decisionOptions, false, options));
      const result = { ...prepared.plan, change_scope: prepared.scope };
      console.log(JSON.stringify({ ...(prepared.summary ? checkSummary(result) : result), ...(advice.value ? { decisionAdvice: advice.value } : {}) }));
      return advice.exitCode ?? (result.status === "ready" ? 0 : 1);
    }
    const submission = dispatchPreparedChecks(prepared);
    if (prepared.detach) {
      const advice = await withDecisionCancellation(options => checkDecisionAdvice(prepared, { ...prepared.decisionOptions, runId: submission.run_id }, true, options));
      console.log(JSON.stringify({ status: "submitted", ...submission, ...(advice.value ? { decisionAdvice: advice.value } : {}) })); return advice.exitCode ?? 0;
    }
    console.error(JSON.stringify({ status: "submitted", ...submission }));
    const submittedAt = Date.now();
    while (true) {
      const observed = inspectCheckRun(submission.run_id);
      if (observed.state === "terminal") {
        let progress: ReturnType<typeof updateImplementationProgress> | { status: string; reason: string } | null = null;
        if (prepared.progress && observed.status === "passed") {
          try {
            progress = updateImplementationProgress({ subject: prepared.subject, scope: prepared.scope, packs: prepared.registry, path: prepared.progress.path,
              request: { version: 1, expected_digest: prepared.progress.digest, batch: prepared.progress.batch,
                updates: prepared.progress.items.map(id => ({ id, completed: true, run_id: submission.run_id })) } });
          } catch { progress = { status: "refused", reason: "Plan changed, a prerequisite is incomplete or original native proof could not qualify. Inspect the selected batch and retained run; do not rerun checks automatically." }; }
        }
        const advice = await withDecisionCancellation(options => checkDecisionAdvice(prepared, { ...prepared.decisionOptions, runId: submission.run_id }, true, options));
        const projection = { ...observed.result, ...(progress ? { planProgress: progress } : {}), ...(advice.value ? { decisionAdvice: advice.value } : {}) };
        if (prepared.jsonOutput) durableJson(prepared.jsonOutput, projection);
        let output: Awaited<ReturnType<typeof checkOutput>> | null = null;
        if (prepared.summary) {
          try { output = (await withDecisionCancellation(options => checkOutput(submission.run_id, prepared.subject.root, options))).value; }
          catch { /* Optional output delivery cannot change a native check result. */ }
        }
        console.log(JSON.stringify(prepared.summary ? { ...checkSummary(observed.result), ...(progress ? { planProgress: progress } : {}), ...(advice.value ? { decisionAdvice: advice.value } : {}),
          outputDelivery: output && "outputs" in output ? { outputs: output.outputs, coverage: output.coverage, episode: output.episode } : { reason: "output-delivery-unavailable" } } : projection));
        return progress?.status === "refused" ? 2 : advice.exitCode ?? (observed.status === "failed" ? 1 : 0); }
      // An incomplete snapshot can race worker acknowledgment or terminal publication. Keep
      // observing this same run within its existing budget; only a recorded failure ends it early.
      if ((observed.state === "incomplete" && observed.orchestrator_failure) || Date.now() - submittedAt >= prepared.deadlineMs + 5000) {
        if (prepared.jsonOutput) durableJson(prepared.jsonOutput, observed);
        console.log(JSON.stringify(observed)); return 2;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } catch (error) {
    if (args[0] === "runtime-run" && args[args.indexOf("--") + 1] === "cowork") {
      const code = error instanceof Error && /^cowork-[a-z0-9-]+$/u.test(error.message) ? error.message : "cowork-runtime-unavailable";
      console.log(JSON.stringify({ status: "failed", code })); return 2;
    }
    // Only purpose-built public diagnostics cross this boundary; raw source-loading and Git errors remain private.
    console.error(JSON.stringify(error instanceof ContextRouteError ? { status: "failed", code: error.code, error: error.message, receipt: error.receiptPath,
      ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}), ...(error.recovery ? { recovery: error.recovery } : {}) }
      : error instanceof RuntimeInvocationError ? { status: "failed", code: error.code, error: error.message, recovery: error.recovery }
      : error instanceof PrePushBaseError ? { status: "failed", code: error.code, error: error.message }
      : { status: "failed", error: error instanceof TypeError ? "Invalid invocation" : "Command could not complete; inspect its operation receipt when available." }));
    return 2;
  }
}
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main();
