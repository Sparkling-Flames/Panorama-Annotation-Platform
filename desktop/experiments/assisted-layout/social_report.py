"""Build the local, data-only evidence ledger and static room explorer."""
from collections import Counter, defaultdict
from pathlib import Path
import json, argparse, subprocess, csv
import numpy as np

from solver import unit_vectors
from assembly import Assembly, abstract, ballot_fit
from ballots import angular, NUM, TIE
from pipeline import desktop
from review import certificate
from replay_people import DEFAULT, PANELS
from consensus_results import (
    removal_summary,
    effects,
    decision_audit,
    audit_rows,
    compare_inclusion,
)
from delivery import write_table, embed
from consensus_results import (
    direct_summary,
    challenge_summary,
    stress_summary,
    peer_summary,
    paired_regret,
    prior_sensitivity,
    layouts,
    room_rows,
    corner_rows,
    people_rows,
    control,
)

ROOT = Path(__file__).resolve().parent
CONTROLS = (
    "post",
    "M1+",
    "free",
    "peer",
    "localFirst",
    "minimax",
    "half",
    "submitted",
    "M1",
    "huber",
    "per-mark",
)


def demonstration():
    a, b = json.loads(subprocess.check_output(["node", str(ROOT / "construction.ts")]))
    if (a["ring"], a["frame"]) != (b["ring"], b["frame"]):
        raise ValueError("Median outputs differ")
    x = next(v for v in ballot_fit(abstract(a), "four")["pool"] if v["name"] == "post")["xy"]
    y = [[-0.99076, -1.0029], [1.01004, -1.0029], [1.01004, 1.0029], [-0.99076, 1.0029]]
    trials = desktop(
        "audit", payload=[dict(ring=s["ring"], proposals=[dict(xy=x), dict(xy=y)]) for s in (a, b)]
    )
    teams = []
    plans = []
    for t, (s, proposals) in enumerate(zip((a, b), trials)):
        q = abstract(s)
        room = Assembly(q, "four")
        p = room.manual
        v = p.rays
        errors = []
        for u in proposals:
            if u["status"] != "ok" or not room.anchor_guard.audit(u["xy"], u["heights"])["ok"]:
                raise ValueError("Ineligible synthetic alternative")
            if not t:
                proof = certificate(q["frame"], u["xy"], u["heights"])
                plans.append({**u, "right": proof["right"]})
            pred, _ = unit_vectors(np.asarray(u["xy"])[v.index], v.y)
            d = angular(pred, v.unit).reshape(-1, 2)
            errors.append(np.array([np.sort(d[p.people == j].ravel())[::-1] for j in range(3)]))
        diff = errors[1] - errors[0]
        if ((-1) ** t * diff.cumsum(axis=1)).min() <= 0:
            raise ValueError("Tail ranking failed")
        # Display only the constructed input, never historical individual points.
        teams.append(
            dict(
                s=[0.985, 1.01][t],
                phi=[44.4, 45.399][t],
                distances=np.mean(errors, axis=2).tolist(),
                delta=diff.mean(axis=1).tolist(),
                tail=diff.cumsum(axis=1).tolist(),
                actions=[r["action"] for r in s["members"]],
                shapes=[r["xy"] for r in s["calibration"]],
            )
        )
    return dict(
        teams=teams, plans=plans, votes=a["support"], xy=a["frame"]["xy"], direct=a["direct"]
    )


def check_strip(obj):
    if isinstance(obj, dict):
        private = {
            "record",
            "revision",
            "source",
            "personId",
            "participantId",
            "pairId",
            "recordId",
            "revisionId",
            "manualSpan",
            "raw",
            "ring",
            "calibration",
            "ledger",
            "members",
            "top",
            "bottom",
            "reference",
        }
        if obj.keys() & private:
            raise ValueError("Private member data reached report")
        for v in obj.values():
            check_strip(v)
    elif isinstance(obj, list):
        for v in obj:
            check_strip(v)


def passes(x, limit=1):
    return x["cost"] <= limit + NUM


