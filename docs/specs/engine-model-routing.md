---
id: spec.engine-model-routing
title: Model selection and escalation
type: spec
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-22
summary: Defines operator pins, routing by work stage, feature review and bounded escalation at assignment boundaries.
---

# Model selection and escalation

The harness chooses a worker for one bounded assignment. Governance supplies the current plan, permitted actions and evidence. The IDE supplies operator intent and shows the decision. The [PRD](../prds/worker-routing-and-repair.md) owns the operator outcomes. The [control-loop design](engine-harness-control-loop.md) owns dispatch, interruption and recovery.

## System view

```mermaid
flowchart LR
    IDE[IDE composer] -->|Auto or pin| H[Harness]
    G[Governance and plan] -->|Stage, criteria and limits| H
    H -->|Scoped assignment| A[Worker adapter]
    A -->|Candidate or document| V[Runner or independent reviewer]
    V -->|Candidate-bound evidence| G
    H -->|Route, reason and status| IDE
```

## Component view

```mermaid
flowchart TD
    I[Task intake] -->|Work kind and readiness| R[Route selector]
    P[Operator selection and project policy] --> R
    C[Configured routes and capabilities] --> R
    R -->|Eligible route or blocked reason| D[Dispatch decision]
    D --> L[Local worker]
    D --> N[Native subscription host]
    D --> A[Enabled API worker]
    V[Attempt and verification receipts] --> E[Retry or escalation decision]
    E -->|Next assignment and remaining allowance| R
```

## Selection contract

1. At admission, bind the task and plan revision, assignment ID and purpose, work stage, acceptance criteria, permitted data destination, tool and environment needs, independence requirements and remaining task allowance. An ambiguous design choice goes to discovery. Mixed requests become distinct design and execution assignments.
2. Filter operator-configured routes by permission, billing path, capability, availability, model/effort support, context capacity and budget. A route identifies its adapter, model, effort, account or local runtime and tool scope. An exact pin requires a route that can enforce and confirm the requested identity. A native path with opaque model identity may be qualified only as that host path, including its permitted selection behavior. It is ineligible for a named-model pin or a model-specific reviewer or escalation requirement. Native and API credentials stay with their owners.
3. An applicable pin selects its exact eligible route. Otherwise use the ordered project table below. Break equivalent priorities by stable route ID. An unavailable Auto route may fall back only to another eligible, pre-authorized entry. If none qualifies, show the reason. A quota or transport failure gives no evidence about candidate quality.
4. Persist the selection with the dispatch intent. Record task/assignment/attempt IDs, policy and plan revisions, mode and pin scope, selected route, reason, allowed fallback and remaining allowance. Keep requested and observed identities separate. If a host unexpectedly returns unknown or a different identity, retain the attempt as evidence and leave the exact-model obligation open. Record unknown usage explicitly. Observations from Groundkeeper can inform a later policy review.

The project owner maintains the ordered routes for each work class. A qualified entry carries the adapter/model/effort and tool versions, permitted execution environment and a reference to representative passing evidence. Select a stronger route from the project's explicit escalation order for this defect class. A larger model name alone supplies no qualification. When a required route has no current proof, queue for qualification or use a pre-authorized qualified alternative.

Keep dispatch count, elapsed time, API spend, subscription quota and local compute in their own units. Reserve the route slot and bounded resources before dispatch, across all concurrent assignments on the task. If a required reservation fails, queue or block the new assignment and preserve existing reservations. Serialize conflicting writes. Read-only contributors may run concurrently within their route limits. Release a reservation against actual metering when known. For an unknown charge, keep the conservative reservation outstanding until reconciled or its enforceable upper bound is accounted for. Report unknown actual usage separately. An unbounded native route is ineligible for a mandatory cap it cannot enforce.

## Default work assignments

| Assignment | Auto uses | Boundary |
| --- | --- | --- |
| Research, requirements and architecture | Frontier lead, plus requested or plan-declared independent contributors | Reconcile claims against sources. Preserve unresolved choices and the attribution of conflicting advice. |
| Write an agreed specification or plan | Separately selectable frontier writer | Supply accepted decisions and sources. Return new design choices to the lead. |
| Implement an approved, bounded item | Qualified local coding worker | Supply interfaces, affected scope, available tools and observable acceptance criteria. If the plan still needs a decision, return that question to its owner. |
| Quick QA and checks | Local QA worker for judgment, local runner for declared tests | Run the checks at the plan's checkpoint and retain the candidate and receipts. |
| Feature completion or declared major integration boundary | Independent frontier reviewer on the assembled candidate | Compare the full diff with requirements, interfaces and local results. Review material corrections on the revised candidate. If the required review cannot run, keep the stage outstanding. |
| Builds, housekeeping, release coordination | Local tooling, with a local coordinator when useful | Respect required CI, device and deployment targets. Only the existing release authority can publish. |

