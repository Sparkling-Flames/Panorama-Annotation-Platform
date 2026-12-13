"""Independent, post-selection search for a majority counterproposal. Never feeds ranking."""
import os

for k in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[k] = "1"
from pathlib import Path
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
import json, argparse
import numpy as np
from assembly import Assembly, abstract, frame_for
from opposition import Opposition, PAD
from ballots import NUM
from pipeline import desktop
from review import certificate
from replay_people import check_replay, DEFAULT
from delivery import embed, write_table


class Coalition(Assembly):
    def physical(self, u):
        g, d = super().physical(u)
        if not self.protectIntent:
            return g, d
        e, h = Assembly.extra(self, u)
        return np.r_[g, 1.0 + NUM * 0.6 - e], np.vstack((d, -h))

    def extra(self, u, coalition=None):
        p, j, _ = self.coordinates(u)
        d, g = self.manual.distance(p, j, smoothing=1.0e-8)
        return self.weights @ d - self.goal + self.base_loss, self.weights @ g


def challenge_room(q, domain, selected, seats, initial=None, protect=False):
    """Minimize the largest loss change among a specified set of members."""
    r = Coalition(q, domain)
    r.protectIntent = protect
    if len(set(seats)) != len(seats) or len(seats) <= q["n"] // 2:
        raise ValueError("Need a majority")
    r.weights = r.manual.seats[seats]
    r.goal = r.weights @ r.manual.distance(selected)
    r.base_loss = float(r.goal.max())
    starts = [r.seed(selected)]
    if initial is not None:
        starts.append(r.seed(initial))
    best = None
    for x in starts:
        v = r.epigraph(x)
        if v is None:
            continue
        gain = float((r.goal - r.weights @ r.manual.distance(v["xy"])).min())
        if best is None or best["gain"] < gain:
            best = dict(xy=v["xy"], gain=gain)
    return best


def checked_bound(bound, known):
    if bound < known - 1e-6:
        raise ValueError("Upper bound below a verified feasible challenge")
    return max(bound, known)


def search(q, winner, domain, pool, steps, timeout, protected):
    # The only inputs are de-identified proposal geometry and the same single
    # source per person. All source indices and comparisons stay out.
    o = Opposition(q, domain, winner)
    d = np.asarray([o.panel.audit(x)["person"] for x in pool])
    delta = o.goal[None, :] - d
    kth = np.partition(delta, -o.quota, axis=1)[:, -o.quota]
    k = int(kth.argmax())
    picture = pool[k]
    best = float(kth[k])
    baseline = checked_bound(o.trivial, best)
    seeds = [winner, picture, pool[d.sum(axis=1).argmin()]]
    used = []
    for p in seeds:
        if not any(np.allclose(p, y, atol=1e-8, rtol=0) for y in used):
            used.append(p)
            o.add(o.project(p))
    upper = baseline
    history = []
    for i in range(steps):
        if upper < 0.49:
            break
        z = o.maximize(timeout)
        if z is None:
            break
        value, v = z
        upper = min(upper, checked_bound(value + PAD, best))
        history.append(upper)
        o.add(v)
        # Once the 1-pixel question is answered, cap work on a finer bracket.
        if i >= 5 and upper < 0.99:
            break
        if upper - best < 0.015:
            break
    violation = o.verify_all(pool)
    if violation > 1e-6:
        raise ValueError("A frozen candidate was wrongly excluded")
    seen = set()
    plans = []

    def test(seats, initial):
        key = tuple(sorted(seats))
        if key in seen:
            return
        seen.add(key)
        for protect in [False, True] if protected else [False]:
            x = challenge_room(q, domain, winner, np.asarray(key), initial, protect)
            if x is not None:
                plans.append(dict(block=[int(i + 1) for i in key], **x))

    test(range(q["n"]), picture)
    test(np.argsort(-delta[k])[: o.quota], picture)
    for seats, p, _ in o.blocks:
        test(seats, p)
    return dict(
        upper=upper,
        pool=best,
        quota=o.quota,
        trivial=baseline,
        verified=len(pool),
        slack=violation,
        rounds=len(history),
        statuses=o.attempts,
        attempted=len(seen),
        found=plans,
        against=k,
        strongest=picture,
    )


