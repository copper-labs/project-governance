import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import assert from 'node:assert/strict';

const executable = process.argv[2];
const role = 'ply-graph-probe-' + randomUUID();
const launched = [];
async function begin(mode, ...fields) {
  const child = spawn(executable, [role, mode, ...fields], { stdio: ['pipe', 'pipe', 'inherit'] });
  const stream = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const replies = stream[Symbol.asyncIterator]();
  const exited = once(child, 'exit');
  launched.push({ child, exited });
  const receive = async () => {
    const next = await replies.next();
    assert.equal(next.done, false, 'native graph reply missing');
    return JSON.parse(next.value);
  };
  return { child, exited, hello: await receive(), async ask(command) {
    child.stdin.write(command + '\n');
    return receive();
  } };
}

let registration;
try {
  const first = await begin('create');
  assert.equal(first.hello.state, 'ready', JSON.stringify(first.hello));
  registration = first.hello.registration;
  const commit = await first.ask('project');
  assert.equal(commit.state, 'committed');
  const competitor = await begin('open');
  assert.deepEqual(competitor.hello, { state: 'refused', code: 'busy' });
  await competitor.exited;
  first.child.kill('SIGKILL');
  await first.exited;
  const replacement = await begin('open');
  assert.equal(replacement.hello.state, 'ready', JSON.stringify(replacement.hello));
  assert.deepEqual(await replacement.ask('lookup'), { state: 'read', position: '1', edge: 'check@1=>candidate@1' });
  assert.deepEqual(await replacement.ask('project'), commit);
  assert.deepEqual(await replacement.ask('close'), { state: 'closed' });
  await replacement.exited;
  console.log('Native owner rejected a second writer, reopened after SIGKILL, read the edge and the matching position, and replayed one commit identity.');
} finally {
  for (const { child, exited } of launched) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
  }
  if (registration) {
    const retirement = await begin('retire', registration);
    assert.equal(retirement.hello.state, 'retired', JSON.stringify(retirement.hello));
    await retirement.exited;
    rmSync(join(homedir(), 'Library', 'Application Support', role), { recursive: true, force: true });
  }
}
