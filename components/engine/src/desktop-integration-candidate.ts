/** Prepare and check an integration in its own checkout. The destination stays outside this worker's write operations. */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { commandEnvironment, submitCommand, type CommandRequest } from "./process-owner.ts";
import { observeCoworkCommit, coworkLogTail } from "./cowork-commit-observation.ts";
import { canonical, digest } from "./core.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { createDesktopWorktree, enrollDesktopProject, initializeDesktopRuntime, prepareDesktopProject, previewDesktopIntegration } from "./desktop-api-v1.ts";
import { desktopRuntimeFromReader, withDesktopRuntime } from "./desktop-runtime.ts";
import { RuntimeGenerations } from "./runtime-generations.ts";
import { DESKTOP_GIT_EXECUTABLE, assertDesktopGitConfiguration, assertDesktopGitIdentity, desktopGitEnvironment } from "./desktop-git-configuration.ts";
import { desktopCheckHookEnvironment, desktopCheckTools, requireDesktopCheckPolicy, validateDesktopCheckSandbox } from "./desktop-check-sandbox.ts";
import { cleanIntegrationTip, type DesktopIntegrationTip } from "./desktop-integration.ts";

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
type Candidate = { commit: string; tree: string; checkoutIdentity: string; worktreeId: string };
const entry = fileURLToPath(import.meta.url);
const argv = [realpathSync(process.execPath), entry, "--candidate"];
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

function assertCandidateCheckout(projectId: string, root: string, candidate: Pick<Candidate, "checkoutIdentity" | "worktreeId">) {
  assertDesktopGitConfiguration(root);
  const checkout = enrollDesktopProject(projectId, root);
  if (checkout.filesystemIdentity !== candidate.checkoutIdentity || checkout.worktreeId !== candidate.worktreeId)
    throw new Error("desktop-integration-candidate-replaced");
}

function verifyCandidate(input: CandidateDispatch, candidate: Candidate) {
  if (!commitOID.test(candidate.commit) || candidate.tree !== input.tree) throw new Error("desktop-integration-result-mismatch");
  const root = join(input.allocation, "checkout"), ref = `refs/heads/ply/${input.operation}`;
  assertCandidateCheckout(input.projectId, root, candidate);
  if (input.disposition === "fast-forward") {
    if (candidate.commit !== input.source.commit) throw new Error("desktop-integration-result-mismatch");
    const tip = cleanIntegrationTip({ root, ref, commit: input.target.commit }, "candidate");
    if (tip.text("rev-parse", `${candidate.commit}^{tree}`) !== input.tree) throw new Error("desktop-integration-result-mismatch");
    return;
  }
  const tip = cleanIntegrationTip({ root, ref, commit: candidate.commit }, "candidate");
  if (tip.text("show", "-s", "--format=%T%n%P", candidate.commit) !== `${input.tree}\n${input.target.commit} ${input.source.commit}`)
    throw new Error("desktop-integration-result-mismatch");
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
  assertCandidateCheckout(input.projectId, checkout, identity);
  await assertStaged(input, checkout);
  await candidateGit(checkout, ["merge", "--abort"]);
}

async function buildCandidate(input: CandidateDispatch): Promise<Candidate> {
  assertAllocation(input);
  const { generation, registry, projectId, target, source, allocation, operation, policy, disposition, tree } = input;
  const preview = previewDesktopIntegration(generation, registry, projectId, target, source, policy.digest);
  if (preview.disposition !== disposition || preview.tree !== tree) throw new Error("desktop-integration-plan-changed");
  const checkout = join(allocation, "checkout");
  // A fresh command owns its checkout. Replaying the request observes the command instead of rebuilding it.
  if (lstatSync(checkout, { throwIfNoEntry: false })) throw new Error("desktop-integration-candidate-already-present");
  await createDesktopWorktree(generation, registry, projectId, target.root, checkout, operation, target.commit, policy.digest);
  const prepared = await prepareDesktopProject(generation, registry, projectId, checkout, join(allocation, "hooks"));
  if (prepared.checkPolicyDigest !== policy.digest) throw new Error("desktop-integration-candidate-policy-changed");
  const enrolled = enrollDesktopProject(projectId, checkout);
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
  const candidate = { commit, tree, ...identity };
  verifyCandidate(input, candidate);
  return candidate;
}

