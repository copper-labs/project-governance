import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

// Compile the captured native observer, never a later checkout replacement. Do not execute it here.
const target = 'components/engine/native/process-observer.c';
let directory;
try {
  if (process.platform !== 'darwin') throw new Error('Native observer compilation requires the qualified macOS compiler');
  const packet = JSON.parse(readFileSync(process.env.PROJECT_GOVERNANCE_CHANGE_PACKET, 'utf8'));
  if (packet.subject_digest !== process.env.PROJECT_GOVERNANCE_SUBJECT_DIGEST) throw new Error('Captured subject differs');
  const record = packet.records.find(row => row.path === target);
  if (!record?.after_path || record.after_file_type !== 'regular') throw new Error('Captured native source is unavailable');
  const bytes = readFileSync(record.after_path);
  if (createHash('sha256').update(bytes).digest('hex') !== record.after_sha256) throw new Error('Captured native source differs');
  directory = mkdtempSync(join(tmpdir(), 'native-observer-check-'));
  const source = join(directory, 'process-observer.c'); writeFileSync(source, bytes);
  execFileSync('/usr/bin/xcrun', ['clang', '-Wall', '-Wextra', '-Werror', source, '-o', join(directory, 'process-observer')], {
    timeout: 30000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
  console.log(JSON.stringify({ status: 'passed', findings: [], evidence: { subject_digest: packet.subject_digest, evaluated_paths: [target] } }));
} catch {
  console.log(JSON.stringify({ status: 'failed', findings: [{ rule_id: 'native.observer-compile', severity: 'blocking',
    path: target, message: 'Captured native process observer did not compile with warnings treated as errors.' }] }));
  process.exitCode = 1;
} finally { if (directory) rmSync(directory, { recursive: true, force: true }); }
