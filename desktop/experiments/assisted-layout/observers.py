"""External manual drawings used only as evaluation targets after all layouts have been frozen."""
import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
import gzip
import json
import os
from pathlib import Path

for env in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[env] = "1"
import numpy as np

from delivery import embed, write_table
from evaluation import Layout, load_references, metrics, SAVED
from pipeline import desktop
from wall_stats import describe, delivered
from summary_stats import DRAWS, SEED
from withheld import canonical

OPTIONS = (
    "H",
    "M0",
    "M3",
    "M4-F",
    "M4-M",
    "guard-H",
    "guard-M3",
    "guard-F",
    "guard-pair",
    "guard-arc",
    "adaptive-pair",
    "tight-H",
    "tight-F",
    "tight-M3",
    "M3-A",
    "guard-A",
    "tight-A",
)
PAIRS = [
    (m, c)
    for m in ("M0", "M4-M", "guard-H", "guard-arc", "adaptive-pair", "tight-H")
    for c in ("H", "M0", "M4-M")
    if m != c
] + [
    ("M4-M", "M3"),
    ("M4-M", "M4-F"),
    ("guard-H", "guard-M3"),
    ("guard-H", "guard-F"),
    ("tight-H", "tight-M3"),
    ("tight-H", "tight-F"),
    ("guard-arc", "guard-pair"),
    ("adaptive-pair", "guard-pair"),
    ("guard-arc", "guard-H"),
    ("tight-H", "guard-H"),
    ("M4-M", "M3-A"),
    ("guard-H", "guard-A"),
    ("tight-H", "tight-A"),
    ("guard-A", "guard-M3"),
    ("guard-A", "guard-F"),
    ("guard-arc", "guard-A"),
    ("adaptive-pair", "guard-A"),
]


def raw_layout(o):
    points = np.asarray(o["points_1024x512"])
    if len(points) % 2 or o["matterport_links_zero_based"] != [
        [i, i + 1] for i in range(0, len(points), 2)
    ]:
        raise ValueError("Unrecognized order")
    a = points[0::2]
    b = points[1::2]
    if not ((a[:, 0] == b[:, 0]) & (a[:, 1] < b[:, 1]) & (b[:, 1] > 256)).all():
        raise ValueError("Not paired")
    az = 2 * np.pi * (a[:, 0] / 1024 - 0.5)
    d = 1 / np.tan(np.pi * (b[:, 1] / 512 - 0.5))
    h = 1 + d * np.tan(np.pi * (0.5 - a[:, 1] / 512))
    return Layout(np.column_stack((d * np.sin(az), -d * np.cos(az))), h)


def check_separation(training, test):
    for field in ("object_id", "worker_id"):
        if {r[field] for r in training} & {r[field] for r in test}:
            raise ValueError("Not disjoint")
    for pool in (training, test):
        if len({(r["worker_id"], r["image_code"]) for r in pool}) != len(pool):
            raise ValueError("Duplicate person-image")


def crossed(pairs, draws=DRAWS):
    """Sensitivity conditional on fixed layouts. Reuse each observer weight across all images."""
    if not pairs:
        return None
    people = sorted({p for _, values in pairs for p in values})
    builds = sorted({i.split("-")[0] for i, _ in pairs})
    rng = np.random.default_rng(SEED)
    person = dict(zip(people, rng.exponential(size=(len(people), draws))))
    building = dict(zip(builds, rng.exponential(size=(len(builds), draws))))
    total = np.zeros((draws, 2))
    weight = np.zeros(draws)
    for name, items in pairs:
        w = np.array([person[r] for r in items])
        b = building[name.split("-")[0]]
        total += (w.T @ np.asarray(list(items.values()))) * (b / w.sum(axis=0))[:, None]
        weight += b
    q = np.quantile(total / weight[:, None], [0.025, 0.975], axis=0)
    return dict(iou=q[:, 0].tolist(), sb=q[:, 1].tolist())


