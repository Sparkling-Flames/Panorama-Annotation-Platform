"""Pairing and descriptive estimates; these functions never feed back into optimization."""
from collections import defaultdict
import numpy as np

from evaluation import SAVED
from summary_stats import summarize


def attempt(s, key):
    if key == "H":
        return {"status": s["originalStatus"], **s.get("before", {})}
    return s["methods"][key]


def delivered(s, key):
    out = attempt(s, key)
    if key == "H" or out["status"] == "ok":
        return out
    return s["methods"]["M0"]


def difference(s, method, control):
    a = delivered(s, method).get("scores")
    b = delivered(s, control).get("scores")
    if not a or not b:
        return None
    return dict(image=s["image"], **{k: a[k] - b[k] for k in SAVED})


def describe(diffs):
    out = summarize(diffs)
    if not diffs:
        return out
    groups = defaultdict(list)
    for d in diffs:
        groups[d["image"].split("-")[0]].append(d)

    def metrics(values):
        return {k: float(np.mean([d[k] for d in values])) for k in ("iou", "sb")}

    out["build"] = {k: dict(n=len(v), **metrics(v)) for k, v in sorted(groups.items())}
    for k in ("iou", "sb"):
        out[k]["equalBuilding"] = float(np.mean([v[k] for v in out["build"].values()]))
    e = np.array([d["iou"] for d in diffs])
    out["tail"] = {
        str(i): [int((e < -i / 100).sum()), int((e > i / 100).sum())] for i in [1, 2, 3, 5]
    }
    out["best"] = diffs[int(e.argmax())]["image"]
    out["worst"] = diffs[int(e.argmin())]["image"]
    return out


def compare(rows, method, control):
    by_cell = {k: [] for k in ("both", "newOnly", "oldOnly", "neither")}
    out = []
    for r in rows:
        d = difference(r, method, control)
        if d is None:
            continue
        m = attempt(r, method)["status"] == "ok"
        c = attempt(r, control)["status"] == "ok"
        cell = "both" if m and c else "newOnly" if m else "oldOnly" if c else "neither"
        by_cell[cell].append(d)
        out.append(d)
    result = describe(out)
    result["cells"] = {}
    for k, v in by_cell.items():
        j = {"n": len(v)}
        for metric in ("iou", "sb"):
            total = sum(t[metric] for t in v)
            j[metric] = total / len(v) if v else None
            j["contribution" + metric.capitalize()] = total / len(out) if out else None
        result["cells"][k] = j
    return result


def combine(left, right, method, control):
    # One average difference for the same image in the two complementary scenarios.
    a = {t["image"]: t for t in left}
    b = {t["image"]: t for t in right}
    if len(a) != len(left) or len(b) != len(right) or a.keys() != b.keys():
        raise ValueError("Unpaired complementary teams")
    rows = []
    for key in a:
        if a[key].get("reference") != b[key].get("reference"):
            raise ValueError("Mismatched references")
        x = difference(a[key], method, control)
        y = difference(b[key], method, control)
        if x and y:
            rows.append(dict(image=key, **{k: (x[k] + y[k]) * 0.5 for k in SAVED}))
    return describe(rows)


def guard_stats(rows, key):
    valid = [delivered(r, key) for r in rows if delivered(r, key)["status"] == "ok"]
    data = [g["movement"] for g in valid if "movement" in g]

    def pct(k):
        return (
            [float(u) for u in np.percentile([v[k] for v in data], [50, 95, 100])]
            if data
            else [None] * 3
        )

    return dict(
        measured=len(data),
        over=sum(bool(v["over4"] or v["over25"]) for v in data),
        regressed=sum(bool(v["worsePx"] or v["worseGround"]) for v in data),
        shortViolations=sum(not v["shortOK"] for v in data),
        pixels=pct("pixels"),
        ground=pct("ground"),
    )
