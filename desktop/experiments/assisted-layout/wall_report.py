"""Generate a local case explorer, source contrasts and audit tables from completed runs."""
from pathlib import Path
from collections import Counter
import argparse
import json
import os
from math import comb

for var in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[var] = "1"
import numpy as np

from delivery import embed, write_table
from evaluation import Layout, SAVED
from postfit import preference_summary
from summary_stats import DRAWS, SEED
from vote_analysis import motion
from wall_stats import attempt, delivered, difference, compare, combine, guard_stats
from controls import CONTROLS
from arc_pipeline import DESIGNS
from stress import make_case, bridge, score_case
from arc_pipeline import fit_bundle
from concurrent.futures import ThreadPoolExecutor

PANELS = ("straighten", "range", "subset-a", "subset-b")
SPLITS = ("development", "reserved")
BASELINES = ("H", "M0", "M4-M", "guard-H", "guard-A", "guard-M3", "guard-F", "guard-pair")
FOCUS = (
    "M0",
    "M3",
    "M4-M",
    "guard-M3",
    "guard-A",
    "guard-F",
    "guard-H",
    "guard-pair",
    "guard-arc",
    "adaptive-pair",
    "tight-H",
)
ADDITIONAL = (
    ("M4-M", "M3"),
    ("M4-M", "M3-A"),
    ("M4-M", "M4-F"),
    ("tight-H", "tight-A"),
    ("tight-H", "tight-M3"),
    ("tight-H", "tight-F"),
    ("adaptive-arc", "adaptive-pair"),
    ("guard-arc", "guard-raw"),
    ("guard-arc", "guard-line"),
)


def read(file):
    return json.loads(file.read_text(encoding="utf-8"))


def validate_sources(panels):
    seen = set()
    for split in SPLITS:
        panel = panels[split]

        def roster(rows):
            ids = {
                s["image"]: (s["n"], s.get("reference"), s.get("before"), s["originalStatus"])
                for s in rows
            }
            if len(ids) != len(rows):
                raise ValueError("Duplicate image")
            return ids

        expected = roster(panel["straighten"])
        buildings = {i.split("-")[0] for i in expected}
        if seen & buildings:
            raise ValueError("Overlapping buildings")
        seen.update(buildings)
        for rows in panel.values():
            if roster(rows) != expected:
                raise ValueError("Incomparable panels")
            for s in rows:
                f = s["methods"]["M0"]
                for name, candidate in s["methods"].items():
                    if candidate["status"] != "ok":
                        continue
                    if (
                        f["status"] != "ok"
                        or candidate["heights"] != f["heights"]
                        or len(candidate["xy"]) != len(f["xy"])
                    ):
                        raise ValueError("Changed heights or corner count")
                    if family(name) != "none" and not candidate.get("movement", {}).get("ok", True):
                        raise ValueError("Invalid accepted movements")


def family(key):
    if key in CONTROLS:
        return CONTROLS[key][0]
    return DESIGNS[key].guard if key in DESIGNS else "none"


def diagnosis(s, key):
    if attempt(s, key)["status"] != "not-found":
        return "", {}
    data = s["diagnostic"].get(family(key), {})
    if data.get("excluded"):
        return "excluded", data
    if data.get("feasible"):
        return "witness", data
    return "unresolved", data


def observation_decomposition(rows):
    # Fixed membership and equal support counts. Only the residuals change.
    paths = ("guard-M3", "guard-A", "guard-H")
    groups = [[delivered(r, k).get("scores") for k in paths] for r in rows]
    valid = [v for v in groups if all(v)]
    result = dict(
        n=len(valid),
        allConverged=sum(
            all(attempt(s, k)["status"] == "ok" for k in paths) and all(v)
            for s, v in zip(rows, groups, strict=True)
        ),
    )
    for metric in ("iou", "sb"):
        if not valid:
            continue
        a, b, c = np.mean([[v[metric] for v in group] for group in valid], axis=0)
        result[metric] = dict(switch=float(b - a), distribution=float(c - b), total=float(c - a))
    return result


def join(seq):
    return "|".join(map(str, seq))


