"""End-to-end paired audit of membership, closure and geometry. Analysis only."""
from collections import Counter
from pathlib import Path

import numpy as np

from delivery import embed, write_table, contrast_rows, CONTRAST_COLUMNS
from evaluation import SAVED
from summary_stats import DRAWS, SEED, summarize

PATHS = ("H", "F", "FJ", "V", "VJ")
COMPARISONS = (
    ("F", "H"),
    ("FJ", "H"),
    ("V", "H"),
    ("VJ", "H"),
    ("FJ", "F"),
    ("V", "F"),
    ("VJ", "FJ"),
    ("VJ", "V"),
    ("VJ", "F"),
)


def route(sample, joint=False):
    base = sample["methods"]["M0"]
    candidate = sample["methods"]["M4-M"] if joint else base
    if base["status"] != "ok":
        return dict(status=base["status"], reason=base["status"], result="missing")
    kept = joint and candidate["status"] != "ok"
    out = base if kept else candidate
    return dict(
        **{k: out[k] for k in ("status", "xy", "heights", "scores") if k in out},
        result="kept" if kept else "joint" if joint else "median",
        reason=candidate["status"] if kept else None,
    )


def lengths(a):
    p = np.asarray(a["xy"])
    return np.linalg.norm(np.roll(p, -1, axis=0) - p, axis=1)


def endpoint_angles(layout):
    p = np.asarray(layout["xy"])
    r = np.linalg.norm(p, axis=1)
    return np.column_stack(
        (
            np.arctan2(p[:, 0], -p[:, 1]),
            np.arctan2(np.asarray(layout["heights"]) - 1, r),
            np.arctan2(-1, r),
        )
    )


def motion(left, right, corr):
    """Descriptive same-vote matches only. Never interpolate an absent corner."""
    result = dict(
        maxPx=None,
        maxGround=None,
        maxHeight=None,
        matchedCorners=0,
        exactCorners=0,
        matchedEdges=0,
        shortBefore=0,
        shortAfter=0,
        shortUnpaired=0,
        shortToLong=0,
        longToShort=0,
        newShortUnpaired=0,
        shortBroken=0,
        shortNoEndpoint=0,
        shortNoRing=0,
        minRatio=None,
        minShortRatio=None,
        edges=[],
    )
    a = lengths(left) if "xy" in left else np.array([])
    b = lengths(right) if "xy" in right else np.array([])
    result["shortBefore"] = int((a < 0.30).sum())
    result["shortAfter"] = int((b < 0.30).sum())
    index = corr["pairs"]
    if len(a) and len(b):
        if len(a) != len(index):
            raise ValueError("Wrong link length")
        i = np.flatnonzero(np.asarray(index) >= 0)
        j = np.asarray(index)[i]
        if len(i):
            d = endpoint_angles(right)[j] - endpoint_angles(left)[i]
            az = (d[:, 0] + np.pi) % (2 * np.pi) - np.pi
            px = np.hypot(az[:, None], d[:, 1:]) * 512 / np.pi
            result.update(
                maxPx=float(px.max()),
                maxGround=float(
                    np.linalg.norm(
                        np.asarray(left["xy"])[i] - np.asarray(right["xy"])[j], axis=1
                    ).max()
                ),
                maxHeight=float(
                    np.abs(np.asarray(left["heights"])[i] - np.asarray(right["heights"])[j]).max()
                ),
                matchedCorners=len(i),
                exactCorners=sum(corr["exact"][k] for k in i),
            )
    used = set()
    for i, old in enumerate(a):
        j = (i + 1) % len(a)
        edge = dict(i=i, old=float(old), afterIndex=None, new=None, ratio=None)
        if not len(b):
            reason = "no-ring"
        elif min(index[i], index[j]) < 0:
            reason = "unpaired"
        elif (index[i] + 1) % len(b) == index[j] or (index[j] + 1) % len(b) == index[i]:
            k = index[i] if (index[i] + 1) % len(b) == index[j] else index[j]
            if k in used:
                raise ValueError("A wall was counted twice")
            used.add(k)
            edge.update(afterIndex=k, new=float(b[k]), ratio=float(b[k] / old))
            reason = "exact" if corr["exact"][i] and corr["exact"][j] else "overlap"
            if old < 0.30 <= b[k]:
                result["shortToLong"] += 1
            if b[k] < 0.30 <= old:
                result["longToShort"] += 1
        else:
            reason = "not-adjacent"
        if old < 0.30 and edge["new"] is None:
            result[
                {
                    "no-ring": "shortNoRing",
                    "unpaired": "shortNoEndpoint",
                    "not-adjacent": "shortBroken",
                }[reason]
            ] += 1
            result["shortUnpaired"] += 1
        result["edges"].append({**edge, "match": reason})
    result["matchedEdges"] = len(used)
    result["newShortUnpaired"] = sum(1 for k, v in enumerate(b) if k not in used and v < 0.30)
    links = [e for e in result["edges"] if e["new"] is not None]
    result["minRatio"] = min((e["ratio"] for e in links), default=None)
    result["minShortRatio"] = min((e["ratio"] for e in links if e["old"] < 0.30), default=None)
    return result


