import test from "node:test";
import assert from "node:assert/strict";
import { providerCommand } from "../src/provider-command.ts";
import { claudeCommand } from "../src/claude-command.ts";
import { CodexStream } from "../src/codex-stream.ts";
import { digest } from "../src/core.ts";

const assignment = { role: "private role", constraints: "", context: "private context", title: "Review checkout cleanup" };
const base = { id: "private-job-id", provider: "codex" as const, prompt: "private assignment", model: "test", effort: "high",
  workspace: process.cwd(), executable: process.execPath, deadlineMs: 1000, assignment };

test("job display metadata is explicit and never copies private assignment data", () => {
  for (const provider of ["codex", "claude", "gemini"] as const) {
    const job = providerCommand({ ...base, provider }, process.cwd());
    assert.equal(job.provider?.displayTitle, assignment.title);
    assert.ok(!job.stdin!.includes(assignment.title));
    const { title: _omit, ...unlabeled } = assignment;
    assert.equal(providerCommand({ ...base, provider, assignment: unlabeled }, process.cwd()).provider?.displayTitle,
      "Delegated work " + digest(base.id).slice(7, 15));
  }
  for (const title of ["", "--resume", "private\ntext", "invisible\u202etext", "hidden\ufe0flabel", "hidden\u034flabel", "large".repeat(40)]) {
    assert.throws(() => providerCommand({ ...base, assignment: { ...assignment, title } }, process.cwd()), /title/i);
  }
});

const options = { model: "test", effort: "high", workspace: "/fixture", prompt: "private", requiredTools: [], displayTitle: assignment.title };
function begin(resume = false) {
  const stream = new CodexStream({ ...options, ...(resume ? {conversationId: "thread"} : {}) }, () => {});
  stream.accept({id: 0, result: {}});
  const turn = stream.accept({id: 1, result: { model: "test", reasoningEffort: "high", cwd: "/fixture", approvalPolicy: "never",
    sandbox: {type: "dangerFullAccess"}, thread: {id: "thread"} }});
  assert.equal(turn[0]?.method, "turn/start");
  return {stream, extras: stream.accept({id: 2, result: {turn: {id: "turn"}}})};
}
test("a new Codex turn can be organized without blocking execution or touching a resumed chat", () => {
  assert.deepEqual(begin(true).extras, []);
  const {stream, extras} = begin();
  const naming = extras.find(m => m.method === "thread/name/set")!;
  const listing = extras.find(m => m.method === "threadSection/list")!;
  assert.deepEqual(naming.params, {threadId: "thread", name: assignment.title});
  assert.deepEqual(stream.accept({id: naming.id, error: {code: -32601}}), []);
  const move = stream.accept({id: listing.id, result: {data: [{id: "section", name: "Delegated work"}], nextCursor: null}});
  assert.equal(move[0]?.method, "thread/section/move");
  assert.deepEqual(move[0]?.params, {threadId: "thread", sectionId: "section"});
  assert.deepEqual(stream.accept({id: move[0]!.id, result: {}}), []);
  assert.throws(() => stream.accept({id: 9999, result: {}}));
  for (const result of [{data: []}, {data: [{id:"a", name:"Delegated work"}, {id:"b", name:"Delegated work"}]},
    {data:[{id:"a",name:"Delegated work"}], nextCursor:"another page"}]) {
    const {stream,extras} = begin();
    assert.deepEqual(stream.accept({id: extras.find(m => m.method === "threadSection/list")!.id, result}), []);
  }
});

test("Claude names new supported sessions, preserves manual renames and accepts unknown and older builds", () => {
  const options = {model:"chosen", effort:"high", additionalRoots:[], displayTitle: assignment.title};
  for (const [executable, expected] of [
    ["/local/claude/versions/2.1.303",true], ["/opt/Caskroom/claude-code/2.1.76/claude",true],
    ["/local/claude/versions/2.1.75",false], ["/opt/bin/custom-claude",false], ["/local/node_modules/@anthropic-ai/claude-code/cli.js",false],
  ] as const) {
    const argv = claudeCommand({...options, executable});
    assert.equal(argv.includes("--name"), expected);
    if (expected) assert.equal(argv[argv.indexOf("--name")+1], assignment.title);
    assert.ok(!claudeCommand({...options, executable, conversationId:"original"}).includes("--name"));
  }
});
