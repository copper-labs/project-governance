# Put a change through verification

Use the pinned runtime from the enrolled checkout. The contributor runs the selected checks through the configured provider. The central service selects the exact committed change and checks, accepts original evidence and makes its receipt available to other contributors.

```sh
pg=.governance/runtime/bin/project-governance
"$pg" doctor --capability verify
"$pg" verify
"$pg" verify status --candidate example-42
```

Codex uses its current chat session. In Claude Code and terminal shells without a bound session variable, export
`HARNESS_SESSION` with the same session identifier used to create or resume the task. For a new terminal
session use `export HARNESS_SESSION="$(uuidgen)"` before running `"$pg" harness resume --task TASK_ID`.
Keep it for the lifetime of that task. A task scoped to specific files can verify a protected candidate
when its changed paths fit that scope. The service owns contributor authentication and project grants.

Run the doctor during onboarding. For ordinary work use verify directly. It reuses accepted checks, claims missing ones, captures each report once, submits it, and confirms the service readback. Use the candidate ID from the response for inspection. Keep local edits outside the selected commit. Configure hosted CI only under the project's own release policy.

A change to src/parser.rs might select parser-unit. In an enrolled project the expected readback is a qualified environment, current candidate example-42, accepted parser-unit row and a receipt with the original producer and report digest. Verify exits zero only on confirmed qualified acceptance. Status can succeed while work is pending. A rehearsal never qualifies a release.

The service owner provisions the trusted client, endpoint, project grant and contributor sign-in. Keep publisher credentials on the trusted uploader account. Never run a repository script with publisher privileges. Missing registration requires enrollment. An invalid pin requires repair by the service owner. If sign-in expires, renew the contributor session through normal onboarding. If the current selection is missing or ambiguous, inspect an explicit candidate and ask the plan owner to confirm which is current.

If upload loses its reply, inspect status first. A conflict or rejected report requires the verifier's diagnosis. Only the original producer may resubmit identical saved bytes once the service confirms the receipt is absent and the selection still current. Leave acceptance unknown during an outage. Release approval and GitHub reporting are separate steps.

## Developer setup on macOS

When the installed Governance release recognizes a per-user provider for your service, install it once through your service owner's CLI distribution and sign in as your usual contributor. Run doctor in each governed checkout, then use the commands above. Doctor checks the local binding offline. Status reads the service. If doctor reports an unrecognized provider, use the service owner's matching release.

## Managed checkout provisioning on macOS

Alongside the protected verification client, install a root-owned registration at
`/Library/ProjectGovernance/registrations/<key>/verification.json`. The key is lowercase
SHA-256 of the canonical checkout path encoded as UTF-8 with no trailing newline. The
registration contains version 1, project, environment (qualified or rehearsal), workspace,
workspaceDevice and workspaceInode (decimal strings), registry (canonical installed Governance
registry path) and sha256 (the executable digest prefixed with `sha256:`). Install the executable
as `connector` in that directory. Protect ancestors and both files against contributor writes.
Use simple POSIX ownership without extra access grants or path aliases. Refresh the registration on checkout
replacement or runtime registry relocation. Keep service configuration and sign-in outside the checkout.

The client reads the v1 request on stdin, writes one bounded JSON observation to stdout and exits
zero for a well-formed response, including rejection. It owns authentication, isolated build identity,
current selection, claim, submit and independent readback. It receives no credentials from the agent's
environment. The connector receives only PATH=/usr/bin:/bin. Write diagnostics privately. Reason and next are nullable, single-line strings of up to 1024 characters. The release-evaluation command compares Governance runtime releases. Any credentialed broker must independently authenticate its caller and approved target.
