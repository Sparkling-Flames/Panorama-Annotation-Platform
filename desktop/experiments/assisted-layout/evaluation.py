"""Post-fit evaluation of frozen candidate rings. No search or choice of candidate."""
import csv
import json
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon


def forward(x):
    return np.roll(x, -1, axis=0)


def midpoints(lengths, n):
    cumulative = np.r_[0.0, np.cumsum(lengths)]
    d = (np.arange(n) + 0.5) * (cumulative[-1] / n)
    k = np.searchsorted(cumulative, d, side="right") - 1
    return k, d - cumulative[k]


class Layout:
    def __init__(self, xy, heights):
        self.p = p = np.asarray(xy, dtype=float)
        self.h = h = np.asarray(heights, dtype=float)
        if (
            p.shape != (len(h), 2)
            or len(h) < 3
            or not np.all(np.isfinite(p))
            or not np.all(np.isfinite(h) & (h > 0))
        ):
            raise ValueError("Invalid geometry or height")
        self.shape = Polygon(p)
        self.e = e = forward(p) - p
        self.l = l = np.linalg.norm(e, axis=1)
        if not self.shape.is_valid or self.shape.area <= 0 or l.min() <= 1e-12:
            raise ValueError("Non-simple or degenerate layout")
        self.mean = np.average(0.5 * (h + forward(h)), weights=l)
        self.center = h - self.mean
        self.a = a = np.column_stack((p, -np.ones(len(h)))) / np.sqrt(
            1 + (p * p).sum(axis=1, keepdims=True)
        )
        cross = np.cross(a, forward(a))
        sn = np.linalg.norm(cross, axis=1)
        if sn.min() <= 1e-12:
            raise ValueError("Degenerate viewing arc")
        self.arc = np.arctan2(sn, (a * forward(a)).sum(axis=1))
        self.normal = cross / sn[:, None]
        self.tangent = np.cross(self.normal, a)

    @classmethod
    def from_catalog(cls, row):
        geometry = row["geometry"]
        top = np.asarray(geometry["top3d"])
        bottom = np.asarray(geometry["bottom3d"])
        if not np.allclose(bottom[:, 1], -1, atol=1e-9, rtol=0) or not np.allclose(
            top[:, [0, 2]], bottom[:, [0, 2]], atol=1e-9, rtol=0
        ):
            raise ValueError("Incompatible reference coordinate system")
        return cls(bottom[:, [0, 2]], top[:, 1] - bottom[:, 1])

    def direction(self):
        # At least one cyclic cut unfolds the global minimizer into an ordinary
        # weighted least-squares mean. Fold errors back to the nearest axis.
        theta = np.degrees(np.arctan2(self.e[:, 1], self.e[:, 0])) % 90
        order = np.argsort(theta)
        means = np.average(theta, weights=self.l) + 90 * np.r_[
            0.0, np.cumsum(self.l[order][:-1])
        ] / sum(self.l)
        error = (theta[None, :] - means[:, None] + 45) % 90 - 45
        return float(np.sqrt(np.average(error**2, axis=1, weights=self.l).min()))

    def spherical_to(self, target):
        # Midpoints in spherical arc length, exact distance to continuous arcs.
        k, t = midpoints(self.arc, 2048)
        p = self.a[k] * np.cos(t[:, None]) + self.tangent[k] * np.sin(t[:, None])
        x = p @ target.a.T
        y = p @ target.tangent.T
        phase = np.arctan2(y, x)
        interior = (phase >= -1e-12) & (phase <= target.arc + 1e-12)
        normal = np.abs(p @ target.normal.T)
        d = np.arctan2(normal, np.hypot(x, y))
        # The nearest endpoint over all arcs is the nearest vertex. Chord
        # lengths avoid precision loss for coincident vertices.
        chord = np.linalg.norm(p - target.a[np.argmax(x, axis=1)], axis=1)
        endpoint = 2 * np.arcsin(np.minimum(1.0, chord * 0.5))
        return float(
            np.degrees(np.minimum(endpoint, np.min(np.where(interior, d, np.inf), axis=1)).mean())
        )

    def centered_mse_to(self, target):
        k, x = midpoints(self.l, 4096)
        t = x / self.l[k]
        p = self.p[k] - self.p[0] + self.e[k] * t[:, None]
        h = self.center[k] + (forward(self.center) - self.center)[k] * t
        q = target.p - self.p[0]
        v = p[:, None, :] - q
        alpha = np.clip(np.einsum("ijk,jk->ij", v, target.e) / target.l**2, 0.0, 1.0)
        v -= alpha[:, :, None] * target.e
        distance = np.einsum("ijk,ijk->ij", v, v)
        eps = 64 * np.finfo(float).eps * max(1.0, np.abs(p).max() ** 2, np.abs(q).max() ** 2)
        tied = distance <= distance.min(axis=1, keepdims=True) + eps
        matched = target.center + alpha * (forward(target.center) - target.center)
        return np.where(tied, (h[:, None] - matched) ** 2, 0).max(axis=1).mean()