def paired(teams, method):
    both = [
        (t, t["comparisons"][method])
        for t in teams
        if t["status"] == "candidate" and method in t["comparisons"]
    ]
    if not both:
        return dict(n=0, method=method)
    by = defaultdict(list)
    for t, v in both:
        delta = int(passes(t["selected"])) - int(passes(v["candidate"]))
        by[t["image"].split("-")[0]].append((delta, v["delta"]))
    # Resample whole buildings. Never count seat-votes or overlapping
    # alternative panels as IID observations.
    sums = np.array([[len(w), *np.sum(w, axis=0)] for w in by.values()])
    z = np.random.default_rng(20261213).integers(0, len(sums), (10000, len(sums)))
    v = sums[z].sum(axis=1)
    intervals = np.quantile(v[:, 1:] / v[:, :1], [0.025, 0.975], axis=0).T
    a = [t["selected"] for t, _ in both]
    b = [t["candidate"] for _, t in both]
    pairings = [(passes(p), passes(q)) for p, q in zip(a, b)]
    modes = Counter(pairings)
    sources = Counter()
    block = Counter()
    for _, v in both:
        for l, h in zip(v["perCorner"]["lower"], v["perCorner"]["upper"]):
            if h < -TIE:
                sources["near"] += 1
            elif l > TIE:
                sources["far"] += 1
            elif l < -TIE and h > TIE:
                sources["flip"] += 1
            else:
                sources["bound"] += 1
        block.update({k: v["sources"][k] for k in ("near", "far", "flip", "tie", "weak")})

    def stats(q):
        return dict(
            passN=sum(passes(p) for p in q),
            zero=sum(p["audit"]["excess"] <= NUM for p in q),
            avg=float(np.mean([p["audit"]["average"] for p in q])),
            meanChange=float(np.mean([np.mean(p["interval"]["manual"]) for p in q])),
            fChange=float(np.mean([np.mean(p["interval"]["final"]) for p in q])),
            outside=sum(max(p["interval"]["upper"]) > 1 + NUM for p in q),
            excess=sum(p["audit"]["fail"] for p in q),
        )

    return dict(
        method=method,
        n=len(a),
        buildings=len(sums),
        seats=sum(t["n"] for t, _ in both),
        active=stats(a),
        other=stats(b),
        both=modes[True, True],
        gain=modes[True, False],
        lose=modes[False, True],
        neither=modes[False, False],
        close=sum(v["near"] for _, v in both),
        distant=sum(v["far"] for _, v in both),
        yes=sum(2 * v["near"] > t["n"] for t, v in both),
        no=sum(2 * v["far"] > t["n"] for t, v in both),
        benefit=float(np.mean([v["delta"] for _, v in both])),
        sensitivity=dict(sources),
        perPerson=dict(block),
        ci=intervals.tolist(),
        changedBuildings=int(np.count_nonzero(sums[:, 1])),
        betterBuildings=int(np.sum(sums[:, 1] > 0)),
        worseBuildings=int(np.sum(sums[:, 1] < 0)),
    )


