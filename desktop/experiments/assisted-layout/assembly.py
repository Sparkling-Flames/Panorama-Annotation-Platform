"""Whole-room choice. Search is separate from independent reprojection and exact voting."""
import warnings
import numpy as np
from scipy.optimize import minimize
from anchors import Anchor, GuardedRoom
from solver import observations, starting_points, Rays
from ballots import Panel, NUM, interval

SMOOTH = 1.0e-5  # in angular equivalents of one equatorial pixel


def check_input(s):
    if any(p["m"] is None for g in s["ledger"] for p in g["sources"]):
        return "manual-missing"
    if any(not g["manualDirect"] for g in s["ledger"]):
        return "no-manual-wall"
    people = {p["person"] for g in s["ledger"] for p in g["sources"]}
    if len(people) != s["n"]:
        return "unmatched"
    try:
        anchored(s)
    except ValueError as e:
        if str(e) not in ("ambiguous manual anchor", "invalid manual anchor"):
            raise
        return "manual-anchor"
    return None


def abstract(s):
    ids = {p["person"]: i for i, p in enumerate(s["members"])}
    if len(ids) != s["n"]:
        raise ValueError("Inconsistent group size")
    groups = [
        dict(sources=[dict(person=ids[p["person"]], m=p["m"], f=p["f"]) for p in g["sources"]])
        for g in s["ledger"]
    ]
    meth = {
        k: {j: t[j] for j in ("status", "xy") if j in t}
        for k, t in s["methods"].items()
        if k in ("M1", "M1+", "M1+strict")
    }
    return dict(
        n=len(ids),
        frame={
            k: s["frame"][k] for k in ("xy", "heights", "normal", "theta", "limits", "wideLimits")
        },
        ledger=groups,
        methods=meth,
    )


def frame_for(s, domain):
    f = s["frame"]
    domain = domain.removeprefix("peer-")
    if domain == "small":
        return f
    if domain == "four":
        caps = [min(8, x) if l else 0 for l, x in zip(f["limits"], f["wideLimits"], strict=True)]
    elif domain == "native":
        caps = f["wideLimits"]
    else:
        raise ValueError("Unknown motion envelope")
    if np.any(np.asarray(caps) < np.asarray(f["limits"])) or np.any(
        (np.asarray(caps) > 0) != (np.asarray(f["limits"]) > 0)
    ):
        raise ValueError("Movement gate mismatch")
    return {**f, "limits": caps}


def anchored(s, *, probe=False):
    # Protect highly concentrated corners (median 2D deviation <=1 for >=3).
    a = Anchor(s)
    tight = Anchor(s, tight=True)
    keep = tight.cap <= 1
    a.cap[keep] = tight.cap[keep]
    a.pixelLimit[keep] = tight.pixelLimit[keep]
    if probe:
        a.pixelLimit[~keep] = np.maximum(12.0, a.pixelLimit[~keep])
    return a


