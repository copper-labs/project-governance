"""Normalize pinned public evaluation inputs. Run with Python 3.12 and DuckDB.

Only selected evidence is read. Benchmark programs, workflow commands and historical
agent tool calls are never executed. Keep the output directory outside the repository.
"""

import argparse
import csv
import hashlib
import io
import json
import urllib.request
from collections import Counter
from pathlib import Path

import duckdb

CONTEXT = ("jiayuanz3/SWEContextBench", "12c65bd15e2559bc808065565e941ee7bbbd008f")
VIBE = ("Tongyi-ConvAI/VibeMemBench", "11164976b4f920cdb0d0cd570ca572e49acea1e8")
NEBIUS = ("nebius/SWE-rebench-openhands-trajectories", "35455389ab51bf5e2306bfd436ef72d0f98bf882")
JETBRAINS = ("JetBrains-Research/lca-ci-builds-repair", "ebf12dad7a97c3c0cdc38705403d8bc8ddde47dc")
MULTIMODAL = ("SWE-bench/SWE-bench_Multimodal", "4e6662d51c48e475f7f346e4fa09a6f8b31fcaa5")
MOZILLA = "c6d2eefb6d13e07a171f0a89c2f450719e3b659b"
FIXTURES = Path(__file__).resolve().parent


def fetch(url):
    with urllib.request.urlopen(url, timeout=45) as response:
        return response.read()


def dataset(source, path):
    name, revision = source
    return f"https://huggingface.co/datasets/{name}/resolve/{revision}/{path}"


def objects(connection, query, paths):
    result = connection.execute(query, paths)
    columns = [column[0] for column in result.description]
    return [dict(zip(columns, row, strict=True)) for row in result.fetchall()]


def context_rows(db):
    prefix = "data/SWEContextBench_"
    temporal = objects(db, """
        SELECT DISTINCT lower(l.related_instance_id) AS target, lower(l.experience_instance_id) AS prior,
               l.related_issue_url AS issue, l.related_pr_url AS target_pr, l.experience_pr_url AS prior_pr,
               t.created_at AS target_pr_opened, p.created_at AS prior_pr_opened
        FROM read_parquet(?) AS l
        JOIN read_parquet(?) AS t ON lower(t.instance_id) = lower(l.related_instance_id)
        JOIN read_parquet(?) AS p ON lower(p.instance_id) = lower(l.experience_instance_id)
        ORDER BY target, prior, issue, target_pr, prior_pr
    """, [dataset(CONTEXT, prefix + name + ".parquet")
          for name in ("Relationship", "Related", "Experience")])
    verified = {(row["target_id"], row["source_id"]): row
                for line in (FIXTURES / "public-candidates.jsonl").read_text().splitlines()
                if (row := json.loads(line))["source"] == "SWEContextBench"}
    seen = set()
    for row in temporal:
        key = (row["target"], row["prior"])
        if key in seen:
            continue
        seen.add(key)
        if key in verified:
            item = verified[key]
            row.update(intake=item["issue_opened_at"], merged=item["source_merged_at"], case=item["case"])
        else:
            row["case"] = "unverified"
        yield row


def vibe_rows(db):
    name, revision = VIBE
    metadata = json.loads(fetch(f"https://huggingface.co/api/datasets/{name}/revision/{revision}"))
    by_repo = {}
    for item in metadata["siblings"]:
        path = item["rfilename"]
        parts = path.split("/")
        if len(parts) == 5 and parts[0] == "history" and parts[4].endswith(".traj.json"):
            by_repo.setdefault(parts[2].lower(), set()).add(parts[3].lower())
    rows = objects(db, """
        SELECT instance_id AS target, repo, base_commit, problem_statement AS intake, language
        FROM read_parquet(?) ORDER BY instance_id
    """, [dataset(VIBE, "test.parquet")])
    for row in rows:
        target = row["target"].lower()
        prefix, number = target.rsplit("-", 1)
        candidates = by_repo.get(prefix, set())
        earlier = sorted(candidate for candidate in candidates
                         if candidate.startswith(prefix + "-") and int(candidate.rsplit("-", 1)[1]) < int(number))
        yield {**row, "candidate_ids": earlier, "own_trace_exists": target in candidates,
               "case": "reference-helped", "chronology": "pr-number-screen-only"}