A review designated independent runs in a separately assigned read-only session that did not author the candidate. Give it the requirements, candidate and original evidence. Exclude the author's private reasoning and proposed verdict. A different model family or provider is required only when specified by the operator or project. This applies to a local QA assignment when designated independent.

### Independent feature review

A batch can require `independent_review: true` alongside a declared `feature-review` check
stage and another verification stage. Governance keeps the stage open until the independent
verdict and the declared checks pass for that candidate. A project explicitly approves the
hosted reviewer separately from its coding worker. Ply previews the model, the candidate tree
and the scope of the data before the operator sends the assignment.
The review entry refuses an operation ID already bound to a local proposal or hosted repair for
the task before it creates review storage or grants authority. An independent review starts a
fresh prompt-only session. It may run the same model when project policy allows it.
Deployment owners provision the qualified prompt-only route in the application's private
`feature-review-routes.json` policy, keyed by project ID. The coding recovery setting does
not grant review access.

```mermaid
flowchart LR
  P[Approved plan] --> B[Review packet]
  G[Staged Git tree and parent] --> B
  C[Qualified check receipts] --> B
  B --> A[Operator approval]
  A --> H[Task controller]
  H --> N[Guarded read-only provider]
  N --> O[Native verdict and cleanup receipt]
  O --> V[Feature stage verification]
  C --> V
  V --> R[Release evidence]
```

The review packet contains the full staged text diff, approved criteria and interface contents,
and original qualified check receipts with the selected check commands and declared coverage.
Governance takes the check descriptions from the retained run and removes host paths from
command text. It refuses packets with out-of-scope paths, detected secrets, unsupported diffs
or evidence that exceeds the provider envelope. It
recaptures the packet immediately before sending and compares it with the operator's approval.
Feature review and stage verification both refuse conflicting check results for the same
candidate, check definition, task revision and execution conditions. A repaired candidate
needs fresh passing evidence. Earlier failures stay in the task history.
The guarded provider starts a fresh prompt-only session with tools disabled and no project
directory access. A coding pin that conflicts with the independent route requires operator
attention. Review uses the existing task allowance. A new coding task whose batch requires
review gets a dispatch slot for its first review in addition to its coding allowance.

A passing response must name every supplied requirement. Findings name paths from the approved
packet. Governance verifies the original native result and cleanup receipt before retaining the
verdict. A finding still applies to the same tree and approved plan even if the reviewer would
later pass those bytes. Corrected bytes require a new review. A pending, missing or inconclusive
verdict leaves the stage open. Retain the bounded findings and evidence identifiers in the local
task record. Keep the original provider materials in the private evidence directory.

**Precedence after eligibility filtering**, highest first:

| Selection | Lifetime |
| --- | --- |
| Operator authorizes **Escalate once** | One named successor assignment. Consume once when its dispatch intent is committed and persist that binding across restart. |
| Next-assignment pin | One named assignment, including its bounded same-worker retry. |
| Task pin | All eligible assignments until released. A narrower authorized choice temporarily overrides it. |
| Auto by stage | Project's ordered route table. |

If a pin conflicts with an independent review, surface the conflict. Escalation opens a successor assignment for the same work item and criterion. Check the pin on the failing assignment before creating the successor, so its expiry cannot silently bypass the operator. Restore the standing mode when the override ends. For the first policy allow one automatic stronger-worker handoff per unresolved item/criterion revision. If the successor exhausts its repair allowance, pause for diagnosis with the evidence. A new operator authorization still respects the overall budget.

## Composer and repair decisions

Expose **Auto by stage** alongside the model choices in the prompt box. Choosing a specific route pins the next assignment by default. **Keep for this task** extends its scope. A change preserves text and attachments. Display the route, scope and reason before sending when known. A requested route change during execution takes effect at a safe boundary. It cannot redirect an in-flight tool operation.

The desktop stores attachments locally by chat before it sends an intake command.
The task ledger binds an optional digest to a starting message or a follow-up at its
original revision. An exact follow-up retry returns the same draft and receipt.
Reusing the command ID with different attachments produces a conflict. Only the operator's
reviewed requirement becomes input to a later coding attempt.