def pack(f, v):
    if f["members"] != v["members"]:
        raise ValueError("Changed roster or first revision")
    if f.get("reference") != v.get("reference"):
        raise ValueError("Different reference targets")
    if f["image"] != v["image"] or f["cohort"] != v["cohort"]:
        raise ValueError("Samples are out of order")
    votes = f["votes"]
    paths = {"F": route(f), "FJ": route(f, True), "V": route(v), "VJ": route(v, True)}
    if f["mode"] != "actual":
        paths["H"] = dict(
            status=f["originalStatus"],
            result="median" if f.get("before") else "missing",
            **f.get("before", {}),
        )
    return {
        **{
            k: f[k]
            for k in (
                "image",
                "cohort",
                "task",
                "n",
                "applied",
                "accepted",
                "shown",
                "retained",
                "referenceStatus",
                "reference",
            )
            if k in f
        },
        **{
            k: votes[k]
            for k in ("hf", "hv", "fv", "trace", "hand", "final", "matched", "handDirect")
        },
        **({"switches": votes["switches"]} if "switches" in votes else {}),
        **({"activity": votes["activity"]} if "activity" in votes else {}),
        "routes": paths,
        "finalDirect": f["direct"],
        "matchedDirect": v["direct"],
        "finalGate": f["reason"],
        "matchedGate": v["reason"],
    }


def compare_geometry(row, method, control):
    if control == "H":
        links = row["hf" if method.startswith("F") else "hv"]
    elif control[0] == method[0]:
        n = len(row["routes"][control].get("xy", []))
        links = dict(pairs=list(range(n)), exact=[True] * n)
    else:
        links = row["fv"]
    return motion(row["routes"][control], row["routes"][method], links)


def summarize_motion(items):
    counts = (
        "shortBefore",
        "shortAfter",
        "shortUnpaired",
        "shortToLong",
        "longToShort",
        "newShortUnpaired",
        "shortBroken",
        "shortNoEndpoint",
        "shortNoRing",
        "matchedEdges",
        "exactCorners",
        "matchedCorners",
    )
    result = {k: sum(i[k] for i in items) for k in counts}
    for k in ("maxPx", "maxGround", "maxHeight"):
        x = [r[k] for r in items if r[k] is not None]
        result[k] = dict(
            n=len(x),
            median=float(np.median(x)) if x else None,
            p95=float(np.quantile(x, 0.95)) if x else None,
            peak=max(x, default=None),
        )
    result["trackedShort"] = sum(
        1 for i in items for e in i["edges"] if e["old"] < 0.30 and e["ratio"] is not None
    )
    result["minShortRatio"] = min(
        (i["minShortRatio"] for i in items if i["minShortRatio"] is not None), default=None
    )
    result["below75"] = sum(
        1 for i in items for e in i["edges"] if e["ratio"] is not None and e["ratio"] < 0.75 - 1e-8
    )
    return result


