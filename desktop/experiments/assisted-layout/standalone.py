"""Stand-alone replay. Read the same historical ledger, never another fit or score."""
import os

for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import json, subprocess, argparse
from pathlib import Path
import numpy as np
from delivery import embed, write_table
from pipeline import desktop
from assembly import abstract
from whole import profile
from replay_whole import LIMIT, TARGET, geometry_key
from review import prepare
from replay_people import DEFAULT
from replay_whole import Whole, structure, augment, finish, contours, shape_class, SIM
from turn_bounds import observed
from stress import make_case, SCENARIOS


def independent(s):
    if s["cohort"] == "actual":
        raise ValueError("Simulation only")
    info = prepare(s)
    if info["reason"] not in (None, "aligned"):
        return None
    q = abstract({**s, "methods": {}})
    same = structure(info["public"])
    a = Whole(q, "four", same)
    fixed = info["reason"] == "aligned"
    # Axis and wall midpoints derive directly from F; not from a fitted layout.
    seed = a.coordinates(a.start)[0].tolist()
    # Exact orthogonality of the submissions says nothing about whether the
    # tool preserved the hand evidence. Only pre-admit a checked baseline.
    old = []
    if fixed:
        xy = q["frame"]["xy"]
        if profile(a, *a.measure([xy]))["base"][0] <= LIMIT:
            old = [dict(name="aligned", xy=xy)]
    return q, dict(
        same=same,
        aligned=fixed,
        seed=q["frame"]["xy"] if fixed else seed,
        original=old,
        domain="four",
        conflict=a.conflict,
    )


def coalitions(gap, same, quota):
    """Try the closest supporters around each solution, then their one-swap neighbours."""
    ids = np.flatnonzero(same)
    if len(ids) < quota:
        return
    order = ids[np.argsort(gap[:, ids], axis=1, kind="stable")]
    candidates = np.argsort(np.take_along_axis(gap, order, axis=1)[:, quota - 1], kind="stable")
    found = set()
    for row in candidates:
        block = tuple(sorted(order[row, :quota]))
        if block not in found:
            found.add(block)
            yield int(row), block
    best = int(candidates[0])
    chosen = order[best, :quota]
    for out in reversed(chosen):
        for other in order[best, quota:]:
            block = tuple(sorted([k for k in chosen if k != out] + [other]))
            if block not in found:
                found.add(block)
                yield best, block


def search(inputs):
    q, t = inputs
    if q["methods"]:
        raise ValueError("Comparator passed to the direct fit")
    if t["conflict"] and not t["aligned"]:
        return dict(requests=[], misses=[t["conflict"]], names=[])
    job = augment(inputs)
    if t.get("single") or t["aligned"] or not job["requests"] or 2 * t["same"].sum() <= q["n"]:
        return job
    a = Whole(q, t["domain"], t["same"])
    plans = [item["xy"] for item in job["requests"]]
    m, f = a.measure(plans)
    flags = profile(a, m, f)
    good = np.flatnonzero(flags["base"] <= LIMIT)
    if flags["strict"].any() or not len(good):
        return job
    # Multiple groups of complete ballots can preserve the same structural
    # majority. Only rearrange the *witnesses*, never the actual electorate.
    a.level = "whole"
    gaps = np.maximum(m - a.manual.peer, f - a.submitted.peer)
    by_seat = np.stack([gaps[:, col].max(1) for col in a.seat_columns], axis=1)
    job["restarts"] = 0
    for ix, group in coalitions(by_seat[good], a.same, a.quota):
        job["restarts"] += 1
        c = np.concatenate([a.seat_columns[j] for j in group])
        x = a.epigraph(a.seed(plans[good[ix]]), c)
        if x is None or x["t"] > TARGET:
            continue
        alt = augment((q, {**t, "seed": x["xy"]}))
        material = [
            ("witness", {**job["requests"][0], "xy": x["xy"]}),
            *zip(alt["names"], alt["requests"], strict=True),
        ]
        seen = {geometry_key(v) for v in plans}
        for name, item in material:
            k = geometry_key(item["xy"])
            if k in seen:
                continue
            seen.add(k)
            job["requests"].append(item)
            job["names"].append("restart-" + name)
        job["misses"].extend(alt["misses"])
        break
    return job


def summarize(s, v):
    t = observed(s) if s["frame"] else None
    w = v.get("entry", {})
    return dict(
        image=s["image"],
        cohort=s["cohort"],
        n=s["n"],
        applied=s["applied"],
        count=s["selectedCount"],
        closed=bool(s["frame"]),
        reason=v.get("cause", s["reason"]),
        changed=s["changedGroups"],
        alert=t and t["flag"],
        grade=v.get("grade", "skip"),
        safe=v.get("total", 0),
        admitted=v.get("allowed", 0),
        full=v.get("structure"),
        failed=v.get("failed"),
        rule=w.get("name"),
        **{
            k: w.get(k)
            for k in (
                "T",
                "Tplus",
                "whole",
                "M",
                "F",
                "risk",
                "maxRisk",
                "majority",
                "right",
                "ground",
                "shift",
            )
        },
        short=w.get("motion", {}).get("shortCount"),
        preserved=w.get("motion", {}).get("shortOK")
    )


