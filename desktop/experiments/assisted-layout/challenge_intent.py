"""Independent search for counterexamples to one-person regret.

Treat each changed observed pair as either the coherent manual pair or the
submitted one, never as two votes. This file does not feed the chosen layout.
"""
import os

for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"
import json, argparse
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor, as_completed
import numpy as np
from ballots import NUM, angular
from whole import Whole, profile
from replay_whole import geometry_key, TARGET, LIMIT
from replay_people import DEFAULT, check_replay
from pipeline import desktop
from review import certificate
from standalone import independent
from assembly import frame_for, SMOOTH
from delivery import write_table, embed


class Mixed(Whole):
    def objective(self, u, data):
        j, manual = data
        p, jac, _ = self.coordinates(u)
        m, dm = self.manual.distance(p, jac, smoothing=SMOOTH)
        f, df = self.submitted.distance(p, jac, smoothing=SMOOTH)
        k = self.seat_columns[j]
        return (
            float(np.where(manual, m[k], f[k]).mean()),
            np.where(manual[:, None], dm[k], df[k]).mean(axis=0),
        )


def assignments(a):
    changed = (a.manual.units != a.submitted.units).any(axis=(1, 2))
    masks = []
    for k in a.seat_columns:
        active = changed[k]
        n = int(active.sum())
        mask = np.ones((1 << n, len(k)), bool)
        mask[:, active] = (np.arange(1 << n)[:, None] >> np.arange(n) & 1) > 0
        masks.append(mask)
    return masks


def matrix(m, f, k, mask):
    return (m[:, k] @ mask.T + f[:, k] @ (~mask).T) / len(k)


def regrets(a, masks, m, f):
    # Compute R_j(P) from independently generated alternatives. The per-member
    # ideals are joint minima over a *single* geometry for each full reading.
    loss = np.empty((len(m), a.manual.n))
    ideals = np.empty(loss.shape, int)
    for j, (k, mask) in enumerate(zip(a.seat_columns, masks, strict=True)):
        s = matrix(m, f, k, mask)
        gap = s - s.min(axis=0)
        loss[:, j] = gap.max(axis=1)
        ideals[:, j] = s.argmin(axis=0)[gap.argmax(axis=1)]
    return loss, ideals


def analytic(a, m, f):
    """Worst possible excess if even the peers behind the yardstick swap sources.

    This is exact for one member's personal average, as distances to the
    other voters can all be minimized independently before taking the median.
    It is not a simultaneous quorum test for one common reading.
    """
    u = a.manual.units
    v = a.submitted.units

    def radii(x):
        result = np.empty(len(x))
        for g in a.manual.groups:
            d = np.minimum(
                angular(x[g, None], u[g][None]).mean(-1), angular(x[g, None], v[g][None]).mean(-1)
            )
            result[g] = np.median(d[~np.eye(len(g), dtype=bool)].reshape(len(g), -1), axis=1)
        return result

    return np.maximum(m - radii(u), f - radii(v)) @ a.manual.seats.T


def witnesses(a, plans, masks):
    m, f = a.measure(plans)
    a.target = TARGET
    a.level = "base"
    outputs = {}
    first = misses = 0
    seeds = [a.seed(p) for p in plans]
    for j, (k, mask) in enumerate(zip(a.seat_columns, masks, strict=True)):
        starts = matrix(m, f, k, mask).argmin(axis=0)
        for i, pattern in zip(starts, mask, strict=True):
            probe = a.fit((j, pattern), [("best", seeds[i])], maxiter=135)
            if not probe["candidates"]:
                first += 1
                far = np.linalg.norm(np.asarray(seeds) - seeds[i], axis=1)
                for z in (far.argmax(), len(plans) - 1, 0):
                    if far[z] < 1.0e-7:
                        continue
                    probe = a.fit((j, pattern), [("restart", seeds[z])], maxiter=270)
                    if probe["candidates"]:
                        break
                    far[z] = 0.0
            if not probe["candidates"]:
                misses += 1
                continue
            xy = probe["candidates"][0]["xy"]
            outputs.setdefault(geometry_key(xy), xy)
    trials = sum(map(len, masks))
    return dict(
        trials=trials,
        success=trials - misses,
        firstMisses=first,
        misses=misses,
        plans=list(outputs.values()),
    )


def validate(a, checks, frame):
    plans = []
    for v in checks:
        if v["status"] != "ok":
            continue
        p = v["xy"]
        certificate(frame, p, v["heights"])
        if not a.anchor_guard.audit(p, v["heights"])["ok"]:
            continue
        plans.append(p)
    if not plans:
        return []
    keep = profile(a, *a.measure(plans))["base"] <= LIMIT
    return [p for p, b in zip(plans, keep, strict=True) if b]


