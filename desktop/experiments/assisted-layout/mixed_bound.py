"""Can another single orthodox layout help a strict majority by one angular unit?

The geometry is a continuous superset of the fixed-structure domain. Every
supporting person may select M or F independently at *each pair*, even under
the least favorable reading. Empty branches never become geometry proposals.
"""
import os

for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"
import numpy as np
from opposition import Opposition, envelope, OUT, PAD, PX
from ballots import Panel, angular, NUM, TIE


def support(a, b, cost, t):
    """Shared affine upper support on improvement for two readings.

    For ||p_e|| <= PX/2 at each endpoint e, sum p_e.(s_e-v_e) is
    no larger than the paired angular distance between source s and v.
    Thus max_s (d_s(P)-p.s) + p.v is a common majorant. Search for a
    useful direction via the one-dimensional dual at contact t. Validity
    does not depend on reaching the optimum or on t being a unit vector.
    """
    u, v = np.zeros(len(a)), np.ones(len(a))
    diff = a - b
    for _ in range(25):
        mid = (u + v) / 2
        normal = b - t + mid[:, None, None] * diff
        p = normal * ((PX / 2) / np.maximum(np.linalg.norm(normal, axis=2, keepdims=True), 1.0e-12))
        up = cost[0] - cost[1] > (p * diff).sum((1, 2))
        u = np.where(up, mid, u)
        v = np.where(up, v, mid)
    offset = np.maximum(cost[0] - (p * a).sum((1, 2)), cost[1] - (p * b).sum((1, 2)))
    return p, offset