def nebius_rows(db):
    return objects(db, """
        SELECT repo,instance_id,count(*) AS sampled, count_if(resolved=1) AS passed,
               count_if(resolved=0) AS failed, count_if(resolved IS NULL OR resolved NOT IN (0,1)) AS unknown,
               count_if(exit_status='submit') AS submitted,
               count_if(resolved=0 AND exit_status='submit') AS submitted_without_pass
        FROM read_parquet(?) GROUP BY repo, instance_id ORDER BY repo, instance_id
    """, [dataset(NEBIUS, "trajectories.parquet")])


def mozilla_rows():
    csv.field_size_limit(10**7)
    url = f"https://raw.githubusercontent.com/mozilla/regressors-regressions-dataset/{MOZILLA}/dataset.csv"
    for row in csv.DictReader(io.StringIO(fetch(url).decode())):
        yield {"regression": row["FIX_ID"], "regressors": row["BUG_IDS"].split(),
               "introduced_by": row["BUG_COMMITS_MERCURIAL"].split(),
               "fixed_by": row["FIX_COMMITS_MERCURIAL"].split(),
               "cross_file": {"True": True, "False": False, "": None}[row["NO_FILE_SHARED"]]}


def jetbrains_rows(db):
    by_pair = {}
    for version in ("old", "data"):
        rows = objects(db, """
            SELECT id, repo_owner || '/' || repo_name AS repo, workflow_path, sha_fail, sha_success,
                   sha256(to_json(logs)) AS failing_log_digest, sha256(diff) AS repair_digest,
                   list_transform(logs, lambda step: step.step_name) AS observed_steps
            FROM read_parquet(?) ORDER BY id
        """, [dataset(JETBRAINS, version + "/python/test-00000-of-00001.parquet")])
        for row in rows:
            key = (row["repo"], row["workflow_path"], row["sha_fail"], row["sha_success"])
            old = by_pair.get(key)
            row["versions"] = sorted({version, *(old["versions"] if old else [])})
            by_pair[key] = row
    return by_pair.values()


def multimodal_rows(db):
    for split in ("dev", "test"):
        rows = objects(db, """
            SELECT instance_id, repo, base_commit, created_at::VARCHAR AS pr_opened,
                   problem_statement AS intake, image_assets.problem_statement AS intake_image_refs
            FROM read_parquet(?) ORDER BY instance_id
        """, [dataset(MULTIMODAL, f"data/{split}-00000-of-00001.parquet")])
        for row in rows:
            # Patch and test assets can contain screenshots of the outcome.
            yield {**row, "split": split}


def synthetic_rows(filename):
    return [json.loads(line) for line in (FIXTURES / filename).read_text().splitlines()]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--sources", nargs="+", choices=["context", "vibe", "nebius", "mozilla", "jetbrains", "multimodal", "synthetic"])
    args = parser.parse_args()
    output = args.output.resolve()
    if output == FIXTURES or FIXTURES in output.parents:
        parser.error("use an output directory outside the fixtures")
    output.mkdir(parents=True, exist_ok=True)
    db = duckdb.connect(config={"threads": 2})
    sources = {
        "context": lambda: context_rows(db), "vibe": lambda: vibe_rows(db),
        "nebius": lambda: nebius_rows(db), "mozilla": mozilla_rows, "jetbrains": lambda: jetbrains_rows(db),
        "multimodal": lambda: multimodal_rows(db),
        "synthetic": lambda: synthetic_rows("queries.jsonl"),
    }
    report = {}
    for name in args.sources or sources:
        destination = output / f"{name}.jsonl"
        pending = destination.with_suffix(".tmp")
        digest = hashlib.sha256()
        count = 0
        cases = Counter()
        with pending.open("wb") as handle:
            for row in sources[name]():
                record = (json.dumps(row, sort_keys=True, ensure_ascii=False) + "\n").encode()
                digest.update(record)
                handle.write(record)
                count += 1
                if "case" in row:
                    cases[row["case"]] += 1
        pending.replace(destination)
        report[name] = {"rows": count, "sha256": digest.hexdigest(), **({"cases": cases} if cases else {})}
        print(name, report[name], flush=True)
    manifest = output / "preparation.json"
    previous = json.loads(manifest.read_text()) if manifest.exists() else {}
    pending = manifest.with_suffix(".tmp")
    pending.write_text(json.dumps({**previous, **report}, sort_keys=True, indent=2) + "\n")
    pending.replace(manifest)


if __name__ == "__main__":
    main()