def metrics(a, reference):
    inter = a.shape.intersection(reference.shape).area
    iou = inter / (a.shape.area + reference.shape.area - inter)
    sb = 0.5 * (a.spherical_to(reference) + reference.spherical_to(a))
    direction = a.direction()
    hm = abs(a.mean - reference.mean) / reference.mean
    hc = (
        np.sqrt(0.5 * (a.centered_mse_to(reference) + reference.centered_mse_to(a)))
        / reference.mean
    )
    floor = (1 - iou) / iou + sb**2 / 32 if iou > 0 else np.inf
    orthogonal = 1.5 * direction**2 / (direction**2 + 64)
    q = 100 / (1 + np.hypot(floor, orthogonal) + (hm / 0.8) ** 2 + (hc / 0.25) ** 2)
    return dict(
        iou=float(iou),
        sb=float(sb),
        direction=float(direction),
        hm=float(hm),
        hc=float(hc),
        q=float(q),
    )


def protection(before, after):
    """Paired local geometry ratios relative to the unadjusted consensus M0."""

    def bends(s):
        prev = np.roll(s.e, 1, axis=0)
        length = np.linalg.norm(prev + s.e, axis=1)
        return np.abs(prev[:, 0] * s.e[:, 1] - prev[:, 1] * s.e[:, 0]) / length

    def spans(s):
        az = np.arctan2(s.p[:, 0], -s.p[:, 1])
        return (forward(az) - az + np.pi) % (2 * np.pi) - np.pi

    def minimum(old, new):
        keep = np.abs(old) > 1e-9
        return float(np.min(new[keep] / old[keep])) if np.any(keep) else None

    ratios = after.l / before.l
    short = before.l < 0.30
    return dict(
        lengthRatio=float(ratios.min()),
        shortCount=int(short.sum()),
        shortRatio=float(ratios[short].min()) if short.any() else None,
        bendRatio=minimum(bends(before), bends(after)),
        spanRatio=minimum(spans(before), spans(after)),
        heightMax=float(np.max(np.abs(after.h - before.h))),
    )


def reference_for(sample, inventory, catalog):
    keys = set()
    for member in sample["members"]:
        row = inventory.get(member["record"])
        if row is None:
            return "missing-member", None
        if member["person"] != row["worker_id"] or sample["image"] != row["image_code"]:
            return "identity-mismatch", None
        keys.add((row["reference_id"], row["reference_version"]))
    if len(keys) != 1:
        return ("multiple-targets" if keys else "no-members"), None
    row = catalog.get(next(iter(keys)))
    if (
        not row
        or not row["current_target"]
        or not row["full_reference_available"]
        or row["image_code"] != sample["image"]
    ):
        return "reference-unavailable", None
    return "ok", row