def measure_case(s, name):
    fit = attempt(s, name)
    output = delivered(s, name)
    f = s["methods"]["M0"]
    state = (
        "missing"
        if output["status"] != "ok"
        else "kept"
        if fit["status"] != "ok"
        else "median"
        if name in ("H", "M0")
        else "joint"
        if name != "M1"
        else "projection"
    )
    test, detail = diagnosis(s, name)
    move = output.get("movement", {})
    gates = output.get("guards", {})
    evidence = s.get("evidence", {})
    target = s.get("reference", {})
    turns = s.get("turnCheck", {})
    link = motion(attempt(s, "H"), output, s["hf"]) if name != "H" else {}
    row = dict(
        image=s["image"],
        building=s["image"].split("-")[0],
        n=s["n"],
        applied=s["applied"],
        retained=s["retained"],
        originalStatus=s["originalStatus"],
        originalCount=s["originalCount"],
        submittedStatus=f["status"],
        selectedCount=s["selectedCount"],
        changedGroups=s["changedGroups"],
        support=join(s["support"]),
        direct=join(s["direct"]),
        manualPairs=evidence.get("observations"),
        wallTerms=evidence.get("arcs"),
        skipped=evidence.get("disjoint"),
        unknown=s["trace"]["mixed"],
        turnAlert=turns.get("alert"),
        testable=turns.get("testable"),
        adjusted=turns.get("adjusted"),
        reason=s["reason"],
        referenceStatus=s["referenceStatus"],
        reference_id=target.get("id"),
        reference_version=target.get("version"),
        method=name,
        domain=family(name),
        status=fit["status"],
        result=state,
        start=fit.get("start"),
        iterations=fit.get("iterations"),
        loss=fit.get("loss"),
        failed=join(fit.get("failedStarts", [])),
        rejected=join(fit.get("rejected", [])),
        diagnosis=test,
        from_domain=detail.get("inherited"),
        witness=detail.get("feasible"),
        bins=join(detail.get("remaining", [])),
        width=detail.get("width"),
        step_px1024=fit.get("shift"),
        step_ground=fit.get("ground"),
        limit_fraction=fit.get("fraction"),
        **{
            "anchor_" + k: move.get(k)
            for k in (
                "pixels",
                "ground",
                "over4",
                "over25",
                "worsePx",
                "worseGround",
                "shortCount",
                "shortViolation",
            )
        },
        **{
            "step_" + k: gates.get(k)
            for k in (
                "lengthRatio",
                "shortCount",
                "shortRatio",
                "bendRatio",
                "spanRatio",
                "heightMax",
            )
        },
        **{
            "from_H_" + k: link.get(k)
            for k in (
                "matchedCorners",
                "exactCorners",
                "maxPx",
                "maxGround",
                "maxHeight",
                "shortBefore",
                "shortAfter",
                "shortToLong",
                "longToShort",
                "shortUnpaired",
                "newShortUnpaired",
                "shortBroken",
                "shortNoEndpoint",
                "shortNoRing",
                "minRatio",
                "minShortRatio",
            )
        },
        **{"fit_" + k: fit.get("scores", {}).get(k) for k in SAVED},
        **{"delivered_" + k: output.get("scores", {}).get(k) for k in SAVED}
    )
    return row


def brief(rows, measure, name, support):
    successful = [r for r in rows if attempt(r, name)["status"] == "ok"]
    errors = Counter(t["diagnosis"] for t in measure if t["diagnosis"])
    per = []
    for t in successful:
        record = support.get(t["image"], {}).get(name)
        d = difference(t, name, "M0")
        if record and d:
            per.append({**record, "deltaIou": d["iou"], "deltaSb": d["sb"]})
    stats = guard_stats(rows, name)
    result = dict(
        ok=len(successful),
        kept=sum(t["result"] == "kept" for t in measure),
        absent=sum(t["result"] == "missing" for t in measure),
        diagnosis=dict(errors),
        retries=sum((t.get("start") or "").startswith("retry-") for t in measure),
        ballots=preference_summary(per),
        **stats
    )
    for k in ("step_px1024", "step_ground", "step_heightMax", "from_H_maxPx", "from_H_maxGround"):
        values = [t[k] for t in measure if t[k] is not None]
        result[k] = np.percentile(values, [50, 95, 100]).tolist() if values else None
    for k in (
        "shortBefore",
        "shortAfter",
        "shortToLong",
        "longToShort",
        "shortUnpaired",
        "newShortUnpaired",
    ):
        result[k] = sum(t["from_H_" + k] or 0 for t in measure)
    return result


