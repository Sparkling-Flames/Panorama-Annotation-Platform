"""One paired observation per person/corner. Wall evidence uses that same budget."""
from dataclasses import dataclass

import numpy as np

from solver import HUBER, dots, observations, perp, unit_vectors, wrap


@dataclass(frozen=True)
class Design:
    # 'both' scores both latitudes, 'profile' minimizes top error along
    # its candidate meridian, 'floor' scores only the common azimuth and bottom.
    ray: str = "both"
    loss: str = "cauchy"
    wall: str = "arc"  # corrected, 'raw' = integral, 'line' = endpoint distances
    guard: str = "none"
    scale: str = "fixed"


@dataclass(frozen=True)
class Data:
    index: np.ndarray
    observed: np.ndarray
    y: np.ndarray
    weights: np.ndarray
    edge: np.ndarray
    lower: np.ndarray
    raw: np.ndarray
    adjusted: np.ndarray
    skipped: int
    endpointScale: np.ndarray
    pairScale: np.ndarray


def local_scales(index, obs):
    """Robust angular spreads measured on manual rays only. A unit is one 1024-wide pixel."""
    sides = np.full((len(obs), 2), HUBER)
    pair = np.full((len(obs), 2), HUBER)
    for i in np.unique(index):
        rows = index == i
        if np.count_nonzero(rows) < 3:
            continue
        q = obs[rows]
        az = np.arctan2(q[:, 1, 0], -q[:, 1, 1])
        # Circular centre for a cluster spanning < pi, independent of which side of the seam.
        ref = np.arctan2(np.sin(az).sum(), np.cos(az).sum())
        delta = wrap(az - ref)
        if np.ptp(delta) >= np.pi:
            continue
        mid = ref + np.median(delta)
        el = np.median(np.arctan2(q[:, :, 2], np.linalg.norm(q[:, :, :2], axis=2)), axis=0)
        center = np.column_stack((np.sin(mid) * np.cos(el), -np.cos(mid) * np.cos(el), np.sin(el)))
        dist = np.arctan2(np.linalg.norm(np.cross(q, center), axis=2), np.sum(q * center, axis=2))
        sides[rows] = np.maximum(np.pi / 512, np.median(dist, axis=0))
        pair[rows] = max(np.pi / 512, np.median(np.sqrt(np.mean(dist**2, axis=1))))
    return sides, pair


def arc_gram(a, b):
    """E[qq^T] for a unit ray q uniform in angle on the minor arc a--b.

    In the midpoint frame the cross term vanishes. (1 +/- sinc)/2
    are the two moments. Correcting for endpoint noise bounds this
    rank-two form by the mean squared cross-track sine at the endpoints.
    """
    norm = np.linalg.norm(a + b, axis=1)
    diff = np.linalg.norm(b - a, axis=1)
    if np.any(norm < 1e-10):
        raise ValueError("Antipodal rays have no unique minor arc")
    mid = (a + b) / norm[:, None]
    tangent = (b - a) / np.maximum(diff[:, None], 1e-15)
    angle = 2 * np.arctan2(diff, norm)
    s = np.sinc(angle / np.pi)
    raw = (1 + s)[:, None, None] * np.einsum("ni,nj->nij", mid, mid) / 2
    raw += (1 - s)[:, None, None] * np.einsum("ni,nj->nij", tangent, tangent) / 2
    gamma = norm**2 / (2 * (1 + s))
    return raw, raw * gamma[:, None, None]


def assemble(sample):
    """The TS bridge proves co-occurrence. Reject mismatched tangential intervals."""
    rays = observations(sample, "M4-M")
    if rays is None:
        return None
    members = sample["ledger"]
    p = np.asarray(sample["frame"]["xy"])
    obs = rays.unit.reshape(-1, 2, 3)
    bottom = obs[:, 1, :]
    if np.any(bottom[:, 2] >= 0):
        raise ValueError("Invalid lower ray")
    ground = -bottom[:, :2] / bottom[:, 2, None]
    ids = []
    start = 0
    for g in members:
        labels = [v["person"] for v in g["sources"]]
        if len(set(labels)) != len(labels):
            raise ValueError("Duplicate corner vote")
        ids.append(dict(zip(labels, range(start, start + len(labels)))))
        start += len(labels)
    weights = np.ones(start)
    edge = []
    lower = []
    skipped = 0
    for i, g in enumerate(members):
        j = (i + 1) % len(members)
        ab = p[j] - p[i]
        den = ab @ ab
        directed = g["manualDirect"]
        if len(directed) != len(set(directed)) or not set(directed).issubset(
            set(g["direct"]) & ids[i].keys() & ids[j].keys()
        ):
            raise ValueError("Invalid direct wall evidence")
        for person in directed:
            a, b = ids[i][person], ids[j][person]
            # Never turn a gap, a distinct collinear segment or a degenerate
            # arc into an additional vote. Unspent mass stays at the endpoints.
            s = (ground[[a, b]] - p[i]) @ ab
            if (
                max(s) <= 0
                or min(s) >= den
                or np.linalg.norm(bottom[a] + bottom[b]) < 1e-10
                or np.linalg.norm(bottom[a] - bottom[b]) < 1e-12
            ):
                skipped += 1
                continue
            weights[[a, b]] -= 0.25
            edge.append(i)
            lower.append(bottom[[a, b]])
    lower = np.asarray(lower).reshape(-1, 2, 3)
    raw, adjusted = arc_gram(lower[:, 0], lower[:, 1])
    index = rays.index[::2]
    return Data(
        index,
        obs,
        rays.y,
        weights,
        np.asarray(edge, dtype=int),
        lower,
        raw,
        adjusted,
        skipped,
        *local_scales(index, obs)
    )