Count distinct submitted candidate manifests for the same plan item and criterion ID/revision. Bind the manifest to the candidate tree or document digest and relevant inputs. The initial submission and a changed repair must both have attributable failures under comparable execution conditions. Diagnostic wording alone cannot reset the count. A dispatch with no changed candidate still consumes its dispatch and time allowance. The original failure plus one meaningful local repair that leaves the same criterion failing triggers oversight **before assigning work on a third candidate**. An unavailable device or replay of a check on unchanged code cannot increase the count. A missing worker capability may trigger earlier escalation. Unknown or changing diagnostics still consume the task's global time and dispatch allowance.

In Auto choose the next qualified route for that defect. With an active pin, offer **Escalate once**, showing the reason, access path and evidence. If declined, keep the assignment pending operator direction within its remaining allowance. Seal the candidate and hand off its identified state, attempts, diagnostic, outstanding questions and remaining allowance. The trusted runner or independent reviewer binds the original receipt to the candidate manifest, check revision, environment, runner identity and coverage. Unresolved contradictory reruns remain inconclusive. The runner verifies the repair on the new candidate. Confirm each relevant criterion and retain contrary evidence. A verified comparison can produce a candidate lesson for operator review. [Repair contract](engine-repair-evidence.md) · [Learning contract](engine-learning-graph.md)

After an unrelated operator edit, Ply can inspect a pinned repair using two retained
failures from the same approved plan. Governance revalidates the exact candidate,
its relevant operator-approved requirements, runner and declared check inputs before
allowing the operator to confirm a fresh packet. The packet contains the current
approved requirements and references the original receipts at their original revision.
A newer verdict on the same candidate takes precedence. A changed relevant requirement,
plan or input requires current failure evidence. Independent stage verification still
requires qualifying evidence for the current candidate.

## Design before plan approval

In the task plan, choose research, architecture input, or specification writing.
Auto uses the role's ordered routes. A pin names one route for that assignment.
The preview shows the provider, route label, model, effort and speed when
reported. The operator confirms the specific
reviewed brief and its hosted destination before a send. The worker receives that
brief. It does not open the worktree or pull the conversation or follow-up inbox.

