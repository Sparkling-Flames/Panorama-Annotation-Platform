"""Run from this directory. See README.md for the explicit input and simulation options."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import os
import subprocess
import sys

# Parallelize across small independent rooms, not within tiny matrix products.
for variable in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[variable] = "1"

import numpy
import scipy
import shapely

from delivery import save
from evaluation import evaluate
from pipeline import generate
from summary_stats import build_report
from vote_analysis import vote_report, save_votes


def main():
    parser = argparse.ArgumentParser(
        description="Offline evaluation of assisted consensus, no project writes."
    )
    parser.add_argument("--project", type=Path, required=True, help="Read-only desktop .panoproj")
    parser.add_argument(
        "--simulate-replay", type=Path, help="Explicit simulation using a historical 42-team replay"
    )
    parser.add_argument(
        "--extra-building", action="append", default=[], help="Additional development building ID"
    )
    parser.add_argument(
        "--references",
        type=Path,
        help="Optional external release directory, used only after fitting",
    )
    parser.add_argument("--jobs", type=int, default=min(4, os.cpu_count() or 1))
    parser.add_argument(
        "--vote-study",
        action="store_true",
        help="Pair final vs traceable hand correspondence on identical submissions",
    )
    parser.add_argument(
        "--out", type=Path, help="Output folder (defaults to dist/simulation or dist/actual)"
    )
    args = parser.parse_args()
    if args.extra_building and not args.simulate_replay:
        parser.error("--extra-building is only applicable to historical simulations")
    path = args.out or Path(__file__).with_name("dist") / (
        "simulation" if args.simulate_replay else "actual"
    )
    with ProcessPoolExecutor(max_workers=args.jobs) as workers:
        bundle = generate(
            args.project, args.simulate_replay, args.extra_building, workers, args.vote_study
        )
        print(f"Completed candidate audit for {len(bundle['samples'])} cases.", flush=True)
        evaluate(bundle, args.references, workers)
    report = vote_report(bundle) if args.vote_study else build_report(bundle)
    report["runtime"] = dict(
        node=subprocess.check_output(["node", "--version"], text=True).strip(),
        python=sys.version.split()[0],
        numpy=numpy.__version__,
        scipy=scipy.__version__,
        shapely=shapely.__version__,
    )
    report["simulation"] = bool(args.simulate_replay)
    report["source"] = args.project.name
    if args.simulate_replay:
        report["replay"] = args.simulate_replay.name
    if args.references:
        report["release"] = args.references.name
    for group, entry in report["cohorts"].items():
        if args.vote_study:
            print(
                group,
                entry["attempts"],
                "groups",
                entry["changed"],
                "changed",
                entry["common"],
                "scored across routes",
                {k: v["valid"] for k, v in entry["paths"].items()},
            )
            continue
        c = entry["counts"]
        print(
            group,
            c["total"],
            "teams",
            c["teams"],
            "valid",
            c["valid"],
            "eligible",
            c["eligible"],
            "successes",
            {k: v.get("ok", 0) for k, v in c["statuses"].items()},
        )
    print("Score crosscheck", report["calibration"])
    if args.vote_study:
        save_votes(report, path)
        print(path.resolve() / "votes.html")
    else:
        save(report, path)
        print(path.resolve() / "report.html")


if __name__ == "__main__":
    main()