def case_totals(teams):
    closed = [t for t in teams if t["original"]]
    delivered = [t for t in teams if t["selected"]]
    good = [t for t in delivered if passes(t["selected"])]
    proposal = [t for t in delivered if t["status"] == "candidate"]
    basic = [t for t in teams if t.get("small", {}).get("selected")]
    more = [t for t in teams if t["alternative"]]
    seat = [p for t in good for p in t["people"]]
    allSeat = [p for t in teams for p in t["people"]]
    marks = [m for p in seat for m in p["marks"] if m["corner"]]
    counts = Counter(t["reason"] for t in teams if not t["selected"])
    if any(
        (t["selected"] is not None and passes(t["selected"])) == t["needsReview"] for t in teams
    ):
        raise ValueError("Inconsistent candidate label")
    return dict(
        attempted=len(teams),
        buildings=len({t["image"].split("-")[0] for t in teams}),
        people=len(allSeat),
        assignments=sum(t["applied"] or 0 for t in teams),
        allMarks=sum(len(p["marks"]) for p in allSeat),
        eligible=sum(t["n"] >= 3 for t in teams),
        closed=len(closed),
        handClosed=sum(t["originalStatus"] == "ok" for t in teams),
        changed=sum(t["changedGroups"] for t in teams),
        countChanged=sum(t["originalCount"] != t["selectedCount"] for t in teams),
        closedSeats=sum(t["n"] for t in closed),
        closedPartial=sum(p["matched"] < t["selectedCount"] for t in closed for p in t["people"]),
        outsideMarks=sum(len(p["marks"]) - p["matched"] for p in seat),
        outsidePeople=sum(len(p["marks"]) > p["matched"] for p in seat),
        closedLost=sum(len(p["marks"]) - p["matched"] for t in closed for p in t["people"]),
        eligibleGeometry=len(delivered)
        + sum(t.get("domain") is not None and not t["selected"] for t in teams),
        strict=len(delivered),
        proposed=len(proposal),
        aligned=len(delivered) - len(proposal),
        small=len(basic),
        supplemental=len(more),
        altPass=sum(passes(t["alternative"]["selected"]) for t in more),
        combinedConflict=sum(bool(t.get("outsideBetter")) for t in proposal),
        protected=len(good),
        shortWalls=sum(t["selected"]["motion"]["shortCount"] for t in delivered),
        zero=sum(t["selected"]["audit"]["excess"] <= NUM for t in good),
        noFlags=sum(not (t["turn"]["flag"] or t["changedGroups"]) for t in good),
        turnFlags=sum(t["turn"]["flag"] for t in good),
        membershipFlags=sum(t["changedGroups"] for t in good),
        reasons=dict(counts),
        seats=len(seat),
        marks=len(marks),
        local=sum(len(t["support"]) for t in good),
        noGap=sum(p["gap"] <= NUM for p in seat),
        noLocal=sum(m["inBudget"] for m in marks),
        conditional=sum(p["participation"] is not None for p in seat),
        benefit=sum((p["participation"] or 0) > NUM for p in seat),
        tailOK=sum(p["tail"] <= NUM for p in seat),
        complete=sum(
            p["matched"] == t["selectedCount"]
            and all(m["inBudget"] for m in p["marks"] if m["corner"])
            for t in good
            for p in t["people"]
        ),
        majority=sum(min(t["selected"]["audit"]["localCount"]) * 2 > t["n"] for t in good),
        partial=sum(p["matched"] < t["selectedCount"] for t in good for p in t["people"]),
        mobile=max([t["selected"]["geometry"]["shift"] for t in delivered], default=None),
        ground=max([t["selected"]["geometry"]["ground"] for t in delivered], default=None),
        right=max([t["selected"]["proof"]["right"] for t in delivered], default=None),
        incidence=max([t["selected"]["proof"]["incidence"] for t in delivered], default=None),
        movementA=sum(t["selected"]["motion"]["over4"] for t in delivered),
        sensitivity=[
            dict(
                limit=limit,
                n=sum(any(v["cost"] <= limit + NUM for v in t["ballots"]) for t in proposal)
                + sum(t["status"] == "aligned" and passes(t["selected"], limit) for t in delivered),
            )
            for limit in (0.0, 0.25, 0.5, 1.0, 1.5, 2.0)
        ],
    )


def take(obj, fields):
    return {k: obj[k] for k in fields.split() if k in obj}


def challenge_totals(teams, bounds):
    rooms = [t for t in teams if t["status"] == "candidate"]
    if {t["image"] for t in rooms} != set(bounds):
        raise ValueError("Mismatched challenge set")
    for t in rooms:
        v = bounds[t["image"]]
        if (
            abs(t["challenge"]["gain"] - v["pool"]) > 1.1 * TIE
            or v["verified"] != t["poolSize"]
            or v["upper"] < v["realized"] - NUM
            or t["needsReview"] != (v["sameBudget"] is None)
        ):
            raise ValueError("Candidate or challenge mismatch")

    def count(rows):
        values = [bounds[t["image"]] for t in rows]
        d = dict(
            n=len(values),
            over=sum(v["upper"] > 1 for v in values),
            near=sum(v["upper"] <= 0.5 for v in values),
            pool=sum(v["verified"] for v in values),
            tested=sum(v["tested"] for v in values),
            agree=sum(v["unanimous"] > NUM for v in values),
            timeouts=sum(v["statuses"].count(1) for v in values),
        )
        for name in ("upper", "realized", "sameBudget", "unanimousSame"):
            col = [v[name] for v in values if v[name] is not None]
            d[name] = (
                dict(
                    low=min(col),
                    high=max(col),
                    median=float(np.median(col)),
                    some=sum(x > NUM for x in col),
                )
                if col
                else None
            )
        return d

    return dict(all=count(rooms), passed=count([t for t in rooms if not t["needsReview"]]))


