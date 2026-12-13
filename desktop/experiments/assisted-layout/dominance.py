"""Independent person- and direction-level checks, without external labels."""
import numpy as np
from anchors import PX
from ballots import angular, NUM
from solver import unit_vectors


def tail_reference(y, w, n):
    """Average of the largest k/n mass of the peer distribution for each k."""
    y = np.asarray(y)
    w = np.asarray(w)
    if not np.isclose(w.sum(), 1.0) or np.min(w) <= 0:
        raise ValueError("Invalid comparison weights")
    i = np.argsort(-y)
    t = np.arange(1, n + 1) / n
    return np.interp(t, np.r_[0, w[i].cumsum()], np.r_[0, (w[i] * y[i]).cumsum()]) / t


def tail_gap(x, ref):
    y = np.cumsum(np.sort(x)[::-1]) / np.arange(1, len(x) + 1) - ref
    k = y.argmax()
    return float(y[k]), int(k + 1)


def tail_limits(p):
    peers = [[] for _ in range(p.n)]
    for g in p.groups:
        u = p.units[g]
        k = len(g)
        d = angular(u[:, None], u[None, :])
        for i, j in enumerate(p.people[g]):
            other = d[i, np.arange(k) != i, :].ravel()
            peers[j].append((other, np.full(len(other), 1 / (p.count[j] * len(other)))))
    return [
        tail_reference(np.concatenate(v), np.concatenate(w), 2 * len(t))
        for t in peers
        if t
        for v, w in [zip(*t)]
    ]


def tail_audit(p, xy, limits=None):
    # At k=n this is the peer-mean comparison. At smaller k it measures
    # the worst fractions of endpoint errors. Linear interpolation on the
    # candidate side and concavity on the peer side cover all fractions.
    if limits is None:
        limits = tail_limits(p)
    v = p.rays
    q, _ = unit_vectors(np.asarray(xy)[v.index], v.y)
    d = angular(q, v.unit).reshape(-1, 2)
    gap = []
    k = []
    mean = []
    for j, r in zip(np.flatnonzero(p.active), limits, strict=True):
        x = d[p.people == j].ravel()
        g, h = tail_gap(x, r)
        gap.append(g)
        k.append(h)
        mean.append(float(x.mean() - r[-1]))
    return dict(gap=gap, k=k, mean=mean, fail=int((np.array(gap) > NUM).sum()))


def distance_to_cone(points, q):
    """Angle to the positive cone of unit vectors on q's hemisphere."""
    cos = points @ q
    if np.min(cos) <= 0:
        raise ValueError("Rays outside the local hemisphere")
    tangent = points - cos[:, None] * q
    radii = np.linalg.norm(tangent, axis=1)
    if radii.min() < 1.0e-13:
        return 0.0
    a = tangent[0] / radii[0]
    b = np.cross(q, a)
    theta = np.sort(np.arctan2(tangent @ b, tangent @ a))
    if np.diff(np.r_[theta, theta[0] + 2 * np.pi]).max() <= np.pi + 1.0e-13:
        return 0.0
    # In the exterior the closest point is on a ray or a two-ray face.
    minimum = angular(points, q).min()
    i, j = np.triu_indices(len(points), 1)
    x, y = points[i], points[j]
    n = np.cross(x, y)
    ok = (np.sum(np.cross(x, q) * n, axis=1) >= 0) & (np.sum(np.cross(q, y) * n, axis=1) >= 0)
    ok &= np.linalg.norm(n, axis=1) > 1e-12
    if np.any(ok):
        normal = n[ok] / np.linalg.norm(n[ok], axis=1)[:, None]
        minimum = min(minimum, PX * np.arcsin(np.clip(abs(normal @ q).min(), 0.0, 1.0)))
    return float(minimum)


def cone_gap(p, xy):
    r = p.rays
    v, _ = unit_vectors(np.asarray(xy)[r.index], r.y)
    pair = v.reshape(-1, 2, 3)
    return np.array(
        [
            [distance_to_cone(p.units[g, side, :], pair[g[0], side]) for side in (0, 1)]
            for g in p.groups
        ]
    )
