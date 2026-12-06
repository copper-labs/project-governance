# Project Governance Runtime

The compiled runtime unifies governance checks, task history, deterministic workflows, device/resource
ownership and optional JEV context assistance in `@organta/project-governance`. It ships as one
compiled npm archive with bundled dependencies and requires Node `>=24.16.0 <25`. No JEV account
is required: off or missing credentials use deterministic context selection.

Version 4 adds deterministic implementation-plan updates, structured specification links, focused
lint setup and enforcement, and release evaluation over original evidence. Context-quality tests and
an explicit long-check-log filtering pilot characterize optional JEV advice. Bookkeeping, required
checks and acceptance authority stay with their existing owners.

## Verify a change

From a governed checkout with a supported service provider, run `.governance/runtime/bin/project-governance verify`.
With a per-user provider, this runs the local check in the foreground and returns the signed-in developer’s receipt. Managed release checkouts use their protected evidence service.
Use `verify --help` for setup, capture, publication and independent readback. Use
`doctor --capability verify` to check local enrollment and `verify status` to inspect the service.
The separate `release-evaluation` command compares Governance runtimes.
For source development and an offline-installable package:

```sh
npm ci --ignore-scripts
npm ci --prefix components/harness --ignore-scripts
npm ci --prefix components/cowork --ignore-scripts
python3 -m pip install -r requirements-dev.txt -r requirements-lint-dev.txt
npm test
npm run typecheck
mkdir -p release-assets
npm run pack:engine -- release-assets
node components/engine/scripts/verify-package.mjs release-assets/*.tgz .
```

The installed entry provides version-matched guidance through `skill-read --path install/SKILL.md`.

In a source checkout, start with `CHARTER.md`, `AGENTS.md` and `docs/index.md` for development and release instructions.