def batch(samples, pool, check_contour=True, single=False):
    ordered = {}
    todo = []
    for s in samples:
        k = s["image"]
        fit = independent(s)
        if not fit:
            ordered[k] = dict(grade="skip", cause=prepare(s)["reason"])
        else:
            fit[1]["single"] = single
            todo.append((s, fit))
    for i in range(0, len(todo), 16):
        part = todo[i : i + 16]
        proposals = list(pool.map(search, [x for _, x in part]))
        audits = desktop(
            "audit",
            payload=[
                dict(ring=s["ring"], proposals=p["requests"])
                for (s, x), p in zip(part, proposals, strict=True)
            ],
        )
        for (s, x), job, checks in zip(part, proposals, audits, strict=True):
            v = finish(*x, job, checks)
            v["restarts"] = job.get("restarts", 0)
            if v["total"]:
                people = prepare(s)["public"]["people"]
                if s["cohort"] == "straighten" and check_contour:
                    score = contours(
                        s,
                        dict(origin=s["frame"]["xy"], direct=v["plans"][v["entry"]["index"]]["xy"]),
                    )
                else:
                    score = [None] * s["n"]
                for a, p, metric in zip(v["people"], people, score, strict=True):
                    a["category"] = shape_class(p, len(s["support"]))
                    a["contour"] = metric
            ordered[s["image"]] = v
    if len(ordered) != len(samples):
        raise ValueError("Team key collision")
    return {
        s["image"]: dict(**ordered[s["image"]], summary=summarize(s, ordered[s["image"]]))
        for s in samples
    }


def artificial(votes):
    script = Path(__file__).with_name("stress_inputs.ts")
    data = json.loads(
        subprocess.run(
            ["node", "--disable-warning=ExperimentalWarning", str(script), "--trace"],
            input=embed(votes).encode(),
            stdout=subprocess.PIPE,
            check=True,
        ).stdout
    )["samples"]
    for i, s in enumerate(data):
        s.update(image=str(i), cohort="straighten")
    return data


def run_stress(pool, root, repeats):
    # Previously unseen synthetic random draws. Hide the generating scenario,
    # evaluate the same click arrays under two different causes of shared tilt.
    table = []
    for kind in SCENARIOS:
        if kind == "bias5":
            continue
        for n in (5, 15):
            a = [make_case(kind, n, i + 3000) for i in range(repeats)]
            samples = artificial([r["votes"] for r in a])
            v = batch(samples, pool, check_contour=False)
            for x, s in zip(a, samples, strict=True):
                r = v[s["image"]]
                e = dict(
                    scenario=kind, draw=x["index"], voteCount=len(x["votes"][0]), **r["summary"]
                )
                if r.get("total"):
                    if r["entry"]["proof"]["heightMax"] or r["entry"]["motion"]["shortViolation"]:
                        raise ValueError("Unsafe stress output")
                table.append(e)
                if kind == "slant5":
                    twin = make_case("bias5", n, x["index"])
                    if twin["votes"] != x["votes"]:
                        raise ValueError("Different observed shape")
                    table.append({**e, "scenario": "bias5"})
            print(kind, n, dict(Counter(t["grade"] for t in v.values())), flush=True)
    write_table(root / "stress_whole.csv", list(table[0]), table)


def run(args):
    args.out.mkdir(exist_ok=True, parents=True)
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        if args.panel == "synthetic":
            return run_stress(pool, args.out, args.repeats)
        for panel in SIM if args.panel == "all" else [args.panel]:
            rows = {}
            for split in ("development", "reserved"):
                data = desktop("ballots", args.project, split, panel)
                results = batch(data["samples"], pool, single=args.single_start)
                if rows.keys() & results.keys():
                    raise ValueError("Repeated team")
                rows.update(results)
                print(
                    panel,
                    split,
                    len(rows),
                    dict(Counter(v["grade"] for v in rows.values())),
                    flush=True,
                )
            table = [t["summary"] for t in rows.values()]
            suffix = "_single_start" if args.single_start else "_direct"
            write_table(args.out / (panel + suffix + ".csv"), list(table[0]), table)
            if not args.single_start:
                (args.out / (panel + suffix + ".json")).write_text(embed(rows), encoding="utf8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path)
    ap.add_argument("--out", type=Path, default=DEFAULT)
    ap.add_argument("--panel", choices=(*SIM, "all", "synthetic"), default="straighten")
    ap.add_argument("--jobs", type=int, default=6)
    ap.add_argument("--repeats", type=int, default=24)
    ap.add_argument(
        "--single-start",
        action="store_true",
        help="Disable alternative majority restarts; CSV ablation only",
    )
    args = ap.parse_args()
    if not args.project and args.panel != "synthetic":
        ap.error("--project is required for historical replay")
    run(args)
