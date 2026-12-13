"""Sensitivity of a fixed-ring election to person order. No new structural voting."""
import numpy as np
from ballots import TIE
from whole import Whole, decide, profile


def validate(order, n):
    if sorted(order) != list(range(n)):
        raise ValueError("Not a one-to-one order")


def relabel(job, order, reverse=False):
    """Map new position -> original position. Leave the order of wall corners alone."""
    q, b = job
    validate(order, q["n"])
    inverse = np.argsort(order)
    groups = []
    for g in q["ledger"]:
        sources = [dict(p, person=int(inverse[p["person"]])) for p in g["sources"]]
        if reverse:
            sources.reverse()
        else:
            sources.sort(key=lambda z: z["person"])
        groups.append(dict(sources=sources))
    return {**q, "ledger": groups}, {**b, "same": np.asarray(b["same"])[list(order)]}


def canonical(job):
    """Use only solver-visible evidence. Equal keys are indistinguishable in the solver."""
    q, b = job
    keys = [[] for _ in range(q["n"])]
    for i, g in enumerate(q["ledger"]):
        for p in g["sources"]:
            keys[p["person"]].append((i, tuple(p["m"]), tuple(p["f"])))
    order = sorted(range(q["n"]), key=lambda j: (keys[j], bool(b["same"][j])))
    return relabel(job, order), order


def restore(people, order):
    validate(order, len(people))
    if [p["seat"] for p in people] != list(range(1, len(people) + 1)):
        raise ValueError("Unknown ballot order")
    return [dict(people[idx], seat=j + 1) for j, idx in enumerate(np.argsort(order))]


def compare_fixed(original, changed, order, result):
    """Do not confuse changed search outcomes with changing anyone's score."""
    plans = [p["xy"] for p in result["plans"]]

    def matrix(job):
        q, b = job
        a = Whole(q, "four", b["same"])
        m, f = a.measure(plans)
        v = profile(a, m, f)
        from replay_whole import common_grade

        grade, allowed = common_grade(v)
        if grade != result["grade"]:
            raise ValueError("Different grade for a fixed bank")
        x = decide(m, f, a.manual.seats, allowed)
        return allowed, x, v["openBoth"]

    allowed, old, backs = matrix(original)
    keep, new, same = matrix(changed)
    if not np.array_equal(allowed, keep) or not np.array_equal(backs[:, order], same):
        raise ValueError("Different support for identical layouts")
    error = float(np.abs(old["risk"][:, order] - new["risk"]).max())
    i = result["entry"]["index"]
    if i != old["robust"]:
        raise ValueError("Cannot reproduce the original winner")
    other = new["robust"]
    regret = float(old["risk"][other].mean() - old["risk"][i].mean())
    return dict(
        riskError=error, differentScores=error > TIE, fixedTie=other != i, fixedExcess=regret
    )


def compare_search(job, base, new, order):
    from anchors import angles, PX
    from solver import wrap

    q, info = job
    out = dict(
        changed=base["grade"] != new["grade"],
        supportsChanged=None,
        ground=None,
        shift=None,
        riskDifference=None,
        largestLoss=None,
        movedSeats=None,
    )
    if base["grade"] != "whole" or new["grade"] != "whole":
        return out
    h = np.asarray(q["frame"]["heights"])
    y = np.column_stack((h - 1, -np.ones(len(h))))
    plans = [np.asarray(t["plans"][t["entry"]["index"]]["xy"]) for t in (base, new)]
    (a, el), (u, v) = [angles(p, y) for p in plans]
    shift = PX * np.hypot(wrap(a - u)[:, None], el - v)
    people = restore(new["people"], order)
    panel = Whole(q, "four", info["same"])
    m, f = panel.measure(plans)
    audit = profile(panel, m, f)
    if not audit["strict"].all() or not np.array_equal(
        audit["openBoth"][1], [p["backs"] for p in people]
    ):
        raise ValueError("Seat evidence no longer matches")
    if not np.allclose(panel.manual.seats @ m[1], [p["M"] for p in people], atol=1e-9, rtol=0):
        raise ValueError("Wrong person after undoing order")
    # A common comparison set prevents attributing a change in the best
    # alternatives to a change in the winner.
    combined = {
        tuple(np.asarray(p["xy"]).ravel()): p["xy"] for t in (base, new) for p in t["plans"]
    }
    a, b = panel.measure(list(combined.values()))
    loss = np.stack(
        [
            (np.maximum(x - a, z - b) @ panel.manual.seats.T).max(axis=0)
            for x, z in zip(m, f, strict=True)
        ]
    )
    difference = loss[1] - loss[0]
    moves = int(np.count_nonzero(audit["openBoth"][0] != audit["openBoth"][1]))
    return dict(
        changed=False,
        supportsChanged=bool(moves),
        movedSeats=moves,
        ground=float(np.linalg.norm(plans[0] - plans[1], axis=1).max()),
        shift=float(shift.max()),
        riskDifference=float(difference.mean()),
        largestLoss=float(difference.max()),
    )