def barriers(cases, teams):
    """Distinguish a geometric exclusion from a separate structural obstruction."""
    original = {t["image"]: t for t in teams}
    result = Counter()
    for t in cases:
        if t["stage"] != "motion":
            continue
        diag = original[t["image"]].get("diagnosis")
        if not diag:
            result["possible"] += 1
            continue
        simple, joint = (diag[k]["excluded"] for k in ("ordinary", "dual"))
        kind = "excluded" if simple else "joint-excluded" if joint else "unresolved"
        if kind != diag["code"] or kind != t["reason"]:
            raise ValueError("Geometry diagnosis changed")
        if simple or joint:
            result["geometry"] += 1
        elif t["structure"] is not None and t["structure"] < t["quota"]:
            result["insufficient"] += 1
            t["insufficient"] = True
        else:
            result["possible"] += 1
    return {name: result[name] for name in ("geometry", "insufficient", "possible")}


def tolerances(cases, records):
    """Keep threshold diagnostics separate from the previously frozen choices."""
    available = {t["image"]: t for t in cases if t["stage"] in ("whole", "guard", "partial")}
    if set(available) != set(records):
        raise ValueError("Missing or extra tolerance audit")
    for image, t in available.items():
        r = records[image]
        if any(t[x] != r[y] for x, y in (("n", "n"), ("quota", "quota"), ("structure", "same"))):
            raise ValueError("Roster or structural evidence changed")
        passed = t["stage"] == "whole"
        if passed != r["passed"] or passed != (r["chosen"] is not None):
            raise ValueError("Tolerance changed admission")
        if r["same"] < r["quota"]:
            if r["lower"] is not None or r["upper"] is not None or passed:
                raise ValueError("Insufficient structural ballots")
            state = "structure"
        else:
            low, high = r["lower"], r["upper"]
            if not 0 <= low <= high + NUM:
                raise ValueError("Inconsistent bounds")
            if passed:
                if not high - NUM <= r["chosen"] <= 1.0 + NUM:
                    raise ValueError("Winner not in its recorded interval")
                state = "fixed" if t.get("status") == "aligned" else "passed"
            elif low > 1.0 + NUM:
                state = "excluded"
            elif high <= 1.0 + NUM:
                state = "witness"
            else:
                state = "unresolved"
        if state != r["status"]:
            raise ValueError("Unsupported tolerance classification")
        t["tolerance"] = {k: r[k] for k in ("lower", "upper", "chosen", "status")}

    rows = list(records.values())
    subset = [r for r in rows if r["upper"] is not None]
    grid = []
    for at in (0.0, 0.25, 0.5, 0.75, 0.99, 1.0, 1.25, 1.5, 2.0):
        grid.append(
            dict(
                at=at,
                chosen=sum(r["chosen"] is not None and r["chosen"] <= at + NUM for r in subset),
                feasible=sum(r["upper"] <= at + NUM for r in subset),
                ceiling=sum(r["lower"] <= at + NUM for r in subset),
            )
        )
    count = Counter(r["status"] for r in rows)
    return dict(
        count=len(rows),
        grid=grid,
        excluded=count["excluded"],
        structure=count["structure"],
        unresolved=count["unresolved"],
        witness=count["witness"],
        checked=sum(r["known"] for r in subset if r["rounds"]),
        strengthened=sum(r["rounds"] > 0 for r in subset),
        new=sum(r["verified"] for r in rows),
        timeouts=sum(r["timeouts"] for r in rows),
        early=sum(r["initial"] is not None and r["initial"] > 1 + NUM for r in subset),
    )


def build_layouts(report, cases):
    return dict(
        algorithm=report["algorithm"],
        version=report["version"],
        condition=report["condition"],
        method=dict(
            selection="mean-personal-maximum-regret",
            methodDate="2026-12-13",
            stage="historical-simulation-only",
            sources=["manual-pair", "submitted-pair"],
            structure="frozen-submitted-membership",
            height="local-per-corner",
            uniformHeight=False,
            whole="strict majority of the same people over every corner and wall",
            angularDegreesPerUnit=360.0 / 1024,
            personalLimit=1.0,
            stageTolerance=NUM,
            comparisonTolerance=TIE,
        ),
        simulation=True,
        measurement="ground x,z in camera heights; uv = [u,top_v,bottom_v] normalized by image width/height; theta in radians",
        trace="Each vote is [seat,point] in this image and simulation, one-based. See votes.csv, people.csv and audit.csv.",
        items=layouts(cases),
    )


def read_panel(out, name):
    return json.loads((out / (name + ".json")).read_text(encoding="utf8"))