class Assembly(GuardedRoom):
    def __init__(self, s, domain):
        a = anchored(s, probe=domain.startswith("peer-"))
        super().__init__(frame_for(s, domain), a)
        self.manual = Panel(s, s["n"])
        self.submitted = Panel(s, s["n"], submitted=True)
        self.weight = self.manual.seats.mean(axis=0)
        self.post = observations(s, "M3")
        self.target = None
        self.peerTarget = None
        self.coalition = None
        self.protectIntent = False
        self.d0 = self.manual.distance(self.p)
        self.f0 = self.submitted.distance(self.p)

    def intent(self, xy):
        return interval(
            self.manual, self.manual.distance(xy) - self.d0, self.submitted.distance(xy) - self.f0
        )

    def objective(self, u, data):
        if isinstance(data, Rays):
            return super().objective(u, data)
        panel, w = data
        p, j, _ = self.coordinates(u)
        d, dd = panel.distance(p, j, smoothing=SMOOTH)
        return w @ d, w @ dd

    def extra(self, u, coalition=None):
        """Smooth estimates are upper bounds. Final ballots always use exact arctan2."""
        p, j, _ = self.coordinates(u)
        a = self.manual
        d, dd = a.distance(p, j, smoothing=1.0e-8)
        if coalition is None:
            loc = a.weakest(d)
        else:
            loc = coalition
        g = np.r_[a.seats @ d - a.target, d[loc] - a.peer[loc]]
        h = np.vstack([a.seats @ dd, dd[loc]])
        if not self.protectIntent:
            return g, h
        f, df = self.submitted.distance(p, j, smoothing=1.0e-8)
        # A person may trust different sources on different corners. Take
        # the exact worst increment before averaging inside their one seat.
        use = d - self.d0 >= f - self.f0
        worst = np.maximum(d - self.d0, f - self.f0)
        H = a.seats @ np.where(use[:, None], dd, df)
        return np.r_[g, a.seats @ worst], np.vstack((h, H))

    def conditions(self, u):
        g, d = super().conditions(u)
        if self.target is None:
            return g, d
        e, h = self.extra(u, self.coalition)
        margins = self.target - e
        if self.peerTarget is not None:
            if not self.protectIntent:
                raise ValueError("Separate bounds require both protections")
            margins[: -self.manual.n] = self.peerTarget - e[: -self.manual.n]
        return np.r_[g, margins], np.vstack((d, -h))

    def physical(self, u):
        return super().conditions(u)

    def epigraph(self, start, coalition=None, cap=None):
        # The local constraint is an order statistic. Optimize either this
        # nonsmooth expression or a fixed subset sufficient for the half quota.
        cached = None

        def eval_at(x):
            nonlocal cached
            if cached is None or not np.array_equal(cached[0], x):
                u, t = x[:-1], x[-1]
                g, d = self.physical(u)
                e, h = self.extra(u, coalition)
                grad = np.ones(len(e))
                gap = t - e
                if cap is not None:
                    if not self.protectIntent:
                        raise ValueError("No individual change bound")
                    grad[-self.manual.n :] = 0.0
                    gap[-self.manual.n :] = cap - e[-self.manual.n :]
                jac = np.column_stack((np.vstack((d, -h)), np.r_[np.zeros(len(g)), grad]))
                cached = (x.copy(), np.r_[g, gap], jac)
            return cached

        t0 = max(0.0, self.extra(start, coalition)[0].max())
        x0 = np.r_[start, t0]
        with warnings.catch_warnings():
            warnings.filterwarnings(
                "ignore", message="Values in x were outside bounds during a minimize step"
            )
            v = minimize(
                lambda x: (x[-1], np.eye(1, len(x), len(x) - 1).ravel()),
                x0,
                method="SLSQP",
                jac=True,
                bounds=self.bounds + [(0, None)],
                constraints={
                    "type": "ineq",
                    "fun": lambda x: eval_at(x)[1],
                    "jac": lambda x: eval_at(x)[2],
                },
                options={"ftol": 1e-10, "maxiter": 180},
            )
        if not v.success or not np.isfinite(v.x).all() or eval_at(v.x)[1].min() < -1e-8:
            return None
        return dict(xy=self.coordinates(v.x[:-1])[0].tolist(), t=float(v.x[-1]))

    def supporters(self, xy):
        a = self.manual
        delta = a.distance(xy) - a.peer
        return np.concatenate(
            [g[np.argsort(delta[g], kind="stable")[: k + 1]] for g, k in zip(a.groups, a.k)]
        )

    def accepts(self, xy):
        u = self.seed(xy)
        if not np.allclose(self.coordinates(u)[0], xy, atol=1.0e-8, rtol=0):
            return False
        return self.conditions(u)[0].min() >= -1.0e-8


