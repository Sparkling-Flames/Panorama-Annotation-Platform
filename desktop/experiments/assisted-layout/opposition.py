"""Conservative upper bound on how far a strict majority can move together.

The mixed-integer program is an OUTER relaxation of the entire geometric
domain. A relaxed optimum is never offered as a layout. All computations
use floating point; the last outward pad is not a formal interval proof.
"""
import numpy as np
from scipy.optimize import milp, LinearConstraint, Bounds
from scipy.sparse import csc_matrix
from anchors import PX
from assembly import frame_for, anchored
from ballots import Panel
from solver import perp, dots

OUT = 3.0e-7
PAD = 2.0e-4


def envelope(m, p):
    """Affine lower bound on d(m,v) in angular pixel units for every unit v.

    b is tangent to m, so b.v <= sin(d) for d in radians. Concavity of sin
    on [0,pi] gives sin(d) <= sin(a) + cos(a)(d-a). Use a<pi/2. Even a
    nonunit LP point p is safe: it only chooses b and a.
    """
    tangent = p - m * dots(m, p)[:, None]
    size = np.linalg.norm(tangent, axis=1)
    b = tangent / np.maximum(size[:, None], 1.0e-10)
    b -= dots(b, m)[:, None] * m
    b /= np.maximum(1.0, np.linalg.norm(b, axis=1))[:, None]
    a = np.clip(np.arctan2(size, dots(m, p)), 0.0, np.pi / 3)
    return PX * b / np.cos(a)[:, None], PX * (a - np.tan(a))


def mc_bounds(x, y, z, xmin, xmax, ymin, ymax, one):
    """Each row is >=0 for z=x*y on the input rectangle."""
    return [
        z - xmin * y - ymin * x + xmin * ymin * one,
        z - xmax * y - ymax * x + xmax * ymax * one,
        xmax * y + ymin * x - xmax * ymin * one - z,
        xmin * y + ymax * x - xmin * ymax * one - z,
    ]


def radial(p, h, limits):
    # Known endpoint latitude admits a closed range of radii. The floor
    # guard supplies finite upper bounds even at the horizon.
    radius = np.linalg.norm(p, axis=1)
    lower = np.maximum(0.0, radius - 0.25 - OUT)
    upper = radius + 0.25 + OUT
    for a in (abs(h - 1), np.ones(len(h))):
        delta = np.arctan2(a, radius)
        low = a / np.tan(np.minimum(np.pi / 2, delta + limits))
        high = a / np.tan(np.maximum(1.0e-14, delta - limits))
        lower = np.maximum(lower, low - OUT)
        upper = np.minimum(upper, np.where(delta > limits, high + OUT, np.inf))
    return lower, upper


def perpendicular_basis(q):
    e = np.zeros(3)
    e[np.argmin(abs(q))] = 1.0
    u = np.cross(q, e)
    u /= np.linalg.norm(u)
    v = np.cross(q, u)
    a = np.arange(8) * np.pi / 8
    return np.cos(a)[:, None] * u + np.sin(a)[:, None] * v


