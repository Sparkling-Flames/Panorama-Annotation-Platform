"""An intersection of the same majority across the room. One regret per person.

The two ledgers are possible readings of one ballot, never additional members.
All choices use fixed ring identities and exact losses on individually audited layouts.
"""
import warnings
import numpy as np
from scipy.optimize import minimize
from assembly import Assembly
from ballots import NUM, TIE


def shape_class(p, k):
    extra = len(p["marks"]) > p["matched"]
    missing = p["matched"] < k
    if extra and missing:
        return "both"
    if extra:
        return "extra"
    if missing:
        return "missing"
    return "same" if p["direct"] == k else "order"


def structure(t):
    # In the historical simulation all recovered manual points are on one
    # original ring. Do not infer this from a sequence of human edits.
    if t["cohort"] == "actual":
        raise ValueError("A common pre-tool snapshot is required")
    return np.array(
        [
            shape_class(p, len(t["support"])) == "same"
            and all(p["seat"] in w["verified"] for w in t["walls"])
            for p in t["people"]
        ]
    )


def profile(a, m, f):
    """Rows of m and f index candidate layouts; columns index matched person-corners."""
    m = np.asarray(m)
    f = np.asarray(f)
    w = a.manual.seats
    dm = m - a.manual.peer
    df = f - a.submitted.peer
    dg = np.maximum(dm, df)
    change = np.maximum(m - a.d0, f - a.f0)
    # Separate per-person increments from per-corner agreement. The signed maximum
    # above is the exact maximum over every choice of one whole source per pair.
    positive = np.maximum(0.0, change) @ w.T
    joint = dg @ w.T

    def local(d):
        t = [np.partition(d[:, g], k, axis=1)[:, k] for g, k in zip(a.manual.groups, a.manual.k)]
        return np.max(t, axis=0)

    base = np.maximum.reduce(
        [np.zeros(len(m)), (dm @ w.T).max(1), local(dm), (change @ w.T).max(1)]
    )
    extra = np.maximum.reduce([base, joint.max(1), positive.max(1), local(df)])

    def rows(d):
        v = np.stack([d[:, g].max(1) for g in a.seat_columns], axis=1)
        return np.where(a.same[None, :], v, np.inf)

    u = rows(dm)
    v = rows(df)
    openM = u <= 1.0 + NUM
    openF = v <= 1.0 + NUM
    openBoth = openM & openF
    whole = np.partition(np.maximum(u, v), a.quota - 1, axis=1)[:, a.quota - 1]
    return dict(
        base=base,
        positive=positive,
        joint=joint,
        extra=extra,
        openM=openM,
        openF=openF,
        openBoth=openBoth,
        whole=whole,
        strict=np.maximum(extra, whole) <= 1.0 + NUM,
    )


def compare(m, f, w):
    """For each P,Q and person, compute max reading of D(P)-D(Q).
    Rows reflect whole-room plans. Every angle may choose one of two paired observations.
    """
    if not (m.shape == f.shape and w.shape[1] == m.shape[1]) or not np.allclose(w.sum(1), 1.0):
        raise ValueError("Invalid seat matrix")
    v = np.empty((len(m), len(m), len(w)))
    for j, r in enumerate(w):
        keep = r > 0
        x = m[:, keep]
        y = f[:, keep]
        v[:, :, j] = np.maximum(x[:, None] - x[None, :], y[:, None] - y[None, :]) @ r[keep]
    return v


def decide(m, f, w, allowed):
    """Q may be any protected option, even if outside the stronger majority subset."""
    allowed = np.asarray(allowed, dtype=int)
    if not len(allowed):
        raise ValueError("No safe room")
    delta = compare(m, f, w)
    individual = delta.max(axis=1)
    collective = delta.mean(axis=2).max(axis=1)
    manual = m @ w.T
    final = f @ w.T
    mid = (manual + final) * 0.5

    def best(x):
        return int(allowed[x[allowed].argmin()])

    winner = best(individual.mean(1))
    without = allowed[(individual[allowed].sum(1)[:, None] - individual[allowed]).argmin(axis=0)]
    j = np.arange(len(w))
    gains = individual[without, j] - individual[winner]
    if np.min(gains) < -TIE or np.min(delta[without, winner, j]) < -TIE:
        raise ValueError("Participation inequality failed")
    return dict(
        robust=winner,
        manual=best(manual.mean(1)),
        submitted=best(final.mean(1)),
        middle=best(mid.mean(1)),
        group=best(collective),
        gains=gains,
        without=without,
        risk=individual,
        teamRisk=collective,
        delta=delta,
        M=manual,
        F=final,
    )


def trace_scenarios(mp, fp, m, f, w):
    """One maximizing source assignment and comparator per person, serialized as affine cuts."""
    diff = mp - m
    other = fp - f
    j = np.arange(len(w))
    q = (np.maximum(diff, other) @ w.T).argmax(axis=0)
    left = w * (diff[q] >= other[q])
    right = w - left
    reference = (m[q] * left + f[q] * right).sum(axis=1)
    return left, right, reference, j


def scenario(a, u, cuts):
    left, right, reference, _ = cuts
    p, j, _ = a.coordinates(u)
    d, dd = a.manual.distance(p, j, smoothing=1e-8)
    f, df = a.submitted.distance(p, j, smoothing=1e-8)
    return left @ d + right @ f - reference, left @ dd + right @ df


