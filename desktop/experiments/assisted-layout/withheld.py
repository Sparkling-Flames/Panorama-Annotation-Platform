"""Leave one worker out of the complete historical simulation, including all votes."""
from concurrent.futures import ProcessPoolExecutor
from collections import defaultdict, Counter
from pathlib import Path
import argparse
import json
import os

for env in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[env] = "1"
import numpy as np
from pipeline import desktop
from arc_pipeline import fit_bundle
from evaluation import Layout, SAVED, metrics
from delivery import embed, write_table
from wall_stats import attempt, delivered, describe

API = (
    "H",
    "M0",
    "M4-M",
    "guard-H",
    "guard-pair",
    "guard-arc",
    "guard-tight",
    "adaptive-pair",
    "adaptive-arc",
)


def canonical(points):
    x = tuple(map(tuple, points))
    return min(p[i:] + p[:i] for p in (x, x[::-1]) for i in range(len(p)))


def overlaps(chunk):
    """After fitting, flag equality to another original floor within this image, without changing a vote."""
    layouts = [(r["image"], canonical(r["test"]["xy"])) for r in chunk]
    floors = Counter(layouts)
    corners = Counter((image, p) for image, points in layouts for p in set(points))
    return dict(
        sameFloor=[floors[k] > 1 for k in layouts],
        sharedPoint=[any(corners[image, p] > 1 for p in xy) for image, xy in layouts],
    )


def validate(rows, expected):
    counts = Counter(r["image"] for r in rows)
    if counts != {k: n for k, n in expected.items() if n >= 4}:
        raise ValueError("Missing or duplicated held-out folds")
    if any(expected[r["image"]] != r["n"] + 1 for r in rows):
        raise ValueError("Wrong training size")


def evaluate_fold(job):
    image, train, test = job
    target = Layout(test["xy"], test["heights"])
    scores = {}
    fit = {}
    cache = {}
    for name in API:
        fit[name] = attempt(train, name)["status"]
        output = delivered(train, name)
        if output["status"] != "ok":
            scores[name] = None
            continue
        key = (np.asarray(output["xy"]).tobytes(), np.asarray(output["heights"]).tobytes())
        if key not in cache:
            cache[key] = metrics(Layout(output["xy"], output["heights"]), target)
        scores[name] = cache[key]
    return dict(
        image=image,
        n=train["n"],
        applied=train["applied"],
        reason=train["reason"],
        scores=scores,
        fit=fit,
        changed=train["changedGroups"],
    )


def by_image(rows, method, control):
    paired = defaultdict(list)
    for r in rows:
        items = paired[r["image"]]
        a, b = r["scores"][method], r["scores"][control]
        if a and b:
            items.append({k: a[k] - b[k] for k in SAVED})
    return paired


def aggregate(rows, method, control):
    groups = by_image(rows, method, control)
    total = Counter(r["image"] for r in rows)
    diffs = [
        dict(image=image, **{k: float(np.mean([v[k] for v in values])) for k in SAVED})
        for image, values in groups.items()
        if values
    ]
    complete = [v for v in diffs if len(groups[v["image"]]) == total[v["image"]]]
    return {
        **describe(diffs),
        "images": len(total),
        "total": len(rows),
        "folds": sum(map(len, groups.values())),
        "complete": len(complete),
        "allFolds": describe(complete),
        "newSuccess": sum(r["fit"][method] == "ok" for r in rows),
        "baselineSuccess": sum(r["fit"][control] == "ok" for r in rows),
    }


def compute(project, subset, out, executor):
    root = out / subset
    data = json.loads((root / "straighten.json").read_text(encoding="utf-8"))
    # Only the roster counts and the pre-fixed list of buildings are used.
    expected = {r["image"]: r["n"] for r in data["samples"]}
    buildings = data["buildings"]
    del data
    records = []
    for b in buildings:
        chunk = desktop("withheld", project, subset, b)
        start = len(records)
        for i in range(0, len(chunk), 60):
            jobs = chunk[i : i + 60]
            train = [r["train"] for r in jobs]
            fit_bundle({"samples": train}, executor)
            cases = ((r["image"], r["train"], r["test"]) for r in jobs)
            records.extend(executor.map(evaluate_fold, cases, chunksize=2))
        for flag, values in overlaps(chunk).items():
            for r, value in zip(records[start:], values, strict=True):
                r[flag] = value
        print(subset, b, len(chunk), "held out", len(records), "total", flush=True)
    validate(records, expected)
    summary = {}
    subsets = {key: [r for r in records if not r[key]] for key in ("sameFloor", "sharedPoint")}
    sensitivity = {key: {} for key in subsets}
    table = []
    for m in API[1:]:
        for c in ("H", "M0", "M4-M", "guard-pair"):
            if m == c:
                continue
            summary[m + "/" + c] = aggregate(records, m, c)
            for key, selected in subsets.items():
                sensitivity[key][m + "/" + c] = aggregate(selected, m, c)
            for image, items in by_image(records, m, c).items():
                table.append(
                    dict(
                        image=image,
                        voters=expected[image],
                        method=m,
                        control=c,
                        paired=len(items),
                        **{
                            k: float(np.mean([v[k] for v in items])) if items else None
                            for k in SAVED
                        }
                    )
                )
    status = {m: dict(Counter(r["fit"][m] for r in records)) for m in API}
    # No withheld geometry, per-worker error, identities, or individual histories in the report.
    result = dict(
        subset=subset,
        teams=len(expected),
        allVoters=sum(expected.values()),
        eligibleImages=sum(n >= 4 for n in expected.values()),
        folds=len(records),
        statuses=status,
        changed=sum(r["changed"] for r in records),
        summary=summary,
        sensitivity=sensitivity,
    )
    previous = out / ("withheld_" + subset + ".json")
    if previous.exists():
        old = json.loads(previous.read_text(encoding="utf-8"))
        if old["summary"] != summary:
            raise ValueError("Full withheld results changed during sensitivity analysis")
    (out / ("withheld_" + subset + ".json")).write_text(embed(result), encoding="utf-8")
    write_table(root / "withheld.csv", list(table[0]), table)
    print(subset, "complete", len(records), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--project", required=True, type=Path)
    p.add_argument("--subset", default="all", choices=("development", "reserved", "all"))
    p.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    p.add_argument("--jobs", type=int, default=6)
    a = p.parse_args()
    with ProcessPoolExecutor(max_workers=a.jobs) as executor:
        for subset in ["development", "reserved"] if a.subset == "all" else [a.subset]:
            compute(a.project, subset, a.out, executor)
