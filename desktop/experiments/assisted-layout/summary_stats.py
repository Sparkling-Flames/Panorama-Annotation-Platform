"""Paired descriptive comparisons. Buildings are resampled intact within a cohort."""
from collections import Counter
from functools import lru_cache

import numpy as np

from evaluation import paired

SEED = 20261213
DRAWS = 10000
EPS = 1e-9
PRIMARY = ("iou", "sb")


@lru_cache(maxsize=32)
def cluster_weights(n):
    # One draw selects n buildings with replacement. Weight every image of
    # a sampled building by the same multiplicity. The estimand is image mean.
    return np.random.default_rng(SEED).multinomial(n, np.full(n, 1 / n), size=DRAWS)


def summarize(differences):
    if not differences:
        return dict(n=0, buildings=0)
    ids, idx = np.unique([r["image"].split("-")[0] for r in differences], return_inverse=True)
    n = len(ids)
    counts = np.bincount(idx)
    output = dict(
        n=len(differences),
        buildings=n,
        bothBetter=sum(d["iou"] > EPS and d["sb"] < -EPS for d in differences),
        bothWorse=sum(d["iou"] < -EPS and d["sb"] > EPS for d in differences),
    )
    for key in differences[0]:
        if key == "image":
            continue
        x = np.array([d[key] for d in differences], float)
        sign = 1 if key in ("iou", "q") else -1
        info = dict(
            mean=float(x.mean()),
            median=float(np.median(x)),
            wins=int(np.sum(sign * x > EPS)),
            tie=int(np.sum(abs(x) <= EPS)),
            losses=int(np.sum(sign * x < -EPS)),
            loo=None,
            interval=None,
        )
        if n > 1 and key in PRIMARY:
            sums = np.bincount(idx, weights=x)
            w = cluster_weights(n)
            means = w @ sums / (w @ counts)
            info["interval"] = np.quantile(means, [0.025, 0.975]).tolist()
            loo = (sums.sum() - sums) / (len(x) - counts)
            info["loo"] = [float(loo.min()), float(loo.max())]
            info["buildingsBetter"] = int(np.sum(sums * sign > EPS))
        output[key] = info
    return output


def contrasts(rows):
    """Do not pool the three overlapping panels or compare unequal rosters."""
    output = {}
    if not rows:
        return output
    keys = rows[0]["methods"]
    focus = [m for m in ("M3", "M4-F", "M4-M", "M4-A") if m in keys]
    for method in keys:
        if method == "M0":
            continue
        controls = ["M0"]
        if method in focus:
            controls += [m for m in ("M1", "M1+strict", "M1+", "M2") if m in keys]
            controls += focus[: focus.index(method)]
        for control in controls:
            for policy in ("both", "fallback", "added"):
                if policy == "added" and control != "M1":
                    continue
                output[f"{method}/{control}/{policy}"] = summarize(
                    paired(rows, method, control, policy)
                )
            if method in focus and control in ("M3", "M1", "M0", "M4-F"):
                subgroups = {
                    "short": [],
                    "long": [],
                    "stable": [],
                    "changed": [],
                    "originalRef": [],
                    "revisedRef": [],
                    "eligible": [],
                }
                for row in rows:
                    if row["reason"] is None:
                        subgroups["eligible"].append(row)
                    if row["methods"]["M0"]["status"] != "ok":
                        continue
                    subgroups[
                        "short" if row["methods"]["M0"]["guards"]["shortCount"] else "long"
                    ].append(row)
                    subgroups["changed" if row["changedGroups"] else "stable"].append(row)
                    if "reference" in row:
                        subgroups[
                            "originalRef"
                            if row["reference"]["version"] == "gt_original"
                            else "revisedRef"
                        ].append(row)
                for label, subset in subgroups.items():
                    policy = "fallback" if label == "eligible" else "both"
                    output[f"{method}/{control}/{label}"] = summarize(
                        paired(subset, method, control, policy)
                    )
            if method == "M4-A" and control == "M4-M":
                tighter = [r for r in rows if r.get("caps") and r["caps"] != r["frame"]["limits"]]
                output[f"{method}/{control}/tightened"] = summarize(
                    paired(tighter, method, control, "both")
                )
    if any("before" in r for r in rows):
        # The input to the solver may already differ from consensus of the
        # hand drawings. Keep that difference separate from post-fit changes.
        original = [
            dict(
                image=r["image"], methods={**r["methods"], "hand": dict(status="ok", **r["before"])}
            )
            for r in rows
            if r.get("before") and r["methods"]["M0"]["status"] == "ok"
        ]
        for method in ["M0"] + focus:
            output[f"{method}/hand/fallback"] = summarize(
                paired(original, method, "hand", "fallback")
            )
    return output


def clean_case(s):
    """Export geometry and counts, without raw responses, participant IDs or histories."""
    names = (
        "image",
        "task",
        "cohort",
        "n",
        "applied",
        "shown",
        "accepted",
        "retained",
        "reason",
        "methods",
        "before",
        "originalStatus",
        "originalCount",
        "selectedCount",
        "changedGroups",
        "support",
        "direct",
        "referenceStatus",
        "reference",
        "error",
        "diagnostic",
    )
    case = {k: s[k] for k in names if k in s}
    case["cornerIds"] = [c["id"] for c in s["ledger"]]
    case["atCorner"] = [sum(bool(v.get("retained")) for v in c["sources"]) for c in s["ledger"]]
    case["missingManual"] = sum(v["m"] is None for c in s["ledger"] for v in c["sources"])
    if s.get("frame"):
        case["limits"] = [x / 2 for x in s["frame"]["limits"]]
        case["wideLimits"] = [x / 2 for x in s["frame"]["wideLimits"]]
    if s.get("caps"):
        case["caps"] = [x / 2 for x in s["caps"]]
    return case


def panel(rows):
    valid = [r for r in rows if r["methods"]["M0"]["status"] == "ok"]
    eligible = [r for r in rows if r["reason"] is None]
    summary = dict(
        total=len(rows),
        people=sum(r["n"] for r in rows),
        teams=sum(r["n"] >= 3 for r in rows),
        valid=len(valid),
        eligible=len(eligible),
        scorable=sum("scores" in r["methods"]["M0"] for r in valid),
        applied=sum(r["applied"] or 0 for r in rows),
        retained=sum(r["retained"] for r in rows),
        changed=sum(r["changedGroups"] for r in rows),
        changedCount=sum(r["originalCount"] != r["selectedCount"] for r in rows),
        reasons=dict(Counter(r["reason"] for r in rows if r["reason"])),
        references=dict(
            Counter(r.get("reference", {}).get("version", r["referenceStatus"]) for r in valid)
        ),
        maxReplayError=max(r.get("error", 0) for r in rows),
    )
    summary["statuses"] = {
        m: dict(Counter(s["methods"][m]["status"] for s in eligible)) for m in rows[0]["methods"]
    }
    return dict(counts=summary, comparisons=contrasts(rows), cases=[clean_case(r) for r in rows])


def build_report(bundle):
    grouped = {}
    for s in bundle["samples"]:
        grouped.setdefault(s["cohort"], []).append(s)
    return dict(
        version=bundle["version"],
        algorithm=bundle.get("algorithm", {}),
        buildings=bundle["buildings"],
        calibration=bundle["calibration"],
        draws=DRAWS,
        seed=SEED,
        cohorts={key: panel(rows) for key, rows in grouped.items()},
    )