def switch_counts(rows):
    switched = [r for r in rows if r.get("switches", {}).get("trials", 0)]
    if not switched:
        return None

    def summary(run):
        values = {}
        for key in switched[0]["switches"][run]:
            hits = [r for r in switched if r["switches"][run][key]]
            values[key] = dict(teams=len(hits), times=sum(r["switches"][run][key] for r in hits))
        return values

    return dict(
        teams=len(switched),
        trials=sum(r["switches"]["trials"] for r in switched),
        only=summary("only"),
        exclude=summary("except"),
        extra=sum(
            not r["fv"]["changed"]
            and any(r["switches"][run]["disagree"] for run in ("only", "except"))
            for r in switched
        ),
    )


def influence(differences):
    """Post-hoc sensitivity to one image. Never use this result to select a path."""
    if len(differences) < 2:
        return None
    i = max(range(len(differences)), key=lambda j: abs(differences[j]["iou"]))
    outlier = differences[i]
    others = differences[:i] + differences[i + 1 :]
    return dict(
        image=outlier["image"],
        iou=outlier["iou"],
        sb=outlier["sb"],
        n=len(others),
        without={k: float(np.mean([a[k] for a in others])) for k in ("iou", "sb")},
    )


def cumulative_shift(row):
    d = row["motions"].get("FJ/H")
    if d is None or d["maxPx"] is None:
        return None
    return d["maxPx"] > 4 + 1e-6 or d["maxGround"] > 0.25 + 1e-6


def review_diagnostic(rows):
    """Exploratory only. No one is filtered out and scores never trigger a route."""
    eligible = [r for r in rows if r["n"] >= 3]
    pools = {"membership": [], "motion": [], "other": []}
    for r in eligible:
        key = "membership" if r["fv"]["changed"] else "motion" if cumulative_shift(r) else "other"
        pools[key].append(r)
    scores = []
    strata = {}
    for key, items in pools.items():
        delta = []
        for item in items:
            f, h = item["routes"]["FJ"], item["routes"]["H"]
            if "scores" not in f or "scores" not in h:
                continue
            d = 100 * (f["scores"]["iou"] - h["scores"]["iou"])
            delta.append(d)
            scores.append((d, item["image"]))
        tails = {
            str(n): [sum(d < -n for d in delta), sum(d > n for d in delta)] for n in (1, 2, 3, 5)
        }
        strata[key] = dict(n=len(items), paired=len(delta), tails=tails)
    overlap = sum(bool(cumulative_shift(r)) for r in pools["membership"])
    return dict(
        shifted=overlap + len(pools["motion"]),
        overlap=overlap,
        flagged=len(eligible) - len(pools["other"]),
        strata=strata,
        worst=min(scores)[1] if scores and min(scores)[0] < 0 else None,
    )


