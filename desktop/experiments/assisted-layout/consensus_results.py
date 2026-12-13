"""Join the direct solver to its source ledger. Never promote a fallback or a bound."""
from collections import Counter, defaultdict
import csv
import numpy as np
from ballots import NUM, TIE
from solver import angles, wrap

LIMIT = 1.0 + NUM


def pick(v, names):
    return {k: v[k] for k in names.split() if k in v}


def paired_proportions(rows):
    groups = defaultdict(list)
    counts = Counter()
    for k, a, b in rows:
        groups[k.split("-")[0]].append(int(a) - int(b))
        counts[bool(a), bool(b)] += 1
    if not groups:
        return dict(n=0)
    agg = np.array([[len(y), sum(y)] for y in groups.values()])
    sample = np.random.default_rng(20261213).integers(len(agg), size=(10000, len(agg)))
    boot = agg[sample].sum(1)
    return dict(
        n=len(rows),
        buildings=len(groups),
        both=counts[True, True],
        gain=counts[True, False],
        lose=counts[False, True],
        neither=counts[False, False],
        increase=int(sum(agg[:, 1] > 0)),
        decrease=int(sum(agg[:, 1] < 0)),
        interval=np.quantile(boot[:, 1] / boot[:, 0], [0.025, 0.975]).tolist(),
    )


def verify(t, o):
    u = o["summary"]
    if (u["cohort"], u["applied"]) != (t["cohort"], t["applied"]):
        raise ValueError("Condition mismatch")
    if (u["image"], u["n"], u["count"], u["changed"]) != (
        t["image"],
        t["n"],
        t["selectedCount"],
        t["changedGroups"],
    ):
        raise ValueError("Source mismatch")
    if not o.get("total"):
        if o["grade"] in ("whole", "plus", "base"):
            raise ValueError("Missing candidate")
        return
    e = o["entry"]
    if not (e["T"] <= LIMIT and e["motion"]["ok"] and e["proof"]["heightMax"] == 0):
        raise ValueError("Invalid safeguards")
    xz = np.asarray(o["plans"][e["index"]]["xy"])
    top = np.asarray(t["original"]["heights"]) - 1
    if len(xz) != len(t["support"]) or len(o["people"]) != t["n"]:
        raise ValueError("Lost evidence")
    p = e["proof"]
    edges = np.roll(xz, -1, axis=0) - xz
    unit = edges / np.linalg.norm(edges, axis=1)[:, None]
    axes = np.asarray(p["axis"]) * np.pi / 2 + p["theta"]
    offsets = np.asarray(p["offsets"])[:, None] * np.stack([np.cos(axes), np.sin(axes)], axis=1)
    if np.max(abs(xz - offsets - np.roll(offsets, 1, axis=0))) > 1.0e-8 or not np.all(
        abs((unit * np.roll(unit, 1, axis=0)).sum(1)) <= 1.0e-8
    ):
        raise ValueError("Not a single orthogonal frame")
    r = np.linalg.norm(xz, axis=1)
    u = np.column_stack(
        (
            (0.5 + np.arctan2(xz[:, 0], -xz[:, 1]) / (2 * np.pi)) % 1,
            0.5 - np.arctan2(top, r) / np.pi,
            0.5 + np.arctan2(1, r) / np.pi,
        )
    )
    diff = u - np.asarray(p["uv"])
    diff[:, 0] = (diff[:, 0] + 0.5) % 1 - 0.5
    if not np.max(abs(diff)) < 1.0e-9:
        raise ValueError("Changed height or reprojection")
    if (o["grade"] == "whole") != (e["whole"] * 2 > t["n"] and e["Tplus"] <= LIMIT):
        raise ValueError("Invalid grade")
    if sum(p["backs"] for p in o["people"]) != e["whole"]:
        raise ValueError("No whole-room witness")


def rollup(t, o):
    if o["grade"] == "whole":
        return "whole"
    if o["grade"] in ("plus", "base"):
        return "partial"
    if t["status"] in ("short", "open"):
        return t["status"]
    if t["status"] in ("aligned", "candidate"):
        return "guard"
    return "motion" if t.get("domain") else "structure"


def flags(t, v):
    if v["grade"] != "whole":
        return []
    warnings = []
    if t["changedGroups"]:
        warnings.append("membership")
    if t["turn"]["flag"]:
        warnings.append("turn")
    if any(
        p.get("contour") and p["contour"]["direct"] - p["contour"]["origin"] > LIMIT
        for p in v["people"]
    ):
        warnings.append("contour")
    return warnings


