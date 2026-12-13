"""Fixed-topology wall fit. No image IDs, project paths, scores or references here."""
from dataclasses import dataclass
from functools import partial
import warnings

import numpy as np
from scipy.optimize import minimize

PI = np.pi
HUBER = PI / 180
PIXELS_PER_RAD = 1024 / PI
METHODS = ("M3", "M4-F", "M4-M", "M4-A")
KEEP = 0.7500001  # leave numerical slack for the independent desktop audit


def wrap(a, period=2 * PI):
    return (a + period / 2) % period - period / 2


def unit_vectors(p, height):
    v = np.column_stack((p, height))
    length = np.linalg.norm(v, axis=1)
    return v / length[:, None], length


@dataclass(frozen=True)
class Rays:
    index: np.ndarray
    unit: np.ndarray
    y: np.ndarray


def observations(sample, key):
    """M3 repeats the same median for each vote. Both M4 variants use one pair per vote."""
    frame = sample["frame"]
    index = np.repeat(
        np.arange(len(sample["ledger"])), [len(c["sources"]) for c in sample["ledger"]]
    )
    y = np.column_stack((np.asarray(frame["heights"])[index] - 1, -np.ones(len(index)))).ravel()
    index = np.repeat(index, 2)
    if key == "M3":
        unit, _ = unit_vectors(np.asarray(frame["xy"])[index], y)
    else:
        source = {"M4-M": "m", "M4-F": "f"}[key]
        pairs = [p[source] for c in sample["ledger"] for p in c["sources"]]
        if any(p is None for p in pairs):
            return None
        uv = np.asarray(pairs)
        az = 2 * PI * (uv[:, 0].repeat(2) - 0.5)
        el = PI * (0.5 - uv[:, 1:].ravel())
        unit = np.column_stack((np.sin(az) * np.cos(el), -np.cos(az) * np.cos(el), np.sin(el)))
    return Rays(index, unit, y)


def angles(p, y):
    return np.arctan2(p[:, 0], -p[:, 1]), np.arctan2(y, np.linalg.norm(p, axis=1)[:, None])


def dots(a, b):
    return np.einsum("ni,ni->n", a, b)


def perp(a):
    return np.column_stack((-a[:, 1], a[:, 0]))