def build(out):
    main = read_panel(out, "straighten")
    bounds = read_panel(out, "majority")
    teams = main["teams"]
    totals = {}
    ablation = []
    cases = None
    scenarios = read_panel(out, "intent")
    for name in PANELS:
        group = read_panel(out, name) if name != "straighten" else main
        if any(group[k] != main[k] for k in ("algorithm", "version")) or group["condition"] != name:
            raise ValueError("Panel identifiers differ")
        sample = group["teams"]
        if name != "actual" and [(t["image"], t["n"]) for t in teams] != [
            (t["image"], t["n"]) for t in sample
        ]:
            raise ValueError("Different images or team sizes")
        totals[name] = case_totals(sample)
        if name != "actual":
            direct = read_panel(out, name + "_direct")
            expanded = read_panel(out, name + "_whole")
            with (out / (name + "_single_start.csv")).open(encoding="utf-8-sig") as f:
                prior = {t["image"]: t["grade"] for t in csv.DictReader(f)}
            rows, stats = direct_summary(sample, direct, expanded, prior)
            totals[name]["joint"] = stats
            if name == "straighten":
                cases = rows
                for t, u in zip(teams, cases, strict=True):
                    for key in ("post", "M1+"):
                        if key in u["comparisons"]:
                            u["comparisons"][key]["strict"] = control(t, expanded[t["image"]], key)
                uncertainty = challenge_summary(scenarios, cases)
            stats["peers"] = peer_summary(rows, read_panel(out, name + "_mixed"))
        for method in CONTROLS:
            rec = paired(sample, method)
            if not rec["n"]:
                continue
            ablation.append(
                dict(
                    panel=name,
                    **take(
                        rec,
                        "method n buildings seats both gain lose neither close distant yes no benefit",
                    ),
                    **{f"{s}_{k}": v for s in ("active", "other") for k, v in rec[s].items()},
                    gain_rate_low=rec["ci"][0][0],
                    gain_rate_high=rec["ci"][0][1],
                    difference_low=rec["ci"][1][0],
                    difference_high=rec["ci"][1][1],
                )
            )
    removal = removal_summary(read_panel(out, "removal"), cases)
    with (out / "influence.csv").open(encoding="utf-8-sig") as f:
        removal["effects"] = effects(csv.DictReader(f), cases)
    removal["paired"] = compare_inclusion(cases)
    checks = decision_audit(cases, lambda key: read_panel(out, key))
    bounds_on_consent = tolerances(cases, read_panel(out, "tolerance"))
    bounds_on_consent["motion"] = barriers(cases, teams)
    plans = build_layouts(main, cases)
    compare = {k: paired(teams, k) for k in CONTROLS}
    common = paired(
        [
            t
            for t in teams
            if t["status"] == "candidate"
            and not t["needsReview"]
            and "post" in t["comparisons"]
            and passes(t["comparisons"]["post"]["candidate"])
        ],
        "post",
    )
    report = dict(
        version=main["version"],
        algorithm=main["algorithm"],
        panels=totals,
        cases=cases,
        challenge=challenge_totals(teams, bounds),
        common=common,
        compare=compare,
        demo=demonstration(),
        uncertainty=uncertainty,
        regret=paired_regret(cases, scenarios),
        removal=removal,
        checks=checks,
        tolerance=bounds_on_consent,
        endpoints=prior_sensitivity(teams),
        stress=stress_summary(out),
    )
    if totals["straighten"]["joint"]["stage"]["whole"] != len(plans["items"]):
        raise ValueError("Incomplete export")
    check_strip([report, plans])
    return report, plans, ablation


def save(out):
    report, layouts, ablation = build(out)
    template = (ROOT / "social_report.html").read_text(encoding="utf8")
    slot = '"__AGREEMENT_DATA__"'
    if template.count(slot) != 1:
        raise ValueError("Missing data slot")
    (out / "layouts.json").write_text(embed(layouts), encoding="utf8")
    (out / "summary.json").write_text(
        embed({k: v for k, v in report.items() if k != "cases"}), encoding="utf8"
    )
    write_table(out / "ablation.csv", list(ablation[0]), ablation)
    for name, make in (
        ("rooms", room_rows),
        ("people", people_rows),
        ("votes", corner_rows),
        ("audit", audit_rows),
    ):
        entries = list(make(report["cases"]))
        write_table(out / (name + ".csv"), list(entries[0]), entries)
    (out / "index.html").write_text(template.replace(slot, embed(report)), encoding="utf8")
    print(
        len(report["cases"]),
        "rooms,",
        len(layouts["items"]),
        "within safeguards,",
        len(ablation),
        "paired comparisons",
    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=DEFAULT)
    save(ap.parse_args().out)