class Whole(Assembly):
    def __init__(self, s, domain, same):
        super().__init__(s, domain)
        self.same = np.asarray(same, dtype=bool)
        if not self.manual.active.all() or self.same.shape != (self.manual.n,):
            raise ValueError("Each member must be represented")
        self.quota = self.manual.n // 2 + 1
        self.seat_columns = [np.flatnonzero(row) for row in self.manual.seats]
        self.level = "base"
        self.protectIntent = True

    def measure(self, plans):
        return tuple(
            np.stack([panel.distance(p) for p in plans]) for panel in (self.manual, self.submitted)
        )

    def objective(self, u, data):
        if isinstance(data, str) and data == "middle":
            x, g = super().objective(u, (self.manual, self.weight))
            y, h = super().objective(u, (self.submitted, self.weight))
            return 0.5 * (x + y), 0.5 * (g + h)
        return super().objective(u, data)

    def extra(self, u, coalition=None):
        if self.level == "base":
            return super().extra(u, coalition)
        p, j, _ = self.coordinates(u)
        w = self.manual.seats
        m, dm = self.manual.distance(p, j, smoothing=1e-8)
        f, df = self.submitted.distance(p, j, smoothing=1e-8)
        left = m - self.manual.peer
        right = f - self.submitted.peer
        g = np.maximum(left, right)
        h = np.where((left >= right)[:, None], dm, df)
        a = m - self.d0
        b = f - self.f0
        change = np.maximum(a, b)
        dd = np.where((a >= b)[:, None], dm, df)
        val = [w @ g, w @ np.maximum(change, 0.0)]
        jac = [w @ h, w @ (dd * (change > 0)[:, None])]
        if self.level == "whole":
            # A common strict majority of full rings also satisfies both
            # local quotas. Requiring it never changes the other seats' weights.
            if self.same.sum() < self.quota:
                raise ValueError("No structural majority")
            if coalition is None:
                col = [c[g[c].argmax()] for c, yes in zip(self.seat_columns, self.same) if yes]
                ix = np.asarray(col)[np.argsort(g[col], kind="stable")[: self.quota]]
            else:
                ix = coalition
            val.append(g[ix])
            jac.append(h[ix])
        elif self.level == "plus":
            for panel, d, z, k in ((self.manual, m, left, dm), (self.submitted, f, right, df)):
                loc = panel.weakest(d)
                val.append(z[loc])
                jac.append(k[loc])
        else:
            raise ValueError("Unknown consensus level")
        return np.concatenate(val), np.vstack(jac)

    def supporters(self, xy):
        if self.level == "base":
            return super().supporters(xy)
        if self.level != "whole" or self.same.sum() < self.quota:
            raise ValueError("No coherent majority")
        m, f = self.measure([xy])
        d = np.maximum(m[0] - self.manual.peer, f[0] - self.submitted.peer)
        rank = [(d[c].max(), j) for j, c in enumerate(self.seat_columns) if self.same[j]]
        return np.concatenate([self.seat_columns[j] for _, j in sorted(rank)[: self.quota]])

    def polish(self, plans, index, rounds=8):
        """Minimize the mean personal worst regret over a frozen set of legal alternatives.

        An epigraph per person, with only active scenario cuts. An approximate
        point is merely a new proposal. Final decisions use exact finite regret.
        """
        m, f = self.measure(plans)
        w = self.manual.seats
        u = self.seed(plans[index])
        z = len(u)
        n = len(w)
        pm = m[index]
        pf = f[index]
        cuts = trace_scenarios(pm, pf, m, f, w)

        def score(m1, f1):
            return (np.maximum(m1 - m, f1 - f) @ w.T).max(0)

        best = None
        best_loss = np.inf
        unit = np.eye(n)
        grad = np.r_[np.zeros(z), np.ones(n) / n]
        for _ in range(rounds):
            ids = cuts[-1]
            state = None

            def evaluate(x):
                nonlocal state
                if state is None or not np.array_equal(state[0], x):
                    g, d = self.conditions(x[:z])
                    a, b = scenario(self, x[:z], cuts)
                    J = np.block([[d, np.zeros((len(g), n))], [-b, unit[ids]]])
                    state = (x.copy(), np.r_[g, x[z:][ids] - a], J)
                return state

            with warnings.catch_warnings():
                warnings.filterwarnings(
                    "ignore", message="Values in x were outside bounds during a minimize step"
                )
                res = minimize(
                    lambda x: (grad @ x, grad),
                    np.r_[u, score(pm, pf)],
                    method="SLSQP",
                    jac=True,
                    bounds=self.bounds + [(None, None)] * n,
                    constraints={
                        "type": "ineq",
                        "fun": lambda x: evaluate(x)[1],
                        "jac": lambda x: evaluate(x)[2],
                    },
                    options={"maxiter": 120, "ftol": 1.0e-10},
                )
            if (
                not res.success
                or not np.isfinite(res.x).all()
                or evaluate(res.x)[1].min() < -1.0e-8
            ):
                break
            u = res.x[:z]
            p = self.coordinates(u)[0]
            pm = self.manual.distance(p)
            pf = self.submitted.distance(p)
            value = score(pm, pf)
            if value.mean() < best_loss:
                best = p.tolist()
                best_loss = value.mean()
            loc = np.flatnonzero(value > res.x[z:] + 1.0e-7)
            if not len(loc):
                break
            active = trace_scenarios(pm, pf, m, f, w)
            cuts = tuple(
                np.concatenate([old, new[loc]]) for old, new in zip(cuts, active, strict=True)
            )
        return best