def compact(t):
    """Public simulation fields only. Seat rows are rebuilt in merge for the chosen method."""
    return pick(
        t,
        "image n applied retained originalStatus originalCount selectedCount changedGroups manualChanged support direct handClosed handSelected reason walls groups original status split changes turn people",
    )


def local_review(origin, xy, people):
    """Compare ERP movement to the small budget, separately from spherical loss."""
    h = np.asarray(origin["heights"])
    heights = np.column_stack((h - 1, -np.ones_like(h)))
    a, b = angles(np.asarray(origin["xy"]), heights)
    u, v = angles(np.asarray(xy), heights)
    shift = np.hypot(wrap(u - a), np.abs(v - b).max(axis=1)) * (1024 / np.pi)
    over = np.flatnonzero(shift > np.asarray(origin["limits"]) + NUM) + 1
    loss, seat, corner = max(
        (max(0.0, m["change"]), p["seat"], m["corner"])
        for p in people for m in p["marks"] if m["corner"]
    )
    return dict(over=over.tolist(), worst=dict(seat=seat, corner=corner, loss=loss))


def merge(t, v):
    verify(t, v)
    item = compact(t)
    item.update(
        stage=rollup(t, v),
        flags=flags(t, v),
        grade=v["grade"],
        plan=None,
        quota=t["n"] // 2 + 1,
        people=[],
        structure=v.get("structure"),
        restarts=v.get("restarts", 0),
        attempted=v.get("total"),
        allowed=v.get("allowed"),
    )
    if v.get("total"):
        e = v["entry"]
        item["plan"] = {**e, "xy": v["plans"][e["index"]]["xy"]}
    if item["stage"] == "guard" and t.get("selected"):
        item["attempt"] = {
            **pick(t["selected"], "cost"),
            **pick(t["selected"]["geometry"], "xy shift ground"),
        }
    item["comparisons"] = {
        k: dict(xy=q["candidate"]["geometry"]["xy"], cost=q["candidate"]["cost"])
        for k, q in t.get("comparisons", {}).items()
        if k in ("post", "M1+")
    }
    if t.get("alternative"):
        trial = t["alternative"]
        item["extra"] = dict(
            xy=trial["selected"]["geometry"]["xy"],
            old=trial["originalLimits"],
            domain=trial["domain"],
            cost=trial["selected"]["cost"],
        )
    if t["status"] == "candidate" and not t["needsReview"] and t.get("selected"):
        item["comparisons"]["early"] = dict(
            xy=t["selected"]["geometry"]["xy"], cost=t["selected"]["cost"]
        )
    for j, p in enumerate(t["people"]):
        q = pick(p, "seat action matched walls direct")
        q["marks"] = []
        z = v["people"][j] if v.get("total") else None
        if z:
            if z["seat"] != p["seat"]:
                raise ValueError("Changed seat")
            q.update(
                pick(
                    z,
                    "category backs manual submitted positive joint participation risk M F contour",
                )
            )
            q["ideal"] = v["plans"][z["ideal"]]["xy"]
            if z["participation"] is not None:
                q["without"] = v["plans"][z["without"]]["xy"]
            q["complete"] = z["direct"]
            corners = {b["corner"]: b for b in z["corners"]}
            if len(corners) != len(z["corners"]) or len(corners) != p["matched"]:
                raise ValueError("Lost marks")
        for m in p["marks"]:
            b = pick(
                m, "index group corner selected retained move traceable baseError baseToolError"
            )
            if m["corner"] and z:
                b.update(corners.pop(m["corner"]))
                if (
                    "baseError" in b
                    and abs(max(b["M"] - b["baseError"], b["F"] - b["baseToolError"]) - b["change"])
                    > TIE
                ):
                    raise ValueError("Mismatched per-vertex source change")
                b["gap"] = max(b["M"] - b["peerM"], b["F"] - b["peerF"])
                b["matches"] = b["gap"] <= LIMIT
            q["marks"].append(b)
        if z:
            active = [b for b in q["marks"] if b["corner"]]
            if not active or corners:
                raise ValueError("Unattributed person")
            whole = len(active) == len(q["marks"]) == len(t["support"]) == q["direct"] and all(
                q["seat"] in w["verified"] for w in t["walls"]
            )
            if (
                whole != q["complete"]
                or (whole and all(b["matches"] for b in active)) != q["backs"]
            ):
                raise ValueError("Invalid whole-room majority")
            means = [np.mean([b[k] for b in active]) for k in ("M", "F", "gap", "regret")]
            means.append(np.mean([max(0, b["change"]) for b in active]))
            if not np.allclose(
                means, [q[k] for k in ("M", "F", "joint", "risk", "positive")], rtol=0, atol=TIE
            ):
                raise ValueError("Misattributed cost")
        item["people"].append(q)
    if item["stage"] == "whole":
        item["localReview"] = local_review(t["original"], item["plan"]["xy"], item["people"])
    return item