def metadata(rows):
    f = lambda r: r["methods"]["M0"]["status"] == "ok"
    h = lambda r: r["originalStatus"] == "ok"
    dirs = [
        Layout(r["reference"]["xy"], r["reference"]["heights"]).direction()
        for r in rows
        if "reference" in r
    ]
    return dict(
        n=len(rows),
        people=sum(r["n"] for r in rows),
        teams=sum(r["n"] >= 3 for r in rows),
        original=sum(map(h, rows)),
        closed=sum(map(f, rows)),
        applied=sum(r["applied"] for r in rows),
        retained=sum(r["retained"] for r in rows),
        eligible=sum(r["reason"] is None for r in rows),
        lost=sum(h(r) and not f(r) for r in rows),
        gained=sum(f(r) and not h(r) for r in rows),
        different=sum(r["changedGroups"] for r in rows),
        changed=sum(r["originalCount"] != r["selectedCount"] for r in rows),
        reasons=dict(Counter(r["reason"] for r in rows if r["reason"])),
        alerts=sum(r["turnCheck"]["alert"] for r in rows),
        testable=sum(r["turnCheck"]["testable"] > 0 for r in rows),
        witnesses=sum(r.get("diagnostic", {}).get("witnesses", 0) for r in rows),
        maximumDirection=max(dirs) if dirs else None,
        references=dict(
            Counter(r["reference"]["version"] for r in rows if f(r) and "reference" in r)
        ),
        evidence={
            k: sum(r.get("evidence", {}).get(k, 0) for r in rows)
            for k in ("observations", "arcs", "disjoint")
        },
    )


def building_signs(q, metric):
    sign = 1 if metric == "iou" else -1
    values = [sign * v[metric] for v in q.get("build", {}).values()]
    wins = sum(v > 1e-9 for v in values)
    losses = sum(v < -1e-9 for v in values)
    n = wins + losses
    probability = (
        min(1.0, 2 * sum(comb(n, i) for i in range(min(wins, losses) + 1)) / 2**n) if n else None
    )
    return dict(wins=wins, losses=losses, ties=len(values) - n, twoSided=probability)


def contrast_summary(summary, ident, table, build_table):
    if not summary["n"]:
        return
    for metric in ("iou", "sb", "direction", "hm", "hc", "q"):
        if metric not in summary:
            continue
        d = summary[metric]
        a, b = d["interval"] or (None, None)
        l, h = d["loo"] or (None, None)
        crossed = summary.get("crossed") or {}
        c0, c1 = crossed.get(metric, (None, None))
        signs = building_signs(summary, metric) if metric in ("iou", "sb") else {}
        table.append(
            dict(
                **ident,
                metric=metric,
                n=summary["n"],
                groups=summary["buildings"],
                observations=summary.get("pairs", summary.get("folds")),
                bothBetter=summary["bothBetter"],
                bothWorse=summary["bothWorse"],
                **{
                    k: d.get(k)
                    for k in (
                        "wins",
                        "tie",
                        "losses",
                        "mean",
                        "median",
                        "equalBuilding",
                        "buildingsBetter",
                    )
                },
                low=a,
                high=b,
                leaveMin=l,
                leaveMax=h,
                crossLow=c0,
                crossHigh=c1,
                positive_buildings=signs.get("wins"),
                negative_buildings=signs.get("losses"),
                unchanged_buildings=signs.get("ties"),
                direction_p=signs.get("twoSided"),
                **{
                    k + "_" + field: v.get(field) if metric in ("iou", "sb") else None
                    for k, v in summary.get(
                        "cells", dict.fromkeys(("both", "newOnly", "oldOnly", "neither"), {})
                    ).items()
                    for field in ("n", "iou", "sb", "contributionIou", "contributionSb")
                }
            )
        )
    for key, value in summary["build"].items():
        build_table.append(dict(**ident, building=key, **value))


