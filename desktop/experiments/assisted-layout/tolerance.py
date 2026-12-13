"""Continuous lower bound on the common tolerance needed for whole-room support.

G is minus the tolerance. Z now picks the same whole-ring witnesses, not
objectors. A proposed geometry must independently pass the desktop audit;
no point from the outer problem is itself treated as an annotation.
"""
import numpy as np

from ballots import Panel
from opposition import Opposition, envelope, PX, PAD
from whole import Whole, profile


class Tolerance(Opposition):
    def extra_variables(self, s, frame):
        self.trivial = 0.0  # inherited bound G <= 0
        return 2 * len(self.panel.people)

    def __init__(self, q, same):
        super().__init__(q, "four", q["frame"]["xy"])
        self.same = np.asarray(same, bool)
        if self.same.shape != (q["n"],) or self.same.sum() < self.quota:
            raise ValueError("No same-structure majority")
        m = self.panel
        f = Panel(q, q["n"], submitted=True)
        if not np.array_equal(m.people, f.people) or not np.array_equal(m.corner, f.corner):
            raise ValueError("Attribution differs between sources")
        for i in range(len(m.groups)):
            voters = m.people[m.groups[i]]
            if len(set(voters)) != len(voters) or not self.same.sum() == self.same[voters].sum():
                raise ValueError("Incomplete or repeated witness")
        self.panels = m, f
        self.reference = np.stack([p.peer for p in self.panels])
        self.start = np.stack([p.distance(self.p) for p in self.panels])
        self.gap, self.loss = np.split(self.extra[: 2 * len(m.people)], 2)
        self.lb[self.loss.any(axis=0)] = 0.0
        self.ub[self.Z[~self.same].any(axis=0)] = 0.0
        self.band(self.Z.sum(axis=0), self.quota, self.quota)
        # g can be negative. H averages only the positive part of each change.
        for block in (self.gap, self.loss):
            for row in m.seats @ block:
                self.band(row + self.G, -np.inf, 0.0)
        # A real solution with Z=0 embeds by using its exact g. Each endpoint
        # moves by at most its ERP budget on the sphere (triangle inequality).
        size = (self.start - self.reference).max(axis=0) + PX * self.limit[m.corner]
        for i, j in enumerate(m.people):
            if self.same[j]:
                big = max(0.0, size[i]) + 1e-5
                self.band(self.gap[i] + self.G + big * (self.Z[j] - self.one), -np.inf, 0.0)

    def improvements(self, p):
        d = np.stack([s.distance(p) for s in self.panels])
        g = (d - self.reference).max(axis=0)
        h = np.maximum((d - self.start).max(axis=0), 0.0)
        w = self.panel.seats
        threshold = max((w @ g).max(), (w @ h).max())
        worst = np.array([g[row > 0].max() for row in w])
        # assignment takes the kth largest score. Every witness must cover
        # every corner, so the two local half-quotas then hold automatically.
        scores = np.where(self.same, -np.maximum(worst, threshold), -np.inf)
        return scores, np.r_[g, h]

    def add(self, v):
        contact = v[self.map]
        for k, panel in enumerate(self.panels):
            u, b = envelope(panel.rays.unit, contact)
            e = np.einsum("ij,ijk->ik", u, self.absray[self.map]) + b[:, None] * self.one
            low = e.reshape(-1, 2, self.size).mean(1)
            for var, offset in ((self.gap, self.reference[k]), (self.loss, self.start[k])):
                for row, cap in zip(low - var, offset, strict=True):
                    self.band(row, -np.inf, cap)
        for q, ray in zip(v, self.absray, strict=True):
            self.band(PX * q @ ray, -np.inf, PX * np.linalg.norm(q))


def box_bound(c, A, b, lb, ub, multipliers):
    """Every nonpositive dual vector gives a bound after boxing the residual."""
    coef = np.minimum(0, multipliers)
    residual = c - A.T @ coef
    return float(coef @ b + np.minimum(lb * residual, ub * residual).sum())