def panel(rows):
    paths = [k for k in PATHS if k in rows[0]["routes"]]
    base = "H" if "H" in paths else "F"
    measured = [r for r in rows if all("scores" in r["routes"][k] for k in paths)]
    changed = [r for r in rows if r["fv"]["changed"]]

    def path_stats(k):
        items = [r["routes"][k] for r in rows]
        ok = lambda r, name: r["routes"][name]["status"] == "ok"
        return dict(
            valid=sum(i["status"] == "ok" for i in items),
            missing=dict(Counter(i["status"] for i in items if i["status"] != "ok")),
            gains=sum(ok(r, k) and not ok(r, base) for r in rows),
            lost=sum(not ok(r, k) and ok(r, base) for r in rows),
            kept=sum(i.get("result") == "kept" for i in items),
            joints=sum(i.get("result") == "joint" for i in items),
            short=sum(int((lengths(i) < 0.30).sum()) for i in items if "xy" in i),
            commonMean={
                m: float(np.mean([r["routes"][k]["scores"][m] for r in measured])) for m in SAVED
            }
            if measured
            else {},
        )

    paired = {}
    movement = {}
    leverage = {}
    strata = {
        "all": rows,
        "common": measured,
        "changed": changed,
        "differentCount": [r for r in changed if len(r["final"]) != len(r["matched"])],
        "sameCount": [r for r in changed if len(r["final"]) == len(r["matched"])],
        "stable": [r for r in rows if not r["fv"]["changed"]],
    }
    for r in rows:
        if r.get("reference"):
            strata.setdefault("version-" + r["reference"]["version"], []).append(r)
    for row in rows:
        row["motions"] = {}
    for method, control in COMPARISONS:
        if method not in paths or control not in paths:
            continue
        pair = f"{method}/{control}"
        for r in rows:
            r["motions"][pair] = compare_geometry(r, method, control)
        movement[pair] = summarize_motion([r["motions"][pair] for r in rows])
        for label, subset in strata.items():
            diffs = []
            for r in subset:
                x = r["routes"][method].get("scores")
                y = r["routes"][control].get("scores")
                if x and y:
                    diffs.append({"image": r["image"], **{k: x[k] - y[k] for k in SAVED}})
            paired[pair + "/" + label] = summarize(diffs)
            if label == "all":
                leverage[pair] = influence(diffs)
    return dict(
        attempts=len(rows),
        people=sum(r["n"] for r in rows),
        teams=sum(r["n"] >= 3 for r in rows),
        common=len(measured),
        changed=len(changed),
        paths={k: path_stats(k) for k in paths},
        paired=paired,
        movement=movement,
        leverage=leverage,
        switches=switch_counts(rows),
        review=review_diagnostic(rows) if "H" in paths else None,
        rows=rows,
    )


def build_votes(standard, alternatives):
    groups = {}
    for f, v in zip(standard, alternatives, strict=True):
        groups.setdefault(f["cohort"], []).append(pack(f, v))
    return {k: panel(items) for k, items in groups.items()}


def vote_report(bundle):
    samples = bundle["samples"]
    n = len(samples) // 2
    return dict(
        version=bundle["version"],
        algorithm=bundle.get("algorithm", {}),
        buildings=bundle["buildings"],
        calibration=bundle["calibration"],
        draws=DRAWS,
        seed=SEED,
        cohorts=build_votes(samples[:n], samples[n:]),
    )


TEAM = ("cohort", "image", "task", "n")
ACTIVITY = (
    "unseen",
    "notAccepted",
    "dismissed",
    "undone",
    "active",
    "redone",
    "editedPeople",
    "editedPairs",
    "insertedPairs",
    "removedPairs",
)
SHIFT = (
    "maxPx",
    "maxGround",
    "maxHeight",
    "matchedCorners",
    "exactCorners",
    "matchedEdges",
    "shortBefore",
    "shortAfter",
    "shortUnpaired",
    "shortToLong",
    "longToShort",
    "shortNoRing",
    "shortNoEndpoint",
    "shortBroken",
    "newShortUnpaired",
    "minRatio",
    "minShortRatio",
)
PATH_COLUMNS = (
    *TEAM,
    "applied",
    "shown",
    "accepted",
    "retained",
    *ACTIVITY,
    "current",
    "recovered",
    "mixed",
    "activePeople",
    "referenceStatus",
    "reference_id",
    "reference_version",
    "route",
    "status",
    "result",
    "reason",
    "selected",
    "support",
    "direct",
    "matched_vs_final_diff",
    "cumulative_FJ_vs_H",
    "comparedTo",
    *SHIFT,
    *SAVED,
)
CHANGE_COLUMNS = (
    *TEAM,
    "transition",
    "left",
    "right",
    "leftCount",
    "rightCount",
    "shared",
    "leftIn",
    "rightIn",
    "match",
)
WALL_COLUMNS = (*TEAM, "comparison", "i", "old", "afterIndex", "new", "ratio", "match")
SWITCH_COLUMNS = (
    *TEAM,
    "policy",
    "trials",
    "changed",
    "count",
    "lost",
    "gained",
    "disagree",
    "finalInvalid",
    "matchedInvalid",
    "matchedOnly",
    "finalOnly",
)


