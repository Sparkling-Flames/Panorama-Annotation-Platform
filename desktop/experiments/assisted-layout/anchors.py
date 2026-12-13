"""Guard cumulative motion on the submitted partition. No alternative votes or external targets."""
import numpy as np
from solver import Room, angles, dots, perp, wrap, KEEP
from arcs import ArcLoss

PX = 512 / np.pi


def lengths(p):
    return np.linalg.norm(np.roll(p, -1, axis=0) - p, axis=1)


class Anchor:
    def __init__(self, sample, tight=False):
        frame = sample["frame"]
        p = np.asarray(frame["xy"])
        y = np.column_stack((np.asarray(frame["heights"]) - 1, -np.ones(len(p))))
        az, el = angles(p, y)
        self.az = np.empty_like(az)
        self.el = np.empty_like(el)
        self.cap = np.full(len(p), 4.0)
        for i, g in enumerate(sample["ledger"]):
            uv = np.asarray([t["m"] for t in g["sources"]])
            du = wrap(2 * np.pi * (uv[:, 0] - 0.5) - az[i])
            if np.ptp(du) >= np.pi:
                raise ValueError("ambiguous manual anchor")
            self.az[i] = az[i] + np.median(du)
            elev = np.pi * (0.5 - uv[:, 1:])
            self.el[i] = np.median(elev, axis=0)
            if tight and len(uv) >= 3:
                spread = PX * np.hypot(
                    du - np.median(du), np.max(np.abs(elev - self.el[i]), axis=1)
                )
                self.cap[i] = np.clip(np.median(spread), 1, 4)
        if (self.el[:, 1] >= 0).any():
            raise ValueError("invalid manual anchor")
        depth = -1 / np.tan(self.el[:, 1])
        self.xy = depth[:, None] * np.column_stack((np.sin(self.az), -np.cos(self.az)))
        # The candidate must not add to an overrun already present at submission.
        self.pixelLimit = np.maximum(
            self.cap[:, None], PX * np.hypot(wrap(az - self.az)[:, None], el - self.el)
        )
        self.groundLimit = np.maximum(0.25, np.linalg.norm(p - self.xy, axis=1))
        f = lengths(p)
        a = lengths(self.xy)
        self.short = (a < 0.30) | (f < 0.30)
        self.lo = np.maximum(KEEP * f, np.minimum(KEEP * a, f))
        self.hi = np.minimum(f / KEEP, np.maximum(a / KEEP, f))
        self.original = f

    def extra(self, p, jac, y):
        az, el = angles(p, y)
        r = np.maximum(np.linalg.norm(p, axis=1), 1e-12)
        da = np.einsum("ni,nik->nk", perp(p), jac) / r[:, None] ** 2
        dr = np.einsum("ni,nik->nk", p, jac) / r[:, None]
        de = (-y / (r[:, None] ** 2 + y**2))[:, :, None] * dr[:, None, :]
        ea = wrap(az - self.az)
        ee = el - self.el
        radius2 = (self.pixelLimit / PX) ** 2
        pixel = 1 - (ea[:, None] ** 2 + ee**2) / radius2
        dp = -2 * (ea[:, None, None] * da[:, None, :] + ee[:, :, None] * de) / radius2[:, :, None]
        distance = p - self.xy
        ground = 1 - dots(distance, distance) / (self.groundLimit**2)
        dg = -2 * np.einsum("ni,nik->nk", distance, jac) / self.groundLimit[:, None] ** 2
        short = self.short
        length = lengths(p)
        dl = np.einsum(
            "ni,nik->nk", np.roll(p, -1, axis=0) - p, np.roll(jac, -1, axis=0) - jac
        ) / np.maximum(length[:, None], 1e-14)
        lo = (length - self.lo) / self.original
        hi = (self.hi - length) / self.original
        dj = dl[short] / self.original[short, None]
        return (
            np.concatenate((pixel.ravel(), ground, lo[short], hi[short])),
            np.vstack((dp.reshape(pixel.size, jac.shape[2]), dg, dj, -dj)),
        )

    def audit(self, p, heights):
        """Recompute after the independent TS reprojection. Use 2D cross/dot for seam handling."""
        p = np.asarray(p)
        r = np.linalg.norm(p, axis=1)
        v = np.column_stack((np.asarray(heights) - 1, -np.ones(len(p))))
        da = np.arctan2(dots(perp(self.xy), p), dots(self.xy, p))
        de = np.arctan2(v, r[:, None]) - self.el
        pixels = PX * np.hypot(da[:, None], de)
        ground = np.linalg.norm(p - self.xy, axis=1)
        f = lengths(p)
        gap = (pixels > self.pixelLimit + 1e-6).any(axis=1)
        ground_gap = ground > self.groundLimit + 1e-7
        unsafe = ((f < self.lo - 1e-8) | (f > self.hi + 1e-8)) & self.short
        return dict(
            ok=not bool(gap.any() or ground_gap.any() or unsafe.any()),
            pixels=float(pixels.max()),
            ground=float(ground.max()),
            over4=int((pixels.max(axis=1) > 4 + 1e-6).sum()),
            over25=int((ground > 0.2500001).sum()),
            worsePx=int(gap.sum()),
            worseGround=int(ground_gap.sum()),
            shortCount=int(self.short.sum()),
            shortOK=not bool(unsafe.any()),
            shortViolation=int(unsafe.sum()),
            protected=int((self.cap < 4).sum()),
        )


class GuardedRoom(Room):
    def __init__(self, frame, anchor=None):
        super().__init__(frame)
        self.anchor_guard = anchor

    def objective(self, u, data):
        if not isinstance(data, ArcLoss):
            return super().objective(u, data)
        p, jac, _ = self.coordinates(u)
        return data(p, jac)

    def conditions(self, u):
        values, jac = super().conditions(u)
        if self.anchor_guard is None:
            return values, jac
        p, j, _ = self.coordinates(u)
        other, dother = self.anchor_guard.extra(p, j, self.y)
        return np.concatenate((values, other)), np.vstack((jac, dother))
