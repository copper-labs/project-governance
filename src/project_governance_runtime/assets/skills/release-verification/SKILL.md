# Put a change through verification

The release plugin is a CLI provider. From the checkout root, check which path is available:

```sh
pg=.governance/runtime/bin/project-governance
"$pg" doctor --capability verify
```

If the launcher is missing, follow the repository’s contributor guide to install its pinned Governance version. If the installed CLI lacks this capability, report the version and the missing command to the project owner.

## Verify a developer change

1. If enrollment is missing or the CLI cannot authenticate the provider or bind the checkout, follow the **Release verification** link in the project’s contributor guide. Use the service owner’s version-matched installer and sign in with your own contributor account. Install once per Mac user. If setup already ran, check that the provider supports this repository and runtime version. If the project supplies no link, ask its maintainer for the official installer. Keep sign-in codes in the user’s terminal.
2. Run the doctor command again. A reply with `status: "ready"` and `kind: "developer"` confirms local setup. For an agent running a checkout-wide check, use the current task that covers this checkout. In Claude Code use the same `HARNESS_SESSION` that created or resumed the task.
3. Run `"$pg" verify`. It checks the current **committed** source in the foreground and reads back the service receipt. Report the check, commit, result and receipt ID. A developer can verify a commit before pushing it.

After an interruption, look up the exact commit from the run with `"$pg" verify status --candidate FULL_COMMIT_ID`. Read the returned `state`. A successful status lookup can retrieve a failed check or a missing receipt. For an unknown submission, inspect status before repeating work. If authentication expired, renew the contributor session.

## Verify a protected release

Use the checkout enrolled by the release owner. A ready managed doctor response names its project and environment.

Protected verification requires an active task for this checkout. Codex uses its current chat. In a terminal, keep the same `HARNESS_SESSION` used to create or resume the task. For a fresh shell without a session, run `export HARNESS_SESSION="$(uuidgen)"` once, then `"$pg" harness resume --task TASK_ID` with the authorized task ID.

To check release eligibility, run:

```sh
"$pg" verify --protected
```

Only current, qualified acceptance passes this command. For the service’s protected candidate ID, use `"$pg" verify status --protected --candidate CANDIDATE_ID`. A developer receipt or a rehearsal result cannot satisfy a release gate. Publication and required GitHub checks follow the project’s release policy.

## For service owners provisioning a managed checkout on macOS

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