class TightTolerance(Tolerance):
    """Tighter product bounds conditional on t <= cap.

    The bypass branch t >= cap keeps the whole original geometry domain.
    The cap only controls the strength of a diagnostic, never admission.
    """

    def extra_variables(self, s, frame):
        return super().extra_variables(s, frame) + 1

    def __init__(self, q, same, cap=1.005):
        super().__init__(q, same)
        self.cap = cap
        self.rounds = 0
        self.bypass = self.extra[-1]
        use = self.bypass != 0
        self.int[use] = 1
        self.lb[use] = 0
        self.ub[use] = 1
        self.band(self.G + cap * self.bypass, -np.inf, 0.0)
        # Independent finite bounds on all actual embeddings, also used for
        # the residuals of imperfect LP dual vectors. Arc distance <= 512.
        for rows, width in (
            ([self.G], 513),
            (self.gap, 513),
            (self.loss, 5),
            (self.D, 0.251),
            (self.V, 5),
            (self.R, 0.251),
            ([self.T], 1),
        ):
            mask = np.asarray(rows).reshape(-1, self.size).any(axis=0)
            self.lb[mask] = np.maximum(-width, self.lb[mask])
            self.ub[mask] = np.minimum(width, self.ub[mask])
        if not np.isfinite([self.lb, self.ub]).all():
            raise ValueError("Unbounded residual")

    def improvements(self, p):
        score, extra = super().improvements(p)
        value = -np.partition(score, -self.quota)[-self.quota]
        return score, np.r_[extra, float(value > self.cap)]

    def tighten(self):
        """Enclose each factor with linear relaxations, then update McCormick cuts."""
        from scipy.optimize import linprog
        from scipy.sparse import csc_matrix
        from opposition import mc_bounds
        from solver import perp

        a, lo, hi = map(np.asarray, zip(*self.rows))
        left, right = np.isfinite(lo), np.isfinite(hi)
        A = csc_matrix(np.vstack((-a[left], a[right], -self.G, self.bypass)))
        b = np.r_[-lo[left], hi[right], self.cap + 1e-6, 0.0]
        box = np.column_stack((self.lb, self.ub))

        def lower(c):
            opt = linprog(c, A, b, bounds=box, method="highs")
            if opt.status != 0:
                return None
            return box_bound(c, A, b, self.lb, self.ub, opt.ineqlin.marginals) - 2e-6

        angles = self.theta + self.family * np.pi / 2
        axes = np.column_stack((np.cos(angles), np.sin(angles)))
        points = self.D + self.p[:, :, None] * self.one
        edges = np.roll(points, -1, axis=0) - points
        products = []
        for i, e in enumerate(edges):
            products.append((self.T, perp(axes)[i] @ e, -(axes[i] @ e)))
        for j, (r, v, centre) in enumerate(zip(self.R, self.V, self.zero, strict=True)):
            for d in range(3):
                shift = PX * self.D[j // 2, d] if d < 2 else 0.0
                product = shift - self.norm0[j] * v[d] - PX * centre[d] * r
                products.append((r, v[d], product))

        active = {}
        cuts = []
        for x, y, z in products:
            for w in (x, y):
                if id(w) not in active:
                    l, u = lower(w), lower(-w)
                    if l is None or u is None or l > -u:
                        return False
                    active[id(w)] = (l, -u)
            cuts.extend(mc_bounds(x, y, z, *active[id(x)], *active[id(y)], self.one))
        for cut in cuts:
            bad = np.minimum(self.lb * cut, self.ub * cut).sum()
            self.band(cut + (max(0.0, -bad) + 1e-5) * self.bypass, 0.0, np.inf)
        self.rounds += 1
        return True


def scores(q, same, plans):
    a = Whole(q, "four", same)
    state = profile(a, *a.measure(plans))
    return np.maximum(state["extra"], state["whole"])


def minimum(q, same, plans, steps, timeout, bound=None):
    if bound is None:
        bound = Tolerance(q, same)
    exact = scores(q, same, plans)
    best = float(exact.min())
    numerical = np.array([-bound.G @ bound.assignment(p) for p in plans])
    if not np.allclose(exact, numerical, rtol=0, atol=1e-8):
        raise ValueError("Witnesses are not equivalent to the original checks")
    low = 0.0
    for p in [bound.p, plans[int(exact.argmin())]]:
        bound.add(bound.project(np.asarray(p)))
    for turn in range(steps):
        result = bound.maximize(timeout)
        if result is None:
            break
        negative_dual, rays = result
        low = max(low, -negative_dual - PAD)
        if low > best + 1e-7:
            raise ValueError("An audited layout beats the outer bound")
        bound.add(rays)
        if isinstance(bound, TightTolerance):
            if turn in (1, 3) and not bound.tighten():
                break
            if turn >= 2 and (low > 1.000001 or best - low < 0.001):
                break
        elif best - low < 0.001:
            break
    if bound.verify_all(plans) > 1.0e-6:
        raise ValueError("An audited layout was cut off")
    return low, bound.attempts, bound.blocks


def propose(job):
    from assembly import frame_for
    from replay_whole import geometry_key

    q, same, plans, fixed, steps, timeout = job
    if sum(same) <= q["n"] // 2:
        return dict(status="structure", attempts=[], requests=[])
    limit = frame_for(q, "four")["limits"]
    if fixed:
        return dict(status="fixed", low=float(scores(q, same, plans)[0]), attempts=[], requests=[])

    initial, attempts, blocks = minimum(q, same, plans, steps, timeout)
    tight = TightTolerance(q, same)
    revised, extra, hints = minimum(q, same, plans, min(steps, 5), timeout, tight)
    low = max(initial, revised)
    attempts.extend(extra)
    blocks.extend(hints)
    costs = scores(q, same, plans)
    best = plans[int(costs.argmin())]
    a = Whole(q, "four", same)
    a.level = "whole"
    tried = set()
    requests = []
    seen = {geometry_key(p) for p in plans}

    def fit(start, j):
        if j is None:
            col = None
        else:
            if not same[j].all():
                raise ValueError("Incomplete witness set")
            col = np.concatenate([a.seat_columns[k] for k in j])
        answer = a.epigraph(a.seed(start), col)
        if not answer:
            return
        xy = answer["xy"]
        key = geometry_key(xy)
        if key not in seen:
            requests.append(dict(xy=xy, wide=True, caps=limit))
            seen.add(key)

    # The relaxation only nominates coalitions and warm starts. An actual
    # wall-and-camera fit and two independent geometry checks are mandatory.
    fit(best, None)
    for j, xy, _ in reversed(blocks):
        if tuple(j) in tried:
            continue
        tried.add(tuple(j))
        fit(xy, j)
        fit(best, j)
    return dict(
        status="bounded",
        low=low,
        attempts=attempts,
        requests=requests,
        initial=initial,
        revised=revised,
        rounds=tight.rounds,
    )


def review(job, result, audits, direct):
    from replay_whole import LIMIT
    from review import certificate

    q, same, plans, fixed, *_ = job
    grade = direct["grade"] == "whole"
    record = dict(
        status=result["status"],
        n=q["n"],
        same=int(sum(same)),
        quota=q["n"] // 2 + 1,
        passed=grade,
        lower=None,
        initial=result.get("initial"),
        refined=result.get("revised"),
        rounds=result.get("rounds", 0),
        upper=None,
        chosen=None,
        gap=None,
        known=len(plans),
        attempts=len(result["attempts"]),
        timeouts=result["attempts"].count(1),
        tried=len(audits),
        verified=0,
    )
    if result["status"] == "structure":
        if grade:
            raise ValueError("Impossible witness")
        return record
    a = Whole(q, "four", same)
    for c in audits:
        if c["status"] != "ok":
            continue
        xy = c["xy"]
        certificate(q["frame"], xy, c["heights"])
        if a.anchor_guard.audit(xy, c["heights"])["ok"]:
            plans.append(xy)
            record["verified"] += 1
    if grade:
        xy = direct["plans"][direct["entry"]["index"]]["xy"]
        record["chosen"] = float(scores(q, same, [xy])[0])
        if record["chosen"] > LIMIT:
            raise ValueError("Changed diagnostic")
    low = result["low"]
    cost = scores(q, same, plans)
    upper = float(cost.min())
    if low > upper + 1e-7:
        raise ValueError("Invalid bound")
    if not grade:
        record["status"] = (
            "excluded" if low > LIMIT else ("witness" if upper <= LIMIT else "unresolved")
        )
    elif not fixed:
        record["status"] = "passed"
    record.update(upper=upper, lower=low, gap=upper - low, witness=plans[int(cost.argmin())])
    return record


def run(args):
    import json
    from collections import Counter
    from concurrent.futures import ProcessPoolExecutor
    from delivery import write_table, embed
    from pipeline import desktop
    from replay_people import check_replay
    from standalone import independent

    def read(name):
        return json.loads((args.out / (name + ".json")).read_text(encoding="utf-8"))

    ref = read("straighten")
    teams = {t["image"]: t for t in ref["teams"]}
    identities = {t["image"]: t["index"] for t in read("local/straighten")}
    direct = read("straighten_direct")
    all_results = {}
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        for split in ("development", "reserved"):
            data = desktop("ballots", args.project, split, "straighten")
            if any(data[k] != ref[k] for k in ("version", "algorithm")):
                raise ValueError("Source changed")
            tasks = []
            for s in data["samples"]:
                key = s["image"]
                t = teams[key]
                check_replay(t, s, identities[key])
                if t["status"] not in ("candidate", "aligned"):
                    continue
                q, info = independent(s)
                bank = [v["xy"] for v in t.get("ballots", []) + direct[key].get("plans", [])]
                if info["aligned"]:
                    bank = [q["frame"]["xy"]]
                tasks.append(
                    (s, (q, info["same"], bank, info["aligned"], args.steps, args.timeout))
                )
            for i in range(0, len(tasks), 16):
                batch = tasks[i : i + 16]
                answers = list(pool.map(propose, [job for _, job in batch]))
                material = [
                    dict(ring=s["ring"], proposals=res["requests"])
                    for (s, _), res in zip(batch, answers, strict=True)
                ]
                checks = desktop("audit", payload=material)
                for (s, job), sol, audit in zip(batch, answers, checks, strict=True):
                    key = s["image"]
                    row = review(job, sol, audit, direct[key])
                    all_results[key] = row
                    if not row["passed"]:
                        print(key, row["status"], row["lower"], row["upper"], flush=True)
                print(
                    split,
                    len(all_results),
                    Counter(r["status"] for r in all_results.values()),
                    flush=True,
                )
    if set(all_results) != {k for k, t in teams.items() if t["status"] in ("candidate", "aligned")}:
        raise ValueError("Lost team")
    rows = [
        dict(image=k, **{a: b for a, b in v.items() if a != "witness"})
        for k, v in all_results.items()
    ]
    write_table(args.out / "tolerance.csv", list(rows[0]), rows)
    (args.out / "tolerance.json").write_text(embed(all_results), encoding="utf8")


if __name__ == "__main__":
    import argparse
    from pathlib import Path

    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path("dist/agreement"))
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--steps", type=int, default=12)
    ap.add_argument("--timeout", type=float, default=3.0)
    run(ap.parse_args())
