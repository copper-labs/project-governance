import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const source = new URL('../../../src/project_governance_runtime/', import.meta.url);
const destination = new URL('../../../dist/engine/assets/', import.meta.url);
// Generated packaging only: the authored assets retain one canonical source owner.
rmSync(destination, { recursive: true, force: true });
mkdirSync(destination, { recursive: true });
cpSync(new URL('./bootstrap-runtime.mjs', import.meta.url), new URL('bootstrap-runtime.mjs', destination));
// Operator entry points ship with the runtime whose host API enforces their grants.
mkdirSync(new URL('host/', destination));
for (const name of ['workflow-host-binding.mjs', 'workflow-cycle-authorization.mjs', 'api-signoff.mjs', 'api-review-page.mjs', 'api-review-window.swift'])
  cpSync(new URL(name, import.meta.url), new URL('host/' + name, destination));
for (const directory of ['defaults', 'packs']) cpSync(new URL(directory, source), new URL(directory, destination), { recursive: true, dereference: false });
cpSync(new URL('assets/skills/', source), new URL('skills/', destination), { recursive: true, dereference: false });
// Runtime-specific execution guidance must match the owner shipped in this package.
cpSync(new URL('../assets/test-execution.md', import.meta.url), new URL('skills/test-execution/SKILL.md', destination));
cpSync(new URL('../assets/install.md', import.meta.url), new URL('skills/install/SKILL.md', destination));
for (const name of ['harness-delegation', 'harness-agent-operation', 'test-batch-contract', 'startup-runtime-updates']) {
  cpSync(new URL(`../assets/${name}.md`, import.meta.url), new URL(`skills/resources/${name}.md`, destination));
}
const providerSkill = readFileSync(new URL('../assets/provider-skill.md', import.meta.url), 'utf8');
for (const provider of ['claude', 'codex', 'gemini']) {
  writeFileSync(new URL(`skills/harness-${provider}-agent/SKILL.md`, destination), providerSkill.replaceAll('{{provider}}', provider));
}

for (const name of ["compiled-provider-commands", "compiled-startup-updates"]) {
  cpSync(new URL(`../assets/${name}.md`, import.meta.url), new URL(`skills/resources/${name}.md`, destination));
}

// Preserve the upstream notices of grammar binaries bundled as pinned dependencies.
cpSync(new URL('../assets/source-grammar-notices.txt', import.meta.url), new URL('source-grammar-notices.txt', destination));

// A small read-only native observer is needed only where macOS refuses setuid ps in a sandbox.
// It contains no executor or policy logic and ships within the verified runtime payload.
if (process.platform === 'darwin') {
  mkdirSync(new URL('native/', destination));
  execFileSync('/usr/bin/xcrun', ['clang', '-O2', '-Wall', '-Wextra', '-Werror',
    fileURLToPath(new URL('../native/process-observer.c', import.meta.url)),
    '-o', fileURLToPath(new URL('native/process-observer', destination))], { stdio: 'inherit' });
}
