"""Post-hoc factorial controls for observation source versus motion domain.
These run separately from the locked wall comparison. No labels enter the fits.
"""
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import os
import argparse
import json

for env in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[env] = "1"

from arc_pipeline import guards, private_inputs, report_guard
from anchors import GuardedRoom
from bounds import check_witness
from dual_bounds import constrained_frame
import numpy as np
from solver import observations, starting_points, Rays
from pipeline import desktop, audit_fits
from delivery import embed
from evaluation import evaluate


CONTROLS = {
    "M4-F": ("none", "M4-F"),
    "M3-A": ("none", "median"),
    **{
        domain + "-" + tag: (group, key)
        for domain, group in (("guard", "base"), ("tight", "tight"))
        for tag, key in (("H", "M4-M"), ("M3", "M3"), ("F", "M4-F"), ("A", "median"))
    },
}


def center_rays(a, rays):
    # Use the actual median top and floor latitudes. Only the prediction
    # uses the fixed height. Repeat the median once per admitted supporter.
    az = a.az[rays.index]
    el = a.el[rays.index[::2]].ravel()
    unit = np.column_stack((np.sin(az) * np.cos(el), -np.cos(az) * np.cos(el), np.sin(el)))
    return Rays(rays.index, unit, rays.y)


def control_inputs(s):
    clean = private_inputs(s)
    if "repeatH" in s:
        clean["repeatH"] = s["repeatH"]
    for item, origin in zip(clean["ledger"], s["ledger"], strict=True):
        for p, x in zip(item["sources"], origin["sources"], strict=True):
            p["f"] = x["f"]
    return clean


def control_group(s):
    support = guards(s)
    rooms = {key: GuardedRoom(s["frame"], a) for key, a in {"none": None, **support}.items()}
    starts = starting_points(rooms["none"], s)
    out = {}
    rays = {k: observations(s, k) for k in ("M3", "M4-F", "M4-M")}
    rays["median"] = center_rays(support["base"], rays["M4-M"]) if "base" in support else None
    for name, (domain, src) in CONTROLS.items():
        r = rooms.get(domain)
        if r is None or rays[src] is None:
            out[name] = dict(status="manual-anchor", candidates=[])
        elif r.conflict:
            out[name] = dict(status=r.conflict, candidates=[])
        else:
            out[name] = r.fit(rays[src], starts)
    seeds = {}
    for key, (domain, src) in CONTROLS.items():
        if out[key]["candidates"]:
            seeds.setdefault(domain, (key, out[key]["candidates"][0]["xy"]))
    for key, (domain, src) in CONTROLS.items():
        if out[key]["status"] != "not-found":
            continue
        r = rooms[domain]
        if key == "guard-H" and "repeatH" in s:
            # Matched held-out sensitivity must replay the original wall
            # study's first-pass witness, even when another control also fitted.
            start = s["repeatH"]
            if start is None:
                continue
        else:
            if domain not in seeds:
                continue
            label, xy = seeds[domain]
            start = ("retry-" + label, r.seed(xy))
        retry = r.fit(rays[src], [start], maxiter=270)
        retry["failures"] = out[key]["failures"] + retry["failures"]
        out[key] = retry
    return out


def check_fixed(before, current):
    if any(before.get(k) != current.get(k) for k in ("status", "xy", "heights", "scores")):
        raise ValueError("Frozen geometry changed")


def controls_for(bundle, executor):
    rows = bundle["samples"]
    eligible = []
    cache = {}
    for s in rows:
        s["methods"] = {k: v for k, v in s["methods"].items() if k in ("M0", "M1", "M1+strict")}
        if s["reason"]:
            for key in CONTROLS:
                s["methods"][key] = dict(status=s["reason"])
        else:
            cache[id(s)] = guards(s)
            eligible.append(s)
    fits = list(executor.map(control_group, (control_inputs(s) for s in eligible)))

    def review(s, k, candidate):
        kind = CONTROLS[k][0]
        a = cache[id(s)]
        method = {"none": "M4-F", "base": "guard-H", "tight": "guard-tight"}[kind]
        result = report_guard(a, method, candidate)
        if result["status"] == "ok":
            frame = s["frame"]
            if kind != "none":
                frame = constrained_frame(frame, a[kind])
            check_witness(frame, result["xy"])
        return result

    audit_fits(eligible, fits, CONTROLS, review)
    for s in rows:
        for k in ("frame", "ledger", "caps", "ring", "turns", "calibration", "before"):
            s.pop(k, None)
        for k in ("M1", "M1+strict"):
            s["methods"].pop(k)
    return bundle


def run(project, out, refs, workers):
    with ProcessPoolExecutor(max_workers=workers) as executor:
        for subset in ("development", "reserved"):
            panels = {}
            for c in ("straighten", "range", "subset-a", "subset-b"):
                panels[c] = controls_for(desktop("arc", project, subset, c), executor)
                print(subset, c, "additional fits complete", flush=True)
            extra = {}
            for c, bundle in panels.items():
                evaluate(bundle, refs, executor)
                locked = json.loads((out / subset / (c + ".json")).read_text(encoding="utf-8"))
                if locked["version"] != bundle["version"]:
                    raise ValueError("Version drift")
                detail = {}
                for s, fixed in zip(bundle["samples"], locked["samples"], strict=True):
                    if any(
                        s.get(k) != fixed.get(k)
                        for k in (
                            "image",
                            "applied",
                            "n",
                            "support",
                            "direct",
                            "reference",
                            "reason",
                        )
                    ):
                        raise ValueError("Drift in cohort")
                    for k in ("guard-H", "M0"):
                        check_fixed(s["methods"][k], fixed["methods"][k])
                    detail[s["image"]] = {k: s["methods"][k] for k in CONTROLS if k != "guard-H"}
                extra[c] = detail
            file = out / ("controls_" + subset + ".json")
            if file.exists():
                previous = json.loads(file.read_text(encoding="utf-8"))
                for panel, images in previous.items():
                    for image, results in images.items():
                        for name, old in results.items():
                            check_fixed(old, extra[panel][image][name])
            file.write_text(embed(extra), encoding="utf-8")
            print(subset, "matched frozen M0 and guard-H throughout", flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--jobs", type=int, default=5)
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--references", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    a = ap.parse_args()
    run(a.project, a.out, a.references, a.jobs)