def counter(job, objections=False):
    q, same, ring, options, legacy = job
    a = Mixed(q, "four", same)
    masks = assignments(a)
    initial = [p["xy"] for p in options["plans"]]
    res = witnesses(a, initial, masks)
    f = frame_for(q, "four")
    positions = res.pop("plans")
    raw = (
        desktop(
            "audit",
            payload=[
                dict(
                    ring=ring,
                    proposals=[dict(xy=p, wide=True, caps=f["limits"]) for p in positions],
                )
            ],
        )[0]
        if positions
        else []
    )
    new = validate(a, raw, q["frame"])
    bank = initial.copy()
    index = {geometry_key(p): k for k, p in enumerate(bank)}

    def append(p):
        key = geometry_key(p)
        if key not in index:
            index[key] = len(bank)
            bank.append(p)
        return index[key]

    method = {k: b["index"] for k, b in options["methods"].items()}
    for i, b in enumerate(legacy["plans"]):
        k = append(b["xy"])
        if i == legacy["entry"]["index"]:
            method["expanded"] = k
        if i == legacy.get("post"):
            method["post"] = k
        if i == (legacy.get("before") or {}).get("index"):
            method["prior"] = k
    for p in new:
        append(p)
    m, f = a.measure(bank)
    v = profile(a, m, f)
    if max(v["base"]) > LIMIT:
        raise ValueError("Illegal challenger")
    risk, targets = regrets(a, masks, m, f)
    sensitivity = analytic(a, m, f)
    win = method["robust"]
    known = risk[win].mean()
    original = options["entry"]["risk"]
    if known < original - 1.0e-7:
        raise ValueError("Lost a known alternative")
    rows = {}
    for key, k in method.items():
        diff = np.maximum(m[k] - m, f[k] - f) @ a.manual.seats.T
        if not np.allclose(diff.max(0), risk[k], atol=1.0e-8, rtol=0.0):
            raise ValueError("Regret identities differ")
        if not np.allclose(diff[targets[k], np.arange(a.manual.n)], risk[k], atol=1.0e-8, rtol=0.0):
            raise ValueError("Invalid witness")
        gain = np.partition(diff, -a.quota, axis=1)[:, -a.quota]
        rows[key] = dict(
            mean=float(risk[k].mean()),
            worst=float(risk[k].max()),
            majority=float(gain.max()),
            collective=float(diff.mean(1).max()),
            universal=int((sensitivity[k] <= LIMIT).sum()),
            cap=float(sensitivity[k].max()),
            strict=bool(v["strict"][k]),
        )
    allowed = v["strict"] if options["grade"] == "whole" else v["extra"] <= LIMIT
    if not allowed[win]:
        raise ValueError("Winner violates its own grade")
    d = risk.mean(1)
    best = np.flatnonzero(allowed)[d[allowed].argmin()]
    hardest = risk[win].argmax()
    if objections:
        from objection import diagnose

        res["objection"] = diagnose(m, f, a.manual.seats, allowed, bank, win, len(initial), risk)
    return dict(
        **res,
        validated=len(new),
        rejected=len(raw) - len(new),
        options=len(initial),
        pool=len(bank),
        methods=rows,
        initial=original,
        best=float(d[best]),
        loss=float(d[win] - d[best]),
        anyBetter=int((d < d[win] - NUM).sum()),
        seat=int(hardest + 1),
        witness=bank[targets[win, hardest]],
        individual=risk[win].tolist(),
        sensitivity=sensitivity[win].tolist()
    )


def run(args):
    out = args.out
    read = lambda k: json.loads((out / (k + ".json")).read_text(encoding="utf8"))
    ref = read("straighten")
    direct = read("straighten_direct")
    joint = read("straighten_whole")
    stored = {t["image"]: t for t in ref["teams"]}
    key = {t["image"]: t["index"] for t in read("local/straighten")}
    jobs = []
    for split in ("development", "reserved"):
        data = desktop("ballots", args.project, split, "straighten")
        if data["version"] != ref["version"] or data["algorithm"] != ref["algorithm"]:
            raise ValueError("Source changed")
        for s in data["samples"]:
            k = s["image"]
            t = stored[k]
            check_replay(t, s, key[k])
            v = direct[k]
            if not v.get("total") or t["status"] == "aligned":
                continue
            if args.objections and v["grade"] != "whole":
                continue
            q, info = independent(s)
            jobs.append((k, (q, info["same"], s["ring"], v, joint[k])))
    jobs.sort(key=lambda p: -sum(2 ** x["matched"] for x in stored[p[0]]["people"]))
    done = {}
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        queue = {pool.submit(counter, job, args.objections): k for k, job in jobs}
        for result in as_completed(queue):
            k = queue[result]
            done[k] = result.result()
            if len(done) % 5 == 0:
                print(
                    len(done),
                    "rooms",
                    sum(t["trials"] for t in done.values()),
                    "patterns",
                    flush=True,
                )
    ordered = {k: done[k] for k in stored if k in done}
    if args.objections:
        from objection import save

        return save(out, ordered, read("intent"))
    table = []
    for k, v in ordered.items():
        for rule, record in v["methods"].items():
            table.append(
                dict(
                    image=k,
                    rule=rule,
                    **record,
                    **{
                        key: v[key]
                        for key in (
                            "trials",
                            "success",
                            "firstMisses",
                            "misses",
                            "rejected",
                            "options",
                            "pool",
                            "initial",
                            "best",
                            "loss",
                        )
                    }
                )
            )
    write_table(out / "intent.csv", list(table[0]), table)
    (out / "intent.json").write_text(embed(ordered), encoding="utf8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=DEFAULT)
    ap.add_argument("--jobs", type=int, default=6)
    ap.add_argument(
        "--objections",
        action="store_true",
        help="Check majority objections without altering the frozen winners",
    )
    run(ap.parse_args())
