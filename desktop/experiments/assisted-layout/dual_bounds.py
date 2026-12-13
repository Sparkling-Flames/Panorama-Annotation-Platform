"""Necessary conditions for the additional manual-anchor disks and short segments.

Only conservative pruning. All tests enlarge the boxes slightly. No loss function,
initial value, sweep over candidate positions, or empirical reference score enters here.
"""
import numpy as np


def constrained_frame(frame, a):
    return dict(
        **frame,
        second=dict(
            az=a.az,
            el=a.el,
            radial=np.linalg.norm(a.xy, axis=1),
            pixel=a.pixelLimit * np.pi / 512,
            ground=a.groundLimit,
            minimum=np.where(a.short, a.lo, 0.0),
            maximum=np.where(a.short, a.hi, np.inf),
        )
    )


def radial_clip(frame, limit, centers, lo, hi, pad):
    """Intersect each longitude bin with the second anchor's two image disks and floor disk."""
    a = frame["second"]
    p = np.asarray(frame["xy"])
    h = np.asarray(frame["heights"])
    phi = np.arctan2(p[:, 0], -p[:, 1])[:, None] + limit * centers
    delta = np.abs((phi - a["az"][:, None] + np.pi) % (2 * np.pi) - np.pi)
    nearest = np.maximum(delta - limit / len(centers) - pad, 0.0)
    # For every r>=0 the disk is easiest to reach on the closest longitude.
    r = a["radial"][:, None]
    perp = r * np.sin(nearest)
    center = r * np.cos(nearest)
    radius = a["ground"][:, None] + pad
    active = np.abs(perp) <= radius + pad
    half = np.sqrt(np.maximum((radius + pad) ** 2 - perp**2, 0))
    lo = np.maximum(lo, center - half - pad)
    hi = np.minimum(hi, center + half + pad)
    for side, y in enumerate((h - 1, -np.ones_like(h))):
        cap = a["pixel"][:, side, None] + pad
        active &= nearest <= cap
        allowance = np.sqrt(np.maximum(0, cap**2 - nearest**2)) + pad
        # y may be negative even at a top endpoint. Use the sign of the
        # candidate ray, then invert |elevation| on the positive radius axis.
        target = a["el"][:, side, None] * np.where(y[:, None] < 0, -1.0, 1.0)
        upper = target + allowance
        lower = target - allowance
        active &= (upper >= 0) & (lower <= np.pi / 2)
        horizontal = y[:, None] == 0
        active &= ~horizontal | (np.abs(target) <= allowance)
        height = abs(y[:, None])
        bound_lo = np.where(upper >= np.pi / 2, 0.0, height / np.tan(np.maximum(upper, 1e-300)))
        # A lower bound at zero imposes no finite outer radius.
        bound_hi = np.where(lower <= 0, np.inf, height / np.tan(np.maximum(lower, 1e-300)))
        lo = np.maximum(lo, bound_lo - pad)
        hi = np.minimum(hi, bound_hi + pad)
    return lo, np.where(active, hi, -1.0)


def length_compatible(frame, left, right, pad=1e-7):
    """The length of edge i equals the absolute difference of its flanking offsets."""
    a = frame["second"]
    # Reject rows already empty before subtracting infinite sentinel bounds.
    safe = (left <= right).all(axis=1)
    out = np.zeros(len(safe), dtype=bool)
    if np.any(safe):
        l, r = left[safe], right[safe]
        least = np.roll(l, 1, axis=1) - np.roll(r, -1, axis=1)
        most = np.roll(r, 1, axis=1) - np.roll(l, -1, axis=1)
        upper = np.maximum(abs(least), abs(most))
        lower = np.maximum(0.0, np.maximum(least, -most))
        out[safe] = ((lower <= a["maximum"] + pad) & (upper >= a["minimum"] - pad)).all(axis=1)
    return out


def contract_lengths(frame, left, right, pad=1e-7):
    """Project the union of the two allowed signed-length intervals onto both flanks."""
    a = frame["second"]
    low, high = left.copy(), right.copy()
    if not np.isfinite(a["maximum"]).any():
        return low, high
    for i in np.flatnonzero(np.isfinite(a["maximum"])):
        j = (i + 1) % left.shape[1]
        k = i - 1
        small = a["minimum"][i] - pad
        large = a["maximum"][i] + pad
        # Difference d_j - d_k. If both signs are possible use their hull.
        negative = low[:, j] - high[:, k] <= -small
        positive = high[:, j] - low[:, k] >= small
        lower = np.where(negative, -large, small)
        upper = np.where(positive, large, -small)
        low[:, j] = np.maximum(low[:, j], low[:, k] + lower)
        high[:, j] = np.minimum(high[:, j], high[:, k] + upper)
        low[:, k] = np.maximum(low[:, k], low[:, j] - upper)
        high[:, k] = np.minimum(high[:, k], high[:, j] - lower)
    return low, high