def simple(q):
    view = {
        k: v
        for k, v in q.items()
        if k
        in (
            "n",
            "buildings",
            "bothBetter",
            "bothWorse",
            "iou",
            "sb",
            "cells",
            "tail",
            "best",
            "worst",
            "pairs",
            "people",
            "folds",
            "images",
            "total",
            "complete",
            "crossed",
            "newSuccess",
            "baselineSuccess",
        )
    }
    view["signs"] = {k: building_signs(q, k) for k in ("iou", "sb")}
    return view


def compact(s, support):
    # The explorer needs only de-identified fitted layouts and post-fit support totals.
    r = {
        k: s[k]
        for k in (
            "image",
            "n",
            "retained",
            "support",
            "direct",
            "reference",
            "referenceStatus",
            "reason",
            "applied",
            "originalCount",
            "selectedCount",
            "changedGroups",
            "handClosed",
            "turnCheck",
            "evidence",
            "diagnostic",
        )
        if k in s
    }
    r["methods"] = {}
    for key in ("H", *s["methods"]):
        q = attempt(s, key)
        point = {
            k: q[k]
            for k in (
                "xy",
                "heights",
                "status",
                "shift",
                "ground",
                "fraction",
                "scores",
                "movement",
                "start",
            )
            if k in q
        }
        if key not in ("H", "M0"):
            point.pop("heights", None)
        if "scores" in point:
            point["scores"] = {k: point["scores"][k] for k in ("iou", "sb")}
        point["diag"] = diagnosis(s, key)[0]
        r["methods"][key] = point
    r["pref"] = support.get(s["image"], {})
    return r


def source_panel(data):
    useful = (
        "version",
        "runtime",
        "algorithm",
        "release",
        "project",
        "assigned",
        "buildings",
        "calibration",
    )
    return {k: data[k] for k in useful}


def synthetic_example(stress):
    # One fixed seed, chosen by index before looking at scores. Refit and require
    # agreement with the saved experiment to avoid plotting an illustrative guess.
    cases = [make_case("slant5", n, 0) for n in (5, 15)]
    bundle = bridge([q["votes"] for q in cases])
    examples = {}
    with ThreadPoolExecutor(max_workers=1) as pool:
        fit_bundle(bundle, pool)
    for case, frame in zip(cases, bundle["samples"], strict=True):
        n = case["n"]
        twin = make_case("bias5", n, 0)
        if case["votes"] != twin["votes"]:
            raise ValueError("Distinct observations")
        for trial in (case, twin):
            record = next(
                r
                for r in stress["cases"]
                if r["scenario"] == trial["scenario"] and r["n"] == n and r["index"] == 0
            )
            if score_case((trial, frame)) != record:
                raise ValueError("Synthetic replay mismatch")
        examples[n] = dict(
            slant=case["xy"],
            bias=twin["xy"],
            output={k: delivered(frame, k).get("xy") for k in record["fit"]},
        )
    return examples


def load_panels(out):
    by = {}
    metadata_by = {}
    for part in SPLITS:
        details = read(out / ("controls_" + part + ".json"))
        by[part] = {}
        for name in PANELS:
            bundle = read(out / part / (name + ".json"))
            if bundle["condition"] != name or bundle["subset"] != part:
                raise ValueError("Wrong study path")
            if name == "straighten":
                metadata_by[part] = source_panel(bundle)
            elif any(
                bundle[k] != metadata_by[part][k]
                for k in ("version", "algorithm", "buildings", "release", "runtime")
            ):
                raise ValueError("Study mismatch")
            b = bundle["samples"]
            if {s["image"] for s in b} != set(details[name]):
                raise ValueError("Missing control")
            for s in b:
                extra = details[name][s["image"]]
                if set(s["methods"]) & extra.keys():
                    raise ValueError("Attempt to replace frozen estimator")
                s["methods"].update(extra)
            by[part][name] = b
    validate_sources(by)
    return by, metadata_by


