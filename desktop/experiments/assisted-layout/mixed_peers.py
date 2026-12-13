"""Sensitivity to *other* people's choice of source at each corner.
Keep the direct winner and any stronger witness distinct. Never alter a structural vote.
"""
import os

for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"
from copy import deepcopy
from pathlib import Path
import json, argparse
import numpy as np
from concurrent.futures import ProcessPoolExecutor
from ballots import angular, NUM
from whole import Whole, profile, decide
from standalone import independent, coalitions
from replay_whole import TARGET, SIM
from assembly import frame_for
from review import certificate
from replay_people import DEFAULT, check_replay
from delivery import embed, write_table
from pipeline import desktop


def conservative(a):
    b = deepcopy(a)
    for p in (b.manual, b.submitted):
        for g in p.groups:
            left = angular(p.units[g, None], a.manual.units[g][None]).mean(-1)
            right = angular(p.units[g, None], a.submitted.units[g][None]).mean(-1)
            values = np.minimum(left, right)[~np.eye(len(g), dtype=bool)].reshape(len(g), -1)
            p.peer[g] = np.median(values, axis=1)
        p.budget = p.weights @ p.peer
        p.target = p.budget[p.active]
    b.level = "whole"
    return b


def identify(a, plans):
    return profile(a, *a.measure(plans))


def mixed_solve(inputs):
    q, same, ring, v = inputs
    if v["grade"] != "whole":
        raise ValueError("Check whole-room cases separately")
    a = Whole(q, "four", same)
    b = conservative(a)
    plans = [x["xy"] for x in v["plans"]]
    winner = v["entry"]["index"]
    m, f = b.measure(plans)
    d = profile(b, m, f)
    keep = np.flatnonzero(d["strict"])
    gain = d["joint"][winner]
    seat = d["openBoth"][winner]
    out = dict(
        support=int(seat.sum()),
        quota=b.quota,
        n=b.manual.n,
        who=(np.flatnonzero(seat) + 1).tolist(),
        individual=gain.tolist(),
        passes=bool(d["strict"][winner]),
        original=int(len(keep)),
        probes=0,
        witness=None,
    )
    if out["passes"] or v["entry"]["name"] == "aligned":
        return out
    # Withhold these stronger checks from the main search. A separate
    # feasibility witness may still exist even if its original winner fails.
    attempts = []
    if not len(keep):
        gaps = np.maximum(m - b.manual.peer, f - b.submitted.peer)
        raw = np.stack([gaps[:, k].max(1) for k in b.seat_columns], 1)
        i = np.maximum(d["extra"], d["whole"]).argmin()
        u = b.epigraph(b.seed(plans[i]))
        if u is not None and u["t"] <= TARGET:
            attempts.append(u["xy"])
        if not attempts:
            for j, group in coalitions(raw, b.same, b.quota):
                out["probes"] += 1
                subset = np.concatenate([b.seat_columns[k] for k in group])
                u = b.epigraph(b.seed(plans[j]), subset)
                if u is not None and u["t"] <= TARGET:
                    attempts.append(u["xy"])
                    break
    test = plans + attempts
    if attempts or len(keep):
        m, f = b.measure(test)
        allowed = np.flatnonzero(profile(b, m, f)["strict"])
        if len(allowed):
            j = decide(m, f, b.manual.seats, allowed)["robust"]
            b.target = TARGET
            b.coalition = b.supporters(test[j])
            p = b.polish(test, j)
            if p is not None:
                attempts.append(p)
    if attempts:
        caps = frame_for(q, "four")["limits"]
        items = desktop(
            "audit",
            payload=[
                dict(ring=ring, proposals=[dict(xy=p, caps=caps, wide=True) for p in attempts])
            ],
        )[0]
        for r in items:
            if r["status"] != "ok":
                continue
            certificate(q["frame"], r["xy"], r["heights"])
            if not b.anchor_guard.audit(r["xy"], r["heights"])["ok"]:
                continue
            if identify(b, [r["xy"]])["strict"][0]:
                plans.append(r["xy"])
    m, f = a.measure(plans)
    state = profile(b, m, f)
    allowed = np.flatnonzero(state["strict"])
    if not len(allowed):
        return out
    r = decide(m, f, a.manual.seats, allowed)
    k = r["robust"]
    if not profile(a, m, f)["strict"][k]:
        raise ValueError("Stronger witness fails primary conditions")
    out["witness"] = dict(
        xy=plans[k],
        who=(np.flatnonzero(state["openBoth"][k]) + 1).tolist(),
        required=float(state["extra"][k]),
        maxExcess=float(state["joint"][k].max()),
        risk=float(r["risk"][k].mean()),
        originalRisk=float(r["risk"][winner].mean()),
    )
    return out


def run(args):
    read = lambda k: json.loads((args.out / (k + ".json")).read_text(encoding="utf8"))
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        for panel in SIM if args.panel == "all" else [args.panel]:
            ref = read(panel)
            results = read(panel + "_direct")
            keys = {t["image"]: t["index"] for t in read("local/" + panel)}
            record = {t["image"]: t for t in ref["teams"]}
            jobs = {}
            for split in ("development", "reserved"):
                data = desktop("ballots", args.project, split, panel)
                if data["algorithm"] != ref["algorithm"] or data["version"] != ref["version"]:
                    raise ValueError("Source version change")
                for s in data["samples"]:
                    k = s["image"]
                    v = results[k]
                    if v["grade"] != "whole":
                        continue
                    check_replay(record[k], s, keys[k])
                    q, info = independent(s)
                    jobs[k] = (q, info["same"], s["ring"], v)
            rows = dict(zip(jobs, pool.map(mixed_solve, jobs.values()), strict=True))
            print(
                panel,
                len(rows),
                "original",
                sum(x["passes"] for x in rows.values()),
                "additional witnesses",
                sum(bool(x["witness"]) for x in rows.values()),
                flush=True,
            )
            (args.out / (panel + "_mixed.json")).write_text(embed(rows), encoding="utf8")
            table = [
                dict(
                    image=k,
                    n=x["n"],
                    quota=x["quota"],
                    support=x["support"],
                    passes=x["passes"],
                    worst=max(x["individual"]),
                    people=sum(y <= 1.0 + NUM for y in x["individual"]),
                    other=bool(x["witness"]),
                    other_quorum=len((x["witness"] or {}).get("who", [])),
                    probes=x["probes"],
                )
                for k, x in rows.items()
            ]
            write_table(args.out / (panel + "_mixed.csv"), list(table[0]), table)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=DEFAULT)
    ap.add_argument("--panel", choices=(*SIM, "all"), default="straighten")
    ap.add_argument("--jobs", type=int, default=5)
    run(ap.parse_args())
