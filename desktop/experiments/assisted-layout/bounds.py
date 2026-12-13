"""Independent, conservative necessary conditions for a globally orthogonal ring.

There is no loss, initializer, optimizer or evaluation target in this calculation.
All interval tests relax the real constraints. Surviving boxes say nothing about
existence. Ordinary floating point is padded outwards, not formally certified.
"""
import numpy as np
from dual_bounds import radial_clip, length_compatible, contract_lengths

INITIAL = 2048
SPLITS = (1, 8, 32, 128, 256)
PAD = 1e-7


def span_filter(angles, limit, centers):
    """Discard a longitude bin only if its best possible neighbour still loses width."""
    span = ((np.roll(angles, -1) - angles + np.pi) % (2 * np.pi) - np.pi)[:, None]
    sign = np.sign(span)
    slack = 0.25 * abs(span) + PAD
    adjacent = np.roll(limit, -1, axis=0)
    # If a trial might switch the half-turn branch, keep it for the final audit.
    relevant = (
        (abs(span) > PAD)
        & (abs(span) + limit + adjacent < np.pi - PAD)
        & (slack < limit + adjacent)
    )
    if not np.any(relevant):
        return lambda mask: mask
    start = sign * limit * centers - limit / len(centers)
    end = sign * adjacent * centers + adjacent / len(centers)

    def retain(mask):
        left = np.min(np.where(mask, start, np.inf), axis=2, keepdims=True)
        right = np.max(np.where(np.roll(mask, -1, axis=1), end, -np.inf), axis=2, keepdims=True)
        good_start = (start <= right + slack) | ~relevant
        good_end = (end >= left - slack) | ~relevant
        return mask & good_start & np.roll(good_end, 1, axis=1)

    return retain


def surviving_axes(frame, angles, step, splits, width=False):
    """Cover closed angle cells centered at angles, each with full width step.

    A corner may move in longitude by delta and in elevation by at most
    sqrt(limit**2-delta**2). Partition its longitude range into closed bins.
    Use the largest elevation allowance in each bin for both endpoints.
    Arrays below are [axis interval, corner, longitude bin].
    """
    p = np.asarray(frame["xy"])
    h = np.asarray(frame["heights"])
    d = np.linalg.norm(p, axis=1)[:, None]
    limit = (np.asarray(frame["limits"])[:, None] + PAD) * np.pi / 1024
    centers = (np.arange(splits) + 0.5) * 2 / splits - 1.0
    min_delta = np.maximum(0, np.abs(centers) - 1 / splits)
    elevation = limit * np.sqrt(np.maximum(0, 1 - min_delta**2)) + PAD
    lo = np.maximum(d - 0.25 - PAD, 0)
    hi = d + 0.25 + PAD
    for y in (np.ones_like(d), np.abs(h[:, None] - 1)):
        a = np.arctan2(y, d)
        lower = y / np.tan(np.minimum(np.pi / 2, a + elevation))
        upper = np.where(a > elevation, y / np.tan(np.maximum(1e-15, a - elevation)), np.inf)
        lo = np.maximum(lo, lower - PAD)
        hi = np.minimum(hi, upper + PAD)
    if "second" in frame:
        lo, hi = radial_clip(frame, limit, centers, lo, hi, PAD)
    phi = np.arctan2(p[:, 1], p[:, 0])[:, None] + limit * centers - angles[:, None, None]
    # Sine and cosine vary by at most the combined half widths, in radians.
    # Inflating each projected offset covers every axis and every point in its bin.
    extra = hi * (limit / splits + step / 2 + PAD) + PAD
    even = (np.arange(len(p)) % 2 == 0)[:, None]
    cs, sn = np.cos(phi), np.sin(phi)
    outgoing = np.where(even, cs, sn)
    incoming = np.where(even, sn, cs)
    active = np.broadcast_to(lo <= hi, phi.shape)
    if width:
        retain = span_filter(np.arctan2(p[:, 1], p[:, 0]), limit, centers)

    def project(coef):
        low, high = lo * coef, hi * coef
        return (
            np.min(np.where(active, np.minimum(low, high) - extra, np.inf), axis=2),
            np.max(np.where(active, np.maximum(low, high) + extra, -np.inf), axis=2),
        )

    def inverse(coef, left, right):
        # A near-zero denominator cannot safely restrict radius.
        useful = abs(coef) > 1e-10
        divisor = np.where(useful, coef, 1.0)
        a, b = (left - extra) / divisor, (right + extra) / divisor
        return np.where(useful, np.minimum(a, b) - PAD, -np.inf), np.where(
            useful, np.maximum(a, b) + PAD, np.inf
        )

    for _ in range(35):
        a, b = project(outgoing)
        q, w = project(incoming)
        # Endpoints i and i+1 of the same wall must share one signed offset.
        left = np.maximum(a, np.roll(q, -1, axis=1))
        right = np.minimum(b, np.roll(w, -1, axis=1))
        if "second" in frame:
            left, right = contract_lengths(frame, left, right, PAD)
        valid = (left <= right).all(axis=1)
        if "second" in frame:
            valid &= length_compatible(frame, left, right, PAD)
        if not valid.any():
            break
        left, right = left[:, :, None], right[:, :, None]
        lo1, hi1 = inverse(outgoing, left, right)
        lo2, hi2 = inverse(incoming, np.roll(left, 1, axis=1), np.roll(right, 1, axis=1))
        low = np.maximum(lo, np.maximum(lo1, lo2))
        high = np.minimum(hi, np.minimum(hi1, hi2))
        mask = active & (low <= high) & valid[:, None, None]
        if width:
            mask = retain(mask)
        if np.array_equal(mask, active) and np.array_equal(low, lo) and np.array_equal(high, hi):
            break
        active, lo, hi = mask, low, high
    return valid