class MixedBound(Opposition):
    def extra_variables(self, s, frame):
        self.other = Panel(s, s["n"], submitted=True)
        a, b = self.panel, self.other
        self.targets = np.array([x.distance(self.selected) for x in (a, b)])
        # For each source the improvement at Q differs from the improvement
        # at F0 by at most the angular cap around F0, by triangle inequality.
        delta = self.targets - np.array([x.distance(self.p) for x in (a, b)])
        radius = np.array(frame["limits"])[a.corner] / 2 + PX * OUT
        lo = delta - radius
        self.low = lo.max(0)
        self.high = np.minimum(self.targets, delta + radius).max(0)
        self.trivial = float(np.partition(a.seats @ self.high, -self.quota)[-self.quota])
        self.switches = np.flatnonzero(np.any(a.units != b.units, axis=(1, 2)))
        cross = angular(a.units, b.units).mean(1)
        # When source s is off, t-g_s can never exceed either the interval
        # width or d_other(P)-d_s(P) plus the distance between the sources.
        self.opening = (
            np.maximum(0, np.minimum(self.high - lo, self.targets[::-1] - self.targets + cross))
            + 1e-5
        )
        return (len(a.people) + len(self.switches) if self.binary else 0) + len(self.complete)

    def __init__(self, s, selected, binary=True, personal=False, complete=None):
        self.complete = np.flatnonzero(complete) if complete is not None else []
        if complete is not None and (
            not personal or len(complete) != s["n"] or len(self.complete) <= s["n"] // 2
        ):
            raise ValueError("No complete majority")
        self.personal = personal
        self.binary = binary
        super().__init__(s, "four", selected)
        if len(self.complete):
            self.Y = self.extra[-len(self.complete) :]
            self.extra = self.extra[: -len(self.complete)]
            cols = np.flatnonzero(self.Y.any(axis=0))
            self.lb[cols] = 0.0
            self.ub[cols] = 1.0
            self.int[cols] = 1
            self.band(self.Y.sum(0), self.quota, self.quota)
        self.slack = np.maximum(0, self.trivial - self.panel.seats @ self.low) + 1.0e-5
        if not self.binary:
            return
        n = len(self.panel.people)
        self.gain = self.extra[:n]
        bits = self.extra[n:]
        self.pick = np.zeros_like(self.gain)
        self.pick[self.switches] = bits
        cols = np.flatnonzero(self.gain.any(axis=0))
        self.lb[cols] = self.low - OUT
        self.ub[cols] = self.high + OUT
        cols = np.flatnonzero(bits.any(axis=0))
        self.lb[cols] = 0.0
        self.ub[cols] = 1.0
        self.int[cols] = 1
        w = self.panel.seats
        for u in self.G - w @ self.gain + self.slack[:, None] * (self.Z - self.one):
            self.band(u, -np.inf, 0.0)

    def improvements(self, p):
        diff = self.targets - np.array([self.panel.distance(p), self.other.distance(p)])
        gains = diff.max(0)
        bits = (diff[1, self.switches] > diff[0, self.switches]).astype(float)
        extra = np.r_[gains, bits] if self.binary else []
        if len(self.complete):
            margin = np.maximum(
                self.targets[0] - diff[0] - self.panel.peer,
                self.targets[1] - diff[1] - self.other.peer,
            )
            costs = [margin[self.panel.seats[j] > 0].max() for j in self.complete]
            y = np.zeros(len(costs))
            y[np.argsort(costs)[: self.quota]] = 1.0
            extra = np.r_[extra, y]
        return self.panel.seats @ gains, extra

    def add(self, v):
        contact = v[self.map].reshape(-1, 2, 3)
        p, c = support(self.panel.units, self.other.units, self.targets, contact)
        u = np.einsum("ijk,ijkr->ir", p, self.absray[self.map].reshape(-1, 2, 3, self.size))
        u = u + c[:, None] * self.one
        if self.binary or self.personal:
            self.disjunction(v)
        if self.binary:
            for row in self.gain - u:
                self.band(row, -np.inf, 0.0)
        else:
            for row in self.G - self.panel.seats @ u + self.slack[:, None] * (self.Z - self.one):
                self.band(row, -np.inf, 0.0)
        for q, r in zip(v, self.absray):
            self.band(PX * q @ r, -np.inf, PX * np.linalg.norm(q))

    def disjunction(self, v):
        # A single binary is shared between both endpoints and all tangents.
        lines = []
        contacts = v[self.map]
        indices = self.absray[self.map]
        for k, panel in enumerate((self.panel, self.other)):
            u, b = envelope(panel.rays.unit, contacts)
            a = np.einsum("ij,ijk->ik", u, indices) + b[:, None] * self.one
            line = self.targets[k, :, None] * self.one - a.reshape(-1, 2, self.size).mean(1)
            lines.append(line)
            if self.binary:
                off = self.pick if not k else self.one - self.pick
                rows = self.gain - line - self.opening[k, :, None] * off
                for row in rows[self.switches] if k else rows:
                    self.band(row, -np.inf, 0.0)
        if self.binary:
            self.chords(*lines)
        if self.personal:
            # Necessary conditions of B. These do not depend on who chooses
            # to object: every alternative must protect every seat.
            lower = self.targets[:, :, None] * self.one - np.array(lines)
            base = np.array([r.distance(self.p) for r in (self.panel, self.other)])
            shift = lower - base[:, :, None] * self.one
            ref = lower[0] - self.panel.peer[:, None] * self.one
            current = (
                np.stack(
                    [
                        angular(contacts, p.rays.unit).reshape(-1, 2).mean(1)
                        for p in (self.panel, self.other)
                    ]
                )
                - base
            )
            worst = np.where((current[0] >= current[1])[:, None], shift[0], shift[1])
            for a in (ref, shift[0], shift[1], worst):
                for r in self.panel.seats @ a:
                    self.band(r, -np.inf, 1.0 + NUM)

            if len(self.complete):
                self.room_support(lower, base, shift, current)

    def room_support(self, lower, base, shift, current):
        peer = np.stack([self.panel.peer, self.other.peer])
        # Pick a subexpression at the current point. It provides a necessary
        # lower support to each maximum independent of the next test point.
        between = lower - peer[:, :, None] * self.one
        sign = current + base - peer
        g = np.where((sign[0] >= sign[1])[:, None], between[0], between[1])
        h = np.where((current[0] >= current[1])[:, None], shift[0], shift[1])
        h = np.where((current.max(0) > 0)[:, None], h, 0.0)
        for a in (g, h):
            for row in self.panel.seats @ a:
                self.band(row, -np.inf, 1.0 + NUM)
        # The same complete set of seats must witness every corner on Q.
        # It need not coincide with the people who prefer Q over P.
        m = np.maximum(0.0, base + PX * self.limit[self.panel.corner] - peer - 1.0) + 1.0e-5
        for j, flag in zip(self.complete, self.Y, strict=True):
            for i in np.flatnonzero(self.panel.seats[j]):
                for c in (0, 1):
                    self.band(between[c, i] + m[c, i] * (flag - self.one), -np.inf, 1.0 + NUM)

    def chords(self, a, b):
        # Convex chord over the difference *of the affine envelopes*,
        # not over the difference of the nonlinear endpoint distances.
        d = a - b
        count = len(self.p)
        vec = d[:, 1 + 2 * count : 1 + 8 * count].reshape(len(d), 2 * count, 3)
        radius = np.repeat(2 * PX * np.sin(self.limit / 2), 2)
        span = np.linalg.norm(vec, axis=2) @ radius + 1e-7
        lo, hi = d[:, 0] - span, d[:, 0] + span
        for k in self.switches:
            if lo[k] >= 0:
                u = a[k]
            elif hi[k] <= 0:
                u = b[k]
            else:
                u = b[k] + (d[k] - lo[k] * self.one) * (hi[k] / (hi[k] - lo[k]))
            self.band(self.gain[k] - u, -np.inf, 0.0)


