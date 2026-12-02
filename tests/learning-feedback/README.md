# Learning feedback replay

Run the dedicated source checks from the repository root. Node 24 is sufficient. The first case tests recall before the first attempt and after a changed finding. The second tests Groundkeeper's recurring review of failures, including tasks with zero deliveries.

```sh
npm run test:loop -- --case learning/recall-replay
npm run test:loop -- --case groundkeeper/recurring-hotspots
node tests/learning-feedback/replay.mjs
```

## What the corpus covers

Twenty synthetic lesson records and 66 labeled snapshots cover nine families. Of those snapshots, 36 have at least one acceptable diagnostic and 30 call for silence. Development has 34 snapshots. The public challenge has 32 from separate families. Both splits and their answers are visible to maintainers. Reserve a separately curated historical holdout for a production decision.

- [Queries](queries.jsonl) contain the report, observations, lookup scope, destination and historical cutoff. Some contain a bound check, an image, a context allowance or diagnostics already tried. [Lessons](lessons.jsonl) supply the earlier symptom, diagnostic, cue, exception and check. [Labels](labels.jsonl) separately identify acceptable leads. Labels allow more than one correct answer. The encoder reads the reports and earlier lesson content. It receives no evaluation labels.
- The editor episode has three successive problems. A lost acknowledgment duplicated one save, then the attempted fix collapsed two distinct saves, then a partial batch lost items. The footer episode uses identical pixels with different observations, followed by an unrelated failure. The four synthetic PNGs include different themes. Other cases cover negation, cross-platform transfer, similarly worded but resolved incidents, two subjects in a ticket, future and withdrawn repairs, a hosted handoff and insufficient context.
- The reference selector uses a flat set of observable cues. Some reports mix facts from different subjects or times. This deliberately simple control can produce wrong advice on those reports. Test a production implementation's binding to the current event against the same labels. Ground truth describes the next useful diagnostic, not an entire patch.
- The regression checks reverse record order, inject 1,000 invisible near-duplicates, deny retired and future records, simulate multiple views of one lesson and reject a malformed external prediction. The chronological [Groundkeeper fixture](hotspot-events.jsonl) includes both late and duplicated delivery of evidence in its replay tests. Thresholds of seven quiet days, three failed attempts, three affected tasks and a 40% affected share are fixture settings.

## Compare search methods

The check-only control starts at a known check identifier. Word search uses token overlap. Vector search computes exact cosine similarity among eligible records. Several views can lead to the same lesson, which receives one rank per channel. Fusion sums reciprocal ranks with equal weights and a constant of 60. The small reference graph projects the verified-by relationship between lessons and checks. The one-step arm starts from the current check. The two-step arm can also reach a sibling through a seed lesson's check. This projection measures a single relationship pattern. The installed graph adapter and worker packet have their own qualification tests.

```sh
node tests/learning-feedback/replay.mjs --hops 1 --details
node tests/learning-feedback/replay.mjs --vectors /tmp/recall/gemma-text.json --hops 2 --details
node tests/learning-feedback/replay.mjs --predictions /tmp/recall/adapter-results.jsonl --details
```

Use `--hops 0`, `1` and `2` to compare the same ranker with different traversal budgets. Score a Neo4j or installed-adapter run by exporting one JSON line per query, for example `{"id":"Q03","shortlist":["R02","R01"],"lead":"R02"}`. An abstention has `"lead":null`. Return at most three distinct visible lesson IDs. A missing prediction, hidden ID even in a runner-only shortlist, repeated ID or lead outside the shortlist fails the run. The budget check uses the fixture packet rendering. Installed testing must separately inspect actual worker-visible bytes, supporting references, read-time permissions and proof of use.

To evaluate a local encoder, point [encode.py](encode.py) at an already downloaded pinned SentenceTransformers snapshot. A Gemma run writes a text-only comparison and two comparisons with the same historical image views. One uses reports alone. The other adds the current screenshot where available. An E5 run writes text vectors. `--revision` records the snapshot chosen by the caller. `--output-dir` should be outside the checkout. The scored vector interchange has a profile name, dimension, one query vector per ID, and a list of document-view vectors per lesson ID. Each file represents a single embedding space.

```sh
python tests/learning-feedback/encode.py --encoder gemma --model-dir /path/to/gemma-snapshot --revision f9972ac22e696a105c482202646979e33e4b5a1e --output-dir /tmp/recall
python tests/learning-feedback/encode.py --encoder e5 --model-dir /path/to/e5-snapshot --revision 614241f622f53c4eeff9890bdc4f31cfecc418b3 --output-dir /tmp/recall
```

## First local run, November 25, 2026

The score is for the **worker-facing lead** in the replay. A wrong lead can occur on a positive or negative case. A positive case can also receive no lead. The columns therefore use different denominators.

