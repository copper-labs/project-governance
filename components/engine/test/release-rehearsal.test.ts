import { test } from "node:test";
import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { Store } from "../../harness/src/store/store.ts";
import { DispatchController } from "../../harness/src/controller/dispatch.ts";
import { digest } from "../src/core.ts";
import { resultPublication } from "../src/integration-candidate.ts";
import { approveReleaseRehearsal, driveReleaseRehearsal, readRetainedReleaseArtifacts, RecordingReleaseDestination } from "../src/release-rehearsal.ts";
import { readReleaseArtifact } from "../src/release-artifact-file.ts";

test("release/rehearsal-recovery", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-rehearsal-"))), database = join(root, "tasks.db");
  const sink = join(root, "destination");
  mkdirSync(sink, { mode: 0o700 });
  let store = new Store(database);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const task = store.createTask("Rehearse the verified local release", []);
  const candidate = { repository: "fixture", targetBranch: "beta", headSha: "a".repeat(40), baseSha: "b".repeat(40),
    candidateSha: "c".repeat(40), proofPlanDigest: digest("approved plan"), policyDigest: digest("sandbox policy") };
  const raw = { candidate, claims: ["unit and device proof"], evidenceDigest: digest("inspected evidence"), producerIdentity: "fixture:independent" };
  const request = resultPublication(raw, candidate, value => digest(value) === digest(raw));
  const otherRequest = (evidence: string) => {
    const observed = { ...raw, evidenceDigest: digest(evidence) };
    return resultPublication(observed, candidate, input => digest(input) === digest(observed));
  };
  const destination = new RecordingReleaseDestination(sink, "recording");
  const grant = { taskId: task.taskId, revision: task.version, operation: randomUUID(), destination: destination.id,
    requestDigest: digest(request), stage: digest("verified stage"), review: digest("independent review") };
  let publishes = 0, reads = 0;
  async function publishLost(input: typeof request): Promise<never> {
    publishes++;
    await destination.publish(input);
    throw new Error("Lost acknowledgement after destination committed");
  }
  const transport = { id: destination.id, publish: publishLost, observePublication: async (key: string) => {
    reads++;
    return destination.observePublication(key);
  } };
  assert.throws(() => approveReleaseRehearsal(store, grant, () => false), /proof-required/);
  await assert.rejects(driveReleaseRehearsal(store, { grant: digest("missing"), request }, transport, () => true), /grant-changed/);
  const approved = approveReleaseRehearsal(store, grant, () => true);
  const input = { grant: approved.id, request };
  await assert.rejects(driveReleaseRehearsal(store, input, { ...transport, id: "local:foreign" }, () => true), /grant-changed/);
  await assert.rejects(driveReleaseRehearsal(store, input, transport, () => false), /proof-changed/);
  await assert.rejects(driveReleaseRehearsal(store, input, transport, () => true, true), /effect-unstarted/);
  const controller = new DispatchController(store);
  controller.initialize(task.taskId, 2, Date.now() + 60000);
  controller.setControl(task.taskId, "pause");
  await assert.rejects(driveReleaseRehearsal(store, input, transport, () => true), /task-not-runnable/);
  assert.deepEqual(store.latestEvents(task.taskId, ["release-rehearsal-intent"], 1), []);
  assert.deepEqual(readdirSync(sink, { recursive: true }).filter(path => String(path).endsWith(".json")), []);
  assert.equal(publishes, 0);

  controller.setControl(task.taskId, "resume");
  const ready = controller.read(task.taskId)!;
  const submitted = { ...ready, dispatch: { id: randomUUID(), taskId: task.taskId, taskVersion: task.version,
    planDigest: candidate.proofPlanDigest, grant: "fixture-writer", assignmentId: "Build.I",
    routeId: "workflow", reason: "auto", authorization: null, packetDigest: digest("writer-request"), resource: "fixture-workspace",
    state: "submitted", leaseGeneration: 1, handle: "fixture-command", receipt: null } };
  store.appendEvent(task.taskId, "dispatch-control", submitted);
  await assert.rejects(driveReleaseRehearsal(store, input, transport, () => true), /work-outstanding/);
  assert.deepEqual(store.latestEvents(task.taskId, ["release-rehearsal-intent"], 1), []);
  assert.equal(publishes, 0);
  store.appendEvent(task.taskId, "dispatch-control", ready);
  const unsent = otherRequest("queued before the task changed");
  const queued = approveReleaseRehearsal(store, { ...grant, operation: randomUUID(), requestDigest: digest(unsent) }, () => true);
  assert.equal((await driveReleaseRehearsal(store, input, transport, () => true)).state, "unknown");
  assert.equal(publishes, 1);
  store.appendEvent(task.taskId, "dispatch-control", submitted);
  controller.setControl(task.taskId, "pause");
  const recorded = readdirSync(sink, { recursive: true, encoding: "utf8" }).filter(path => path.endsWith(".json"));
  assert.equal(recorded.length, 1);
  store.close(); store = new Store(database);
  const revised = store.reviseTask(task.taskId, [], { expectedVersion: task.version, outcome: "Use a changed release candidate" });
  await assert.rejects(driveReleaseRehearsal(store, { grant: queued.id, request: unsent }, transport, () => true), /proof-changed/);
  assert.equal(publishes, 1);
  await assert.rejects(driveReleaseRehearsal(store, { ...input, request: { ...request, claims: ["changed"] } }, transport, () => true), /grant-changed/);

  const effectPath = join(sink, recorded[0]!);
  const receipt = { schema: 1, destination: transport.id, requestDigest: digest(request), artifact: candidate.candidateSha, evidence: request.evidenceDigest };
  writeFileSync(effectPath, JSON.stringify({ ...receipt, unexpected: true }));
  await assert.rejects(driveReleaseRehearsal(store, input, transport, () => false), /Invalid rehearsal destination receipt/);
  writeFileSync(effectPath, JSON.stringify({ ...receipt, artifact: "d".repeat(40) }));
  await assert.rejects(driveReleaseRehearsal(store, input, transport, () => false), /readback-changed/);
  writeFileSync(effectPath, JSON.stringify(receipt));
  const settled = await driveReleaseRehearsal(store, input, transport, () => false, true);
  assert.equal(settled.state, "published");
  assert.equal(settled.readbackIdentity, digest(receipt));
  assert.deepEqual(await driveReleaseRehearsal(store, input, transport, () => false), settled);
  assert.deepEqual(store.readTask(task.taskId), revised);
  assert.equal(publishes, 1);
  assert.equal(reads, 3);
  store.appendEvent(task.taskId, "dispatch-control", { ...new DispatchController(store).read(task.taskId), dispatch: null });
  new DispatchController(store).setControl(task.taskId, "resume");

  const approve = (candidateRequest: typeof request) => approveReleaseRehearsal(store,
    { ...grant, requestDigest: digest(candidateRequest), operation: randomUUID(), revision: task.version + 1 }, () => true);
  const freshApproval = approve(request);
  assert.deepEqual(await driveReleaseRehearsal(store, { grant: freshApproval.id, request }, transport, () => true), settled);
  assert.equal(publishes, 1);

  const rejected = otherRequest("rejected evidence");
  const rejection = { grant: approve(rejected).id, request: rejected };
  const refusal = { requestDigest: digest(rejected), state: "rejected", readbackIdentity: null } as const;
  let sends = 0;
  const unavailable = { ...transport, publish: async () => { sends++; return refusal; } };
  assert.deepEqual(await driveReleaseRehearsal(store, rejection, unavailable, () => true), refusal);
  assert.deepEqual(await driveReleaseRehearsal(store, rejection, unavailable, () => false), refusal);
  assert.equal(sends, 1);

  const delayed = otherRequest("delayed destination");
  const first = { grant: approve(delayed).id, request: delayed }, second = { ...first, grant: approve(delayed).id };
  const queue = { ...transport, publish: async (): Promise<never> => { sends++; throw new Error("Delayed commit"); } };
  assert.equal((await driveReleaseRehearsal(store, first, queue, () => true)).state, "unknown");
  assert.equal((await driveReleaseRehearsal(store, second, queue, () => true)).state, "unknown");
  assert.equal(sends, 2);
  const committed = await destination.publish(delayed);
  assert.deepEqual(await driveReleaseRehearsal(store, second, queue, () => false), committed);
  assert.deepEqual(await driveReleaseRehearsal(store, first, queue, () => false), committed);
});

