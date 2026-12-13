"""Re-run the entire simulation with one distinct first submission left out.

This diagnostic changes structure, quorum, peer baselines, heights and available
alternatives. It is separate from the fixed-pool participation inequality.
"""
import os

for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from collections import Counter, defaultdict
import argparse, json
import numpy as np
from solver import unit_vectors
from ballots import angular, Panel
from assembly import abstract
from replay_people import DEFAULT, check_replay, identity
from standalone import batch
from pipeline import desktop
from withheld import overlaps, validate
from delivery import write_table, embed
from review import seats_for


def correspondence(before, after, seat):
    """Map full-ring index to reduced-ring index by unchanged remaining source pairs."""
    if len(before) != len(after) + 1 or not 1 <= seat <= len(before):
        raise ValueError("Wrong withheld seat")

    def groups(p):
        table = defaultdict(set)
        for j, z in enumerate(p):
            for m in z["marks"]:
                if m["corner"]:
                    table[m["corner"]].add((j, m["index"]))
        return [frozenset(table[i]) for i in range(1, max(table, default=0) + 1)]

    a = groups(before[: seat - 1] + before[seat:])
    b = groups(after)
    if not a or len(a) != len(b) or len(set(a)) != len(a) or set(a) != set(b):
        return None
    perm = [b.index(g) for g in a]
    delta = (np.roll(perm, -1) - perm) % len(b)
    return perm if np.all(delta == 1) or np.all(delta == len(b) - 1) else None


def rays(x, h):
    y = np.column_stack((np.asarray(h) - 1, -np.ones(len(h)))).ravel()
    v, _ = unit_vectors(np.repeat(x, 2, axis=0), y)
    return v.reshape(-1, 2, 3)


def nearest(plans, origin, heights, support):
    """Use the ordinary M3 Huber loss to rank only candidates already in C."""
    base = rays(origin, heights)

    def loss(i):
        x = rays(plans[i]["xy"], heights)
        z = angular(x, base) / (1024.0 / 360.0)
        return np.average(np.where(z <= 1, z * z / 2, z - 0.5).mean(1), weights=support)

    return min((i for i, p in enumerate(plans) if p["strict"]), key=loss)


def influence(q, seat, full, h_full, reduced, h_reduced):
    """Re-election differences. For each contrast hold the source fixed across *all* terms."""
    m = Panel(q, q["n"])
    f = Panel(q, q["n"], submitted=True)
    who = m.people == seat - 1
    if not np.any(who):
        raise ValueError("No matched personal evidence")
    targets = np.stack([m.units[who], f.units[who]])

    def project(x, h):
        return rays(x, h)[m.corner[who]]

    def loss(x, h):
        return angular(project(x, h), targets).mean(2)

    d = [loss(x, h_full) - loss(y, h_reduced) for x, y in zip(full, reduced, strict=True)]

    def values(k, diff):
        a, b = diff
        return {
            k + "M": float(a.mean()),
            k + "F": float(b.mean()),
            k + ("Low" if k else "low"): float(np.minimum(a, b).mean()),
            k + ("High" if k else "high"): float(np.maximum(a, b).mean()),
        }

    a = full[0]
    b = reduced[0]
    result = values("", d[0])
    result.update(
        displacement=float(angular(project(a, h_full), project(b, h_reduced)).mean()),
        maxGround=float(np.linalg.norm(np.asarray(a) - b, axis=1).max()),
    )
    if len(d) == 1:
        return result
    # Symmetric two-factor decomposition, not hypothetical eligible layouts.
    ground = 0.5 * (d[0] + loss(a, h_reduced) - loss(b, h_full))
    for key, diff in (
        ("floor", ground),
        ("height", d[0] - ground),
        ("ordinary", d[1]),
        ("closest", d[2]),
        ("vsOrdinary", d[0] - d[1]),
        ("vsClosest", d[0] - d[2]),
    ):
        result.update(values(key, diff))
    result["ordinaryFloorShift"] = float(
        np.linalg.norm(np.asarray(full[1]) - reduced[1], axis=1).max()
    )
    return result


def assessment(q, seat, full, h_full, reduced, h_reduced):
    return influence(q, seat, [full], h_full, [reduced], h_reduced)


def contrasts(v, frame, support):
    closest = nearest(v["plans"], frame["xy"], frame["heights"], support)
    return [v["plans"][v["entry"]["index"]]["xy"], frame["xy"], v["plans"][closest]["xy"]]


