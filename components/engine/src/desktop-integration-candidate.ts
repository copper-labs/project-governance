/** Prepare and check an integration in its own checkout. The destination stays outside this worker's write operations. */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { commandEnvironment, submitCommand, type CommandRequest } from "./process-owner.ts";
import { hasConfirmedCommandCleanup } from "./command-owner-recovery.ts";
import { observeCoworkCommit, coworkLogTail } from "./cowork-commit-observation.ts";
import { canonical, digest, durableJson } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { createDesktopWorktree, enrollDesktopProject, initializeDesktopRuntime, prepareDesktopProject, previewDesktopIntegration } from "./desktop-api-v1.ts";
import { desktopRuntimeFromReader, withDesktopRuntime } from "./desktop-runtime.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { DESKTOP_GIT_EXECUTABLE, assertDesktopGitConfiguration, assertDesktopGitIdentity, desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { desktopCheckHookEnvironment, desktopCheckTools, requireDesktopCheckPolicy, validateDesktopCheckSandbox } from "./desktop-check-sandbox.ts";
import { cleanIntegrationTip, type DesktopIntegrationTip } from "./desktop-integration.ts";
import { applyDesktopIntegration, assertNoLocalCollision, hasIntegrationReflogEntry, verifyDesktopIntegrationApplied } from "./desktop-integration-apply.ts";
import { prepareWorktreeRetirement, stageDesktopWorktreeRetirement, removeDesktopWorktreeRetirement,
  reconcileDesktopWorktreeRemoval, type RetirementIntent } from "./desktop-worktree-retirement.ts";
import { lockPrivateDirectory, observeFilesystemObject, type FilesystemObjectIdentity } from "./filesystem-object.ts";

export interface DesktopIntegrationCandidateRequest {
  operation: string;
  allocation: string;
  target: DesktopIntegrationTip;
  source: DesktopIntegrationTip;
  disposition: "fast-forward" | "merge";
  tree: string;
  policy: { digest: string; profile: string };
  evidenceRoot: string;
}

type CandidateDispatch = DesktopIntegrationCandidateRequest & { projectId: string; registry: string; generation: string };
type Candidate = { commit: string; tree: string; checkoutIdentity: string; worktreeId: string; evidenceStorage?: FilesystemObjectIdentity };
type ApplyIntent = { operation: string; candidateRequest: string; commit: string; tree: string; targetIdentity: string; targetWorktreeId: string };
export interface DesktopIntegrationReference { projectId: string; allocation: string; requestDigest: string }
type IntegrationDisposition = "--candidate" | "--apply";
const entry = fileURLToPath(import.meta.url);
const argv = (mode: IntegrationDisposition) => [realpathSync(process.execPath), entry, mode];
const git = promisify(execFile);
const commitOID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const contains = (parent: string, child: string) => {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith("../") && !isAbsolute(path);
};

function assertAllocation(request: DesktopIntegrationCandidateRequest) {
  const { allocation, operation, evidenceRoot, source, target } = request;
  if (!uuid.test(operation) || !commitOID.test(request.tree) || !["merge", "fast-forward"].includes(request.disposition) ||
      !isAbsolute(allocation) || basename(allocation) !== operation || !isAbsolute(evidenceRoot) || /[\x00-\x1f\x7f]/u.test(allocation + evidenceRoot) ||
      realpathSync(allocation) !== allocation || !lstatSync(allocation).isDirectory() ||
      realpathSync(evidenceRoot) !== evidenceRoot || !lstatSync(evidenceRoot).isDirectory() || contains(allocation, evidenceRoot) ||
      [source.root, target.root].some(root => contains(root, allocation) || contains(allocation, root) || contains(root, evidenceRoot)))
    throw new Error("desktop-integration-allocation-invalid");
  requireDesktopCheckPolicy(request.policy.digest, validateDesktopCheckSandbox(request.policy.profile));
}