def upper_bound(
    q, selected, plans, steps, timeout, stop=0.99, binary=False, personal=False, complete=None
):
    m = MixedBound(q, selected, binary=binary, personal=personal, complete=complete)
    chosen = [selected, *plans]
    gains = np.stack([m.improvements(x)[0] for x in chosen])
    values = np.partition(gains, -m.quota, axis=1)[:, -m.quota]
    best = float(values.max())
    upper = m.trivial
    seen = set()
    for p in (selected, chosen[values.argmax()], chosen[gains.sum(1).argmax()]):
        key = tuple(np.asarray(p).ravel())
        if key not in seen:
            seen.add(key)
            m.add(m.project(p))
    rounds = 0
    for i in range(steps):
        if upper < stop:
            break
        result = m.maximize(timeout)
        if result is None:
            break
        bound, v = result
        rounds += 1
        upper = min(upper, bound + PAD)
        m.add(v)
    if upper < best - 1.0e-6:
        raise ValueError("Dual bound below a known admissible challenge")
    slack = m.verify_all(chosen)
    if slack > 1.0e-6:
        raise ValueError("A real layout was removed by the relaxation")
    return dict(
        found=best,
        upper=max(upper, best),
        trivial=m.trivial,
        rounds=rounds,
        statuses=m.attempts,
        quota=m.quota,
        bits=len(m.switches),
        verified=len(chosen) - 1,
        violation=slack,
    )


def feasible_counterexample(a, plans):
    """Show whether the majority bound follows automatically from eligibility."""
    from whole import compare, profile

    m, f = a.measure(plans)
    c = np.flatnonzero(profile(a, m, f)["strict"])
    if not len(c):
        raise ValueError("No eligible plans")
    w = a.manual.seats
    d = compare(m[c], f[c], w)
    scores = np.partition(d, -a.quota, axis=2)[:, :, -a.quota]
    i, j = np.unravel_index(scores.argmax(), scores.shape)
    improvements = d[i, j]
    votes = (np.flatnonzero(improvements > 1.0 + NUM) + 1).tolist()
    value = float(scores[i, j])
    v = dict(
        peak=value, size=len(c), distinct=len({tuple(np.round(plans[k], 10).ravel()) for k in c})
    )
    if value > 1.0 + NUM:
        old, new = int(c[i]), int(c[j])
        use = m[old] - m[new] >= f[old] - f[new]
        proof = []
        for seat in votes:
            cols = np.flatnonzero(w[seat - 1] > 0)
            chosen = [
                dict(corner=int(a.manual.corner[z] + 1), use="M" if use[z] else "F") for z in cols
            ]
            proof.append(dict(seat=seat, gain=float(improvements[seat - 1]), marks=chosen))
        if len(votes) < a.quota:
            raise ValueError("No opposing majority")
        v.update(start=plans[old], alternative=plans[new], witness=proof)
    return v


def audit_one(job):
    """Independently recompute every choice using identical, protected candidates."""
    from removal import nearest
    from whole import Whole, profile, decide

    q, same, options, legacy, empirical, steps, timeout, exact, personal, complete = job
    a = Whole(q, "four", same)
    arr = options["plans"]
    bank = [p["xy"] for p in arr]
    m, f = a.measure(bank)
    valid = profile(a, m, f)
    active = np.flatnonzero(valid["strict"])
    if active.tolist() != [i for i, p in enumerate(arr) if p["strict"]]:
        raise ValueError("Different candidate set")
    choice = decide(m, f, a.manual.seats, active)
    win = choice["robust"]
    if win != options["entry"]["index"]:
        raise ValueError("Changed winner")
    votes = [len(g["sources"]) for g in q["ledger"]]
    alt = nearest(arr, q["frame"]["xy"], q["frame"]["heights"], votes)
    if alt not in active:
        raise ValueError("Unqualified comparator")
    people = []
    for j in range(q["n"]):
        r = choice["risk"][[win, alt], j]
        people.append(
            dict(
                seat=j + 1,
                risk=float(r[0] - r[1]),
                M=float(choice["M"][win, j] - choice["M"][alt, j]),
                F=float(choice["F"][win, j] - choice["F"][alt, j]),
                high=float(choice["delta"][win, alt, j]),
                low=float(-choice["delta"][alt, win, j]),
            )
        )
    c = dict(
        index=alt,
        xy=bank[alt],
        risk=arr[alt]["risk"],
        mean=float(np.mean([p["risk"] for p in people])),
        majority=arr[alt]["majority"],
        whole=arr[alt]["whole"],
        people=people,
    )
    if abs(c["risk"] + c["mean"] - arr[win]["risk"]) > TIE or c["mean"] > TIE:
        raise ValueError("Wrong regret")
    # Include all old positions in the numeric check but never in the election.
    proofs = [p["xy"] for p in arr + legacy["plans"] if not complete or p["strict"]]
    v = upper_bound(
        q,
        bank[win],
        proofs,
        steps,
        timeout,
        binary=exact,
        personal=personal,
        complete=same if complete else None,
    )
    if v["found"] > empirical + NUM or v["upper"] < empirical - NUM:
        raise ValueError("Incompatible with independent larger candidate bank")
    pair = feasible_counterexample(a, proofs) if not personal and not exact else None
    return dict(**v, closest=c, observed=empirical, admittedPair=pair)