def results(out):
    panels, meta = load_panels(out)
    preferences = read(out / "support.json")
    other = read(out / "observers.json")
    actual = read(out / "actual" / "actual.json")
    stress = read(out / "stress.json")
    fields = ("n", "applied", "retained", "shown", "accepted", "reason", "activity")
    audit = [{k: s[k] for k in fields} for s in actual["samples"]]
    names = ["H", *panels["development"]["straighten"][0]["methods"]]
    contrasts = [(m, c) for c in BASELINES for m in names] + list(ADDITIONAL)
    info = dict(
        metadata=meta,
        designs={k: vars(v) for k, v in DESIGNS.items()},
        turns=read(out / "turns.json"),
        methods=names,
        controls=BASELINES,
        panels={},
        draws=DRAWS,
        seed=SEED,
        actual=audit,
        stress=dict(
            seed=stress["seed"],
            repeats=stress["repeats"],
            summary=stress["summary"],
            examples=synthetic_example(stress),
        ),
        observers=other["audit"],
        evidence={},
        matched=read(out / "same_images.json"),
    )
    teams = []
    table = []
    buildings = []
    for split, conditions in panels.items():
        report = info["panels"][split] = {}
        for name, rows in conditions.items():
            if any(set(["H", *r["methods"]]) != set(names) for r in rows):
                raise ValueError("Method mismatch")
            support = preferences[split][name]
            summary = report[name] = dict(
                counts=metadata(rows),
                source=observation_decomposition(rows),
                methods={},
                diffs={},
                cases=[compact(s, support) for s in rows],
            )
            for k in names:
                values = [measure_case(s, k) for s in rows]
                summary["methods"][k] = brief(rows, values, k, support)
                teams.extend(
                    dict(subset=split, condition=name, release=meta[split]["release"], **t)
                    for t in values
                )
            for method, control in contrasts:
                q = compare(rows, method, control)
                if method != control:
                    key = dict(
                        subset=split,
                        condition=name,
                        target="v2.1",
                        sample="all",
                        method=method,
                        control=control,
                    )
                    contrast_summary(q, key, table, buildings)
                summary["diffs"][method + "/" + control] = simple(q)
        print(split, "reference contrasts completed", flush=True)
        combined = report["combined"] = {}
        for m, c in contrasts:
            q = combine(conditions["subset-a"], conditions["subset-b"], m, c)
            if m != c:
                key = dict(
                    subset=split,
                    condition="combined",
                    target="v2.1",
                    sample="paired",
                    method=m,
                    control=c,
                )
                contrast_summary(q, key, table, buildings)
            combined[m + "/" + c] = simple(q)
        w = read(out / ("withheld_" + split + ".json"))
        ext = other[split]
        evidence = info["evidence"][split] = dict(
            eligible=w["eligibleImages"],
            folds=w["folds"],
            external=ext["images"],
            observations=ext["observations"],
            calibration=ext["maximumCalibration"],
        )
        for label, target, filtering, pairs in (
            ("loo", "leave-person", "all", w["summary"]),
            ("noFloor", "leave-person", "no-same-floor", w["sensitivity"]["sameFloor"]),
            ("noCorner", "leave-person", "no-shared-corner", w["sensitivity"]["sharedPoint"]),
            ("external", "other-workers", "all", ext["summary"]),
            ("unique", "other-workers", "no-shared-corner", ext["noSharedCorner"]),
        ):
            group = evidence[label] = {}
            for k, q in pairs.items():
                m, c = k.split("/")
                key = dict(
                    subset=split,
                    condition="straighten",
                    target=target,
                    sample=filtering,
                    method=m,
                    control=c,
                )
                contrast_summary(q, key, table, buildings)
                group[k] = simple(q)
    for filename, items in (("teams", teams), ("contrasts", table), ("by_building", buildings)):
        write_table(out / (filename + ".csv"), list(items[0]), items)
        print(filename, len(items), "rows", flush=True)
    return info


def save(out, info):
    template = Path(__file__).with_name("wall_report.html").read_text(encoding="utf-8")
    marker = '"__STUDY_VALUE__"'
    if template.count(marker) != 1:
        raise ValueError("Single data marker required")
    (out / "report.html").write_text(template.replace(marker, embed(info)), encoding="utf-8")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    a = p.parse_args()
    save(a.out, results(a.out))