function candidateGit(root: string, args: string[], env = desktopGitEnvironment({})) {
  return git(DESKTOP_GIT_EXECUTABLE, args, { cwd: root, env, encoding: "utf8", maxBuffer: 512 * 1024, timeout: 600_000 });
}

async function assertStaged(input: DesktopIntegrationCandidateRequest, checkout: string, fresh = false) {
  assertDesktopGitConfiguration(checkout);
  const read = async (...args: string[]) => (await candidateGit(checkout, args)).stdout.trim();
  if (await read("symbolic-ref", "HEAD") !== `refs/heads/ply/${input.operation}` ||
      await read("rev-parse", "HEAD^{commit}", "MERGE_HEAD^{commit}") !== `${input.target.commit}\n${input.source.commit}` ||
      await read("write-tree") !== input.tree) throw new Error("desktop-integration-staged-candidate-changed");
  // The checker can see the staged checkout. Unstaged or untracked files would change the input it sees.
  await candidateGit(checkout, ["diff", "--quiet", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", "--"]);
  const tracked = (await read("ls-files", "-v", "-z")).split("\0");
  if (tracked.some(entry => /^[Sa-z] /u.test(entry)) || await read("ls-files", "--others", "-z", ...(fresh ? [] : ["--exclude-standard"]), "--"))
    throw new Error("desktop-integration-staged-candidate-dirty");
}

function assertCandidateCheckout(registry: string, projectId: string, root: string, candidate: Pick<Candidate, "checkoutIdentity" | "worktreeId">) {
  assertDesktopGitConfiguration(root);
  const checkout = enrollDesktopProject(projectId, root, registry);
  if (checkout.filesystemIdentity !== candidate.checkoutIdentity || checkout.worktreeId !== candidate.worktreeId)
    throw new Error("desktop-integration-candidate-replaced");
  return checkout;
}

function verifyCandidate(input: CandidateDispatch, candidate: Candidate) {
  if (!commitOID.test(candidate.commit) || candidate.tree !== input.tree) throw new Error("desktop-integration-result-mismatch");
  const root = join(input.allocation, "checkout"), ref = `refs/heads/ply/${input.operation}`;
  const checkout = assertCandidateCheckout(input.registry, input.projectId, root, candidate);
  if (input.disposition === "fast-forward") {
    if (candidate.commit !== input.source.commit) throw new Error("desktop-integration-result-mismatch");
    const tip = cleanIntegrationTip({ root, ref, commit: input.target.commit }, "candidate");
    if (tip.text("rev-parse", `${candidate.commit}^{tree}`) !== input.tree) throw new Error("desktop-integration-result-mismatch");
    return checkout;
  }
  const tip = cleanIntegrationTip({ root, ref, commit: candidate.commit }, "candidate");
  if (tip.text("show", "-s", "--format=%T%n%P", candidate.commit) !== `${input.tree}\n${input.target.commit} ${input.source.commit}`)
    throw new Error("desktop-integration-result-mismatch");
  return checkout;
}

async function checkCandidate(root: string, args: string[], env: Record<string, string>) {
  const child = spawn(DESKTOP_GIT_EXECUTABLE, args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  // Git owns the check. Keep its diagnostic tail without making output volume a Git failure.
  const limit = 192 * 1024;
  let tail: Buffer = Buffer.alloc(0);
  const capture = (chunk: Buffer) => { tail = Buffer.concat([tail, chunk]).subarray(-limit); };
  child.stdout.on("data", capture); child.stderr.on("data", capture);
  const [code] = await once(child, "close");
  process.stderr.write(tail);
  if (code !== 0) throw new Error("desktop-integration-check-rejected");
}

async function clearStagedCandidate(input: CandidateDispatch, checkout: string, identity: Pick<Candidate, "checkoutIdentity" | "worktreeId">) {
  assertCandidateCheckout(input.registry, input.projectId, checkout, identity);
  await assertStaged(input, checkout);
  await candidateGit(checkout, ["merge", "--abort"]);
}

async function buildCandidate(input: CandidateDispatch): Promise<Candidate> {
  assertAllocation(input);
  const { generation, registry, projectId, target, source, allocation, operation, policy, disposition, tree } = input;
  const evidenceStorage = observeFilesystemObject(input.evidenceRoot);
  const preview = previewDesktopIntegration(generation, registry, projectId, target, source, policy.digest);
  if (preview.disposition !== disposition || preview.tree !== tree) throw new Error("desktop-integration-plan-changed");
  const checkout = join(allocation, "checkout");
  // A fresh command owns its checkout. Replaying the request observes the command instead of rebuilding it.
  if (lstatSync(checkout, { throwIfNoEntry: false })) throw new Error("desktop-integration-candidate-already-present");
  await createDesktopWorktree(generation, registry, projectId, target.root, checkout, operation, target.commit, policy.digest);
  const prepared = await prepareDesktopProject(generation, registry, projectId, checkout, join(allocation, "hooks"));
  if (prepared.checkPolicyDigest !== policy.digest) throw new Error("desktop-integration-candidate-policy-changed");
  const enrolled = enrollDesktopProject(projectId, checkout, registry);
  if (enrolled.worktreeId !== prepared.worktreeId) throw new Error("desktop-integration-candidate-replaced");
  const identity = { checkoutIdentity: enrolled.filesystemIdentity, worktreeId: enrolled.worktreeId };
  if (disposition === "merge") assertDesktopGitIdentity(checkout);
  await candidateGit(checkout, ["merge", "--no-commit", "--no-ff", "--no-overwrite-ignore", source.commit]);
  await assertStaged(input, checkout, true);

  const env = desktopGitEnvironment(commandEnvironment(desktopCheckHookEnvironment(policy.profile, desktopCheckTools(process.env))));
  // On linear history, check the staged tree through the same hook and keep the original source commit.
  const check = disposition === "fast-forward" ? ["hook", "run", "pre-commit"] : ["commit", "-m", "Integrate the worktree into the project branch",
    "-m", "Combine the task changes with the current project branch. Run the project's registered checks on the combined source before updating the destination."];
  try { await checkCandidate(checkout, check, env); }
  catch (error) {
    // Clear only our exact, finished preparation. Preserve unknown or externally changed state.
    try { await clearStagedCandidate(input, checkout, identity); }
    catch { process.stderr.write("Candidate checkout retained for reconciliation.\n"); }
    throw error;
  }
  if (disposition === "fast-forward") {
    // This fresh checkout belongs to the command. Leave it clean for native worktree removal later.
    await clearStagedCandidate(input, checkout, identity);
  }
  const commit = disposition === "fast-forward" ? source.commit : (await candidateGit(checkout, ["rev-parse", "HEAD^{commit}"])).stdout.trim();
  if (evidenceStorage && digest(observeFilesystemObject(input.evidenceRoot) ?? null) !== digest(evidenceStorage))
    throw new Error("desktop-integration-evidence-storage-changed");
  const candidate = { commit, tree, ...identity, ...(evidenceStorage && { evidenceStorage }) };
  verifyCandidate(input, candidate);
  return candidate;
}

function readCommand(directory: string, mode: IntegrationDisposition) {
  if (realpathSync(directory) !== directory || !lstatSync(directory).isDirectory())
    throw new Error("desktop-integration-allocation-invalid");
  const path = join(directory, "request.json");
  if (!lstatSync(path, { throwIfNoEntry: false })) throw new Error("desktop-integration-submission-unresolved");
  const request = JSON.parse(narrativeFile(directory, path)) as CommandRequest;
  const recorded = request.operation?.argv;
  // Observation and replay read the recorded command. New submissions use the selected runtime's argv.
  if (request.version !== 1 || typeof request.stdin !== "string" || !request.stdin || !Array.isArray(recorded) ||
      recorded.length !== 3 || recorded[2] !== mode || !recorded.slice(0, 2).every(value => typeof value === "string" && isAbsolute(value) && !value.includes("\0")) ||
      !/^desktop-integration-candidate\.[jt]s$/u.test(basename(recorded[1] ?? "")))
    throw new Error("desktop-integration-request-mismatch");
  return { request, requestDigest: digest(request) };
}

function readDispatch(directory: string) {
  const { request, requestDigest } = readCommand(directory, "--candidate");
  const input = JSON.parse(request.stdin!) as CandidateDispatch;
  if (request.id !== input.operation || request.operation.cwd !== input.target.root)
    throw new Error("desktop-integration-request-mismatch");
  return { input, requestDigest };
}

function submitIntegration(input: CandidateDispatch, directory: string, mode: IntegrationDisposition, payload: unknown, deadlineMs: number) {
  const owner = new RuntimeGenerations(input.registry);
  try {
    const reader = { kind: "desktop" as const, registry: input.registry, ...owner.acquire(`desktop-integration:${input.projectId}`) };
    try {
      if (reader.directory !== input.generation) throw new Error("desktop-integration-runtime-changed");
      const runtime = desktopRuntimeFromReader(input.target.root, reader);
      const { requestDigest } = withDesktopRuntime(input.target.root, reader, () => submitCommand(directory, {
        id: input.operation, operation: { argv: argv(mode), cwd: input.target.root,
          env: commandEnvironment({ XDG_STATE_HOME: input.evidenceRoot }), expectedExitCodes: [0], effect: "local" },
        deadlineMs, outputLimit: 1024 * 1024, stdin: canonical(payload), runtime,
      }));
      return { requestDigest };
    } finally { owner.release(reader.token, reader.owner); }
  } finally { owner.close(); }
}

/** Only the trusted host can request this write to its private allocation. No model tool exposes it. */
export function startDesktopIntegrationCandidate(generation: string, registry: string, projectId: string, request: DesktopIntegrationCandidateRequest) {
  assertAllocation(request);
  const selected = initializeDesktopRuntime(generation, registry), directory = join(request.allocation, "command");
  const input: CandidateDispatch = { ...request, generation: selected.generation, registry: selected.registry, projectId };
  if (lstatSync(directory, { throwIfNoEntry: false })) {
    const previous = readDispatch(directory);
    if (digest(previous.input) !== digest(input)) throw new Error("command submission identity conflict");
    return { requestDigest: previous.requestDigest };
  }
  const { commonDirectory } = enrollDesktopProject(projectId, request.target.root, selected.registry);
  if (contains(commonDirectory, request.allocation) || contains(commonDirectory, request.evidenceRoot))
    throw new Error("desktop-integration-allocation-invalid");
  return submitIntegration(input, directory, "--candidate", input, 660_000);
}

function candidateInput({ projectId, allocation, requestDigest }: DesktopIntegrationReference) {
  const directory = join(allocation, "command");
  const previous = readDispatch(directory), { input } = previous;
  if (previous.requestDigest !== requestDigest || input.projectId !== projectId || input.allocation !== allocation)
    throw new Error("desktop-integration-request-mismatch");
  assertAllocation(input);
  return { directory, input };
}

function observedCandidate(input: CandidateDispatch, directory: string, requestDigest: string) {
  const observed = observeCoworkCommit(directory, requestDigest);
  if (!observed.receipt || observed.receipt.cleanup !== "confirmed")
    return { state: observed.state === "pending" ? "pending" as const : "unknown" as const };
  if (observed.receipt.state !== "succeeded")
    return { state: "failed" as const, output: coworkLogTail(join(directory, "stderr.log")), reason: observed.receipt.reason };
  const candidate = readCandidateResult(input, directory);
  verifyCandidate(input, candidate);
  return { state: "verified" as const, candidate };
}

function readCandidateResult(input: CandidateDispatch, directory: string) {
  const candidate = JSON.parse(narrativeFile(directory, "stdout.log", 16_384)) as Candidate;
  if (!commitOID.test(candidate.commit) || candidate.tree !== input.tree ||
      (input.disposition === "fast-forward" && candidate.commit !== input.source.commit))
    throw new Error("desktop-integration-result-mismatch");
  return candidate;
}

/** A candidate qualifies only with its original successful command receipt and current Git readback. */
export async function observeDesktopIntegrationCandidate(projectId: string, allocation: string, requestDigest: string) {
  const { input, directory } = candidateInput({ projectId, allocation, requestDigest });
  const result = observedCandidate(input, directory, requestDigest);
  return result.state === "verified" ? { state: result.state, commit: result.candidate.commit, tree: result.candidate.tree } : result;
}

function readApplyRequest(reference: DesktopIntegrationReference, input: CandidateDispatch) {
  const bound = { projectId: reference.projectId, allocation: reference.allocation, requestDigest: reference.requestDigest };
  const directory = join(reference.allocation, "apply"), { request, requestDigest } = readCommand(directory, "--apply");
  if (request.id !== input.operation || request.operation.cwd !== input.target.root || request.stdin !== canonical(bound))
    throw new Error("desktop-integration-request-mismatch");
  return { directory, requestDigest };
}

/** The host persists both writer fences before handoff and retains them through restart until a known result. */
export function startDesktopIntegrationApply(reference: DesktopIntegrationReference) {
  const { input, directory } = candidateInput(reference), applyDirectory = join(reference.allocation, "apply");
  if (lstatSync(applyDirectory, { throwIfNoEntry: false })) {
    const { requestDigest } = readApplyRequest(reference, input);
    return { requestDigest };
  }
  if (observedCandidate(input, directory, reference.requestDigest).state !== "verified")
    throw new Error("desktop-integration-candidate-unverified");
  const { projectId, allocation, requestDigest } = reference;
  return submitIntegration(input, applyDirectory, "--apply", { projectId, allocation, requestDigest }, 180_000);
}

/** Read the known effect. A partially updated index or missing owner outcome stays unresolved. */
export async function observeDesktopIntegrationApply(reference: DesktopIntegrationReference, applyDigest: string) {
  const { input, directory: candidateDirectory } = candidateInput(reference);
  const { directory, requestDigest } = readApplyRequest(reference, input);
  if (requestDigest !== applyDigest) throw new Error("desktop-integration-request-mismatch");
  const observed = observeCoworkCommit(directory, requestDigest);
  if (!observed.receipt || !hasConfirmedCommandCleanup(directory, observed.receipt))
    return { state: observed.state === "pending" ? "pending" as const : "unknown" as const };
  const expected = readCandidateResult(input, candidateDirectory);
  if (observed.receipt.state === "succeeded") {
    // The worker read the final branch and tree before publishing this outcome. Keep it as history.
    const { commit, tree } = JSON.parse(narrativeFile(directory, "stdout.log")) as { commit: string; tree: string };
    if (commit !== expected.commit || tree !== expected.tree)
      throw new Error("desktop-integration-result-mismatch");
    return { state: "applied" as const, commit, tree };
  }
  if (lstatSync(join(directory, "mutation.json"), { throwIfNoEntry: false })) {
    const effect = recoverMutation(input, reference, directory, expected);
    if (effect === "applied")
      return { state: "applied" as const, commit: expected.commit, tree: expected.tree };
    if (effect === "unknown") return { state: "unknown" as const };
  }
  return { state: "refused" as const, output: coworkLogTail(join(directory, "stderr.log")) };
}

/** The trusted host must persist this intent under its reservation before staging removal. */
export async function prepareDesktopIntegrationRetirement(reference: DesktopIntegrationReference, applyDigest: string) {
  const applied = await observeDesktopIntegrationApply(reference, applyDigest);
  if (applied.state !== "applied") throw new Error("desktop-integration-apply-unconfirmed");
  const { input, directory } = candidateInput(reference);
  const executed = observeCoworkCommit(directory, reference.requestDigest);
  if (!executed.receipt || executed.receipt.state !== "succeeded" || !hasConfirmedCommandCleanup(directory, executed.receipt))
    throw new Error("desktop-integration-candidate-unverified");
  const candidate = readCandidateResult(input, directory);
  if (!candidate.evidenceStorage || digest(observeFilesystemObject(input.evidenceRoot) ?? null) !== digest(candidate.evidenceStorage))
    throw new Error("desktop-integration-evidence-storage-changed");
  const checkout = verifyCandidate(input, candidate);
  const root = checkout.context.worktree, ref = `refs/heads/ply/${input.operation}`;
  const commit = input.disposition === "fast-forward" ? input.target.commit : candidate.commit;
  const source = { root, ref, commit };
  // A fast-forward candidate still has the old destination checked out. Its applied commit
  // also needs to be reachable from the destination tip captured in the retirement intent.
  const intent = prepareWorktreeRetirement(source, input.target.ref, input.operation, input.evidenceRoot, {
    enrollment: { registry: input.registry, locator: checkout.context.locator }, integratedProof: applied.commit,
  });
  if (digest(intent.evidenceStorage) !== digest(candidate.evidenceStorage)) throw new Error("desktop-integration-evidence-storage-changed");
  return intent;
}

/** Only the trusted app may call this after recording permission for this exact integration. */
export async function retireDesktopIntegrationCandidate(reference: DesktopIntegrationReference, applyDigest: string) {
  const { input } = candidateInput(reference);
  if (readApplyRequest(reference, input).requestDigest !== applyDigest) throw new Error("desktop-integration-request-mismatch");
  const allocation = lstatSync(input.allocation);
  if (allocation.uid !== process.getuid?.() || (allocation.mode & 0o077) !== 0)
    throw new Error("desktop-integration-retirement-journal-unconfirmed");
  const privateRoot = join(input.allocation, "retirement"), journal = join(privateRoot, "intent.json");
  mkdirSync(privateRoot, { recursive: true, mode: 0o700 });
  const info = lstatSync(privateRoot);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || realpathSync(privateRoot) !== privateRoot)
    throw new Error("desktop-integration-retirement-journal-unconfirmed");
  const lease = openSync(privateRoot, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    lockPrivateDirectory(lease);
    const binding = digest({ reference, applyDigest });
    const retryable = (error: unknown) => error instanceof Error && ["desktop-worktree-retirement-observed-reader",
      "desktop-worktree-retirement-evidence-in-use", "desktop-worktree-retirement-target-changed"].includes(error.message);
    const save = (intent: RetirementIntent, phase: "staging" | "removing" | "retry") => durableJson(journal, { binding, intent, phase });
    const recover = (intent: RetirementIntent) => {
      try { return reconcileDesktopWorktreeRemoval(intent, input.target.root).state; }
      catch { return "unresolved" as const; }
    };
    if (lstatSync(journal, { throwIfNoEntry: false })) {
      const previous = JSON.parse(narrativeFile(privateRoot, "intent.json", 16_384)) as { binding?: string; phase?: string; intent?: RetirementIntent };
      const intent = previous.intent;
      if (previous.binding !== binding || !intent || intent.operation !== input.operation ||
          intent.source?.root !== join(input.allocation, "checkout") || intent.source.ref !== `refs/heads/ply/${input.operation}` ||
          intent.integratedRef !== input.target.ref || intent.evidenceState !== input.evidenceRoot || intent.evidenceEnrollment?.registry !== input.registry)
        throw new Error("desktop-integration-retirement-journal-unconfirmed");
      if (previous.phase !== "retry") {
        const recovered = recover(intent);
        if (recovered === "restored" && previous.phase === "staging") { save(intent, "retry"); return "retry" as const; }
        return recovered === "removed" ? "removed" as const : "held" as const;
      }
    }
    let intent: RetirementIntent;
    try { intent = await prepareDesktopIntegrationRetirement(reference, applyDigest); }
    catch (error) { return retryable(error) ? "retry" as const : "held" as const; }
    // The decision covers this checkout only. Save it before relocating any filesystem object.
    save(intent, "staging");
    const parent = openSync(input.allocation, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try { fsyncSync(parent); } finally { closeSync(parent); }
    let removing = false;
    try {
      stageDesktopWorktreeRetirement(intent);
      removeDesktopWorktreeRetirement(intent, input.target.root, () => { save(intent, "removing"); removing = true; });
      return "removed" as const;
    } catch (error) {
      const recovered = recover(intent);
      if (recovered === "restored" && !removing && retryable(error)) { save(intent, "retry"); return "retry" as const; }
      return recovered === "removed" ? "removed" as const : "held" as const;
    }
  } finally { closeSync(lease); }
}

function recoverMutation(input: CandidateDispatch, reference: DesktopIntegrationReference, directory: string, expected: Candidate) {
  const { target, source, operation } = input, { commit, tree } = expected;
  try {
    const intent = JSON.parse(narrativeFile(directory, "mutation.json", 16_384)) as ApplyIntent;
    if (intent.operation !== operation || intent.candidateRequest !== reference.requestDigest || intent.commit !== commit || intent.tree !== tree)
      return "unknown";
    assertCandidateCheckout(input.registry, input.projectId, target.root, { checkoutIdentity: intent.targetIdentity, worktreeId: intent.targetWorktreeId });
  } catch { return "unknown"; }
  try { verifyDesktopIntegrationApplied({ operation, source, target, commit, tree }); return "applied"; }
  catch { /* Inspect the original checkout before declaring that no change landed. */ }
  try {
    cleanIntegrationTip(target, "target");
    if (hasIntegrationReflogEntry({ target, operation })) return "unknown";
    assertNoLocalCollision({ target, commit });
    return "refused";
  }
  catch { return "unknown"; }
}

async function applyCandidate(reference: DesktopIntegrationReference) {
  const { input, directory } = candidateInput(reference);
  const verified = observedCandidate(input, directory, reference.requestDigest);
  if (verified.state !== "verified") throw new Error("desktop-integration-candidate-unverified");
  const { generation, registry, projectId, target, source, policy, disposition, operation, tree } = input;
  const comparison = previewDesktopIntegration(generation, registry, projectId, target, source, policy.digest);
  if (comparison.disposition !== disposition || comparison.tree !== tree) throw new Error("desktop-integration-plan-changed");
  const checkout = enrollDesktopProject(projectId, join(input.allocation, "checkout"), registry);
  const destination = enrollDesktopProject(projectId, target.root, registry), commit = verified.candidate.commit;
  if (destination.commonFilesystemIdentity !== checkout.commonFilesystemIdentity)
    throw new Error("desktop-integration-repository-mismatch");
  return applyDesktopIntegration({ operation, target, source, commit, tree }, () => {
    assertCandidateCheckout(registry, projectId, target.root, { checkoutIdentity: destination.filesystemIdentity, worktreeId: destination.worktreeId });
    const intent: ApplyIntent = { operation, candidateRequest: reference.requestDigest, commit, tree,
      targetIdentity: destination.filesystemIdentity, targetWorktreeId: destination.worktreeId };
    durableJson(join(input.allocation, "apply", "mutation.json"), intent);
  });
}

async function runIntegration(mode: IntegrationDisposition) {
  try {
    const input = JSON.parse(readFileSync(0, "utf8"));
    console.log(JSON.stringify(mode === "--candidate" ? await buildCandidate(input) : await applyCandidate(input)));
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string };
    process.stderr.write((failure.stdout ?? "") + (failure.stderr ?? "") + (failure.message ?? "Unknown candidate failure") + "\n");
    process.exitCode = 1;
  }
}

const mode = process.argv[2];
if ((mode === "--candidate" || mode === "--apply") && process.argv[1] && realpathSync(process.argv[1]) === entry) void runIntegration(mode);
