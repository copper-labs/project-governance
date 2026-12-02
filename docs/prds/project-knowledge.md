---
id: prd.project-knowledge
title: Finding and sharing project knowledge
type: prd
status: draft
owner: project-governance
created: 2026-11-21
updated: 2026-11-21
summary: Defines local knowledge lookup now and authorized company discovery later through interchangeable storage.
---

# Finding and sharing project knowledge

An engineer wants to follow a repair back to the requirement it satisfies. A product owner wants to start at a requirement and find what shipped. Both need an answer they can inspect when an agent's chat or a particular developer is unavailable.

## Local capability

| Product requirement | Acceptance case |
| --- | --- |
| K1. Follow actual relationships | Starting from a specified requirement revision, follow declared links to its plan, task, candidate and check results. Where the chain ends, the client shows the gap. |
| K2. Recover knowledge | Offline, restart the environment and recover the same authorized answers. Rebuilding the search index preserves withdrawals and links to the original records. |
| K3. Replace the backend | With the same records, a second qualified adapter returns the same applicable lessons and versioned relationships, including incomplete or restricted answers. Existing tasks retain their IDs. |
| K4. Explain the answer | A reader can tell who asserted a relationship, which revision was consulted and where authorized readers can open the supporting record. |

## Developer privacy

**K5. Classify knowledge when it is created.** Raw developer transcripts default to **local-only** and stay under the originating host’s local retention settings. Other project knowledge defaults to **shareable**. This includes requirements, decisions, tasks, attempts, failures, verification results, lessons and the relationships between them. Phase one stores both classes locally.

Shareable means eligible for the company knowledge store. Once a project enables sync, its policy can publish eligible records automatically to the authorized audience. A developer need not approve each check result. An owner can restrict a particular record to local-only. The company copy includes only eligible fields and links.

For example, the company record can say which restored-session check failed, which candidate later passed it and which diagnostic a future worker should try. A teammate can trace those relationships to an authorized check receipt or a publisher’s bounded statement of the result. Neither route requires access to the developer’s prompts. A meeting deliberately recorded as a shared company source has its own audience and sharing decision.

## Later company capability

A product owner can authorize publication of a meeting decision, a spec or a sanitized lesson to a defined audience. Once the company service acknowledges it, a second authorized team can discover and resolve that revision while the author's laptop is offline. A withdrawn lesson stops being offered on future eligible work. A client that cannot confirm current company access can continue its local work.

Company discovery does not automatically make a lesson suitable for every project. Its applicability still depends on the receiving task and tools. The first deployment targets the Rust implementation of Mnemos on the developer’s machine behind the graph adapter. Local capture and retrieval work offline. A later company deployment serves authorized clients and receives shareable revisions from local instances. MCP (Model Context Protocol) is one option for client access. The hosted interface remains an open choice. [Graph adapter contract](../specs/engine-learning-graph-port.md) · [Graph records and relationships](../specs/engine-learning-graph-model.md)
