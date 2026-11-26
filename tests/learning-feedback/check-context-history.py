"""Check a prepared SWE-ContextBench relationship file against public GitHub history."""

import argparse
import itertools
import json
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import subprocess

GITHUB = re.compile(r"https://github\.com/([\w.-]+)/([\w.-]+)/(issues|pull)/(\d+)/?")


def endpoint(url):
    match = GITHUB.fullmatch(str(url))
    if not match:
        return None
    owner, repo, kind, number = match.groups()
    return owner.lower(), repo.lower(), kind, int(number)


def read_objects(keys, *, include_intake=False):
    fields = {}
    for owner, repo, kind, number in keys:
        key = (owner, repo, kind, number)
        fields[key] = f"q{len(fields)}"
    query = []
    for (owner, repo, kind, number), alias in fields.items():
        object_field = (f"issueOrPullRequest(number:{number}) {{ __typename ... on Issue" +
                        (" { createdAt lastEditedAt title body } }" if include_intake else " { createdAt lastEditedAt title } }")) if kind == "issues" else (
            f"pullRequest(number:{number}) {{ mergedAt mergeCommit {{ oid }} title lastEditedAt }}")
        if kind == "target":
            object_field = (f"pullRequest(number:{number}) {{ closingIssuesReferences(first:2)"
                            " { totalCount nodes { createdAt } } }")
        query.append(f"{alias}: repository(owner:{json.dumps(owner)},name:{json.dumps(repo)}) "
                     + "{visibility record:" + object_field + "}")
    result = subprocess.run(["gh", "api", "graphql", "--input", "-"],
                            input=json.dumps({"query": "{" + " ".join(query) + "}"}),
                            text=True, capture_output=True)
    # GraphQL can return useful data alongside missing or transferred records.
    try:
        document = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        raise RuntimeError("GitHub did not return a GraphQL response") from error
    data = document.get("data")
    if not isinstance(data, dict):
        raise RuntimeError("GitHub did not return public timeline data")
    return {key: found.get("record") if (found := data.get(alias)) and found["visibility"] == "PUBLIC" else None
            for key, alias in fields.items()}


def classify(row, objects):
    prior_pr = endpoint(row["prior_pr"])
    if prior_pr is not None and prior_pr == endpoint(row["target_pr"]):
        return {"case": "same-resolving-pr"}
    query, history = (objects.get(endpoint(row[name])) for name in ("issue", "prior_pr"))
    if not query or not history:
        return {"case": "missing-public-history"}
    if query.get("__typename") != "Issue":
        return {"case": "intake-is-pr"}
    if not history.get("mergedAt") or not history.get("mergeCommit"):
        return {"case": "unmerged-prior"}
    cutoff = query["createdAt"]
    merged = history["mergedAt"]
    facts = {"intake": cutoff, "merged": merged, "source_merge_commit": history["mergeCommit"]["oid"],
             "last_intake_edit": query["lastEditedAt"], "intake_title": query["title"], "prior_title": history["title"]}
    if datetime.fromisoformat(merged) >= datetime.fromisoformat(cutoff):
        return {**facts, "case": "future-at-intake"}
    if query["lastEditedAt"]:
        return {**facts, "case": "edited-intake-needs-snapshot"}
    return {**facts, "case": "historical-candidate"}


def vibe_pull(row, identifier, kind):
    owner, repo = row["repo"].lower().split("/", 1)
    return owner, repo, kind, int(identifier.rsplit("-", 1)[1])


def earlier_vibe_candidate(candidate, prior, cutoff):
    if not prior or not prior["mergedAt"] or not prior["mergeCommit"]:
        return None
    if datetime.fromisoformat(prior["mergedAt"]) >= cutoff:
        return None
    entry = {"id": candidate, "merged": prior["mergedAt"], "commit": prior["mergeCommit"]["oid"]}
    if not prior["lastEditedAt"] or datetime.fromisoformat(prior["lastEditedAt"]) < cutoff:
        entry["prior_title"] = prior["title"]
    return entry