def certify(s, t, steps=12, timeout=10.0):
    q = abstract(s)
    domain = t["domain"]
    p = t["selected"]["geometry"]["xy"]
    pool = [w["xy"] for w in t["ballots"]]
    result = search(q, p, domain, pool, steps, timeout, not t["needsReview"])
    if abs(result["pool"] - t["challenge"]["gain"]) > 1.1e-8:
        raise ValueError("Ballot pool changed")
    items = result.pop("found")
    f = frame_for(q, domain)
    proposals = [dict(xy=x["xy"], wide=domain != "small", caps=f["limits"]) for x in items]
    audits = (
        desktop("audit", payload=[dict(ring=s["ring"], proposals=proposals)])[0] if items else []
    )
    o = Opposition(q, domain, p)
    o.add(o.project(p))
    room = Assembly(q, domain)
    best = result["pool"]
    active = result["strongest"]
    counts = Counter()
    unanimous = 0.0
    same = 0.0 if not t.get("narrowChallenge") else t["narrowChallenge"]["gain"]
    sameAll = 0.0
    certified = 0
    proof = None
    for v in audits:
        if v["status"] != "ok":
            counts[v["status"]] += 1
            continue
        x = v["xy"]
        certificate(f, x, v["heights"])
        if not room.anchor_guard.audit(x, v["heights"])["ok"]:
            counts["anchor-limit"] += 1
            continue
        if o.verify(x) > 1e-6:
            raise ValueError("Improvement witness outside relaxation")
        counts["ok"] += 1
        gains = o.goal - np.array(o.panel.audit(x)["person"])
        value = float(np.partition(gains, -o.quota)[-o.quota])
        unanimous = max(unanimous, float(gains.min()))
        if (
            not t["needsReview"]
            and max(o.panel.audit(x)["excess"], max(room.intent(x)["upper"])) <= 1.0 + NUM
        ):
            same = max(same, value)
            sameAll = max(sameAll, float(gains.min()))
            if gains.min() > 1.0e-6:
                proof = x
            certified += 1
        if value > best:
            active = x
            best = value
    checked_bound(result["upper"], best)
    if not t["needsReview"] and same > best + NUM:
        raise ValueError("Invalid challenge subset")
    gains = o.goal - np.array(o.panel.audit(active)["person"])
    audit = o.panel.audit(active)
    robust = room.intent(active)
    return dict(
        **result,
        realized=best,
        unanimous=unanimous,
        status=dict(counts),
        tested=len(audits),
        sameBudget=None if t["needsReview"] else same,
        unanimousSame=None if t["needsReview"] else sameAll,
        betterForAll=proof,
        certified=certified,
        witness=active,
        gains=gains.tolist(),
        witnessCost=max(audit["excess"], float(robust["upper"].max())),
        support=int((gains > 1.0e-8).sum()),
        harm=max(0.0, float(-gains.min()))
    )


def run(args):
    out = args.out
    report = json.loads((out / "straighten.json").read_text(encoding="utf-8"))
    index = json.loads((out / "local/straighten.json").read_text(encoding="utf-8"))
    saved = {t["image"]: t for t in report["teams"]}
    keys = {v["image"]: v["index"] for v in index}
    jobs = []
    for part in ("development", "reserved"):
        source = desktop("ballots", args.project, part, "straighten")
        if source["version"] != report["version"]:
            raise ValueError("Version drift")
        for s in source["samples"]:
            k = s["image"]
            t = saved[k]
            check_replay(t, s, keys[k])
            if t["status"] == "candidate":
                jobs.append((s, t))
    jobs.sort(key=lambda j: -j[0]["n"])
    if len(jobs) != sum(t["status"] == "candidate" for t in saved.values()):
        raise ValueError("Missing room")
    values = {}
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        futures = {
            pool.submit(certify, s, t, args.steps, args.timeout): s["image"] for s, t in jobs
        }
        for f in as_completed(futures):
            k = futures[f]
            values[k] = f.result()
            if len(values) % 5 == 0:
                print(
                    len(values),
                    "of",
                    len(jobs),
                    "within one",
                    sum(v["upper"] <= 1.0 for v in values.values()),
                    "blocked",
                    sum(v["realized"] > 1.0 for v in values.values()),
                    flush=True,
                )
    teams = {k: values[k] for k in saved if k in values}
    table = [
        dict(
            image=k,
            **{
                j: t[j]
                for j in (
                    "verified",
                    "quota",
                    "pool",
                    "realized",
                    "upper",
                    "unanimous",
                    "sameBudget",
                    "unanimousSame",
                    "certified",
                    "trivial",
                    "tested",
                    "support",
                    "harm",
                    "witnessCost",
                    "rounds",
                    "slack",
                )
            }
        )
        for k, t in teams.items()
    ]
    write_table(out / "majority.csv", list(table[0]), table)
    (out / "majority.json").write_text(embed(teams), encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=DEFAULT)
    ap.add_argument("--jobs", type=int, default=5)
    ap.add_argument("--steps", type=int, default=12)
    ap.add_argument("--timeout", type=float, default=10.0)
    run(ap.parse_args())