test("product bytes survive build cleanup and the original publication settles after a lost reply", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-artifact-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  using held = new DisposableStack();
  const store = held.adopt(new Store(join(root, "tasks.db")), value => value.close());
  const task = store.createTask("Deliver exact native build bytes", []);
  const candidate = { repository: "fixture", targetBranch: "beta", headSha: "a".repeat(40), baseSha: "a".repeat(40),
    candidateSha: "b".repeat(40), proofPlanDigest: digest("plan"), policyDigest: digest("policy") };
  const bytes = Buffer.from([0, 1, 2, 255]), first = join(root, "first.bin"), second = join(root, "second.bin");
  writeFileSync(first, bytes);
  writeFileSync(second, Buffer.from([1, 2, 3]));
  const artifacts = [readReleaseArtifact(first, "bundle.bin"), readReleaseArtifact(second, "support.bin")];
  const sink = join(root, "destination");
  mkdirSync(sink, { mode: 0o700 });
  let allowSecond = false, publishes = 0;
  const destination = new RecordingReleaseDestination(sink, "recording",
    file => file.name === "bundle.bin" ? first : allowSecond ? second : undefined);
  const transport = { id: destination.id, observePublication: (key: string) => destination.observePublication(key),
    publish: async (request: ReturnType<typeof resultPublication>) => {
      publishes++;
      const result = await destination.publish(request);
      if (result.state === "rejected") return result;
      throw new Error("Lost reply after commit");
    } };
  const request = (revision: string) => resultPublication({
    candidate, claims: ["Required product bytes"], evidenceDigest: digest(revision), producerIdentity: "fixture", artifacts,
  }, candidate, () => true);
  const requestFor = (evidence: string) => {
    const delivery = request(evidence);
    const approval = approveReleaseRehearsal(store, {
      taskId: task.taskId, revision: task.version, operation: randomUUID(), destination: destination.id,
      requestDigest: digest(delivery), stage: digest("stage"), review: digest("review"),
    }, () => true);
    return { grant: approval.id, request: delivery };
  };
  const interrupted = requestFor("copy stops before marker");
  const refusal = await driveReleaseRehearsal(store, interrupted, transport, () => true);
  assert.deepEqual(refusal, { requestDigest: digest(interrupted.request), state: "rejected", readbackIdentity: null });
  assert.equal(readdirSync(sink, { recursive: true, encoding: "utf8" }).some(file => file.endsWith("bundle.bin") || file.includes(".products-")), false);
  assert.equal(readdirSync(sink, { recursive: true, encoding: "utf8" }).some(file => file.endsWith(".json")), false);
  assert.equal(readRetainedReleaseArtifacts(sink, "recording", interrupted.request), false);
  allowSecond = true;
  assert.deepEqual(await driveReleaseRehearsal(store, interrupted, transport, () => true), refusal);
  assert.equal(publishes, 1);

  const approved = requestFor("complete copy and lost reply");
  assert.equal((await driveReleaseRehearsal(store, approved, transport, () => true)).state, "unknown");
  rmSync(first); rmSync(second);
  const result = await driveReleaseRehearsal(store, approved, transport, () => false);
  assert.equal(result.state, "published");
  assert.equal(publishes, 2);
  const retained = readdirSync(sink, { recursive: true, encoding: "utf8" })
    .find(file => file.includes(digest(approved.request).slice(7)) && file.endsWith("/bundle.bin"));
  assert.ok(retained);
  assert.deepEqual(readFileSync(join(sink, retained)), bytes);
  assert.equal(readdirSync(sink, { recursive: true, encoding: "utf8" }).some(file => file.endsWith(".pending")), false);
  const alias = join(root, "alias-destination");
  symlinkSync(sink, alias);
  assert.equal(readRetainedReleaseArtifacts(alias, "recording", approved.request), true);
  assert.deepEqual(await new RecordingReleaseDestination(alias, "recording").observePublication(result.requestDigest), result);
  const files = join(sink, retained);
  const marker = join(sink, digest(destination.id).slice(7), result.requestDigest.slice(7) + ".json");
  const markerBytes = readFileSync(marker);
  const foreignReceipt = JSON.stringify({ ...JSON.parse(markerBytes.toString()), evidence: digest("unapproved proof") });
  writeFileSync(marker, foreignReceipt);
  await assert.rejects(destination.publish(approved.request), /release-rehearsal-readback-changed/);
  assert.equal(readFileSync(marker, "utf8"), foreignReceipt);
  rmSync(marker);
  assert.equal(readRetainedReleaseArtifacts(sink, "recording", approved.request), false);
  assert.equal((await destination.observePublication(result.requestDigest)).state, "unknown");
  assert.deepEqual(await destination.publish(approved.request), result, "a sealed set needs no second copy to commit");
  assert.deepEqual(readFileSync(marker), markerBytes);
  // A crash between marker link and cleanup keeps the original commit recognizable.
  linkSync(marker, join(sink, digest(destination.id).slice(7), ".orphan-marker.pending"));
  rmSync(files);
  assert.deepEqual(await destination.observePublication(result.requestDigest), result);
  assert.equal(readRetainedReleaseArtifacts(sink, "recording", approved.request), false);
  assert.deepEqual(await destination.publish(approved.request), result, "a recorded effect settles without its original files");
  assert.deepEqual(await driveReleaseRehearsal(store, approved, transport, () => false), result);
});