def vibe_timeline(row, target, index):
    issues = target.get("closingIssuesReferences") or {}
    references = issues.get("nodes") or []
    opened = references[0]["createdAt"] if issues.get("totalCount") == 1 and references else None
    accepted = []
    if opened:
        cutoff = datetime.fromisoformat(opened)
        for candidate in row["candidate_ids"]:
            prior = index.get(vibe_pull(row, candidate, "pull"))
            entry = earlier_vibe_candidate(candidate, prior, cutoff)
            if entry is not None:
                accepted.append(entry)
    return {"target": row["target"], "cutoff": opened,
            "case": "timeline-checked" if opened else "no-single-linked-issue", "candidates": accepted}


def check_vibe(prepared):
    """Separate a PR-number screen from the merge-time check for each candidate."""
    targets = [json.loads(line) for line in (prepared / "vibe.jsonl").read_text().splitlines()]
    targets_by_key = [vibe_pull(row, row["target"], "target") for row in targets]
    candidates = [vibe_pull(row, identifier, "pull") for row in targets for identifier in row["candidate_ids"]]
    keys = sorted(set(targets_by_key + candidates))
    index = {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for found in pool.map(read_objects, itertools.batched(keys, 45)):
            index.update(found)
    destination = prepared / "vibe-history.jsonl"
    pending = destination.with_suffix(".tmp")
    counts = {"issue_open": 0, "available_candidates": 0}
    with pending.open("w") as output:
        for row, target_key in zip(targets, targets_by_key, strict=True):
            report = vibe_timeline(row, index.get(target_key) or {}, index)
            counts["issue_open"] += int(report["cutoff"] is not None)
            counts["available_candidates"] += len(report["candidates"])
            output.write(json.dumps(report, ensure_ascii=False, sort_keys=True) + "\n")
    pending.replace(destination)
    print("VibeMemBench", counts)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prepared", type=Path, help="Directory written by prepare-public.py")
    parser.add_argument("--vibe", action="store_true", help="Check VibeMemBench candidate merge times")
    args = parser.parse_args()
    if args.vibe:
        check_vibe(args.prepared)
        return
    rows = [json.loads(line) for line in (args.prepared / "context.jsonl").read_text().splitlines()]
    keys = sorted({key for row in rows for name in ("issue", "prior_pr") if (key := endpoint(row[name]))})
    objects = {}
    for batch in itertools.batched(keys, 30):
        objects.update(read_objects(batch))
    dest = args.prepared / "context-history.jsonl"
    pending = dest.with_suffix(".tmp")
    with pending.open("w") as out:
        for row in rows:
            record = {**row, **classify(row, objects)}
            out.write(json.dumps(record, sort_keys=True, ensure_ascii=False) + "\n")
    pending.replace(dest)
    # Fetch intake only for candidates that cleared the preliminary time screen.
    checked = [json.loads(line) for line in dest.read_text().splitlines()]
    intake_keys = sorted({endpoint(row["issue"]) for row in checked if row["case"] == "historical-candidate"})
    intake = {}
    for batch in itertools.batched(intake_keys, 12):
        intake.update(read_objects(batch, include_intake=True))
    intake_path = args.prepared / "context-intakes.jsonl"
    pending = intake_path.with_suffix(".tmp")
    count = 0
    with pending.open("w") as output:
        instances = {}
        for row in checked:
            if row["case"] != "historical-candidate":
                continue
            observation = intake.get(endpoint(row["issue"]))
            # A report edited between metadata collection and body retrieval cannot enter this corpus.
            if observation is not None and observation["lastEditedAt"] is None and observation["createdAt"] == row["intake"]:
                instances.setdefault(row["target"], {"target": row["target"], "issue": row["issue"],
                    "opened": row["intake"], "title": observation["title"], "body": observation["body"]})
        for target in sorted(instances):
            output.write(json.dumps(instances[target], sort_keys=True, ensure_ascii=False) + "\n")
            count += 1
    pending.replace(intake_path)
    print(count, "unique issue-open intakes without a recorded edit")
    print(len(rows), "relationships checked against", len(keys), "public timeline references")


if __name__ == "__main__":
    main()
