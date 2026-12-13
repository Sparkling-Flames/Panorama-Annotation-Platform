"""Each row of Panel.weights represents one submitted person, even if they abstain.

Every unit of distance is 2π/1024 rad on the sphere, not a screen-space distance.
Pair medians and personal budgets depend only on the actual peer observations.
"""
import numpy as np
from solver import observations, unit_vectors, dots
from anchors import PX

NUM = 1.0e-6  # numerical tolerance in angular units for replaying optimizer outputs
TIE = 1.0e-8


def angular(a, b):
    return PX * np.arctan2(np.linalg.norm(np.cross(a, b), axis=-1), (a * b).sum(axis=-1))


class Panel:
    def __init__(self, s, n, *, submitted=False):
        self.n = n
        self.groups = []
        self.count = np.zeros(n, int)
        self.people = []
        self.peer = []
        self.peerMean = []
        self.rays = rays = observations(s, "M4-F" if submitted else "M4-M")
        if rays is None:
            raise ValueError("manual pair missing")
        self.units = rays.unit.reshape(-1, 2, 3)
        self.corner = rays.index[::2]
        for i, g in enumerate(s["ledger"]):
            who = np.array([r["person"] for r in g["sources"]], int)
            k = len(who)
            if k < 2 or min(who) < 0 or max(who) >= n:
                raise ValueError("Invalid seat or missing peer")
            if len(np.unique(who)) != k:
                raise ValueError("duplicate vote")
            self.count[who] += 1
            self.people.extend(who)
            loc = np.flatnonzero(self.corner == i)
            self.groups.append(loc)
            u = self.units[loc]
            pair = angular(u[:, None], u[None, :]).mean(axis=-1)
            other = pair[~np.eye(k, dtype=bool)].reshape(k, k - 1)
            self.peer.extend(np.median(other, axis=1))
            self.peerMean.extend(np.mean(other, axis=1))
        self.people = np.asarray(self.people)
        self.active = self.count > 0
        self.weights = np.zeros((n, len(self.people)))
        self.weights[self.people, np.arange(len(self.people))] = 1 / self.count[self.people]
        self.peer = np.asarray(self.peer)
        self.budget = self.weights @ self.peer
        self.meanBudget = self.weights @ self.peerMean
        self.seats = self.weights[self.active]
        self.target = self.budget[self.active]
        self.k = np.array([(len(c) - 1) // 2 for c in self.groups])

    def distance(self, p, jac=None, *, smoothing=0.0):
        r = self.rays
        v, norm = unit_vectors(np.asarray(p)[r.index], r.y)
        cos = dots(v, r.unit)
        tangent = r.unit - v * cos[:, None]
        sin = np.linalg.norm(tangent, axis=1)
        angle = PX * np.arctan2(sin, cos)
        if jac is None:
            return angle.reshape(-1, 2).mean(axis=1)
        smooth = np.hypot(angle, smoothing)
        coeff = -PX * (angle / np.maximum(smooth, 1e-15)) / (np.maximum(sin, 1e-14) * norm)
        grad = np.einsum("ni,nij,n->nj", tangent[:, :2], jac[r.index], coeff)
        return smooth.reshape(-1, 2).mean(axis=1), (grad[::2] + grad[1::2]) / 2

    def weakest(self, d):
        """Return the observation at which each original half-support quota is attained."""
        difference = d - self.peer
        return np.array(
            [g[np.argsort(difference[g], kind="stable")[k]] for g, k in zip(self.groups, self.k)]
        )

    def audit(self, p):
        d = self.distance(p)
        L = self.seats @ d
        gap = L - self.target
        local = d - self.peer
        cut = self.weakest(d)
        personal = float(gap.max())
        angularGap = float(local[cut].max())
        localCount = [int((local[g] <= NUM).sum()) for g in self.groups]
        return dict(
            average=float(L.mean()),
            person=L.tolist(),
            pairs=d.tolist(),
            gap=gap.tolist(),
            localGap=local[cut].tolist(),
            personal=personal,
            local=angularGap,
            excess=max(0.0, personal, angularGap),
            unmatched=int((~self.active).sum()),
            localCount=localCount,
            fail=int((gap > NUM).sum()),
            failMean=int((L > self.meanBudget[self.active] + NUM).sum()),
        )


def challenge(d, selected, n):
    """Largest guaranteed gain of an absolute majority moving together to one other plan.

    The score is a lower bound on the supremum over continuous feasible alternatives.
    Missing seats are outside d and cannot reduce the majority quota.
    """
    k = n // 2 + 1
    d = np.asarray(d)
    if d.shape[1] < k or len(d) < 2:
        return None
    gains = d[selected] - d
    kth = np.partition(gains, -k, axis=1)[:, -k]
    i = int(np.argmax(kth))
    if kth[i] <= TIE:
        i = selected
    return dict(
        gain=float(kth[i]),
        index=i,
        benefit=int((gains[i] > TIE).sum()),
        worse=int((gains[i] < -TIE).sum()),
        harm=float(max(0.0, -gains[i].min())),
        quota=k,
    )


def interval(panel, manual, final):
    """Gains/losses relative to one layout; choose at most one source for each whole pair."""
    w = panel.seats
    return dict(
        lower=w @ np.minimum(manual, final),
        upper=w @ np.maximum(manual, final),
        manual=w @ manual,
        final=w @ final,
    )


def participation(d, allowed, i):
    allowed = np.asarray(allowed)
    if i not in allowed or d[i].sum() > d[allowed].sum(axis=1).min() + TIE:
        raise ValueError("Candidate must minimize the equal-seat loss on this same pool")
    if len(allowed) < 2:
        return None
    other = d[allowed].sum(axis=1)[:, None] - d[allowed]
    w = allowed[other.argmin(axis=0)]
    gain = d[w, np.arange(d.shape[1])] - d[i]
    if gain.min() < -TIE:
        raise ValueError("Fixed-pool participation violation")
    return np.maximum(gain, 0).tolist()


def choice(d, excess):
    """Lexicographic *within the audited pool*. No implicit relaxation beyond NUM."""
    d = np.asarray(d)
    extra = np.maximum(0.0, excess)
    if not np.isfinite(d).all() or not np.isfinite(extra).all():
        raise ValueError("Nonfinite ballot")
    total = d.sum(axis=1)
    old = np.flatnonzero(extra <= extra.min() + NUM)
    before = int(old[total[old].argmin()])
    # Personal Pareto filter, before any local quota. A tiny round-trip tie
    # on one seat cannot reverse a material aggregate improvement elsewhere.
    diff = d[:, None, :] - d[None, :, :]
    exact = (diff <= 0).all(axis=2) & (diff < 0).any(axis=2)
    numerical = (diff <= TIE).all(axis=2) & (diff.mean(axis=2) < -TIE)
    front = np.flatnonzero(~(exact | numerical).any(axis=0))
    low = extra[front].min()
    allowed = front[extra[front] <= low + NUM]
    i = int(allowed[total[allowed].argmin()])
    return dict(
        selected=i,
        before=before,
        front=front.tolist(),
        free=int(total.argmin()),
        tolerance=float(low),
        allowed=allowed.tolist(),
        participation=participation(d, allowed, i),
    )


def compare_sources(dm, df):
    """Compare with one common alternative, allowing any per-person M/F mixture."""
    low, high = np.minimum(dm, df), np.maximum(dm, df)
    return dict(
        lower=float(low.mean()),
        upper=float(high.mean()),
        near=int((high < -TIE).sum()),
        far=int((low > TIE).sum()),
        flip=int(((low < -TIE) & (high > TIE)).sum()),
        tie=int(((low >= -TIE) & (high <= TIE)).sum()),
        weak=int(((np.abs(low) <= TIE) ^ (np.abs(high) <= TIE)).sum()),
    )


def protected_choice(d, peer, cost, limit):
    """First rule out Pareto losses, then cap individual and local concessions.

    Within the predeclared allowance preserve peer evidence before overall
    distance. An empty set yields a labeled review candidate, never a pass.
    """
    d = np.asarray(d)
    peer = np.asarray(peer)
    cost = np.asarray(cost)
    if (peer > cost + NUM).any() or not np.isfinite(peer).all():
        raise ValueError("Invalid peer guard")
    result = choice(d, cost)
    front = np.asarray(result["front"])
    safe = front[cost[front] <= limit + NUM]
    result.update(eligible=safe.tolist(), review=not len(safe), limit=limit)
    if not len(safe):
        return result
    admitted = safe[peer[safe] <= peer[safe].min() + NUM]
    best = int(admitted[d[admitted].sum(axis=1).argmin()])
    result.update(
        allowed=admitted.tolist(), selected=best, participation=participation(d, admitted, best)
    )
    return result


def within_budget(d, peer, cost, limit):
    """The safety budget defines admissible choices, never a second vote.

    A whole-room Pareto improvement only vetoes a plan if it too satisfies
    every safeguard. An outside improvement remains a recorded disagreement.
    """
    d = np.asarray(d)
    result = choice(d, cost)
    if (np.asarray(peer) > np.asarray(cost) + NUM).any():
        raise ValueError("Invalid personal limit")
    allowed = np.flatnonzero(np.asarray(cost) <= limit + NUM)
    result.update(eligible=allowed.tolist(), review=not len(allowed), limit=limit)
    if not len(allowed):
        return result
    total = d[allowed].sum(axis=1)
    best = int(allowed[total.argmin()])
    result.update(
        selected=best, allowed=allowed.tolist(), participation=participation(d, allowed, best)
    )
    return result