test("killing retention mid-copy leaves only staging and no publication marker", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-copy-crash-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sink = join(root, "destination"), built = join(root, "original.bin");
  mkdirSync(sink, { mode: 0o700 });
  writeFileSync(built, "synthetic output");
  const candidate = { repository: "fixture", targetBranch: "beta", headSha: "a".repeat(40), baseSha: "a".repeat(40),
    candidateSha: "c".repeat(40), proofPlanDigest: digest("approved plan"), policyDigest: digest("sandbox policy") };
  const request = resultPublication({ candidate, claims: ["Product bytes"], evidenceDigest: digest("approved proof"), producerIdentity: "fixture",
    artifacts: [readReleaseArtifact(built, "first.bin"), readReleaseArtifact(built, "second.bin")] }, candidate, () => true);
  const module = new URL("../src/release-rehearsal.ts", import.meta.url).href;
  const crash = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { RecordingReleaseDestination } from ${JSON.stringify(module)};
    const [sink, built, request] = process.argv.slice(1);
    const destination = new RecordingReleaseDestination(sink, "recording", file => {
      if (file.name === "second.bin") process.kill(process.pid, "SIGKILL");
      return built;
    });
    await destination.publish(JSON.parse(request));
  `, sink, built, JSON.stringify(request)], { timeout: 10000, encoding: "utf8" });
  assert.equal(crash.signal, "SIGKILL", crash.stderr);
  const written = readdirSync(sink, { recursive: true, encoding: "utf8" });
  assert.ok(written.some(path => /\.products-[^/]+\/first\.bin$/u.test(path)));
  assert.ok(!written.some(path => path.endsWith(".json") || path.endsWith("-files")));
  const destination = new RecordingReleaseDestination(sink, "recording", () => built);
  assert.equal((await destination.observePublication(digest(request))).state, "unknown");
  assert.equal(readRetainedReleaseArtifacts(sink, "recording", request), false);
  assert.equal((await destination.publish(request)).state, "published");
  assert.equal(readRetainedReleaseArtifacts(sink, "recording", request), true);
});

test("only one owned regular file can supply native product bytes", t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-artifact-input-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "output.bin"), other = join(root, "alt.bin");
  writeFileSync(file, "example");
  symlinkSync(file, other);
  assert.throws(() => readReleaseArtifact(other, "bundle.bin"), /alias/);
  rmSync(other);
  linkSync(file, other);
  assert.throws(() => readReleaseArtifact(file, "bundle.bin"), /owned file/);
  assert.throws(() => readReleaseArtifact(file, "../outside.bin"), /artifact name/);
});