def run(args):
    from concurrent.futures import ProcessPoolExecutor, as_completed
    from pipeline import desktop
    from replay_people import check_replay
    from standalone import independent
    from delivery import embed, write_table
    import json

    read = lambda f: json.loads((args.out / (f + ".json")).read_text(encoding="utf8"))
    ref = read("straighten")
    teams = {t["image"]: t for t in ref["teams"]}
    identity = {t["image"]: t["index"] for t in read("local/straighten")}
    primary = read("straighten_direct")
    previous = read("straighten_whole")
    challenge = read("intent")
    jobs = {}
    if args.complete:
        args.personal = True
    old = read("mixed_bound") if args.refine or args.personal else None
    if args.personal:
        for k, t in read("switch_bound").items():
            old[k]["upper"] = min(old[k]["upper"], t["upper"])
    if args.complete:
        for stage in ("protected_bound", "protected_switch"):
            for k, t in read(stage).items():
                old[k]["upper"] = min(old[k]["upper"], t["upper"])
        objection = read("objection")
    for split in ("development", "reserved"):
        data = desktop("ballots", args.project, split, "straighten")
        if data["version"] != ref["version"] or data["algorithm"] != ref["algorithm"]:
            raise ValueError("Changed desktop or eligibility")
        for s in data["samples"]:
            k = s["image"]
            check_replay(teams[k], s, identity[k])
            if primary[k]["grade"] != "whole":
                continue
            if old is not None and old[k]["upper"] < 1:
                continue
            q, b = independent(s)
            floor = challenge[k]["methods"]["robust"]["majority"] if k in challenge else 0.0
            if args.complete:
                floor = objection[k]["after"]["possible"]
            exact = (q["n"] <= 10) if args.complete else args.refine
            jobs[k] = (
                q,
                b["same"],
                primary[k],
                previous[k],
                floor,
                args.steps,
                args.timeout,
                exact,
                args.personal,
                args.complete,
            )
    if set(jobs) != {
        k
        for k, v in primary.items()
        if v["grade"] == "whole" and (old is None or old[k]["upper"] >= 1)
    }:
        raise ValueError("Missing election")
    results = {}
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        queue = {
            pool.submit(audit_one, jobs[k]): k for k in sorted(jobs, key=lambda k: -jobs[k][0]["n"])
        }
        for f in as_completed(queue):
            k = queue[f]
            r = results[k] = f.result()
            print(
                k,
                len(results),
                "of",
                len(jobs),
                "observed",
                round(r["observed"], 4),
                "bound",
                round(r["upper"], 4),
                "rounds",
                r["rounds"],
                "timeouts",
                r["statuses"].count(1),
                flush=True,
            )
    output = {k: results[k] for k in jobs}
    table = [
        dict(
            image=k,
            **{
                name: v
                for name, v in t.items()
                if name not in ("statuses", "closest", "admittedPair")
            },
            anyPair=(t["admittedPair"] or {}).get("peak"),
            timeouts=t["statuses"].count(1),
            closestRisk=t["closest"]["risk"],
            riskDifference=t["closest"]["mean"]
        )
        for k, t in output.items()
    ]
    name = (
        ("protected_switch" if args.refine else "protected_bound")
        if args.personal
        else ("switch_bound" if args.refine else "mixed_bound")
    )
    if args.complete:
        name = "complete_bound"
    if table:
        write_table(args.out / (name + ".csv"), list(table[0]), table)
    (args.out / (name + ".json")).write_text(embed(output), encoding="utf8")


if __name__ == "__main__":
    import argparse
    from pathlib import Path

    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "agreement")
    ap.add_argument("--jobs", type=int, default=5)
    ap.add_argument("--steps", type=int, default=12)
    ap.add_argument("--timeout", type=float, default=4.0)
    ap.add_argument(
        "--refine",
        action="store_true",
        help="Test unresolved rooms with a binary per distinct source pair",
    )
    ap.add_argument(
        "--personal",
        action="store_true",
        help="Restrict alternatives to a superset of the protected set B",
    )
    ap.add_argument(
        "--complete",
        action="store_true",
        help="Require Q to pass the same complete-room tests as P",
    )
    run(ap.parse_args())