class Room:
    """One orientation, one signed distance per wall. Fixed corners eliminate variables."""

    def __init__(self, frame):
        self.p = p = np.asarray(frame["xy"], float)
        self.n = len(p)
        self.y = np.column_stack((np.asarray(frame["heights"]) - 1, -np.ones(self.n)))
        self.azi, self.el = angles(p, self.y)
        self.span = wrap(np.roll(self.azi, -1) - self.azi)
        self.limit = np.asarray(frame["limits"]) * (1 - 1e-6) / PIXELS_PER_RAD
        self.mobile = self.limit > 0
        edges = np.roll(p, -1, axis=0) - p
        self.length = np.linalg.norm(edges, axis=1)
        prev = np.roll(edges, 1, axis=0)
        self.bend = np.abs(dots(perp(prev), edges)) / np.linalg.norm(edges + prev, axis=1)
        self.normal = np.asarray(frame["normal"])
        self.theta = float(frame["theta"])
        # Every line is undirected. Pick its branch nearest the common frame.
        ideal = np.arctan2(edges[:, 1], edges[:, 0]) - (1 - self.normal) * PI / 2
        centre = self.theta + wrap(ideal - self.theta, PI)
        lo, hi = centre.max() - PI / 12, centre.min() + PI / 12
        self.conflict = "axis" if lo > hi + 1e-12 else None
        both = (~self.mobile) & np.roll(~self.mobile, -1)
        if np.any(both):
            self.theta = centre[both][0]
            if np.ptp(centre[both]) > 1e-10 or not lo - 1e-12 <= self.theta <= hi + 1e-12:
                self.conflict = "fixed-conflict"
        self.rotate = not np.any(both) and hi - lo > 1e-12
        self.theta = np.clip(self.theta, lo, hi)
        self.step = 0.01
        self.scale = self.step * np.median(np.linalg.norm(p, axis=1))
        self.free = np.flatnonzero(self.mobile & np.roll(self.mobile, -1))
        self.start = np.zeros(len(self.free) + int(self.rotate))
        self.bounds = (
            [((lo - self.theta) / self.step, (hi - self.theta) / self.step)] if self.rotate else []
        )
        self.bounds += [(None, None)] * len(self.free)
        self.anchor = np.where(self.mobile[:, None], np.roll(p, -1, axis=0), p)
        self.anchor[self.free] = p[self.free] + edges[self.free] / 2
        axis = self.axes(self.theta)
        self.base = dots(self.anchor, axis)
        self.sign = np.sign(dots(edges, perp(axis)))

    def axes(self, theta):
        angle = theta + self.normal * PI / 2
        return np.column_stack((np.cos(angle), np.sin(angle)))

    def coordinates(self, u):
        theta = self.theta + (u[0] * self.step if self.rotate else 0.0)
        axis = self.axes(theta)
        offset = dots(self.anchor, axis)
        offset[self.free] = self.base[self.free] + self.scale * u[int(self.rotate) :]
        parts = axis * offset[:, None]
        jac = np.zeros((self.n, 2, len(u)))
        if self.rotate:
            tangent = perp(axis)
            change = dots(self.anchor, tangent)
            change[self.free] = 0
            jac[:, :, 0] = (tangent * offset[:, None] + axis * change[:, None]) * self.step
        jac[self.free, :, np.arange(int(self.rotate), len(u))] = axis[self.free] * self.scale
        # Consecutive perpendicular lines give exact intersections, including the closing corner.
        return parts + np.roll(parts, 1, axis=0), jac + np.roll(jac, 1, axis=0), axis

    def seed(self, xy):
        p = np.asarray(xy)
        edge = p[1] - p[0]
        theta = np.arctan2(edge[1], edge[0]) - (1 - self.normal[0]) * PI / 2
        u = self.start.copy()
        if self.rotate:
            u[0] = np.clip(wrap(theta - self.theta, PI) / self.step, *self.bounds[0])
        else:
            theta = self.theta
        d = dots(p, self.axes(self.theta + u[0] * self.step if self.rotate else theta))
        u[int(self.rotate) :] = (d[self.free] - self.base[self.free]) / self.scale
        return u

    def objective(self, u, data):
        p, jac, _ = self.coordinates(u)
        v, r = unit_vectors(p[data.index], data.y)
        cos = dots(v, data.unit)
        tangent = data.unit - v * cos[:, None]
        sin = np.linalg.norm(tangent, axis=1)
        angle = np.arctan2(sin, cos)
        t = angle / HUBER
        loss = np.where(t <= 1, t * t / 2, t - 0.5)
        factor = -np.minimum(t, 1) / (np.maximum(sin, 1e-14) * r * HUBER)
        grad = np.einsum("ni,nim,n->m", tangent[:, :2], jac[data.index], factor) / len(t)
        return np.mean(loss), grad

    def conditions(self, u):
        """Nonnegative margins and analytic Jacobian for both endpoint and shape guards."""
        p, jac, axis = self.coordinates(u)
        az, el = angles(p, self.y)
        r = np.maximum(np.linalg.norm(p, axis=1), 1e-12)
        da = np.einsum("ni,nim->nm", perp(p), jac) / r[:, None] ** 2
        dr = np.einsum("ni,nim->nm", p, jac) / r[:, None]
        de = (-self.y / (r[:, None] ** 2 + self.y**2))[:, :, None] * dr[:, None, :]
        ea, ee = wrap(az - self.azi), el - self.el
        move = self.mobile
        limit2 = self.limit[move, None] ** 2
        shift = 1 - (ea[move, None] ** 2 + ee[move] ** 2) / limit2
        dshift = (
            -2
            * (ea[move, None, None] * da[move, None, :] + ee[move, :, None] * de[move])
            / limit2[:, :, None]
        )
        delta = p - self.p
        ground2 = (0.25 - 1e-8) ** 2
        ground = 1 - dots(delta, delta) / ground2
        dg = -2 * np.einsum("ni,nim->nm", delta, jac) / ground2

        # Signed lengths also prevent flipping an edge to its opposite direction.
        direction = perp(axis) * self.sign[:, None]
        length = dots(np.roll(p, -1, axis=0) - p, direction)
        dl = np.einsum("ni,nim->nm", direction, np.roll(jac, -1, axis=0) - jac)
        a, b = np.roll(length, 1), length
        hyp = np.maximum(np.hypot(a, b), 1e-14)
        # For perpendicular neighbours the altitude to the chord is ab / hypot(a,b).
        bend = a * b / hyp / self.bend
        db = (
            (b / hyp)[:, None] ** 3 * np.roll(dl, 1, axis=0) + (a / hyp)[:, None] ** 3 * dl
        ) / self.bend[:, None]
        nz = np.abs(self.span) > 2 * PI * 1e-9
        # Lift the new span onto the old branch. A direct wrap here would jump
        # by 2 pi when an optimizer trial moves a wall through the camera.
        span = (self.span + np.roll(ea, -1) - ea)[nz] / self.span[nz]
        ds = (np.roll(da, -1, axis=0) - da)[nz] / self.span[nz, None]
        ceiling = (PI - 1e-7) / np.abs(self.span[nz])
        margins = np.concatenate(
            (
                shift.ravel(),
                ground,
                length / self.length - KEEP,
                bend - KEEP,
                span - KEEP,
                ceiling - span,
            )
        )
        derivatives = np.vstack(
            (dshift.reshape(shift.size, len(u)), dg, dl / self.length[:, None], db, ds, -ds)
        )
        return margins, derivatives

    def fit(self, data, starts, *, maxiter=90):
        candidates = []
        failures = []
        cached = None

        def constraints(u):
            nonlocal cached
            if cached is None or not np.array_equal(cached[0], u):
                cached = (u.copy(), self.conditions(u))
            return cached[1]

        for label, x0 in starts:
            if len(x0):
                with warnings.catch_warnings():
                    warnings.filterwarnings(
                        "ignore", message="Values in x were outside bounds during a minimize step"
                    )
                    result = minimize(
                        partial(self.objective, data=data),
                        x0,
                        jac=True,
                        method="SLSQP",
                        bounds=self.bounds,
                        constraints={
                            "type": "ineq",
                            "fun": lambda x: constraints(x)[0],
                            "jac": lambda x: constraints(x)[1],
                        },
                        options={"ftol": 1e-10, "maxiter": maxiter},
                    )
                if not result.success:
                    failures.append(int(result.status))
                    continue
                u, iterations = result.x, int(result.nit)
            else:
                u, iterations = x0, 0
            slack = constraints(u)[0].min()
            if not np.isfinite(slack) or slack < -1e-8:
                failures.append(-1)
                continue
            p, _, _ = self.coordinates(u)
            candidates.append(
                dict(
                    xy=p.tolist(),
                    loss=float(self.objective(u, data)[0]),
                    start=label,
                    iterations=iterations,
                )
            )
        candidates.sort(key=lambda c: c["loss"])
        return dict(
            status="ok" if candidates else "not-found", candidates=candidates, failures=failures
        )