def run(args):
    from concurrent.futures import ProcessPoolExecutor
    from collections import Counter
    import json
    from replay_people import check_replay
    from delivery import write_table
    from standalone import independent, search
    from replay_whole import finish
    from pipeline import desktop

    def read(name):
        return json.loads((args.out / (name + ".json")).read_text(encoding="utf8"))

    original = read("straighten")
    primary = read("straighten_direct")
    ref = {s["image"]: s for s in original["teams"]}
    ids = {s["image"]: s["index"] for s in read("local/straighten")}
    rows = []
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        for split in ("development", "reserved"):
            data = desktop("ballots", args.project, split, "straighten")
            if any(data[k] != original[k] for k in ("version", "algorithm")):
                raise ValueError("Source changed")
            queue = []
            for s in data["samples"]:
                name = s["image"]
                check_replay(ref[name], s, ids[name])
                job = independent(s)
                old = primary[name]
                if job is None:
                    if old["grade"] != "skip":
                        raise ValueError("Different eligibility")
                    continue
                order = list(reversed(range(s["n"])))
                other = relabel(job, order, reverse=True)
                normal, index = canonical(job)
                again, _ = canonical(other)
                if normal[0] != again[0] or not np.array_equal(normal[1]["same"], again[1]["same"]):
                    raise ValueError("Canonical evidence depends on order")
                for mode, altered, positions in (
                    ("reverse", other, order),
                    ("canonical", normal, index),
                ):
                    queue.append((mode, s, job, altered, positions))
            for i in range(0, len(queue), 18):
                chunk = queue[i : i + 18]
                jobs = list(pool.map(search, [r[3] for r in chunk]))
                probes = [
                    dict(ring=s["ring"], proposals=j["requests"])
                    for (_, s, *_), j in zip(chunk, jobs, strict=True)
                ]
                checked = desktop("audit", payload=probes)
                for (mode, s, job, altered, positions), j, check in zip(
                    chunk, jobs, checked, strict=True
                ):
                    name = s["image"]
                    old = primary[name]
                    rec = finish(*altered, j, check)
                    fixed = (
                        compare_fixed(job, altered, positions, old)
                        if old.get("total")
                        else dict(
                            riskError=None, differentScores=None, fixedTie=None, fixedExcess=None
                        )
                    )
                    metric = compare_search(job, old, rec, positions)
                    rows.append(
                        dict(
                            image=name,
                            mode=mode,
                            n=s["n"],
                            before=old["grade"],
                            after=rec["grade"],
                            **fixed,
                            **metric
                        )
                    )
                print(
                    split, len(rows), Counter((r["mode"], r["changed"]) for r in rows), flush=True
                )
    if len(rows) != 2 * sum(t["grade"] != "skip" for t in primary.values()):
        raise ValueError("Incomplete order assessment")
    write_table(args.out / "orders.csv", list(rows[0]), rows)


if __name__ == "__main__":
    import argparse
    from pathlib import Path

    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path("dist/agreement"))
    ap.add_argument("--jobs", type=int, default=6)
    run(ap.parse_args())
