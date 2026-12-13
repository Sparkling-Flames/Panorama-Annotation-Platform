"""Fit one disjoint study split. Explicit inputs, post-fit targets and de-identified outputs."""
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from pathlib import Path
import argparse
import os
import sys
import subprocess

for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"
import numpy
import scipy
import shapely

from arc_pipeline import DESIGNS, fit_panel
from delivery import embed
from evaluation import evaluate


def roster(rows):
    teams = {}
    for s in rows:
        if s["image"] in teams:
            raise ValueError("Duplicate image team")
        teams[s["image"]] = tuple(
            sorted((p["person"], p["record"], p["revision"]) for p in s["members"])
        )
    return teams


def verify_roster(left, right):
    if roster(left) != roster(right):
        raise ValueError("Changed team or first revision")


def clean_bundle(bundle):
    fields = (
        "image",
        "cohort",
        "task",
        "n",
        "retained",
        "reason",
        "methods",
        "before",
        "originalStatus",
        "originalCount",
        "selectedCount",
        "changedGroups",
        "shown",
        "accepted",
        "applied",
        "support",
        "direct",
        "trace",
        "fv",
        "hf",
        "activity",
        "handClosed",
        "handSelected",
        "handStatus",
        "evidence",
        "diagnostic",
        "turnCheck",
        "tightened",
        "referenceStatus",
        "reference",
    )
    rows = [{k: t[k] for k in fields if k in t} for t in bundle["samples"]]
    return {
        **{
            k: bundle[k]
            for k in (
                "version",
                "algorithm",
                "subset",
                "condition",
                "buildings",
                "assigned",
                "calibration",
            )
            if k in bundle
        },
        "designs": {k: asdict(v) for k, v in DESIGNS.items()},
        "samples": rows,
    }


def check_complement(panels):
    for b in panels[1:]:
        verify_roster(panels[0]["samples"], b["samples"])
    if len(panels) != 4:
        return
    index = {}

    def flags(b):
        return {
            (s["image"], p["person"]): p["action"] == "applied"
            for s in b["samples"]
            for p in s["members"]
        }

    main, a, b = map(flags, (panels[0], panels[2], panels[3]))
    for key, used in main.items():
        if a[key] + b[key] != int(used):
            raise ValueError("Failed complement")
        if used and index.setdefault(key[1], a[key]) != a[key]:
            raise ValueError("Simulated usage changed across images")


def run(args):
    path = args.out / args.subset
    path.mkdir(parents=True, exist_ok=True)
    conditions = (
        ["actual"] if args.subset == "actual" else ["straighten", "range", "subset-a", "subset-b"]
    )
    runtime = dict(
        python=sys.version.split()[0],
        node=subprocess.check_output(["node", "--version"], text=True).strip(),
        numpy=numpy.__version__,
        scipy=scipy.__version__,
        shapely=shapely.__version__,
    )
    with ProcessPoolExecutor(max_workers=args.jobs) as executor:
        panels = []
        for c in conditions:
            b = fit_panel(args.project, args.subset, c, executor)
            panels.append(b)
            r = b["samples"]
            print(
                args.subset,
                c,
                "groups",
                len(r),
                "eligible",
                sum(not t["reason"] for t in r),
                "applied",
                sum(t["applied"] or 0 for t in r),
                flush=True,
            )
        check_complement(panels)
        print("Team and geometry checks complete. Starting score jobs.", flush=True)
        # No input labels were available during selection. Now evaluate every fixed candidate.
        for b in panels:
            evaluate(b, args.references, executor)
            clean = clean_bundle(b)
            clean.update(
                runtime=runtime,
                project=args.project.name,
                release=args.references.name if args.references else None,
            )
            if any(b["calibration"]["exceed"].values()):
                raise ValueError("Calibration discrepancy")
            filename = path / (b["condition"] + ".json")
            filename.write_text(embed(clean), encoding="utf-8")
            print(filename, b["calibration"]["n"], "individual score comparisons", flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--project", required=True, type=Path)
    p.add_argument("--references", type=Path)
    p.add_argument("--subset", required=True, choices=["development", "reserved", "actual"])
    p.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    p.add_argument("--jobs", type=int, default=4)
    run(p.parse_args())
