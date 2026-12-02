import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Store } from "../../harness/src/store/store.ts";
import { digest } from "../src/core.ts";
import type { DesktopEnrollment } from "../src/desktop-api-v1.ts";
import { openDesktopRecallEvidence, optionalDesktopRecall, recallDecisionKind, recallDeliveryKind,
  recordDesktopRecallDecision, recordDesktopRecallDisproof } from "../src/desktop-learning-recall.ts";
import { desktopScopedTransferCues, setDesktopTransferCue } from "../src/desktop-lessons.ts";
import { verifyRepairPair } from "../src/desktop-repair-record.ts";
import type { LocalRepairPacket } from "../src/local-repair-worker.ts";

test("desktop learning recall saves a shadow decision and rechecks the pilot and owner revision", t => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "recall-pilot-")));
  const database = join(folder, "harness.db");
  const store = new Store(database);
  t.after(() => { store.close(); rmSync(folder, { recursive: true, force: true }); });
  const project = "test-project";
  const enrollment = { projectId: project, database, applicationRegistry: join(folder, "desktop.sqlite"),
    context: { worktree: join(folder, "work") } } as DesktopEnrollment;
  const lesson = randomUUID();
  const parentDigest = digest("lesson-1");
  const stream = `lesson:${digest({ project, id: lesson })}`;
  const session = `desktop:${randomUUID()}`;
  const source = "old-task", oldPlan = digest("old-plan"), proposalOperation = randomUUID();
  const before = digest("broken"), after = digest("fixed");
  const check = (candidate: string) => ({
    verification: { item: "role-change", planDigest: oldPlan }, comparisonDigest: digest("same check environment"),
    proof: { task_revision: "1", declaration_digest: digest("original checker"), subject_digest: digest({ candidate }) },
    candidate: [{ path: "workspace.ts", expected: candidate }],
  });
  const failedCheck = store.appendEvent(source, "check-defect", check(before), digest("prior failure")).eventId;
  const apply = digest({ kind: "desktop-proposal-apply", taskId: source, proposalOperation });
  store.appendEvent(source, "local-proposal-intent", { planDigest: oldPlan, session },
    digest({ kind: "local-proposal-intent", operationId: proposalOperation }));
  store.appendEvent(source, "local-proposal-apply-intent", { candidate: "workspace.ts", before, proposalDigest: after,
    session, revision: 1 }, apply);
  store.appendEvent(source, "local-proposal-applied", { state: "applied", proposal: proposalOperation, candidate: after },
    digest({ kind: "local-proposal-applied", operation: apply }));
  const passingCheck = store.appendEvent(source, "check-qualified", check(after), digest("prior pass")).eventId;
  const proof = verifyRepairPair(store, { taskId: source, revision: 1, session, proposalOperation, failedCheck, passingCheck });
  const repair = store.appendEvent(source, "repair-verified", proof, proof.id);
  store.appendEvent(stream, "lesson-draft", { id: lesson, project, revision: "1", consumer: "local-coding",
    contentDigest: parentDigest, capabilities: ["direct-proposal"], repair: repair.eventId });
  store.appendEvent(stream, "lesson-decision", { lesson, lessonRevision: "1", sequence: 1, state: "active" });
  store.appendEvent(stream, "lesson-acknowledged", { decision: 1, digest: parentDigest });
  const criterion = { path: "docs/specs/workspace.md", id: "reopen" };
  const task = store.createTask("Handle an earlier workspace", [], { worktree: enrollment.context.worktree, session }).taskId;
  const taskScope = { taskId: task, session, revision: 1 };
  const planDigest = digest("approved-plan");
  store.appendEvent(task, "plan-approved", { version: 1, plan: { definition_digest: planDigest } });
  const request = { id: lesson, command: randomUUID(), parentDigest, expected: null, state: "active" as const,
    content: { requires: [`criterion:${criterion.path}#${criterion.id}`], excludes: [],
      diagnostic: "Compare the granted roles in both windows.", disproof: "The roles already differ.",
      summary: "Restored window role change.", cost: 1 as const } };
  const active = setDesktopTransferCue(store, enrollment, request);
  assert.equal(setDesktopTransferCue(store, enrollment, request).revision, active.revision);
  assert.throws(() => setDesktopTransferCue(store, enrollment, { ...request,
    content: { ...request.content, cost: 2 } }), /conflict/u);
  assert.deepEqual(desktopScopedTransferCues(store, { ...enrollment, projectId: "other-project" }, "local-coding"), []);
  for (let index = 0; index < 129; index++) {
    const id = randomUUID();
    store.appendEvent(`lesson:${digest({ project, id })}`, "lesson-transfer-cue", {
      id, project, state: index % 2 ? "paused" : "active", consumer: index % 2 ? "local-coding" : "other",
    });
  }
  assert.equal(desktopScopedTransferCues(store, enrollment, "local-coding")?.length, 1);
  const packet = { path: "file.ts", source: "content", goal: "task", interfaces: "fixture", diagnostic: "check",
    contextLimit: 4096, outputLimit: 512 } as LocalRepairPacket;
  const prepare = (failedCheck?: string, candidate = digest("candidate")) => {
    const scope = { task, revision: 1, operation: randomUUID(), planDigest, consumer: "local-coding" };
    recordDesktopRecallDecision(store, enrollment, { ...scope, item: "implement", stage: "batch",
      candidate: { path: "file.ts", digest: candidate }, criteria: [criterion],
      interfaceDigests: [], verificationItems: ["role-change"], verificationDeclarations: [digest("original checker")],
      ...(failedCheck ? { failedCheck } : {}), exact: false, searchText: "role change" }, packet);
    return scope;
  };
  const shadow = prepare();
  assert.equal((store.latestEvent(task, recallDecisionKind)!.detail as { mode: string }).mode, "shadow");
  assert.equal(optionalDesktopRecall(store, enrollment, shadow), undefined);
  assert.equal(openDesktopRecallEvidence(enrollment, taskScope, shadow.operation), null);
  const provision = () => writeFileSync(join(folder, "learning-recall-pilot.json"), JSON.stringify({
    version: 1, projects: { [project]: { qualification: digest("frozen-evaluation"), expiresAt: Date.now() + 60_000,
      tasks: { [task]: { revision: 1, plan: planDigest } } } },
  }), { mode: 0o600 });
  provision();
  assert.equal(optionalDesktopRecall(store, enrollment, shadow), undefined, "Policy cannot retrofit a historical packet");
  const activePilot = prepare();
  const ready = optionalDesktopRecall(store, enrollment, activePilot)!;
  assert.equal(ready.cue.revision, active.revision);
  assert.equal(openDesktopRecallEvidence(enrollment, taskScope, activePilot.operation), null, "An offer is not a delivery");
  assert.equal(optionalDesktopRecall(store, enrollment, { ...activePilot, consumer: "hosted-coding" }), undefined);
  store.appendEvent(task, recallDeliveryKind, { project, decision: ready.decision, cue: active.id, cueRevision: active.revision,
    factsDigest: ready.factsDigest, diagnosticId: ready.cue.diagnosticId },
    digest({ kind: recallDeliveryKind, operationId: activePilot.operation }));
  assert.equal(openDesktopRecallEvidence(enrollment, taskScope, activePilot.operation)?.pass.check, passingCheck);
  recordDesktopRecallDisproof(enrollment, taskScope, activePilot.operation, randomUUID());
  assert.equal(optionalDesktopRecall(store, enrollment, activePilot), undefined, "Disproof can invalidate a prepared send");
  assert.equal(openDesktopRecallEvidence(enrollment, taskScope, activePilot.operation)?.pass.check, passingCheck);
  assert.equal(optionalDesktopRecall(store, enrollment, prepare()), undefined, "Do not repeat a diagnosed lead");

  setDesktopTransferCue(store, enrollment, { id: lesson, command: randomUUID(), parentDigest,
    expected: active.revision, state: "paused" });
  assert.equal(optionalDesktopRecall(store, enrollment, activePilot), undefined, "Paused wording cannot be sent");
  assert.equal(openDesktopRecallEvidence(enrollment, taskScope, activePilot.operation), null);
  const menuFinding = digest("menu still exposes an unavailable action");
  const sessionFinding = digest("session still grants an unavailable action");
  const withFinding = (finding: string, diagnostic: string) => {
    const id = randomUUID();
    const other = `lesson:${digest({ project, id })}`;
    store.appendEvent(other, "lesson-draft", { id, project, revision: "1", consumer: "local-coding",
      contentDigest: parentDigest, capabilities: ["direct-proposal"], repair: repair.eventId });
    store.appendEvent(other, "lesson-decision", { lesson: id, lessonRevision: "1", sequence: 1, state: "active" });
    store.appendEvent(other, "lesson-acknowledged", { decision: 1, digest: parentDigest });
    return setDesktopTransferCue(store, enrollment, { ...request, id, command: randomUUID(),
      content: { ...request.content, diagnostic, requires: [`check:${finding}`] } });
  };
  const sessionCue = withFinding(sessionFinding, "Compare the session grants.");
  const menuCue = withFinding(menuFinding, "Compare the actions the menu displays.");
  const changedCheck = (finding: string, candidate: string) => {
    const retained = check(candidate);
    return store.appendEvent(task, "check-defect", { ...retained,
      verification: { ...retained.verification, planDigest },
      proof: { ...retained.proof, stage: "batch", findings: [finding] },
      candidate: [{ path: "file.ts", expected: candidate }] }).eventId;
  };
  const nextCandidate = digest("candidate after repairing the session");
  const sessionFailure = changedCheck(sessionFinding, digest("candidate"));
  const menuFailure = changedCheck(menuFinding, nextCandidate);
  assert.equal(optionalDesktopRecall(store, enrollment, prepare(sessionFailure))?.cue.id, sessionCue.id);
  assert.equal(optionalDesktopRecall(store, enrollment, prepare(menuFailure, nextCandidate))?.cue.id, menuCue.id);
  assert.equal(optionalDesktopRecall(store, enrollment, prepare(sessionFailure, nextCandidate)), undefined,
    "The earlier failure cannot authorize a diagnostic for another candidate");
});