def layouts(cases):
    items = []
    for t in cases:
        if t["stage"] != "whole":
            continue
        v = t["plan"]
        votes = [[] for _ in t["support"]]
        for p in t["people"]:
            for m in p["marks"]:
                if m["corner"]:
                    if not m["selected"] or not m["traceable"]:
                        raise ValueError("Unverifiable pair")
                    votes[m["corner"] - 1].append([p["seat"], m["index"]])
        if list(map(len, votes)) != t["support"] or any(
            len(set(p[0] for p in a)) != len(a) for a in votes
        ):
            raise ValueError("Missing or repeated member")
        items.append(
            dict(
                image=t["image"],
                n=t["n"],
                action=t["status"],
                warnings=t["flags"],
                status="research-candidate",
                quorum=t["quota"],
                upper=t.get("upper"),
                origin=t["original"]["xy"],
                xy=v["xy"],
                heights=t["original"]["heights"],
                proof=v["proof"],
                votes=votes,
                walls=t["walls"],
                T=v["T"],
                Tplus=v["Tplus"],
                motion=v["motion"],
                wholeSeats=[p["seat"] for p in t["people"] if p["backs"]],
                risk=v["risk"],
                maxRisk=v["maxRisk"],
            )
        )
    return items


def control(t, v, key):
    if key not in t.get("comparisons", {}):
        return None
    u = t["comparisons"][key]["candidate"]
    if u["cost"] > LIMIT:
        return False
    dist = np.max(abs(np.asarray([q["xy"] for q in v["plans"]]) - u["geometry"]["xy"]), axis=(1, 2))
    if dist.min() > 1.0e-8:
        raise ValueError("Control missing from the cross-evaluation")
    return bool(v["plans"][dist.argmin()]["strict"])


def delta_summary(values):
    if not values:
        return dict(n=0)
    v = np.asarray(values)
    return dict(
        n=len(v),
        mean=float(v.mean()),
        median=float(np.median(v)),
        high=float(v.max()),
        more=int((v > LIMIT).sum()),
        near=int((v < -NUM).sum()),
        far=int((v > NUM).sum()),
    )


def direct_summary(teams, standalone, expanded, original):
    if {t["image"] for t in teams} != set(standalone):
        raise ValueError("Missing direct room")
    cases = [merge(t, standalone[t["image"]]) for t in teams]
    grade = Counter(u["stage"] for u in cases)
    good = [u for u in cases if u["stage"] == "whole"]
    x = [p for t in good for p in t["people"]]
    marks = [m for p in x for m in p["marks"] if m["corner"]]
    covers = Counter(p["category"] for p in x)
    any_tool = sum(t["retained"] > 0 and bool(t["original"]) for t in teams)
    paired = {}
    seq = Counter()
    for key in ("post", "M1+", "median", "submitted", "per-mark", "huber"):
        rows = []
        for t, z in zip(teams, cases, strict=True):
            if t["status"] != "candidate":
                continue
            c = control(t, expanded[t["image"]], key)
            if c is not None:
                rows.append((t["image"], z["stage"] == "whole", c))
        paired[key] = paired_proportions(rows)
    for t, z in zip(teams, cases, strict=True):
        if t["image"] in expanded:
            w = expanded[t["image"]]
            seq["initial"] += bool(w.get("before", {}).get("strict"))
            seq["choice"] += w.get("frozenBest") == "whole"
            seq["expanded"] += w["grade"] == "whole"
            seq["matched"] += w["grade"] == "whole" and z["stage"] == "whole"
            seq["single"] += original[t["image"]] == "whole"
            seq["onlyDirect"] += w["grade"] != "whole" and z["stage"] == "whole"
    contours = {}
    for key in ("all", "same", "different", "extra", "missing", "both"):
        values = [
            p["contour"]["direct"] - p["contour"]["origin"]
            for p in x
            if p.get("contour")
            and (
                key == "all"
                or p["category"] == key
                or key == "different"
                and p["category"] != "same"
            )
        ]
        contours[key] = delta_summary(values)
    stats = dict(
        stage=dict(grade),
        retained=any_tool,
        alerts=dict(Counter(k for t in good for k in t["flags"])),
        noFlags=sum(not t["flags"] for t in good),
        aligned=sum(t["status"] == "aligned" for t in good),
        noTurn=sum(not (t["changedGroups"] or t["turn"]["flag"]) for t in good),
        newly=sum(t["status"] == "candidate" for t in good),
        people=len(x),
        votes=len(marks),
        unused=sum(len(p["marks"]) - p["matched"] for p in x),
        shape=dict(covers),
        same=sum(p["complete"] for p in x),
        backs=sum(p["backs"] for p in x),
        full0=sum(
            p["complete"] and max(m["gap"] for m in p["marks"] if m["corner"]) <= NUM for p in x
        ),
        noGap=sum(p["joint"] <= NUM for p in x),
        changed=sum(t["changedGroups"] for t in good),
        corners=sum(len(t["support"]) for t in good),
        short=sum(t["plan"]["motion"]["shortCount"] for t in good),
        oldOvershoot=sum(t["plan"]["motion"]["over4"] for t in good),
        cap=max((t["plan"]["shift"] for t in good), default=None),
        floor=max((t["plan"]["ground"] for t in good), default=None),
        right=max((t["plan"]["right"] for t in good), default=None),
        incidence=max((t["plan"]["proof"]["incidence"] for t in good), default=None),
        minDirect=min((min(t["direct"]) for t in good), default=None),
        conditional=sum(p["participation"] is not None for p in x),
        strictGain=sum((p["participation"] or 0) > NUM for p in x),
        directPairs=paired,
        steps=dict(seq),
        contour=contours,
    )
    return cases, stats


