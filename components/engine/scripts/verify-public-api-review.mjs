/** Installed-archive end-to-end verification of the Public API Review CLI and built-in checker. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function write(root, rel, content) {
  const full = join(root, rel);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content);
}

const EXTRACTOR = `
import { readFileSync } from 'node:fs';
const src = readFileSync('src/index.ts', 'utf8');
const symbols = [];
for (const m of src.matchAll(/^export\\s+function\\s+([A-Za-z0-9_]+)\\(([^)]*)\\):\\s*([^\\n{]+)/gmu)) {
  symbols.push({
    id: 'ts:pkg:' + m[1],
    surface: 'pkg',
    platform: 'typescript',
    kind: 'function',
    signature: m[1] + '(' + m[2].trim() + '): ' + m[3].trim(),
    deprecated: false,
  });
}
process.stdout.write(JSON.stringify({ schemaVersion: 1, symbols }, null, 2));
`;

const POLICY = [
  'version: 1',
  'manifest: config/api/public-api.json',
  'source_globs:',
  '  - src/**',
  'spec_roots:',
  '  - docs/specs',
  'extractor_paths:',
  '  - tools/extract.mjs',
  'extractor:',
  '  - node',
  '  - tools/extract.mjs',
  'timeout_seconds: 30',
  '',
].join('\n');

export async function verifyPublicApiReview(pkg) {
  const cli = join(pkg, 'dist/engine/src/cli.js');
  const root = mkdtempSync(join(tmpdir(), 'governance-public-api-review-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const runCli = (args, expectFail = false) => {
    try {
      return { code: 0, stdout: execFileSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
    } catch (error) {
      if (!expectFail) throw error;
      return { code: error.status ?? 1, stdout: String(error.stdout ?? '') };
    }
  };
  const extract = () => execFileSync(process.execPath, ['tools/extract.mjs'], { cwd: root, encoding: 'utf8' });

  try {
    git('init', '-q');
    git('config', 'user.name', 'Installed Verify');
    git('config', 'user.email', 'verify@example.invalid');

    write(root, 'tools/extract.mjs', EXTRACTOR);
    write(root, 'config/policies/public-api-review.yaml', POLICY);
    write(root, 'src/index.ts', "export function hello(): string { return 'hi'; }\n");
    write(root, 'config/api/public-api.json', extract());
    git('add', '.');
    git('commit', '-qm', 'baseline');
    const base = git('rev-parse', 'HEAD');

    // Pure internal bug fix passes silently on pre-push.
    write(root, 'src/index.ts', "export function hello(): string { return 'hello'; }\n");
    git('add', 'src/index.ts');
    git('commit', '-qm', 'bugfix');
    const bugfix = git('rev-parse', 'HEAD');
    const fixRun = runCli(['check', '--summary', '--stage', 'pre-push', '--mode', 'impacted', '--pack', 'public-api-review', '--base-ref', base, '--candidate-ref', bugfix]);
    assert.equal(fixRun.code, 0);
    assert.ok(fixRun.stdout.includes('"status":"passed"'));

    // Unspecced public API change halts cleanly on pre-push.
    write(root, 'src/index.ts', "export function hello(): string { return 'hello'; }\nexport function goodbye(who: string): string { return who; }\n");
    write(root, 'config/api/public-api.json', extract());
    git('add', '.');
    git('commit', '-qm', 'unspecced api add');
    const unspecced = git('rev-parse', 'HEAD');
    const blockedRun = runCli(['check', '--summary', '--stage', 'pre-push', '--mode', 'impacted', '--pack', 'public-api-review', '--base-ref', bugfix, '--candidate-ref', unspecced], true);
    assert.notEqual(blockedRun.code, 0);
    assert.ok(blockedRun.stdout.includes('public-api.uncovered-change'));
    assert.ok(blockedRun.stdout.includes('ts:pkg:goodbye'));

    // Generate normalized spec block via installed CLI and render chat Markdown table.
    const specBlock = runCli(['api-review', 'diff', '--base-ref', bugfix, '--format', 'spec']);
    assert.equal(specBlock.code, 0);
    const specText = [
      '---',
      'id: spec.goodbye',
      'title: Goodbye API',
      'type: spec',
      'status: approved',
      'owner: fixture',
      'created: 2026-12-16',
      'updated: 2026-12-16',
      'summary: Adds goodbye helper.',
      '---',
      '',
      '# Goodbye API',
      '',
      '## Public API Impact',
      '',
      'Adds a caller-visible goodbye helper.',
      '',
      '```ts',
      'goodbye("world");',
      '```',
      '',
      '```governance-api-changes',
      specBlock.stdout.trim(),
      '```',
      '',
    ].join('\n');
    write(root, 'docs/specs/goodbye.md', specText);
    const chatTable = runCli(['api-review', 'spec', '--spec', 'docs/specs/goodbye.md', '--format', 'markdown']);
    assert.equal(chatTable.code, 0);
    assert.ok(chatTable.stdout.includes('### Added'));
    assert.ok(chatTable.stdout.includes('ts:pkg:goodbye'));

    git('add', 'docs/specs/goodbye.md');
    git('commit', '-qm', 'approve goodbye spec');
    const approved = git('rev-parse', 'HEAD');
    const passRun = runCli(['check', '--summary', '--stage', 'pre-push', '--mode', 'impacted', '--pack', 'public-api-review', '--base-ref', bugfix, '--candidate-ref', approved]);
    assert.equal(passRun.code, 0);
    assert.ok(passRun.stdout.includes('"status":"passed"'));

    return {
      status: 'passed',
      bugfixSilent: true,
      unspeccedHalted: true,
      specGeneratedAndApproved: true,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
