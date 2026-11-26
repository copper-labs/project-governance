"""Validate prepared public replay inputs and record their exact bytes."""

import argparse
from collections import Counter
from datetime import datetime
import hashlib
import json
from pathlib import Path

SOURCES = frozenset((
    "synthetic", "context", "jetbrains", "mozilla", "multimodal", "nebius", "vibe",
))
HISTORY = frozenset(("context-history", "context-intakes", "vibe-history"))


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique(rows, key, cohort):
    ids = {key(row) for row in rows}
    require(len(ids) == len(rows), f"{cohort}: duplicate identity")
    return ids


def validate(tables):
    context = tables["context"]
    timeline = tables["context-history"]
    def identity(row):
        return row["target"], row["prior"]

    require(unique(context, identity, "context") == unique(timeline, identity, "context-history"),
            "context: history does not cover the prepared relationships")
    candidates = {row["target"]: row["intake"] for row in timeline if row["case"] == "historical-candidate"}
    seen = unique(tables["context-intakes"], lambda row: row["target"], "context-intakes")
    require(seen <= set(candidates), "context: intake failed chronology check")
    for row in tables["context-intakes"]:
        require(row["opened"] == candidates[row["target"]], "context: intake does not preserve cutoff")
    editorial = {"unverified", "intake-is-pr", "missing-public-history", "unmerged-prior", "same-resolving-pr"}
    for row in timeline:
        outcome = row["case"]
        same_pr = isinstance(row["prior_pr"], str) and isinstance(row["target_pr"], str) and (
            row["prior_pr"].rstrip("/").lower() == row["target_pr"].rstrip("/").lower())
        require(same_pr == (outcome == "same-resolving-pr"), "context: resolving PR leaked into earlier history")
        if outcome in editorial:
            continue
        before = datetime.fromisoformat(row["merged"]) < datetime.fromisoformat(row["intake"])
        require(before == (outcome in {"historical-candidate", "edited-intake-needs-snapshot"}),
                "context: timeline classification disagrees with the source timestamps")

    def target(row):
        return row["target"].lower()
    vibe = tables["vibe"]
    vibe_history = tables["vibe-history"]
    require(unique(vibe, target, "vibe") == unique(vibe_history, target, "vibe-history"),
            "vibe: missing target in checked history")
    eligible = {target(row): set(row["candidate_ids"]) for row in vibe}
    for row in vibe_history:
        ids = unique(row["candidates"], lambda item: item["id"], "vibe candidates")
        require(target(row) not in ids and ids <= eligible[target(row)], "vibe: target leak or unknown candidate")
        require(all(row["cutoff"] and datetime.fromisoformat(item["merged"]) < datetime.fromisoformat(row["cutoff"])
                    for item in row["candidates"]), "vibe: candidate after cutoff")

    nebius = tables["nebius"]
    unique(nebius, lambda row: row["instance_id"], "nebius")
    for row in nebius:
        require(row["sampled"] == row["passed"] + row["failed"] + row["unknown"] and
                0 <= row["submitted_without_pass"] <= row["submitted"] <= row["sampled"] and
                row["submitted_without_pass"] <= row["failed"], "nebius: inconsistent attempt counts")

    unique(tables["mozilla"], lambda row: row["regression"], "mozilla")
    unique(tables["jetbrains"], lambda row: tuple(row[key] for key in
           ("repo", "workflow_path", "sha_fail", "sha_success")), "jetbrains")
    require(all(row["observed_steps"] and row["sha_fail"] != row["sha_success"] for row in tables["jetbrains"]),
            "jetbrains: missing failing workflow or distinct passing commit")
    unique(tables["synthetic"], lambda row: row["id"], "synthetic")
    unique(tables["multimodal"], lambda row: row["instance_id"], "multimodal")
    allowed = {"instance_id", "repo", "base_commit", "pr_opened", "intake", "intake_image_refs", "split"}
    require(all(row.keys() == allowed for row in tables["multimodal"]), "multimodal: unexpected or outcome fields")
    require(Counter(row["split"] for row in tables["multimodal"]) == {"dev": 100, "test": 480},
            "multimodal: split coverage differs from the pinned release")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    args = parser.parse_args()
    preparation = json.loads((args.corpus / "preparation.json").read_text())
    require(preparation.keys() == SOURCES, "preparation manifest is missing a source or has an unexpected source")
    files = {}
    tables = {}
    for cohort in sorted(SOURCES | HISTORY):
        raw = (args.corpus / f"{cohort}.jsonl").read_bytes()
        rows = [json.loads(line) for line in raw.splitlines()]
        entry = {"rows": len(rows), "sha256": hashlib.sha256(raw).hexdigest()}
        require(bool(rows), f"{cohort}: empty")
        if cohort in preparation:
            require(all(value == preparation[cohort].get(key) for key, value in entry.items()),
                    f"{cohort}: prepared file differs from its manifest")
        files[cohort] = entry
        tables[cohort] = rows
    validate(tables)
    judgments = Path(__file__).with_name("public-judgments.jsonl").read_bytes()
    adjudications = [json.loads(line) for line in judgments.splitlines()]
    unique(adjudications, lambda row: (row["target"], row["prior"]), "public judgments")
    outcomes = {(row["target"], row["prior"]): row["case"] for row in tables["context-history"]}
    for row in adjudications:
        case = outcomes[(row["target"], row["prior"])]
        if row["judgment"] == "useful-diagnostic":
            require(case == "historical-candidate" and set(row["requires"]) <= set(row["observed"]),
                    "public judgment: source or bound observations invalid")
        elif row["judgment"] == "reject-provenance":
            require(case == "same-resolving-pr", "public judgment: expected same resolving PR")
        else:
            require(row["judgment"] == "unknown", "public judgment: unknown label")
    files["public-judgments"] = {"rows": len(adjudications), "sha256": hashlib.sha256(judgments).hexdigest()}
    destination = args.corpus / "frozen.json"
    pending = destination.with_suffix(".tmp")
    pending.write_text(json.dumps(files, sort_keys=True, indent=2) + "\n")
    pending.replace(destination)
    print(f"Validated {len(files)} input tables and sealed {sum(x['rows'] for x in files.values()):,} rows")
    supplemental = {
        name: hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
        for name in ("labels.jsonl", "lessons.jsonl", "synthetic-occurrences.jsonl")
    }
    destination = args.corpus / "synthetic-inputs.json"
    pending = destination.with_suffix(".tmp")
    pending.write_text(json.dumps(supplemental, sort_keys=True, indent=2) + "\n")
    pending.replace(destination)


if __name__ == "__main__":
    main()
