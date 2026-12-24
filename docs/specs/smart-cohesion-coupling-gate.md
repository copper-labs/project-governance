---
id: spec.smart-cohesion-coupling-gate
title: Smart Cohesion and Coupling Gate
type: spec
status: current
owner: project-governance
created: 2026-12-24
updated: 2026-12-24
summary: Replace rigid 500-line blocks with a two-tier 500-line cohesion/coupling trigger and 1,000-line baselined safety cap, package-aware sibling coupling, advisory anti-fragmentation signals, and structurally bound independent attestations.
---

# Smart Cohesion and Coupling Gate

## Problem and Intended Behavior

Hard line-count cliffs at 500 lines cause mechanical fragmentation of cohesive modules and force
large manual exception ledgers, while advisory-only warnings allow genuine god classes and tight
coupling to accumulate. The built-in `maintainability` pack enforces real complexity, coupling,
and cognitive-load signals across handwritten source files while preserving declarative data
exemptions.

## Public API Impact

None.

## Enforcement Model

1. **Function-level complexity gates remain blocking:** Touched or new functions continue to enforce
   `function_lines_blocking` (`100`), `cyclomatic_complexity_blocking` (`15`),
   `cognitive_complexity_blocking` (`25`), and `nesting_depth_blocking` (`5`) across TypeScript,
   JavaScript, Python, Kotlin, Java, Swift, Dart, and Rust (using bundled compilers and
   SHA-256-verified WASM grammars, with flat `else if` chains counted without artificial nesting
   inflation).
2. **Two-tier architectural size model (`500` cohesion trigger / `1,000` safety cap):**
   - `file_lines_review_trigger` / `type_lines_review_trigger` (default `500`, max `500`, legacy
     aliases `file_lines_blocking` / `type_lines_blocking` accepted when non-conflicting).
   - `file_lines_hard_cap` / `type_lines_hard_cap` (default `1000`, min `review_trigger`, max
     `1000`).
   - Between `review_trigger` and `hard_cap`, cohesive modules and types do **not** block on line
     count alone; they emit an advisory `quality.cohesion-review` finding with their measured
     structural profile.
   - Units between `review_trigger` and `hard_cap` **block** (`quality.large-file` or
     `quality.large-type`) when size combines with measurable coupling or responsibility-bloat
     signals (`effective_fan_out`, `same_package_siblings`, `top_level_types`, `functions`, or
     `complex_functions`).
   - Above `hard_cap`, new or growing source units **block** unconditionally. Pre-existing offenders
     above `hard_cap` are baselined from the immutable before-image: staying flat or shrinking
     (within `existing_hard_cap_growth_allowance_lines`, default `0`) emits advisory
     `quality.hard-cap-baselined`; material growth blocks.
3. **Package-aware sibling coupling (Kotlin/Java/Swift blind spot):**
   - Languages with implicit same-package or same-module visibility (Kotlin, Java, Swift) require
     zero `import` statements between siblings. The checker inspects bounded same-directory
     siblings from the immutable `ValidationSubject` (capped at 64 source files / 2 MiB), matches
     same-package siblings by declared `package`, and measures bidirectional symbol references
     against non-private sibling declarations alongside cross-module import fan-out.
   - Explicit-import languages (TypeScript, JavaScript, Python, Dart, Rust) combine cross-module
     imports with same-directory relative sibling imports.
4. **Advisory anti-fragmentation review signals:**
   - Emits strictly non-blocking advisory prompts for new/renamed vague wrapper stems
     (`quality.anti-fragmentation-wrapper-stem`) and coupled multi-file sibling split bursts in a
     single change (`quality.anti-fragmentation-split-burst`).
   - Optional `naming.vague_role_enforcement: advisory | blocking` (default `blocking`) lets
     adopting repositories align the separate `naming` pack without replacing built-in packs.
5. **Structurally bound independent attestations (verified against trusted evidence):**
   - Authoring agents and authors cannot self-approve `quality.large-file` or `quality.large-type`
     exceptions (either `cohesion-accepted` or `temporary-waiver`), and candidate policy edits
     cannot disable mandatory independent attestation or enable legacy unattested fallbacks.
   - The `1,000`-line hard safety cap is unconditionally non-waivable; only pre-existing
     before-image baselines staying flat or shrinking pass as advisory.
   - New or modified `cohesion-accepted` or `temporary-waiver` size entries (with `temporary-waiver`
     capped at `<= 90` days) require an `attestation` naming an independent `external-provider`
     (cryptographically verified against a succeeded managed provider job receipt in the workspace's
     provider-job store whose model matches `reviewer_id` and whose output explicitly binds the exact
     `finding`, `path`, `symbol`, `rule_version`, and `structural_profile`) or `human-pr-reviewer`
     (verified against a trusted external PR review store outside the repository checkout, using a
     canonical PR review URL/reference), strict printable-ASCII identities distinct from `author_id`
     and trusted Git author/committer identities, a substantive multi-word `cognitive_load_answer`,
     active `rule_version`, and an exact live-verified `structural_profile`.
   - Minor bug fixes, comment edits, and file renames within bounded structural drift headroom pass
     without re-approval; material growth, crossing into `> 1,000` lines, or bumping
     `cohesion.rule_version` automatically reopens independent review.
6. **Declarative data exemptions & generation boundary:**
   - Non-code declarative data extensions (`.yaml`, `.yml`, `.json`, `.jsonl`, `.toml`, `.xml`,
     `.csv`, `.properties`) and paths matching `maintainability.declarative_data_paths` (using shared
     pack-glob semantics) are exempt from code-size blocking.
   - The compiled TypeScript engine owns Smart Cohesion and Coupling Gate enforcement (including
     impacted selection for `**/*.rs`, `config/policies/code-quality.yaml`, and
     `config/policies/code-quality-dispositions.yaml`). Retained Python source hooks remain on their
     legacy threshold owner until deliberate hook cutover.
