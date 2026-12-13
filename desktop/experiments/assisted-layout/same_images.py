"""Post-hoc sensitivity to target and team size on exactly the same images and folds."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy
from collections import defaultdict
from pathlib import Path
import os, csv, json

for var in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[var] = "1"
import numpy as np
from arc_pipeline import fit_bundle
from controls import controls_for, check_fixed
from pipeline import desktop
from evaluation import Layout
from observers import checked_sources
from wall_stats import describe, delivered
from delivery import embed, write_table

MODELS = (
    "M0",
    "M4-M",
    "guard-M3",
    "guard-A",
    "guard-F",
    "guard-H",
    "guard-pair",
    "guard-arc",
    "adaptive-pair",
)
CONFIG = ("fullRef", "fullOther", "heldRef", "heldOther", "heldHuman")
PAIRS = (
    ("guard-arc", "M4-M"),
    ("adaptive-pair", "M4-M"),
    ("guard-H", "M4-M"),
    ("guard-H", "guard-M3"),
    ("guard-H", "guard-F"),
    ("guard-A", "guard-M3"),
    ("guard-H", "guard-A"),
    ("guard-arc", "guard-pair"),
    ("guard-H", "M0"),
    ("M4-M", "M0"),
    ("adaptive-pair", "M0"),
    ("guard-arc", "M0"),
)


def paired_images(rows, method, control):
    results = {}
    for mode in CONFIG:
        paired = []
        for r in rows:
            scores = r["values"][mode]
            if set(scores) != set(MODELS):
                raise ValueError("Unequal comparison set")
            delta = np.subtract(scores[method], scores[control])
            paired.append(dict(image=r["image"], iou=float(delta[0]), sb=float(delta[1])))
        results[mode] = dict(**describe(paired), folds=sum(t["count"] for t in rows))
    return results


def geometry(s):
    if s["methods"]["M0"]["status"] != "ok":
        return None
    return {m: {k: delivered(s, m)[k] for k in ("xy", "heights")} for m in MODELS}


def measure(job):
    image, full, folds, ref, raters = job

    def layout(t):
        return Layout(t["xy"], t["heights"])

    targets = [layout(ref), *map(layout, raters), *[layout(u) for _, u in folds]]
    cache = {}

    def metrics(x, index):
        key = (np.asarray(x["xy"]).tobytes(), np.asarray(x["heights"]).tobytes(), index)
        if key not in cache:
            a = layout(x)
            b = targets[index]
            inter = a.shape.intersection(b.shape).area
            cache[key] = [
                inter / (a.shape.area + b.shape.area - inter),
                0.5 * (a.spherical_to(b) + b.spherical_to(a)),
            ]
        return cache[key]

    def others(x):
        return np.mean([metrics(x, i + 1) for i in range(len(raters))], axis=0)

    values = {k: {} for k in CONFIG}
    for m in MODELS:
        values["fullRef"][m] = metrics(full[m], 0)
        values["fullOther"][m] = others(full[m]).tolist()
        values["heldRef"][m] = np.mean([metrics(t[m], 0) for t, _ in folds], axis=0).tolist()
        values["heldOther"][m] = np.mean([others(t[m]) for t, _ in folds], axis=0).tolist()
        values["heldHuman"][m] = np.mean(
            [metrics(t[m], i + 1 + len(raters)) for i, (t, _) in enumerate(folds)], axis=0
        ).tolist()
    return dict(image=image, count=len(folds), raters=len(raters), values=values)


def team_geometry(items, executor):
    r = [item["train"] for item in items]
    tests = [item["test"] for item in items]
    # Only the training layouts enter the two solvers. The test person is
    # removed before initial correspondence as in the main withheld analysis.
    q = deepcopy(r)
    starts = []
    fit_bundle(dict(samples=r), executor, restarts=starts)
    for s, start in zip((s for s in q if not s["reason"]), starts, strict=True):
        s["repeatH"] = start
    controls_for(dict(samples=q), executor)
    for item, s, t, test in zip(items, r, q, tests, strict=True):
        for name in ("guard-H", "M0"):
            check_fixed(s["methods"][name], t["methods"][name])
        s["methods"].update({k: v for k, v in t["methods"].items() if k not in s["methods"]})
        yield item["image"], geometry(s), test


def replay(project, out, part, pool):
    fixed = json.loads((out / part / "straighten.json").read_text(encoding="utf-8"))
    count = {s["image"]: s["n"] for s in fixed["samples"]}
    result = defaultdict(list)
    for building in fixed["buildings"]:
        chunk = desktop("withheld", project, part, building)
        for i in range(0, len(chunk), 48):
            for image, values, test in team_geometry(chunk[i : i + 48], pool):
                result[image].append((values, test))
        print(part, building, len(chunk), "folds rechecked", flush=True)
    if {k: len(v) for k, v in result.items()} != {k: n for k, n in count.items() if n >= 4}:
        raise ValueError("Missing folds")
    return result


def check_published(out, part, rows):
    # Validate previously published comparisons before reporting new ones.
    for kind, path in (
        ("heldHuman", out / part / "withheld.csv"),
        ("fullOther", out / "observers.csv"),
    ):
        data = {r["image"]: r for r in rows}
        with path.open(encoding="utf-8-sig", newline="") as f:
            for v in csv.DictReader(f):
                m, c = v["method"], v["control"]
                if m not in MODELS or c not in MODELS or v["image"] not in data:
                    continue
                q = data[v["image"]]
                if kind == "heldHuman" and q["count"] != int(v["paired"]):
                    raise ValueError("Fold count mismatch")
                s = q["values"][kind]
                if not np.allclose(
                    np.subtract(s[m], s[c]), [float(v["iou"]), float(v["sb"])], atol=1e-11, rtol=0
                ):
                    raise ValueError("Frozen comparison changed")


def run(project, root, out, workers):
    data = {}
    table = []
    with ProcessPoolExecutor(max_workers=workers) as pool:
        replays = {k: replay(project, out, k, pool) for k in ("development", "reserved")}
        # The external pool is loaded only after all held-out candidate fits and audits.
        external, _ = checked_sources(root, project, out)
        test = {
            t["image"]: [dict(xy=p, heights=h) for _, p, h, _, _ in t["test"]] for t in external
        }
        for part, replayed in replays.items():
            extra = json.loads((out / ("controls_" + part + ".json")).read_text(encoding="utf-8"))[
                "straighten"
            ]
            fixed = json.loads((out / part / "straighten.json").read_text(encoding="utf-8"))
            jobs = []
            for s in fixed["samples"]:
                key = s["image"]
                s["methods"].update(extra[key])
                if key not in test or key not in replayed or not geometry(s):
                    continue
                folds = [(f, t) for f, t in replayed[key] if f]
                if folds:
                    jobs.append((key, geometry(s), folds, s["reference"], test[key]))
            rows = list(pool.map(measure, jobs))
            check_published(out, part, rows)
            results = {}
            for m, c in PAIRS:
                results[m + "/" + c] = paired_images(rows, m, c)
                for v in rows:
                    for k, scores in v["values"].items():
                        delta = np.subtract(scores[m], scores[c])
                        table.append(
                            dict(
                                subset=part,
                                image=v["image"],
                                folds=v["count"],
                                raters=v["raters"],
                                panel=k,
                                method=m,
                                control=c,
                                iou=delta[0],
                                sb=delta[1],
                            )
                        )
            data[part] = dict(
                images=len(rows),
                folds=sum(r["count"] for r in rows),
                draws=sum(r["raters"] for r in rows),
                complete=sum(len(replayed[r["image"]]) == r["count"] for r in rows),
                summary=results,
            )
            print(part, len(rows), "matched images", flush=True)
    write_table(out / "same_images.csv", list(table[0]), table)
    (out / "same_images.json").write_text(embed(data), encoding="utf-8")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--project", type=Path, required=True)
    p.add_argument("--references", type=Path, required=True)
    p.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    p.add_argument("--jobs", type=int, default=7)
    a = p.parse_args()
    run(a.project, a.references, a.out, a.jobs)