function readDispatch(directory: string) {
  if (realpathSync(directory) !== directory || !lstatSync(directory).isDirectory())
    throw new Error("desktop-integration-allocation-invalid");
  const path = join(directory, "request.json");
  if (!lstatSync(path, { throwIfNoEntry: false })) throw new Error("desktop-integration-submission-unresolved");
  const request = JSON.parse(narrativeFile(directory, path)) as CommandRequest;
  if (!request.stdin) throw new Error("desktop-integration-request-mismatch");
  const input = JSON.parse(request.stdin) as CandidateDispatch;
  if (digest(request.operation.argv) !== digest(argv)) throw new Error("desktop-integration-runtime-changed");
  if (request.id !== input.operation || request.operation.cwd !== input.target.root)
    throw new Error("desktop-integration-request-mismatch");
  return { input, requestDigest: digest(request) };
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
  const { commonDirectory } = enrollDesktopProject(projectId, request.target.root);
  if (contains(commonDirectory, request.allocation) || contains(commonDirectory, request.evidenceRoot))
    throw new Error("desktop-integration-allocation-invalid");
  const owner = new RuntimeGenerations(selected.registry);
  try {
    const reader = { kind: "desktop" as const, registry: selected.registry, ...owner.acquire(`desktop-integration:${projectId}`) };
    try {
      const runtime = desktopRuntimeFromReader(request.target.root, reader);
      const submitted = withDesktopRuntime(request.target.root, reader, () => submitCommand(directory, {
        id: request.operation, operation: { argv, cwd: request.target.root,
          env: commandEnvironment({ XDG_STATE_HOME: request.evidenceRoot }), expectedExitCodes: [0], effect: "local" },
        deadlineMs: 660_000, outputLimit: 1024 * 1024, stdin: canonical(input), runtime,
      }));
      return { requestDigest: submitted.requestDigest };
    } finally { owner.release(reader.token, reader.owner); }
  } finally { owner.close(); }
}

/** A candidate qualifies only with its original successful command receipt and current Git readback. */
export async function observeDesktopIntegrationCandidate(projectId: string, allocation: string, requestDigest: string) {
  const directory = join(allocation, "command");
  const previous = readDispatch(directory), { input } = previous;
  if (previous.requestDigest !== requestDigest || input.projectId !== projectId || input.allocation !== allocation)
    throw new Error("desktop-integration-request-mismatch");
  assertAllocation(input);
  const observed = observeCoworkCommit(directory, requestDigest);
  if (!observed.receipt || observed.receipt.cleanup !== "confirmed")
    return { state: observed.state === "pending" ? "pending" as const : "unknown" as const };
  if (observed.receipt.state !== "succeeded")
    return { state: "failed" as const, output: coworkLogTail(join(directory, "stderr.log")), reason: observed.receipt.reason };
  const candidate = JSON.parse(narrativeFile(directory, "stdout.log")) as Candidate;
  verifyCandidate(input, candidate);
  return { state: "verified" as const, commit: candidate.commit, tree: candidate.tree };
}

async function runCandidate() {
  try {
    const input = JSON.parse(readFileSync(0, "utf8")) as CandidateDispatch;
    console.log(JSON.stringify(await buildCandidate(input)));
  } catch (error) {
    const failure = error as Error & { stdout?: string; stderr?: string };
    process.stderr.write((failure.stdout ?? "") + (failure.stderr ?? "") + (failure.message ?? "Unknown candidate failure") + "\n");
    process.exitCode = 1;
  }
}

if (process.argv[2] === "--candidate" && process.argv[1] && realpathSync(process.argv[1]) === entry) void runCandidate();