def challenge_summary(rows, cases):
    by = {t["image"]: t for t in cases}
    if set(rows) != {t["image"] for t in cases if t["plan"] and t["status"] == "candidate"}:
        raise ValueError("Mixed challenge targets differ")
    v = []
    for k, s in rows.items():
        t = by[k]
        if abs(s["initial"] - t["plan"]["risk"]) > TIE:
            raise ValueError("Wrong regret experiment")
        if len(s["individual"]) != t["n"]:
            raise ValueError("Wrong regret roster")
        t["mixed"] = {**s["methods"]["robust"], **pick(s, "trials pool loss seat witness")}
        for p, a, b in zip(t["people"], s["individual"], s["sensitivity"], strict=True):
            p.update(expandedRisk=a, anyPeer=b)
        if t["stage"] == "whole":
            v.append(s)

    def stats(v):
        z = {
            k: sum(t[k] for t in v)
            for k in ("trials", "success", "firstMisses", "misses", "rejected", "pool", "options")
        }
        z.update(
            n=len(v),
            original=float(np.mean([t["initial"] for t in v])),
            reselect=delta_summary([t["loss"] for t in v]),
            cross=sum(max(t["sensitivity"]) <= LIMIT for t in v),
            people=sum(len(t["individual"]) for t in v),
            crossPeople=sum(p <= LIMIT for t in v for p in t["sensitivity"]),
            mixMajority=delta_summary([t["methods"]["robust"]["majority"] for t in v]),
        )
        keys = ("manual", "submitted", "middle", "group", "robust", "expanded", "prior", "post")
        z["rules"] = {}
        for k in keys:
            a = [r["methods"][k] for r in v if k in r["methods"]]
            if a:
                z["rules"][k] = dict(
                    n=len(a),
                    strict=sum(m["strict"] for m in a),
                    **{
                        field: float(np.mean([u[field] for u in a]))
                        for field in ("mean", "worst", "collective", "majority")
                    }
                )
        return z

    return dict(full=stats(v), all=stats(list(rows.values())))