def observed_differences(pairs):
    diffs = []
    for name, values in pairs:
        a = np.array(list(values.values()))
        diffs.append(dict(image=name, iou=float(a[:, 0].mean()), sb=float(a[:, 1].mean())))
    return {
        **describe(diffs),
        "pairs": sum(len(v) for _, v in pairs),
        "crossed": crossed(pairs),
        "people": len({p for _, v in pairs for p in v}),
    }


def checked_sources(root, project, out):
    inventory, catalog = load_references(root)
    training = [s for s in inventory.values() if s["origin"] == "v1"]
    test = [s for s in inventory.values() if s["origin"] == "new"]
    check_separation(training, test)
    with gzip.open(root / "analysis_input/data.json.gz", "rt", encoding="utf-8") as f:
        data = json.load(f)
    if data["coordinate_frame"] != "1024x512":
        raise ValueError("Projection drift")
    objects = {v["object_id"]: v for v in data["objects"]}
    if len(objects) != len(data["objects"]):
        raise ValueError("Duplicate release object")
    del data

    def draw(r):
        x = objects[r["object_id"]]
        if (
            any(x[k] != r[k] for k in ("image_code", "worker_id", "condition"))
            or x["condition"] != "manual"
            or x["main_consensus_gate"]["status"] != "main_candidate"
            or not x["independent_vote_eligible"]
            or x["geometry"]["status"] != "surface_valid"
        ):
            raise ValueError("Not an independent manual observation under the release rules")
        return raw_layout(x)

    all_rings = defaultdict(set)
    all_corners = defaultdict(set)
    observed = {}
    used = set()
    for split in ("development", "reserved"):
        raw = desktop("arc", project, split, "straighten")
        fixed = json.loads((out / split / "straighten.json").read_text(encoding="utf-8"))
        extra = json.loads((out / ("controls_" + split + ".json")).read_text(encoding="utf-8"))[
            "straighten"
        ]
        for s, v in zip(raw["samples"], fixed["samples"], strict=True):
            image = s["image"]
            if image != v["image"] or image in observed or s["n"] != v["n"]:
                raise ValueError("Wrong team")
            if s["methods"]["M0"].get("xy") != v["methods"]["M0"].get("xy"):
                raise ValueError("Changed F")
            for t in s["calibration"]:
                r = inventory[t["record"]]
                if r["origin"] != "v1" or r["image_code"] != image or r["object_id"] in used:
                    raise ValueError("Unexpected input")
                used.add(r["object_id"])
                g = draw(r)
                if not np.allclose(t["xy"], g.p, rtol=0, atol=1e-9) or not np.allclose(
                    t["heights"], g.h, rtol=0, atol=1e-9
                ):
                    raise ValueError("Project and released geometry differ")
                all_rings[image].add(canonical(g.p))
                all_corners[image].update(map(tuple, g.p))
            v["methods"].update(extra[image])
            layout = {}
            for name in OPTIONS:
                q = delivered(v, name)
                if q["status"] == "ok":
                    layout[name] = (q["xy"], q["heights"])
            observed[image] = dict(
                split=split, target=(v["reference"]["id"], v["reference"]["version"]), layout=layout
            )
    if used != {r["object_id"] for r in training}:
        raise ValueError("Source coverage mismatch")
    groups = defaultdict(list)
    shared = 0
    same = 0
    for r in test:
        image = r["image_code"]
        if image not in observed:
            continue
        pair = (r["reference_id"], r["reference_version"])
        if pair != observed[image]["target"]:
            raise ValueError("Different targets")
        x = draw(r)
        same_point = any(tuple(p) in all_corners[image] for p in x.p)
        shared += int(same_point)
        same += int(canonical(x.p) in all_rings[image])
        groups[image].append(
            (
                r["worker_id"],
                x.p,
                x.h,
                {k: float(r[field]) for k, field in SAVED.items()},
                same_point,
            )
        )
    jobs = [
        dict(
            image=image, **observed[image], catalog=catalog[observed[image]["target"]], test=records
        )
        for image, records in sorted(groups.items())
    ]
    info = dict(
        source=len(training),
        external=len(test),
        sharedImages=len(groups),
        sharedRecords=sum(map(len, groups.values())),
        sharedFloor=same,
        sharedCorner=shared,
        sourcePeople=len({r["worker_id"] for r in training}),
        externalPeople=len({r["worker_id"] for r in test}),
        linkedPeople=len({p for x in groups.values() for p, *_ in x}),
    )
    return jobs, info