def records(report):
    for panel_data in report["cohorts"].values():
        for t in panel_data["rows"]:
            yield {k: t.get(k) for k in TEAM}, t


def path_rows(report):
    for team, t in records(report):
        for key in PATHS:
            if key not in t["routes"]:
                continue
            data = t["routes"][key]
            support = {"H": "hand", "F": "final", "V": "matched"}[key[0]]
            control = "H" if "H" in t["routes"] else "F"
            pair = f"{key}/{control}"
            movement = t["motions"].get(pair, {})
            ref = t.get("reference", {})
            yield {
                **team,
                **{
                    k: t.get(k)
                    for k in ("applied", "shown", "accepted", "retained", "referenceStatus")
                },
                **{k: t.get("activity", {}).get(k) for k in ACTIVITY},
                **{k: t["trace"].get(k) for k in ("current", "recovered", "mixed", "activePeople")},
                "reference_id": ref.get("id"),
                "reference_version": ref.get("version"),
                "route": key,
                **{k: data.get(k) for k in ("status", "result", "reason")},
                "selected": len(t[support]),
                "support": "|".join(str(g["n"]) for g in t[support]),
                "direct": "|".join(map(str, t[support + "Direct"])),
                "matched_vs_final_diff": t["fv"]["changed"],
                "cumulative_FJ_vs_H": cumulative_shift(t),
                "comparedTo": control if movement else None,
                **{k: movement.get(k) for k in SHIFT},
                **data.get("scores", {}),
            }


def changes(report):
    for team, t in records(report):
        for key in ("hf", "hv", "fv"):
            for event in (t[key] or {}).get("events", []):
                yield {**team, "transition": key.upper(), **event}


def wall_rows(report):
    for team, t in records(report):
        for comparison, item in t["motions"].items():
            base = {**team, "comparison": comparison}
            for edge in item["edges"]:
                yield {**base, **edge}
            # Include reverse-only segments too, even when the source had no valid ring.
            used = {e["afterIndex"] for e in item["edges"]}
            after = t["routes"][comparison.split("/")[0]]
            if "xy" not in after:
                continue
            for j, length in enumerate(lengths(after)):
                if j not in used:
                    yield {**base, "afterIndex": j, "new": float(length), "match": "no-source"}


def switch_rows(report):
    for team, t in records(report):
        test = t.get("switches")
        if test:
            for policy in ("only", "except"):
                yield {**team, "policy": policy, "trials": test["trials"], **test[policy]}


def save_votes(report, directory):
    template = Path(__file__).with_name("votes.html").read_text(encoding="utf-8")
    if template.count("<!--RESULTS-->") != 1:
        raise ValueError("Report needs one data slot")
    payload = embed(report)
    directory.mkdir(parents=True, exist_ok=True)
    write_table(directory / "paths.csv", PATH_COLUMNS, path_rows(report))
    write_table(directory / "changes.csv", CHANGE_COLUMNS, changes(report))
    write_table(directory / "walls.csv", WALL_COLUMNS, wall_rows(report))
    write_table(directory / "switches.csv", SWITCH_COLUMNS, switch_rows(report))
    contrasts = {"cohorts": {k: {"comparisons": v["paired"]} for k, v in report["cohorts"].items()}}
    write_table(directory / "vote-contrasts.csv", CONTRAST_COLUMNS, contrast_rows(contrasts))
    (directory / "votes.json").write_text(payload, encoding="utf-8")
    (directory / "votes.html").write_text(
        template.replace("<!--RESULTS-->", payload), encoding="utf-8"
    )