class Opposition:
    def extra_variables(self, s, frame):
        """Extra ballot columns between geometry and the last (2 + N) columns."""
        return 0

    def improvements(self, p):
        return self.goal - np.asarray(self.panel.audit(p)["person"]), []

    def __init__(self, s, domain, selected):
        f = frame_for(s, domain)
        a = anchored(s, probe=domain.startswith("peer-"))
        self.p = p = np.asarray(f["xy"])
        self.selected = np.asarray(selected)
        self.panel = m = Panel(s, s["n"])
        if not m.active.all():
            raise ValueError("Each seat needs a genuine comparison")
        n = len(p)
        k = m.n
        self.quota = k // 2 + 1
        self.goal = np.asarray(m.audit(selected)["person"])
        self.trivial = float(np.partition(self.goal, -self.quota)[-self.quota])
        count = self.extra_variables(s, f)
        self.size = 1 + 2 * n + 6 * n + 2 * n + count + 1 + 1 + k
        basis = np.eye(self.size)
        self.one = one = basis[0]
        self.D = D = basis[1 : 1 + 2 * n].reshape(n, 2, -1)
        self.V = V = basis[1 + 2 * n : 1 + 8 * n].reshape(2 * n, 3, -1)
        self.R = R = basis[1 + 8 * n : 1 + 10 * n]
        self.extra = basis[1 + 10 * n : 1 + 10 * n + count]
        self.T = T = basis[-k - 2]
        self.G = G = basis[-k - 1]
        self.Z = Z = basis[-k:]
        self.rows = []
        self.attempts = []
        self.blocks = []
        self.int = np.r_[np.zeros(self.size - k, int), np.ones(k, int)]
        self.lb = np.r_[1.0, np.full(self.size - k - 1, -np.inf), np.zeros(k)]
        self.ub = np.r_[1.0, np.full(self.size - k - 1, np.inf), np.ones(k)]
        # Near-zero McCormick boxes can be unstable under MIP presolve.
        # These coordinates are exact locks already required by the editor.
        for i in np.flatnonzero(np.asarray(f["limits"]) == 0):
            for block in (D[i], V[2 * i : 2 * i + 2], R[2 * i : 2 * i + 2]):
                mask = block.reshape(-1, self.size).any(axis=0)
                self.lb[mask] = 0.0
                self.ub[mask] = 0.0
        self.family = np.asarray(f["normal"])
        self.theta = f["theta"]
        self.h = h = np.asarray(f["heights"])
        self.y = y = np.column_stack((h - 1, -np.ones(n))).ravel()
        self.zero = self.project(p)
        self.norm0 = np.hypot(np.repeat(np.linalg.norm(p, axis=1), 2), y)
        self.map = m.corner.repeat(2) * 2 + np.tile([0, 1], len(m.corner))
        self.mass = np.repeat(m.seats, 2, axis=1) / 2
        self.base = np.asarray(m.audit(p)["person"])
        self.limit = limit = np.asarray(f["limits"]) / (PX * 2) + OUT
        spread = self.mass @ (PX * limit[self.map // 2])
        self.big = self.base + spread + self.trivial + 1e-5
        self.band(Z.sum(axis=0), self.quota, k)
        self.band(G, -np.inf, self.trivial)
        # Convex outer disks in the ground plane and an enclosing interval
        # for each radial distance under the frozen-height projection.
        r = np.linalg.norm(p, axis=1)
        low, high = radial(p, h, limit)
        reach = np.minimum(
            0.25 + OUT,
            np.sqrt(
                np.maximum((low - r) ** 2, (high - r) ** 2) + 2 * high * r * (1 - np.cos(limit))
            )
            + OUT,
        )
        for i in range(n):
            for beta in np.arange(8) * np.pi / 8:
                axis = np.array([np.cos(beta), np.sin(beta)])
                self.band(axis @ D[i], -reach[i], reach[i])
                g = a.groundLimit[i]
                self.band(axis @ D[i] + (axis @ (p[i] - a.xy[i])) * one, -g, g)

        # ERP disk => a spherical cap, since the length element in longitude
        # on a unit sphere never exceeds its equirectangular value.
        az = np.repeat(a.az, 2)
        el = a.el.ravel()
        manual = np.column_stack((np.sin(az) * np.cos(el), -np.cos(az) * np.cos(el), np.sin(el)))
        self.absray = self.zero[:, :, None] * one + V / PX
        for j, b in enumerate(self.zero):
            i = j // 2
            U = np.vstack((D[i] + p[i, :, None] * one, y[j] * one))
            # The *same* sphere cap must also hold for the unnormalized
            # floor/ceiling vector, even after relaxing perspective products.
            length = self.norm0[j] * one + R[j]
            self.band(b @ U - length, -np.inf, 0.0)
            for centre, rad in ((b, limit[i]), (manual[j], a.pixelLimit.ravel()[j] / PX + OUT)):
                if rad >= np.pi / 2:
                    continue
                self.band(PX * (centre @ self.absray[j] - one), PX * (np.cos(rad) - 1), 0.0)
                self.band(np.cos(rad) * length - centre @ U, -np.inf, 0.0)
                for t in perpendicular_basis(centre):
                    width = PX * np.sin(rad)
                    self.band(PX * (t @ self.absray[j]), -width, width)
                    # |t.U| <= tan(rad) centre.U if t is a unit tangent.
                    for sign in (-1, 1):
                        self.band((sign * t - np.tan(rad) * centre) @ U, -np.inf, 0.0)
            # rho*v = [P_i, y]. McCormick inequalities on increments retain
            # their common floor point without assuming the relaxation is exact.
            lo = np.hypot(low[i], y[j]) - self.norm0[j] - OUT
            hi = np.hypot(high[i], y[j]) - self.norm0[j] + OUT
            self.band(R[j], lo, hi)
            width = 2 * PX * np.sin(min(limit[i], np.pi) / 2) + OUT
            for l in range(3):
                v = V[j, l]
                self.band(v, -width, width)
                motion = PX * D[i, l] if l < 2 else np.zeros(self.size)
                product = motion - self.norm0[j] * v - PX * b[l] * R[j]
                for row in mc_bounds(R[j], v, product, lo, hi, -width, width, one):
                    self.band(row, 0, np.inf)

        # Closed loop plus two linearly independent direction families:
        # each family sums to zero separately. This is an exact linear
        # identity even on a concave loop. It is lost by independent
        # McCormick relaxations of the individual wall equations.
        self.closure = np.einsum("i,ijk->jk", (-1.0) ** np.arange(n), D + p[:, :, None] * one)
        for equation in self.closure:
            self.band(equation, 0.0, 0.0)

        # Families are fixed (period pi, not pi/2). The observed edges are
        # within 15 degrees of theta_F. The search allows at most 15 degrees
        # from each observed edge. Thus |theta-theta_F| <= 30 degrees, and
        # the following outer box |tan(theta-theta_F)| <= 1 contains them.
        theta = f["theta"] + self.family * np.pi / 2
        axes = np.column_stack((np.cos(theta), np.sin(theta)))
        tangents = perp(axes)
        edges = np.roll(p, -1, axis=0) - p
        C = dots(axes, edges)
        B = dots(tangents, edges)
        if np.any(abs(C) > np.tan(np.pi / 12 + OUT) * abs(B)) or np.any(
            self.family == np.roll(self.family, 1)
        ):
            raise ValueError("Inconsistent original family")
        delta = reach + np.roll(reach, -1)
        centres = np.arctan(-C / B)
        lower = np.tan(centres.max() - np.pi / 12 - OUT)
        upper = np.tan(centres.min() + np.pi / 12 + OUT)
        for _ in range(4):
            mstep = np.hypot(1.0, max(abs(lower), abs(upper)))
            ok = abs(B) > 1e-8
            start = (-C[ok] - mstep * delta[ok]) / B[ok]
            stop = (-C[ok] + mstep * delta[ok]) / B[ok]
            if ok.any():
                lower = max(lower, np.minimum(start, stop).max() - OUT)
                upper = min(upper, np.maximum(start, stop).min() + OUT)
        self.band(T, lower, upper)
        for i in range(n):
            edge = edges[i, :, None] * one + D[(i + 1) % n] - D[i]
            yedge = tangents[i] @ edge
            product = -(axes[i] @ edge)
            for row in mc_bounds(
                T, yedge, product, lower, upper, B[i] - delta[i], B[i] + delta[i], one
            ):
                self.band(row, 0, np.inf)

    def project(self, p):
        v = np.column_stack((np.repeat(p, 2, axis=0), self.y))
        return v / np.linalg.norm(v, axis=1)[:, None]

    def band(self, row, lo, hi):
        if lo > hi + OUT:
            raise ValueError("Empty outer box despite witness")
        self.rows.append((row, lo - OUT, hi + OUT))

    def add(self, v):
        # One supporting plane per seat and contact profile. A binary seat
        # must improve by the same G on *one and the same* whole layout.
        u, b = envelope(self.panel.rays.unit, v[self.map])
        agg = self.mass @ (
            np.einsum("ij,ijk->ik", u, self.absray[self.map]) + b[:, None] * self.one
        )
        for j, row in enumerate(agg):
            self.band(row + self.G + self.big[j] * self.Z[j], -np.inf, self.goal[j] + self.big[j])
        # Additional unit-ball halfspaces keep later tangent points close.
        for q, r in zip(v, self.absray):
            self.band(PX * q @ r, -np.inf, PX * np.linalg.norm(q))

    def assignment(self, xy):
        p = np.asarray(xy)
        v = self.project(p)
        r = np.hypot(np.repeat(np.linalg.norm(p, axis=1), 2), self.y)
        e = p[1] - p[0]
        theta = np.arctan2(e[1], e[0]) - (1 - self.family[0]) * np.pi / 2
        difference = (theta - self.theta + np.pi / 2) % np.pi - np.pi / 2
        if abs(difference) > np.pi / 6 + OUT:
            raise ValueError("Candidate family switch")
        t = np.tan(difference)
        g, extra = self.improvements(p)
        ids = np.argsort(-g)[: self.quota]
        z = np.zeros(len(g))
        z[ids] = 1.0
        return np.r_[
            1.0,
            (p - self.p).ravel(),
            PX * (v - self.zero).ravel(),
            r - self.norm0,
            extra,
            t,
            g[ids].min(),
            z,
        ]

    def verify(self, p):
        return self.verify_all([p])

    def verify_all(self, xy):
        pt = np.stack([self.assignment(p) for p in xy]).T
        A, lo, hi = map(np.asarray, zip(*self.rows))
        y = A @ pt
        return float(
            max(
                (lo[:, None] - y).max(),
                (y - hi[:, None]).max(),
                (self.lb[:, None] - pt).max(),
                (pt - self.ub[:, None]).max(),
                0.0,
            )
        )

    def maximize(self, timeout):
        A, lo, hi = map(np.asarray, zip(*self.rows))
        for pad in (0.0, 1e-5):
            opt = milp(
                -self.G,
                integrality=self.int,
                bounds=Bounds(self.lb, self.ub),
                constraints=LinearConstraint(csc_matrix(A), lo - pad, hi + pad),
                options={"mip_rel_gap": 1e-4, "time_limit": timeout, "presolve": pad == 0.0},
            )
            self.attempts.append(int(opt.status))
            if opt.status not in (0, 1):
                continue
            b = getattr(opt, "mip_dual_bound", None)
            if b is None or not np.isfinite(b) or opt.x is None:
                continue
            seats = np.argsort(-(self.Z @ opt.x), kind="stable")[: self.quota]
            self.blocks.append((np.sort(seats), self.p + self.D @ opt.x, float(-opt.fun)))
            return float(-b), self.absray @ opt.x
        return None


def global_challenge(s, domain, selected, known=(), steps=10, timeout=0.8, stop=0.49):
    m = Opposition(s, domain, selected)
    upper = m.trivial
    count = 0
    seed = [selected, *known]
    if upper > 1.0e-7:
        for p in seed:
            m.add(m.project(p))
        for _ in range(steps):
            trial = m.maximize(timeout)
            if trial is None:
                break
            value, v = trial
            if value < -PAD:
                raise ValueError("Upper bound excluded the selected point")
            count += 1
            upper = min(upper, value + PAD)
            m.add(v)
            if upper < stop:
                break
    worst = max(m.verify(p) for p in seed)
    if worst > 1.0e-6:
        raise ValueError("Known feasible point outside the outer model")
    return dict(upper=upper, trivial=m.trivial, quota=m.quota, rounds=count, worst=worst)