def score(job):
    target = Layout.from_catalog(job["catalog"])
    layouts = {k: Layout(*z) for k, z in job["layout"].items()}
    errors = []
    omit = set()
    panel = defaultdict(dict)
    for person, p, h, saved, repeated in job["test"]:
        if repeated:
            omit.add(person)
        blind = Layout(p, h)
        test = metrics(blind, target)
        errors.append(max(abs(test[k] - saved[k]) for k in SAVED))
        cache = {}
        for method, room in layouts.items():
            key = room.p.tobytes()
            if key not in cache:
                intersection = room.shape.intersection(blind.shape).area
                iou = intersection / (room.shape.area + blind.shape.area - intersection)
                sb = (room.spherical_to(blind) + blind.spherical_to(room)) * 0.5
                cache[key] = (iou, sb)
            panel[method][person] = cache[key]
    if max(errors) > 1e-6:
        raise ValueError("External annotation calibration failure")
    return job["split"], job["image"], len(errors), max(errors), dict(panel), omit


def summarize_rows(rows, part, table):
    selected = [r for r in rows if r[0] == part]
    result = dict(
        images=len(selected),
        observations=sum(r[2] for r in selected),
        maximumCalibration=max(r[3] for r in selected),
        summary={},
    )
    for m, c in PAIRS:
        pairs = []
        independent = []
        for _, image, count, err, panel, omit in selected:
            if m not in panel or c not in panel:
                continue
            if panel[m].keys() != panel[c].keys():
                raise ValueError("Not paired")
            data = {p: np.subtract(v, panel[c][p]) for p, v in panel[m].items()}
            pairs.append((image, data))
            if data.keys() - omit:
                independent.append((image, {p: v for p, v in data.items() if p not in omit}))
            delta = np.mean(list(data.values()), axis=0)
            table.append(
                dict(
                    subset=part,
                    image=image,
                    n=count,
                    method=m,
                    control=c,
                    iou=delta[0],
                    sb=delta[1],
                )
            )
        result["summary"][m + "/" + c] = observed_differences(pairs)
        result.setdefault("noSharedCorner", {})[m + "/" + c] = observed_differences(independent)
    return result


def run(root, project, out, workers):
    jobs, info = checked_sources(root, project, out)
    print(info, flush=True)
    rows = []
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for item in pool.map(score, jobs):
            rows.append(item)
            if len(rows) % 30 == 0:
                print(len(rows), "scored", flush=True)
    table = []
    result = {k: summarize_rows(rows, k, table) for k in ("development", "reserved")}
    result["audit"] = info
    target = out / "observers.json"
    if target.exists():
        previous = json.loads(target.read_text(encoding="utf-8"))
        for split in ("development", "reserved"):
            for k, v in previous[split]["summary"].items():
                if result[split]["summary"][k] != v:
                    raise ValueError("Changed external comparison")
    target.write_text(embed(result), encoding="utf-8")
    write_table(out / "observers.csv", list(table[0]), table)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--project", type=Path, required=True)
    p.add_argument("--references", type=Path, required=True)
    p.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    p.add_argument("--jobs", type=int, default=5)
    a = p.parse_args()
    run(a.references, a.project, a.out, a.jobs)