def load_references(path):
    path = Path(path)
    with (path / "quality_inventory.csv").open(encoding="utf-8-sig", newline="") as f:
        inventory = {}
        for row in csv.DictReader(f):
            if row["condition"] != "manual" or row["quality_use"] != "ordinary_primary":
                continue
            key = "rec-" + row["object_id"]
            if key in inventory:
                raise ValueError("Duplicate record")
            inventory[key] = row
    records = json.loads((path / "reference_catalog.json").read_text(encoding="utf-8-sig"))
    catalog = {(r["target_id"], r["reference_version"]): r for r in records}
    if len(catalog) != len(records):
        raise ValueError("Duplicate target version")
    return inventory, catalog


def paired(rows, method, control, policy):
    """One signed difference per team. Keep failures observable in the input table."""
    if policy not in ("both", "fallback", "added"):
        raise ValueError("Unknown pairing policy")
    output = []
    for s in rows:
        methods = s["methods"]
        a, b = methods[method], methods[control]
        if policy == "both" and (a["status"] != "ok" or b["status"] != "ok"):
            continue
        if policy == "added" and (a["status"] != "ok" or b["status"] == "ok"):
            continue
        x = (a if a["status"] == "ok" else methods["M0"]).get("scores")
        y = (b if b["status"] == "ok" else methods["M0"]).get("scores")
        if x and y:
            output.append({"image": s["image"], **{k: x[k] - y[k] for k in x}})
    return output


SAVED = {
    "iou": "iou_2d",
    "sb": "S_bottom_deg",
    "direction": "dir",
    "hm": "Hmean",
    "hc": "Hcenter",
    "q": "B8L2",
}


def evaluate_team(job):
    sample, reference, saved = job
    ref = Layout.from_catalog(reference) if reference else None
    methods = sample["methods"]
    m0 = methods["M0"]
    base = Layout(m0["xy"], m0["heights"]) if m0["status"] == "ok" else None
    # Duplicate geometry (M1+ passing the small limits, for example) only needs one score.
    cache = {}
    checks = []
    for method, out in methods.items():
        if out["status"] != "ok":
            continue
        geometry = Layout(out["xy"], out["heights"])
        if base is None:
            raise ValueError("Candidate without a valid M0")
        out["guards"] = protection(base, geometry)
        if out["guards"]["heightMax"] > 1e-8:
            raise ValueError("Changed corner heights")
        if ref:
            key = geometry.p.tobytes()
            if key not in cache:
                cache[key] = metrics(geometry, ref)
            out["scores"] = cache[key]
    if ref:
        sample["reference"] = {
            "xy": ref.p.tolist(),
            "heights": ref.h.tolist(),
            "id": reference["target_id"],
            "version": reference["reference_version"],
        }
        if sample.get("before"):
            before = sample["before"]
            before["scores"] = metrics(Layout(before["xy"], before["heights"]), ref)
        for source in sample.get("calibration", []):
            target = saved[source["record"]]
            score = metrics(Layout(source["xy"], source["heights"]), ref)
            checks.append({k: abs(score[k] - target[k]) for k in SAVED})
    sample.pop("calibration", None)
    return sample, checks


def evaluate(bundle, path, executor):
    inventory, catalog = load_references(path) if path else ({}, {})
    jobs = []
    for sample in bundle["samples"]:
        status, row = reference_for(sample, inventory, catalog) if path else ("not-provided", None)
        sample["referenceStatus"] = status
        saved = {}
        if row:
            for source in sample.get("calibration", []):
                record = source["record"]
                saved[record] = {k: float(inventory[record][column]) for k, column in SAVED.items()}
        jobs.append((sample, row, saved))
    samples = []
    checks = []
    for sample, errors in executor.map(evaluate_team, jobs, chunksize=2):
        samples.append(sample)
        checks.extend(errors)
    bundle["samples"] = samples
    bundle["calibration"] = {
        "n": len(checks),
        "maximum": {k: max(error[k] for error in checks) for k in SAVED} if checks else {},
        "exceed": {k: sum(error[k] > 1e-6 for error in checks) for k in SAVED} if checks else {},
    }
    return bundle