def starting_points(room, sample):
    starts = [("projection", room.start)]
    for name in ("M1", "M1+strict"):
        method = sample["methods"].get(name, {})
        if method.get("status") == "ok":
            seed = room.seed(method["xy"])
            if all(np.linalg.norm(x - seed) > 1e-6 for _, x in starts):
                starts.append((name, seed))
    return starts


def solve(sample):
    room = Room(sample["frame"])
    starts = starting_points(room, sample)
    outputs = {}
    for key in ("M3", "M4-F", "M4-M"):
        data = observations(sample, key)
        if data is None or room.conflict:
            outputs[key] = dict(status=room.conflict or "manual-missing", candidates=[])
        else:
            outputs[key] = room.fit(data, starts)
    caps = sample.get("caps")
    if (
        caps is None
        or caps == sample["frame"]["limits"]
        or outputs["M4-M"]["status"] == "manual-missing"
    ):
        outputs["M4-A"] = outputs["M4-M"]
    else:
        anchored = Room({**sample["frame"], "limits": caps})
        if not np.array_equal(anchored.mobile, room.mobile) or np.any(
            np.asarray(caps) > sample["frame"]["limits"]
        ):
            raise ValueError("Invalid auxiliary caps")
        outputs["M4-A"] = (
            anchored.fit(observations(sample, "M4-M"), starts)
            if not anchored.conflict
            else dict(status=anchored.conflict, candidates=[])
        )
    return outputs
