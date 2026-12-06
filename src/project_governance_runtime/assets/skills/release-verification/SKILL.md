# Put a change through verification

Use the installed launcher from your checkout.

```sh
pg=.governance/runtime/bin/project-governance
"$pg" verify
"$pg" verify status
```

Install your service owner’s CLI provider once and sign in as a contributor. In an ordinary developer checkout, verify runs the selected check for the current commit, displays progress in the terminal, submits the result and reads the service receipt. A change can be verified before you push it. Run `doctor --capability verify` for a local installation diagnostic.

A developer observation has `kind: "developer"`. For a passed or failed check it names the project, commit, check, producer and report digest. Passing means the signed-in contributor reported success. Use `verify status --candidate COMMIT` to inspect the original after an interruption. A missing receipt means the service has no matching result. An unknown result calls for another status read before repeating work.

A direct contributor uses their normal terminal. Codex and other named harness sessions also require their current task to cover the checkout for a checkout-wide check. In Claude Code, use the same `HARNESS_SESSION` that created or resumed the task.

## Protected release verification

A checkout with an existing managed registration uses its protected connector. It checks the selected release candidate, captures the protected evidence and reads back the service decision. Use `verify status --candidate ID` for the protected service ID. Release scripts that rely on the exit code must use `verify --protected`. This requires managed enrollment and exits zero only for current qualified protected acceptance. Developer receipts are stored separately and cannot approve a release or satisfy a required GitHub check.

For a missing registration or an unrecognized provider, use the service owner's matching installation. For expired sign-in, renew your usual contributor session. After a lost reply, inspect the original before retrying. Release approval and GitHub reporting belong to their own policies.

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