def normals(p, jac):
    """Normals of origin planes through floor edges; also valid for non-orthogonal F."""
    v = np.column_stack((p, -np.ones(len(p))))
    dv = np.concatenate((jac.transpose(0, 2, 1), np.zeros((len(p), jac.shape[2], 1))), axis=2)
    b = np.roll(v, -1, axis=0)
    n = np.cross(v, b)
    dn = np.cross(dv, b[:, None, :]) + np.cross(v[:, None, :], np.roll(dv, -1, axis=0))
    r = np.maximum(np.linalg.norm(n, axis=1), 1e-14)
    n = n / r[:, None]
    dn -= np.einsum("nki,ni->nk", dn, n)[:, :, None] * n[:, None, :]
    return n, dn.transpose(0, 2, 1) / r[:, None, None]


def paired_error(p, data, ray, factor=None):
    """Return squared angular residual per pair and derivative w.r.t. its floor point."""
    x = p[data.index]
    pred, r = unit_vectors(x.repeat(2, axis=0), data.y)
    measured = data.observed.reshape(-1, 3)
    cos = dots(pred, measured)
    tangent = measured - pred * cos[:, None]
    sin = np.linalg.norm(tangent, axis=1)
    angle = np.arctan2(sin, cos)
    d = (-2 * angle / (np.maximum(sin, 1e-14) * r))[:, None] * tangent[:, :2]
    residual = angle.reshape(-1, 2) ** 2
    d = d.reshape(-1, 2, 2)
    if ray == "floor":
        if factor is not None:
            return residual[:, 1] * factor[:, 1], d[:, 1] * factor[:, 1, None]
        return residual[:, 1], d[:, 1]
    if ray == "profile":
        top = data.observed[:, 0]
        # Nearest point on the top meridian. The far half is bounded
        # by its nearer pole. Heights of the delivered corners stay frozen.
        h = np.linalg.norm(top[:, :2], axis=1)
        delta = wrap(np.arctan2(x[:, 0], -x[:, 1]) - np.arctan2(top[:, 0], -top[:, 1]))
        beta = np.clip(h * np.sin(delta), -1, 1)
        t = np.arcsin(beta)
        far = np.cos(delta) < 0
        residual[:, 0] = np.where(far, np.arcsin(np.minimum(1, h)) ** 2, t * t)
        az_grad = perp(x) / np.maximum(dots(x, x), 1e-15)[:, None]
        dt = h * np.cos(delta) / np.sqrt(np.maximum(1 - beta**2, 1e-14))
        d[:, 0] = np.where(far, 0.0, 2 * t * dt)[:, None] * az_grad
    elif ray != "both":
        raise ValueError("Unknown ray model")
    if factor is not None:
        residual *= factor
        d *= factor[:, :, None]
    return residual.mean(axis=1), d.mean(axis=1)


def robust(x, kind):
    """x is a squared distance. Return rho and derivative with respect to x."""
    if kind == "cauchy":
        return 0.5 * np.log1p(x / HUBER**2), 0.5 / (HUBER**2 + x)
    if kind == "huber":
        t = np.sqrt(np.maximum(x, 0)) / HUBER
        return np.where(t <= 1, 0.5 * t * t, t - 0.5), 0.5 / (HUBER**2 * np.maximum(t, 1))
    raise ValueError("Unknown robust loss")


class ArcLoss:
    def __init__(self, data, spec):
        self.data = data
        self.spec = spec
        self.weights = data.weights if spec.wall != "none" else np.ones_like(data.weights)
        self.point_factor = None
        self.wall_factor = None
        if spec.scale != "fixed":
            scale = {"pair": data.pairScale, "endpoint": data.endpointScale}[spec.scale]
            self.point_factor = (HUBER / scale) ** 2
            ids, first = np.unique(data.index, return_index=True)
            if not np.array_equal(ids, np.arange(len(first))):
                raise ValueError("Missing group")
            floor_var = scale[first, 1] ** 2
            self.wall_factor = 2 * HUBER**2 / (floor_var + np.roll(floor_var, -1))[data.edge]

    def __call__(self, p, jac):
        d = self.data
        choice = self.spec
        err, dx = paired_error(p, d, choice.ray, self.point_factor)
        rho, w = robust(err, choice.loss)
        loss = self.weights @ rho
        grad = np.einsum("n,ni,nik->k", self.weights * w, dx, jac[d.index])
        if choice.wall != "none" and len(d.edge):
            n, dn = normals(p, jac)
            g = n[d.edge]
            if choice.wall == "line":
                # Orthodromic endpoint-to-supporting-line error (no inverse length factor).
                dot = np.clip(np.einsum("nji,ni->nj", d.lower, g), -1.0, 1.0)
                dist = np.arcsin(dot)
                err = np.mean(dist**2, axis=1)
                dn_err = np.einsum(
                    "nj,nji->ni", dist / np.sqrt(np.maximum(1 - dot * dot, 1e-14)), d.lower
                )
            elif choice.wall in ("raw", "arc"):
                gram = d.raw if choice.wall == "raw" else d.adjusted
                prod = np.einsum("nij,nj->ni", gram, g)
                err = np.maximum(dots(g, prod), 0.0)
                dn_err = 2 * prod
            else:
                raise ValueError("Unknown wall model")
            if self.wall_factor is not None:
                err = err * self.wall_factor
                dn_err = dn_err * self.wall_factor[:, None]
            rho, w = robust(err, choice.loss)
            loss += 0.5 * rho.sum()
            grad += 0.5 * np.einsum("n,ni,nik->k", w, dn_err, dn[d.edge])
        return loss / len(d.index), grad / len(d.index)