def compare(t, original, train, dropped, seat, q):
    was = original["grade"] == "whole"
    now = dropped["grade"] == "whole"
    check = bool(t["original"]) and bool(train["frame"])
    perm = correspondence(t["people"], seats_for(train), seat) if check else None
    s = dict(
        image=t["image"],
        seat=seat,
        n=train["n"],
        before=original["grade"],
        after=dropped["grade"],
        reason=dropped["summary"]["reason"],
        beforeClosed=bool(t["original"]),
        afterClosed=bool(train["frame"]),
        sameOrder=(perm is not None) if check else None,
        beforeCount=t["selectedCount"],
        afterCount=train["selectedCount"],
        backed=None,
        category=None,
        M=None,
        F=None,
        low=None,
        high=None,
        displacement=None,
        maxGround=None,
    )
    if was:
        p = original["people"][seat - 1]
        s.update(backed=p["backs"], category=p["category"])
    if was and now and perm is not None:
        a = contrasts(original, t["original"], t["support"])
        b = contrasts(dropped, train["frame"], train["support"])
        effects = influence(
            q,
            seat,
            a,
            t["original"]["heights"],
            [np.asarray(p)[perm] for p in b],
            np.asarray(train["frame"]["heights"])[perm],
        )
        s.update({k: effects[k] for k in ("M", "F", "low", "high", "displacement", "maxGround")})
        s["effects"] = dict(image=t["image"], seat=seat, **effects)
    return s


def run(args):
    out = args.out
    read = lambda k: json.loads((out / (k + ".json")).read_text(encoding="utf8"))
    source = read("straighten")
    saved = {t["image"]: t for t in source["teams"]}
    index = {t["image"]: t["index"] for t in read("local/straighten")}
    full = read("straighten_direct")
    records = []
    effects = []
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        for split in ("development", "reserved"):
            raw = desktop("ballots", args.project, split, "straighten")
            if raw["version"] != source["version"] or raw["algorithm"] != source["algorithm"]:
                raise ValueError("Changed desktop")
            original = {s["image"]: s for s in raw["samples"]}
            for k, s in original.items():
                check_replay(saved[k], s, index[k])
            for building in raw["buildings"]:
                rows = desktop("withheld-ballots", args.project, split, building)
                if not rows:
                    continue
                repeats = overlaps(rows)
                group = Counter()
                kept = set()
                for i, row in enumerate(rows):
                    k = row["image"]
                    s = row["train"]
                    group[k] += 1
                    all_ids = index[k]
                    ix = group[k]
                    if all_ids[: ix - 1] + all_ids[ix:] != identity(s):
                        raise ValueError(
                            "Another person's source pair changed or the wrong member was dropped"
                        )
                    if (k, ix) in kept:
                        raise ValueError("Duplicate fold")
                    kept.add((k, ix))
                    s.update(image=f"{k}/{ix}", cohort="straighten")
                    if row["test"]["xy"] != original[k]["calibration"][ix - 1]["xy"]:
                        raise ValueError("Wrong withheld version")
                    row.update(seat=ix, overlap={l: c[i] for l, c in repeats.items()})
                # No full-team solver result, test observation, or member identifiers
                # are supplied to the worker. Only the reduced team is re-optimized.
                for i in range(0, len(rows), 48):
                    part = rows[i : i + 48]
                    result = batch([t["train"] for t in part], pool, check_contour=False)
                    for item in part:
                        k = item["image"]
                        s = item["train"]
                        q = abstract(original[k]) if full[k]["grade"] == "whole" else None
                        report = compare(saved[k], full[k], s, result[s["image"]], item["seat"], q)
                        if "effects" in report:
                            effects.append(report.pop("effects"))
                        records.append(dict(**report, **item["overlap"]))
                print(building, len(rows), "folds", len(records), "total", flush=True)
    validate(records, {k: t["n"] for k, t in saved.items()})
    if len(effects) != sum(f["M"] is not None for f in records):
        raise ValueError("Unmatched fold")
    write_table(out / "influence.csv", list(effects[0]), effects)
    write_table(out / "removal.csv", list(records[0]), records)
    (out / "removal.json").write_text(embed(records), encoding="utf8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=DEFAULT)
    ap.add_argument("--jobs", type=int, default=7)
    run(ap.parse_args())