def excludes(frame, width=False):
    """Exhaust half a turn for the unoriented normal of the first edge."""
    if len(frame["xy"]) % 2:
        raise ValueError("Alternating edge families require an even ring")
    step = np.pi / INITIAL
    angles = (np.arange(INITIAL) + 0.5) * step
    remaining = []
    # A second disk can leave a thin crescent. Resolve it further only when
    # all preceding stages are inconclusive. Keep the original audit unchanged.
    for splits in SPLITS + (1024,) if "second" in frame else SPLITS:
        chunk = max(1, 131072 // (len(frame["xy"]) * splits))
        valid = np.concatenate(
            [
                surviving_axes(frame, angles[i : i + chunk], step, splits, width)
                for i in range(0, len(angles), chunk)
            ]
        )
        angles = angles[valid]
        remaining.append(len(angles))
        # With many surviving angles stop inconclusively, never prune a cell by budget.
        if not angles.size or len(angles) > 384:
            break
        angles = (angles[:, None] + step * np.array([-0.375, -0.125, 0.125, 0.375])).ravel()
        step /= 4
    return dict(excluded=remaining[-1] == 0, remaining=remaining, width=width)


def explain_failure(frame):
    plain = excludes(frame)
    if plain["excluded"]:
        return plain
    extended = excludes(frame, width=True)
    extended["withoutWidth"] = plain["remaining"]
    return extended


def check_witness(frame, xy):
    """Every accepted orthogonal layout must survive at its own angle."""
    edge = np.asarray(xy)[1] - np.asarray(xy)[0]
    angle = np.arctan2(edge[1], edge[0]) - np.pi / 2
    if not surviving_axes(frame, np.array([angle]), 0.0, SPLITS[-1], width=True)[0]:
        raise ValueError("Necessary-condition test rejected a known feasible orientation")


def diagnose(job):
    """Post-fit checks only. Never replace a search failure by an invented score."""
    frame, caps, methods = job
    evidence = {"witnesses": 0}
    accepted_small = False
    for key, candidate in methods.items():
        if key == "M0" or candidate["status"] != "ok":
            continue
        limits = frame["wideLimits"] if key == "M1+" else caps if key == "M4-A" else frame["limits"]
        check_witness({**frame, "limits": limits}, candidate["xy"])
        accepted_small |= key != "M1+"
        evidence["witnesses"] += 1
    if any(methods.get(key, {}).get("status") == "not-found" for key in ("M3", "M4-F", "M4-M")):
        evidence["small"] = explain_failure(frame)
        if evidence["small"]["excluded"] and accepted_small:
            raise ValueError("Small-budget conflict contradicts accepted candidate")
    if caps and methods["M4-A"]["status"] == "not-found":
        if caps == frame["limits"] and "small" in evidence:
            evidence["anchor"] = evidence["small"]
        else:
            evidence["anchor"] = explain_failure({**frame, "limits": caps})
    return evidence