| Method | Useful lead / 36 positives | Wrong lead / 66 cases | Correct silence / 30 negatives |
| --- | ---: | ---: | ---: |
| Bound check alone | 21 | 5 | 26 |
| Word search | 25 | 5 | 27 |
| Words and graph | 29 | 4 | 27 |
| E5 text vectors | 31 | 6 | 26 |
| EmbeddingGemma 2 text vectors | 31 | 6 | 26 |
| E5 with words and graph | 29 | 4 | 27 |
| EmbeddingGemma 2 with words and graph | 30 | 4 | 27 |

On the 32-case challenge, the combined Gemma method returned useful leads on 14 of 18 positive cases, with one wrong lead. Words plus graph alone found 15 of 18 with one wrong lead. On all 11 visual cases, the two combined Gemma arms using the same historical index both found 6 of 6 useful leads and issued one wrong lead on the five negatives. Among the nine snapshots carrying screenshots, supplying the pixels changed two shortlist orderings and one lead identity. Both choices for that case were acceptable. The visual comparison shows no gain in the number of useful leads on this fixture.

We ran both encoders locally on CPU using Python 3.12, sentence-transformers 6.3.0, transformers 5.24.1, torch 2.15.0, torchvision 0.29.2 and Pillow 13.0.0. Gemma used its full checkpoint, 768 dimensions and its search-query and document prompts. E5 used 384 dimensions and its query and passage prefixes. These runs measure retrieval on synthetic examples. They do not measure the production graph, on-device latency beside the coding worker, or independently verified repair success. [Google model snapshot](https://huggingface.co/google/embeddinggemma-2/tree/f9972ac22e696a105c482202646979e33e4b5a1e) · [E5 snapshot](https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3)

## What Groundkeeper catches

The [sweep replay](hotspots.test.mjs) starts with six assigned tasks in the authorized area. At its initial cutoff, one failure has gone quiet, one task closed without a passing check, and one task passed after three failures. Groundkeeper flags three affected tasks out of six. The three retries on the last task contribute one affected task. A late comparable pass clears the first failure in a newer report and the area falls below the fixture threshold. Replaying the original source position reproduces the original finding. A later recurrence creates a new episode linked to the same task.

The lookup evidence distinguishes a missed shortlist, a rejected lead, a context omission, a delivered diagnostic with unknown use, and a diagnostic tried before another failure. It also preserves unknown and no-known-precedent outcomes. Changing check revision, testing another branch, or passing on an unaccepted candidate cannot close the original episode. A paused or waived case retains its disposition. Incomplete coverage withholds a new classification.

Next qualification uses independently reviewed, time-split field episodes, the actual adapter and actual packets. Include old open failures and abandoned tasks to avoid sampling only successful repairs. Compare the cost of chasing bad leads and first-attempt independent passes across the worker arms in the [learning specification](../../docs/specs/engine-learning-feedback-loop.md). [Groundkeeper duty and finding lifecycle](../../docs/specs/engine-groundkeeper.md#recurring-review-of-unresolved-failures-and-retry-hotspots)

## Public candidate records

[Public candidates](public-candidates.jsonl) is an evaluator-only manifest. It holds source identifiers and cutoffs for nine issue/repair pairs, three groups of sampled agent runs, two Mozilla regression records and one paired CI failure and pass. [Public judgments](public-judgments.jsonl) records Gemini Carbon High's review of five starter pairs and our chronology checks. Three earlier repairs supported a diagnostic. The edited intake remains unknown. One pair pointed to the target's resolving PR. The other candidate pairs exercise time leakage and contamination. The three run groups test distinctions between mixed outcomes, all recorded runs passing and no recorded pass. A comparison between separate runs supplies no retry lineage.

Keep this file separate from the labeled replay. Construct worker input from the original intake at its cutoff. The pair identities, source classifications and later outcomes belong to the evaluator. [Pinned sources, inspection counts and selection method](../../docs/research/2026-11-25-matching-prior-repairs.md#public-datasets-for-a-first-brief-and-groundkeeper-replay)

## Prepare the pinned public sources

Use Python 3.12, DuckDB 2.0.1 and a signed-in GitHub CLI. The preparers fetch public data only. They do not run historical commands, workflows or repository code. Keep prepared material in the ignored local evidence area.

```sh
uv run --no-project --python 3.12 --with 'duckdb==2.0.1' python tests/learning-feedback/prepare-public.py .agent-context/learning-feedback/2026-11-25/corpus
uv run --no-project --python 3.12 python tests/learning-feedback/check-context-history.py .agent-context/learning-feedback/2026-11-25/corpus
uv run --no-project --python 3.12 python tests/learning-feedback/check-context-history.py .agent-context/learning-feedback/2026-11-25/corpus --vibe
uv run --no-project --python 3.12 python tests/learning-feedback/freeze-corpus.py .agent-context/learning-feedback/2026-11-25/corpus
```

The pinned source tables and the dated GitHub history checks serve different purposes. GitHub may later report a new edit or a transferred issue. Retain the downloaded bytes and digests for the run being evaluated.

| Prepared source | Available material and intended scoring |
| --- | --- |
| SWE-ContextBench | 360 pairs. After Gemini Carbon High identified leakage from the same resolving PR, the chronology checker excluded 117 such pairs. GitHub checks on the others found 27 distinct unedited issue intakes with a prior merged source, 103 future repairs, 24 PR bodies presented as intake, 12 edited reports, one unmerged change and 76 with missing public metadata. Three starter positives have independent diagnostic judgments. The other unjudged candidates stay unknown for usefulness. Known provenance failures exercise exclusion. |
| VibeMemBench | 111 targets, all with their own traces present upstream. The prep explicitly excludes those traces. It checks 3,859 candidate links against actual merge time, and finds 3,152 earlier links for 93 targets with one linked issue. Keep the remaining 18 targets distinct. The link to an issue gives a time boundary. Independently confirm that the supplied prompt matches the issue's intake snapshot before measuring recall on it. |
| Nebius | 6,306 outcome groups drawn from 67,074 runs. Keep passing, failed and unknown fields. These data can measure run coverage and unresolved outcomes per issue. Separate runs lack the lineage needed for a retry claim. |
| Mozilla | 20,897 regression records. Keep missing fix evidence, missing inducing commits and explicit cross-file links. Judge as of the released snapshot. |
| JetBrains CI Builds Repair | 144 distinct workflow and commit pairs after collapsing 68 overlapping records. Keep the failing workflow step names and log digest available for matching the observation; reserve the repair digest and passing commit for evaluation. Retain both split memberships. |
| SWE-bench Multimodal v2 | 100 development and 480 test intake records, with references to images from the problem statement. Preparation excludes solution and test assets. A visual recall run still needs time-valid prior repair pairs and approved pixels. |
| Synthetic | 66 existing scenarios. The synthetic labels and lessons continue to live in their pinned checked-in files. |

The preparation manifest describes what we can run or inspect. Relevance labels and independent task outcomes use their own denominators. A target with available earlier material is a candidate for review. A relationship between two records alone cannot establish correct advice.

## Replay the approved corpus

Pass the two manifest digests recorded in the [implementation plan](../../docs/exec-plans/active/2026-11-25-learning-feedback.md). The runner verifies every input table, the public judgments and the synthetic comparison inputs before producing a report.

```sh
node tests/learning-feedback/replay-public.mjs \
  .agent-context/learning-feedback/2026-11-25/corpus \
  b790f7c5d648aca58fd4d1d3fa8caaf6f19f535bf81e03ed830f920fb9e84be9 \
  58fb4fe2bf45187ab3e35d768b46701b44365c30d1ef8b5e7b8394fd70733c16
```

The first replay evaluated all 66 synthetic rows. The direct selector returned 30 useful leads, five wrong leads and 26 correct abstentions. The earlier words-and-graph comparison returned 29, four and 27. The two programs used different ranking and packet calculations.

The matched comparison uses the same selector, cue records, packet calculation and budget in each arm. [Occurrence annotations](synthetic-occurrences.jsonl) identify facts tied to the active subject and event in eight existing examples. They come from the fixture descriptions. The report includes their digest, the lesson and label digests, and the changed decisions.

| Matched method | Useful lead / 36 positives | Wrong lead / 66 cases | Correct silence / 30 negatives |
| --- | ---: | ---: | ---: |
| Direct cues from flattened observations | 30 | 5 | 26 |
| Direct cues from current observations | 34 | 0 | 30 |
| Current observations and top three word results | 24 | 0 | 30 |
| Current observations and top three word and graph results | 28 | 0 | 30 |

On the eight annotated examples, current observations recover four useful leads and four correct abstentions. The other two positives without a lead have tied diagnostics. This comparison tests existing fixture behavior with curated observation boundaries. A blind held-out intake trial would need to establish those boundaries independently.

The public scorer checked chronology on every SWE-ContextBench pair. It verified that three authored cues bind when supplied with their required facts. The same-PR record counts as a provenance exclusion and the edited intake remains unscored. Nine probes stayed quiet when facts covered different subjects, a required fact was missing, or the previous repair was unavailable at the intake cutoff.

Append an encoder JSON path and its SHA-256 after the two manifest arguments to add a matched vector arm. Repeat the pair for each encoder profile. The runner uses the same scoped observations, selector and packet allowance. It changes only the three candidates that feed the selector. The installed Ply comparison kept direct matching. EmbeddingGemma 2 improved the ranked comparison from 28 to 29 useful leads among 36 positives. Direct matching found 34. E5 kept 28 and image input also kept 29. All of these bound arms stayed quiet on the 30 negative cases.

VibeMemBench has 78 targets with more than three earlier links and has zero independent ranking labels in this seal. The other public source summaries cover sampled outcomes, regression links, paired CI rows and available image references. Public repair execution and independent worker outcomes remain unmeasured.