def stress_summary(out):
    with (out / "stress_whole.csv").open(encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    result = {}
    for name in dict.fromkeys(t["scenario"] for t in rows):
        r = [t for t in rows if t["scenario"] == name]
        good = [t for t in r if t["grade"] == "whole"]
        if any(t["count"] != t["voteCount"] or t["preserved"] != "True" for t in good):
            raise ValueError("Verify synthetic structure separately")
        result[name] = dict(
            n=len(r),
            whole=len(good),
            alert=sum(t["alert"] == "True" for t in good),
            short=sum(int(t["short"] or 0) for t in good),
            high=max([float(t["right"]) for t in good], default=None),
        )
    return result


def removal_summary(rows, cases):
    """Retain every fold. Attribute a distance only for two certified, source-matched rings."""
    groups = defaultdict(dict)
    for f in rows:
        k, j = f["image"], f["seat"]
        if j in groups[k]:
            raise ValueError("Duplicate withheld participant")
        groups[k][j] = f
    if groups.keys() != {t["image"] for t in cases if t["n"] >= 4}:
        raise ValueError("Different image roster")
    details = "after reason afterClosed afterCount sameOrder M F low high displacement maxGround"
    values = "M F low high displacement maxGround".split()
    for t in cases:
        if t["n"] < 4:
            continue
        group = groups[t["image"]]
        if set(group) != set(range(1, t["n"] + 1)):
            raise ValueError("Wrong withheld roster")
        for p in t["people"]:
            f = group[p["seat"]]
            if (f["n"] + 1, f["before"], f["beforeClosed"], f["beforeCount"]) != (
                t["n"],
                t["grade"],
                bool(t["original"]),
                t["selectedCount"],
            ):
                raise ValueError("Wrong full election")
            if f["before"] == "whole" and (f["backed"], f["category"]) != (
                p["backs"],
                p["category"],
            ):
                raise ValueError("Different original vote")
            both = f["beforeClosed"] and f["afterClosed"]
            if (f["sameOrder"] is not None) != both or (
                f["sameOrder"] and f["beforeCount"] != f["afterCount"]
            ):
                raise ValueError("Wrong structural comparison")
            ok = bool(f["before"] == f["after"] == "whole" and f["sameOrder"])
            if any((f[key] is not None) != ok for key in values):
                raise ValueError("Unmatched rings")
            if ok and (
                min(f["M"], f["F"]) < f["low"] - TIE
                or max(f["M"], f["F"]) > f["high"] + TIE
                or max(abs(f["low"]), abs(f["high"])) > f["displacement"] + TIE
            ):
                raise ValueError("Impossible held-out loss interval")
            p["removal"] = pick(f, details)
        n = len(group)
        t["removal"] = dict(
            n=n,
            kept=sum(f["after"] == "whole" for f in group.values()),
            same=sum(f["sameOrder"] is True for f in group.values()),
            matched=sum(f["M"] is not None for f in group.values()),
            flip=sum(
                f["M"] is not None and f["low"] < -NUM and f["high"] > NUM for f in group.values()
            ),
            worse=sum(f["M"] is not None and f["low"] > NUM for f in group.values()),
        )
    accepted = [r for r in rows if r["before"] == "whole"]
    comparable = [r for r in accepted if r["M"] is not None]
    whole = [t["removal"] for t in cases if t["grade"] == "whole" and t["n"] >= 4]
    signs = lambda k: delta_summary([r[k] for r in comparable])
    return dict(
        n=len(rows),
        images=len(groups),
        original=len(accepted),
        rooms=len(whole),
        kept=sum(f["after"] == "whole" for f in accepted),
        comparable=len(comparable),
        gained=sum(f["after"] == "whole" and f["before"] != "whole" for f in rows),
        allKept=sum(t["kept"] == t["n"] for t in whole),
        allSame=sum(t["matched"] == t["n"] for t in whole),
        flip=sum(t["flip"] for t in whole),
        worse=sum(t["worse"] for t in whole),
        **{k: signs(k) for k in values}
    )


def bound_chain(stages, quota, large, strict):
    """Nested geometric, individual and whole-room domains. Lower bounds are not interchangeable."""
    if len(stages) != 3 or not stages[0] or strict > large + TIE:
        raise ValueError("Wrong domain")
    upper = np.inf
    result = {"timeouts": 0}
    for label, observed, rows in zip(
        ("geometry", "base", "complete"), (large, large, strict), stages
    ):
        for r in rows:
            if (
                abs(r["observed"] - observed) > TIE
                or r["quota"] != quota
                or r["violation"] > NUM
                or not r["verified"]
                or r["upper"] < observed - NUM
                or r["closest"] != stages[0][0]["closest"]
            ):
                raise ValueError("Invalid numeric bound")
            result["timeouts"] += r["statuses"].count(1)
            upper = min(upper, r["upper"])
        result[label] = float(upper)
    return result


def effects(rows, cases):
    index = {
        (t["image"], p["seat"]): p["removal"]
        for t in cases
        for p in t["people"]
        if p.get("removal", {}).get("M") is not None
    }
    values = defaultdict(list)
    for row in rows:
        key = (row["image"], int(row["seat"]))
        if key not in index:
            raise ValueError("No matched re-election")
        v = index.pop(key)
        if any(abs(v[k] - float(row[k])) > TIE for k in ("M", "F", "low", "high")):
            raise ValueError("Different original re-election")
        for k in ("M", "F"):
            if abs(float(row["height" + k]) + float(row["floor" + k]) - v[k]) > TIE:
                raise ValueError("Not an additive decomposition")
            for method in ("ordinary", "closest"):
                if abs(float(row[method + k]) + float(row["vs" + method.title() + k]) - v[k]) > TIE:
                    raise ValueError("Different participant or reference")
        v["ordinaryFloorShift"] = float(row["ordinaryFloorShift"])
        v["parts"] = {}
        for name in ("floor", "height", "ordinary", "closest", "vsOrdinary", "vsClosest"):
            a, b, l, h = (float(row[name + k]) for k in ("M", "F", "Low", "High"))
            if min(a, b) < l - TIE or max(a, b) > h + TIE:
                raise ValueError("Empty reading interval")
            v["parts"][name] = [a, b, l, h]
            values[name].append([a, b, l, h])
    if index:
        raise ValueError("Missing reelection contrast")

    def count(v):
        m, f, l, h = np.asarray(v).T
        return dict(
            n=len(v),
            M=float(m.mean()),
            F=float(f.mean()),
            near=int(sum(h < -NUM)),
            far=int(sum(l > NUM)),
            flip=int(sum((h > NUM) & (l < -NUM))),
        )

    return {k: count(v) for k, v in values.items()}


def compare_inclusion(cases):
    """Paired indicator: higher fraction closer under every source reading.
    Average seats within each image, then images equally. Resample buildings.
    """
    by = defaultdict(list)
    for t in cases:
        folds = [p["removal"] for p in t["people"] if p.get("removal", {}).get("M") is not None]
        if not folds:
            continue
        scores = [
            [f["high"] < -NUM, f["parts"]["closest"][3] < -NUM, f["parts"]["ordinary"][3] < -NUM]
            for f in folds
        ]
        by[t["image"].split("-")[0]].append(np.mean(scores, axis=0))
    agg = np.array([[len(g), *np.sum(g, axis=0)] for g in by.values()])
    total = agg.sum(0)
    m = total[1:] / total[0]
    sample = np.random.default_rng(20261213).integers(len(agg), size=(10000, len(agg)))
    y = agg[sample].sum(1)
    ci = np.quantile((y[:, 1:2] - y[:, 2:]) / y[:, :1], [0.025, 0.975], axis=0).T
    return dict(images=int(total[0]), buildings=len(agg), rates=m.tolist(), intervals=ci.tolist())


def decision_audit(cases, read):
    """Check every denominator and compare complete layouts without promoting a late proposal."""
    tables = [
        read(k)
        for k in (
            "mixed_bound",
            "switch_bound",
            "protected_bound",
            "protected_switch",
            "complete_bound",
        )
    ]
    changes = read("objection")
    good = [t for t in cases if t["stage"] == "whole"]
    added = [t for t in good if t["status"] != "aligned"]
    if set(changes) != {t["image"] for t in added} or set(tables[0]) != {t["image"] for t in good}:
        raise ValueError("Different certification set")
    for z, prior in ((1, 1), (2, 2), (3, 2), (4, 4)):
        remaining = {
            k for k in tables[0] if min(v[k]["upper"] for v in tables[:prior] if k in v) >= 1.0
        }
        if set(tables[z]) != remaining:
            raise ValueError("Dropped an unresolved room")
    for t in good:
        k = t["image"]
        test = changes.get(k)
        opts = tables[0][k]
        s = opts["closest"]
        b = bound_chain(
            [[z[k] for z in tables[i:j] if k in z] for i, j in ((0, 2), (2, 4), (4, 5))],
            t["quota"],
            t.get("mixed", {}).get("majority", 0.0),
            test["after"]["possible"] if test else 0.0,
        )
        if abs(s["risk"] + s["mean"] - t["plan"]["risk"]) > TIE:
            raise ValueError("Choice comparison changed")
        t.update(upper=b, pair=opts["admittedPair"], objection=test)
        t["comparisons"]["closest"] = dict(
            xy=s["xy"], risk=s["risk"], mean=s["mean"], whole=s["whole"]
        )
        for p, d in zip(t["people"], s["people"], strict=True):
            if p["seat"] != d["seat"]:
                raise ValueError("Person mismatch")
            p["closest"] = d
        if test:
            order = sorted(test["improvement"], reverse=True)
            if (
                test["original"] != t["allowed"]
                or len(order) != t["n"]
                or abs(order[t["quota"] - 1] - test["after"]["strong"]) > TIE
                or test["who"] != [i + 1 for i, v in enumerate(test["improvement"]) if v > NUM]
            ):
                raise ValueError("Wrong objectors")
    people = [p["closest"] for t in added for p in t["people"]]
    closest = delta_summary([q["risk"] for q in people])
    avg = delta_summary([t["comparisons"]["closest"]["mean"] for t in added])
    bounds = [t["upper"] for t in good]

    def stages(k):
        return dict(n=sum(t[k] < 1.0 for t in bounds), peak=max(t[k] for t in bounds))

    obj = list(changes.values())
    scores = [v["after"] for v in obj]
    stable = sum((t["beforeVeto"] or {}).get("strong", np.inf) <= NUM for t in obj)
    return dict(
        n=len(good),
        changed=len(added),
        geometry=stages("geometry"),
        protected=stages("base"),
        complete=stages("complete"),
        timeouts=sum(t["timeouts"] for t in bounds),
        anyPair=sum(t["pair"]["peak"] > 1.0 + NUM for t in good),
        peakPair=max(t["pair"]["peak"] for t in good),
        closest=closest,
        avg=avg,
        moreThanHalf=sum(p["risk"] > 0.5 + NUM for p in people),
        before=sum(t["before"]["strong"] > NUM for t in obj),
        choices=sum(t["original"] for t in obj),
        admissible=sum(t["admissible"] for t in obj),
        through=sum(t["unopposed"] > 0 for t in obj),
        persist=stable,
        robust=max(x["strong"] for x in scores),
        possible=max(x["possible"] for x in scores),
        cost=delta_summary([q["selected"]["cost"] for q in obj if q["selected"]]),
        sensitivity=[
            dict(
                limit=u,
                robust=sum(v["strong"] > u + NUM for v in scores),
                possible=sum(v["possible"] > u + NUM for v in scores),
            )
            for u in (0.0, 0.01, 0.05, 0.10, 0.25, 0.5, 1.0)
        ],
    )


def audit_rows(cases):
    for t in cases:
        if t["stage"] != "whole":
            continue
        b = t["upper"]
        u = t["objection"] or {}
        a = t["comparisons"]["closest"]
        yield dict(
            image=t["image"],
            n=t["n"],
            whole=t["plan"]["whole"],
            warnings="|".join(t["flags"]),
            risk=t["plan"]["risk"],
            closestRisk=a["risk"],
            closestBacking=a["whole"],
            robust=u.get("after", {}).get("strong", 0.0),
            possible=u.get("after", {}).get("possible", 0.0),
            objectors="|".join(str(i) for i in u.get("who", []))
            if u.get("after", {}).get("strong", 0.0) > NUM
            else "",
            upperGeometry=b["geometry"],
            upperProtected=b["base"],
            upperComplete=b["complete"],
            belowOne=b["complete"] < 1.0,
            timeouts=b["timeouts"],
            peakOtherPair=t["pair"]["peak"],
            matched=t.get("removal", {}).get("matched"),
            reelected=t.get("removal", {}).get("kept"),
        )


def people_rows(cases):
    for t in cases:
        for p in t["people"]:
            footprint = p.get("contour") or {}
            yield dict(
                image=t["image"],
                stage=t["stage"],
                flags="|".join(t["flags"]),
                seat=p["seat"],
                action=p["action"],
                input=len(p["marks"]),
                matched=p["matched"],
                output=t["selectedCount"],
                direct=p["direct"],
                intervening=p["walls"].count("intervening"),
                **{
                    key: p.get(key)
                    for key in (
                        "category",
                        "complete",
                        "backs",
                        "manual",
                        "submitted",
                        "M",
                        "F",
                        "joint",
                        "positive",
                        "risk",
                        "participation",
                        "expandedRisk",
                        "anyPeer",
                    )
                },
                full_before=footprint.get("origin"),
                full_after=footprint.get("direct")
            )


def corner_rows(cases):
    for t in cases:
        for p in t["people"]:
            for m in p["marks"]:
                yield dict(
                    image=t["image"],
                    stage=t["stage"],
                    seat=p["seat"],
                    action=p["action"],
                    **{
                        k: m.get(k)
                        for k in (
                            "index",
                            "group",
                            "corner",
                            "selected",
                            "retained",
                            "traceable",
                            "move",
                            "M",
                            "F",
                            "peerM",
                            "peerF",
                            "matches",
                            "gap",
                            "change",
                            "baseError",
                            "baseToolError",
                            "witness",
                            "regret",
                        )
                    }
                )


def room_rows(cases):
    for t in cases:
        plan = t["plan"] or {}
        yield dict(
            image=t["image"],
            n=t["n"],
            applied=t["applied"],
            qualifying=bool(t["n"] >= 3),
            raw_status=t["originalStatus"],
            raw_count=t["originalCount"],
            submitted_count=t["selectedCount"],
            closed=t["original"] is not None,
            changed=t["changedGroups"],
            stage=t["stage"],
            reason=t["reason"],
            flags="|".join(t["flags"]),
            structural=t["structure"],
            quota=t["quota"],
            **{
                k: plan.get(k)
                for k in (
                    "whole",
                    "T",
                    "Tplus",
                    "positive",
                    "peer",
                    "risk",
                    "maxRisk",
                    "right",
                    "shift",
                    "ground",
                )
            },
            restarts=t["restarts"],
            contested=t["stage"] != "whole" or bool(t["flags"]),
            reelections=t.get("removal", {}).get("n"),
            reelected=t.get("removal", {}).get("kept"),
            comparable=t.get("removal", {}).get("matched")
        )


def peer_summary(cases, items):
    good = {t["image"]: t for t in cases if t["stage"] == "whole"}
    if set(items) != set(good):
        raise ValueError("Wrong peer panel")
    confirmed = alternative = 0
    for k, t in good.items():
        g = items[k]
        if t["n"] != g["n"] or g["support"] != len(g["who"]) or g["quota"] != t["quota"]:
            raise ValueError("Wrong mixed quorum")
        if g["passes"] != (g["support"] >= g["quota"] and max(g["individual"]) <= LIMIT):
            raise ValueError("Unsupported robust claim")
        for p, v in zip(t["people"], g["individual"], strict=True):
            if v + NUM < p["joint"] or p["seat"] in g["who"] and not p["backs"]:
                raise ValueError("Conservative check relaxed the rule")
            if "anyPeer" in p and abs(p["anyPeer"] - v) > TIE:
                raise ValueError("Different mixed excess")
            p.update(anyPeer=v, alwaysBacks=p["seat"] in g["who"])
        t["independent"] = pick(g, "who quota passes witness support")
        confirmed += int(g["passes"])
        alternative += int(bool(g["witness"]))
    return dict(
        confirmed=confirmed,
        alternative=alternative,
        unsettled=len(items) - confirmed - alternative,
        clean=sum(
            not good[k]["flags"] and (g["passes"] or bool(g["witness"])) for k, g in items.items()
        ),
        witnesses=sum(g["support"] for g in items.values()),
    )


def paired_regret(cases, results):
    def side(key):
        # Both methods must satisfy the complete-room rule. Re-select neither.
        rows = []
        for t in cases:
            k = t["image"]
            if t["stage"] != "whole" or k not in results:
                continue
            r = results[k]["methods"]
            if key not in r or not r[key]["strict"]:
                continue
            rows.append((k, r["robust"], r[key]))
        if not rows:
            return dict(n=0)
        d = np.array([a["mean"] - b["mean"] for _, a, b in rows])
        block = defaultdict(list)
        for (k, _, _), x in zip(rows, d):
            block[k.split("-")[0]].append(x)
        agg = np.array([[len(g), sum(g)] for g in block.values()])
        i = np.random.default_rng(20261213).integers(len(agg), size=(10000, len(agg)))
        y = agg[i].sum(1)
        return dict(
            n=len(d),
            buildings=len(block),
            gain=int(sum(d < -NUM)),
            lose=int(sum(d > NUM)),
            diff=float(d.mean()),
            interval=np.quantile(y[:, 1] / y[:, 0], [0.025, 0.975]).tolist(),
            direct=float(np.mean([a["mean"] for _, a, b in rows])),
            other=float(np.mean([b["mean"] for _, a, b in rows])),
        )

    return {key: side(key) for key in ("post", "manual", "submitted", "group", "middle")}


def prior_sensitivity(teams):
    # Hold both the protection rules and the feasible alternatives fixed.
    pairs = [
        v["comparisons"]["post"]
        for v in teams
        if v["status"] == "candidate"
        and not v["needsReview"]
        and "post" in v["comparisons"]
        and v["comparisons"]["post"]["candidate"]["cost"] <= LIMIT
    ]
    return dict(
        n=len(pairs),
        atM=sum(2 * v["near"] > len(v["change"]) for v in pairs),
        atF=sum(2 * sum(d < -TIE for d in v["changeF"]) > len(v["change"]) for v in pairs),
        againstF=sum(2 * sum(d > TIE for d in v["changeF"]) > len(v["change"]) for v in pairs),
    )