def ballot_fit(s, domain, probe=False):
    r = Assembly(s, domain)
    pool = []
    miss = []
    result = dict(pool=pool, miss=miss, domain=domain)
    if r.conflict:
        return {**result, "reason": r.conflict}
    source = r.manual
    starts = starting_points(r, s)
    wide = s["methods"].get("M1+", {})
    if wide.get("status") == "ok" and domain != "small":
        z = r.seed(wide["xy"])
        if all(np.linalg.norm(z - x) > 1.0e-6 for _, x in starts):
            starts.append(("wide", z))

    def add(name, xy):
        # Multiple methods may legitimately yield the same proposal.
        c = dict(name=name, xy=xy)
        pool.append(c)
        return c

    def solve(name, data, initial):
        fit = r.fit(data, initial, maxiter=150)
        if not fit["candidates"]:
            miss.append(name)
            return None
        return add(name, fit["candidates"][0]["xy"])

    def seed(c):
        return [(c["name"], r.seed(c["xy"]))]

    def rank(c):
        t = source.audit(c["xy"])
        loss = t["excess"]
        if r.protectIntent:
            loss = max(loss, float(r.intent(c["xy"])["upper"].max()))
        return (loss, t["average"])

    M = (source, r.weight)
    for method in ("M1", "M1+"):
        z = s["methods"].get(method, {})
        if z.get("status") == "ok" and r.accepts(z["xy"]):
            add(method, z["xy"])
    squared = solve("post", r.post, starts)
    median = solve("median", M, starts if not squared else starts + seed(squared))
    if not pool:
        # A phase-I search can also find a geometry witness.
        for _, x in starts:
            v = r.epigraph(x)
            if v is not None:
                median = add("phase1", v["xy"])
                break
    if not pool:
        return {**result, "reason": "not-found"}
    base = median or min(pool, key=rank)
    if not median:
        median = solve("median", M, seed(base))
    if not squared:
        solve("post", r.post, seed(base))
    if probe:
        solve("submitted", (r.submitted, r.weight), seed(base))
        solve("per-mark", (source, np.full_like(r.weight, 1.0 / len(r.weight))), seed(base))
        solve("huber", source.rays, seed(base))

    def negotiate(base, tag):
        v = r.epigraph(r.seed(base["xy"]))
        if v is not None:
            add(tag, v["xy"])
        # Force all members of one currently supporting coalition rather than
        # relying on a derivative at a tie of order statistics.
        best = min(pool, key=rank)
        if rank(best)[0] > NUM:
            fixed = r.supporters(best["xy"])
            v = r.epigraph(r.seed(best["xy"]), fixed)
            if v is not None:
                add(tag + "-fixed", v["xy"])
        best = min(pool, key=rank)
        r.target = rank(best)[0] + NUM * 0.3
        try:
            solve(tag + "-sum", M, seed(best))
            r.coalition = r.supporters(best["xy"])
            solve(tag + "-sum-fixed", M, seed(best))
        finally:
            r.target = None
            r.coalition = None

    if not median or rank(median)[0] > NUM:
        negotiate(base, "budget")
    if probe:
        # Peer-only warm start retained as an ablation. No weight is split
        # between a hand click and an algorithmic revision.
        r.protectIntent = True
        best = min(pool, key=rank)
        negotiate(best, "consent")
        for j, w in enumerate(source.seats):
            other = (r.weight * len(source.seats) - w) / (len(source.seats) - 1)
            solve("except-" + str(j + 1), (source, other), seed(base))
            solve("solo-" + str(j + 1), (source, w), seed(base))
        # A fresh feasible coalition can be more informative than previous starts.
        old = [c for c in pool if not c["name"].startswith(("except-", "solo-"))]
        best = min(pool, key=rank)
        if rank(best)[0] + NUM < min(rank(c)[0] for c in old):
            negotiate(best, "challenge")
        original = {c["name"]: c for c in pool}
        for strict, prefix in ((False, "bounded-"), (True, "robust-")):
            r.protectIntent = strict
            best = min(pool, key=rank)
            r.target = rank(best)[0] + NUM * 0.5
            for j, w in enumerate(source.seats):
                other = (r.weight * len(source.seats) - w) / (len(source.seats) - 1)
                for mode, weight in (("except-", other), ("solo-", w)):
                    name = mode + str(j + 1)
                    if name in original and rank(original[name])[0] <= r.target:
                        add(prefix + name, original[name]["xy"])
                        continue
                    solve(prefix + name, (source, weight), seed(best))
            r.target = None
        # A minimum worst change can steer almost every other seat away
        # from their observations. Stop rewarding it once the declared limit
        # is met and optimize peer agreement then equal-seat distance.
        for margin, label in ((0.5, "half"), (1.0, "one")):

            def admissible():
                return [c for c in pool if rank(c)[0] <= margin + NUM * 0.2]

            def by_peer(c):
                t = source.audit(c["xy"])
                return (t["excess"], t["average"])

            allowed = admissible()
            if not allowed:
                continue
            best = min(allowed, key=by_peer)
            if by_peer(best)[0] > NUM:
                v = r.epigraph(r.seed(best["xy"]), cap=margin)
                if v is not None:
                    add(label + "-min", v["xy"])
                best = min(admissible(), key=by_peer)
            r.target = margin + NUM * 0.2
            r.peerTarget = by_peer(best)[0] + NUM * 0.35
            solve(label + "-avg", M, seed(best))
            r.coalition = r.supporters(best["xy"])
            solve(label + "-fixed", M, seed(best))
            r.coalition = None
            if label == "one":
                for j, w in enumerate(source.seats):
                    other = (r.weight * len(source.seats) - w) / (len(source.seats) - 1)
                    solve(label + "-except-" + str(j + 1), (source, other), seed(best))
            r.target = None
            r.peerTarget = None
            # The actual decision rule is linear in the seat scores. Every
            # individual and local inequality is a condition, not a bonus.
            feasible = admissible()
            start = min(feasible, key=lambda c: rank(c)[1])
            r.target = margin + NUM * 0.2
            term = "cap-" + label + "-"
            solved = solve(term + "mean", M, seed(start))
            r.coalition = r.supporters(start["xy"])
            solve(term + "fixed", M, seed(start))
            r.coalition = None
            if label == "one":
                for j, w in enumerate(source.seats):
                    other = (r.weight * len(source.seats) - w) / (len(source.seats) - 1)
                    prior = original.get("except-" + str(j + 1))
                    if prior and rank(prior)[0] <= r.target:
                        continue
                    solve(term + "except-" + str(j + 1), (source, other), seed(solved or start))
            r.target = None
    return result