The application's private `design-routes.json` holds each project's ordered role
routes and shared design allowance in dispatches and seconds. The guarded reader
checks the selected provider's identity and qualification before it can send.
Claude and Codex subscription routes can appear in the same role's list. A native
Codex route carries qualification for its particular role, profile and account.
The isolated Codex worker receives the existing access token through the native
external-authentication protocol. The owner's saved sign-in and refresh token stay
with the account owner. An access token too close to expiry requires a refreshed
sign-in before dispatch. [Codex app-server authentication modes](https://github.com/openai/codex/blob/main/codex-rs/app-server-protocol/src/protocol/common.rs)

One exact approval binds the role, task revision, brief, route and provider packet.
Design receipts use the same original-operation recovery as implementation. A
lost acknowledgement stays unconfirmed until the owner can read its result.
The design allowance and implementation allowance have separate accounting.
Once the design allowance is exhausted or too close to its deadline to start an
assignment, Ply can preview a new window using the current project policy.
The preview binds the task revision, prior allowance, project policy, duration
and dispatch limit. The operator confirms the renewal. A pending assignment,
including one with an unknown outcome or incomplete cleanup, holds the old
window open. Confirmed renewal retains prior receipts and invalidates unused
assignment previews from the old window.

Ply shows recovered design drafts under their original role, model and task
revision. It reads input and output tokens from the provider receipt when
available. An operator can preview and save the exact writing result to a
scoped Markdown path in the managed checkout. The preview binds the destination
file's current identity. Ply warns before replacing an approved plan. The
controller records the save intent before acquiring the writer lease and checks
the current task binding under the write fence. After interruption, recovery
reads the original acquisition and saved bytes. It cannot initiate a write.
Plan inspection and approval remain separate operator actions and bind the
saved plan definition under the existing plan contract.

## Coding recovery settings and local allowance

Ply provides ordered defaults and a project override. The task retains the selected sequence at
its first coding assignment. A verified failure against a distinct applied candidate can open
the next step. Later failures must retain the same criterion, check definition, environment and
unchanged inputs. On a pass the controller stops recovery. Runner loss, a truncated answer or
an identical candidate gives no new defect evidence. A pin on the failing assignment requires
operator approval before the controller changes the profile.

The first Inkling step requests a 24,576-token context and allows up to 6,144
generated tokens and 90 seconds, with thinking off. The thinking retry requests a
26,624-token context and allows up to 8,192 generated tokens and 180 seconds. Both defaults
admit up to 17,920 bytes of formatted input under the conservative preflight estimate,
which also reserves 512 tokens for prompt framing.
These are configurable per-step ceilings for the initial bounded single-file workflow.
Ply uses the same ordinary profile when it opens without a recovery-settings provider.
Saved profiles and tasks that already began coding retain their selected limits.
The output ceiling is headroom. Short answers finish early. Even a small code change can need
a long answer because the local worker returns the full replacement file. The runner reserves
room for the input and proposal before it submits the packet. A packet that
cannot fit with just its required inputs stays outside the model call. Ply asks the operator to
increase context or split the plan item. Omit a lesson that fails validation or would take the
packet over the context limit. Record delivery only when the submitted packet includes the
lesson.
Increasing output alone reduces the room available for input. Size the two limits together
against the complete required input and replacement file. The context reported for a
resident model can differ from the context requested for an individual call.

Reasoning and proposal generation can share the provider's output allowance. Thinking therefore
can leave less room for the replacement file even with a higher ceiling. Preflight confirms
input fit under the estimate. The evaluator needs a complete proposal to judge the repair.
If the model reaches the ceiling before returning a complete proposal, retain an explicit generation-limit outcome
and any reported token counts. Record a timeout separately, including when the inference request
ends before its supervising command reports a deadline. Both outcomes leave the repair step
unchanged and a submitted call still spends from the original task allowance. The current
preview leaves that item awaiting diagnosis. A rerun of the earlier check cannot promote a truncated
retry to hosted repair. Compare independently verified repairs and elapsed time before raising
the defaults. Compare profiles on the same approved inputs and independent checks. Change
one limit at a time to find which one constrained a run. Measure thinking on cases where the
ordinary profile returned a complete proposal that failed verification.
Record a preflight refusal separately from the outcomes of submitted calls.
[Inkling budget trial](../research/2026-11-22-harness-model-trials.md#inkling-thinking-allowance).

The hosted route requires a qualified native subscription and explicit project permission.
A hosted proposal uses a sealed file-and-interface packet and must pass independently
run checks after the operator applies it.
When the saved sequence reaches a hosted step with project permission disabled, Ply keeps
the item open. An explicit retry explains the project restriction. The refusal preserves the
original allowance and creates no hosted dispatch.

## Qualification

Exercise R1–R10 from the PRD. Include a local-only project, an unavailable pinned model, a subscription quota exhausted with a paid API also configured but unauthorized, a writer assigned its own independent review, a failing runner and two real failing candidates. Reopen the IDE during a handoff and show one continuing work item with its original task allowance and at most one bound successor assignment. Test concurrent contributors competing for one slot, a successor that also fails, partial writes followed by an unknown timeout, and a standing pin that conflicts with the reviewer after restart. Compare accepted outcomes, rework, elapsed time, operator intervention and resource use by unit on the same tasks and handoffs. [Research and alternatives](../research/2026-11-21-model-routing.md)

### Local evidence checkpoint

The desktop trace classifies qualified native defects against the same requirement revision, approved check and execution environment. It counts distinct versions of the assigned file while the other recorded candidate inputs agree. A rerun on the same bytes contributes the original candidate. A conflicting pass on those bytes or incomplete comparable history goes to the operator for diagnosis.

The trace records the evidence at the time of the check. The dispatch controller still owns route permission, pins and remaining allowance. A second comparable failure can draw attention before another attempt. Selecting and authorizing a stronger route requires its own admission and installed proof.

### Hosted repair packet

The private application policy names the project, account, model and tool-free route. Its verified capability receipt must cover the same native host and subscription identity. The application reads that policy again before dispatch. The detached runner checks the same approval bytes and account before submitting. Projects without a route continue locally.

After a repeated defect, the engine matches the full current candidate to the original check and links the latest applied local proposal. It freezes only the assigned file, approved interface files, approved acceptance criteria and opaque check evidence references. The native session has an empty private working directory, no tools, a fixed system prompt and no session persistence. The engine exposes the candidate replacement only as a proposal for explicit acceptance. A separate project check qualifies its result.

Auto can queue one successor from the approved project policy. A pin requires an operator confirmation bound to the previewed route and exact task evidence. The controller retains the original dispatch allowance and distinct result identity. A missing, changed or unavailable route leaves the task for operator direction. [Repair evidence](engine-repair-evidence.md)
