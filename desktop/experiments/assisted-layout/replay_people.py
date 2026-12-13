"""Historical, paired simulation. Only local source reads, no external labels or images."""
import os

for k in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[k] = "1"
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from collections import Counter
import json, argparse
import numpy as np
from assembly import abstract
from ballots import Panel
from pipeline import desktop
from delivery import embed, write_table
from review import prepare, run_case, finalize, verify_trace
from turn_bounds import observed

PANELS = ("straighten", "range", "subset-a", "subset-b", "actual")
DEFAULT = Path(__file__).with_name("dist") / "agreement"


def lookup(s, seat, point):
    """Local-only explicit query. Stable numbering within the checked source replay only."""
    verify_trace(s)
    if not 1 <= seat <= s["n"]:
        raise ValueError("Seat must be in this room")
    t = s["ballot"]["seats"][seat - 1]
    marks = t["marks"]
    if point is not None:
        if not 1 <= point <= len(marks):
            raise ValueError("Original pair index outside this submission")
        marks = [marks[point - 1]]
    return dict(
        image=s["image"],
        cohort=s["cohort"],
        action=s["members"][seat - 1]["action"],
        **{**t, "marks": marks}
    )


def identity(s):
    # Local, separate reverse index. Include no participant name or coordinates.
    return [
        [
            p["record"],
            p["revision"],
            [
                [m["final"]["id"], m["final"]["top"]["id"], m["final"]["bottom"]["id"]]
                for m in p["marks"]
            ],
        ]
        for p in s["ballot"]["seats"]
    ]


def check_replay(r, s, index=None):
    out = prepare(s)["public"]
    if index is not None and identity(s) != index:
        raise ValueError("Record or pair identifiers changed")
    keys = (
        "image",
        "cohort",
        "n",
        "support",
        "direct",
        "groups",
        "original",
        "originalStatus",
        "originalCount",
        "changedGroups",
    )
    if any(r[k] != out[k] for k in keys):
        raise ValueError("Recomputed group differs from report")
    for a, b in zip(r["people"], out["people"], strict=True):
        if any(a[k] != v for k, v in b.items() if k != "marks"):
            raise ValueError("Seat replay changed")
        for x, y in zip(a["marks"], b["marks"], strict=True):
            if any(x[k] != v for k, v in y.items()):
                raise ValueError("Attribution changed")
    selected = r.get("selected") or (r.get("alternative") or {}).get("selected")
    if selected:
        q = abstract(s)
        for key in ("audit", "submitted"):
            panel = Panel(q, s["n"], submitted=key == "submitted")
            observed = panel.audit(selected["geometry"]["xy"])
            for field in ("pairs", "person", "gap"):
                if not np.allclose(observed[field], selected[key][field], rtol=0.0, atol=1.0e-10):
                    raise ValueError("Per-seat geometry does not match the original report")
    return True


def export_person(row):
    for p in row["people"]:
        yield dict(
            image=row["image"],
            status=row["status"],
            seat=p["seat"],
            action=p["action"],
            input=len(p["marks"]),
            matched=p["matched"],
            corners=row["selectedCount"],
            direct=p["direct"],
            intermediate=p["walls"].count("intervening"),
            **{
                k: p.get(k)
                for k in (
                    "error",
                    "budget",
                    "gap",
                    "participation",
                    "tail",
                    "baseError",
                    "changeManual",
                    "changeFinal",
                    "bestChange",
                    "worstChange",
                )
            }
        )


def submit(j):
    return run_case(*j)


def summarize(s):
    r = s["selected"]
    return dict(
        image=s["image"],
        panel=s["cohort"],
        n=s["n"],
        applied=s["applied"],
        status=s["status"],
        cause=s["reason"],
        within_personal_limit=not s["needsReview"],
        raw=s["originalStatus"],
        manual_count=s["originalCount"],
        consensus_count=s["selectedCount"],
        support_changed=s["changedGroups"],
        manual_vote_changed=s["manualChanged"],
        covered=bool(s["original"]),
        strict=bool(r),
        domain=s.get("domain"),
        small=bool(s.get("small", {}).get("selected")),
        alternative=bool(s["alternative"]),
        proposals=s.get("poolSize"),
        peer_set=s.get("peerPool"),
        rule=r and r["name"],
        max_shift=r and r["geometry"]["shift"],
        max_floor=r and r["geometry"]["ground"],
        angle_dot=r and r["proof"]["right"],
        height=r and r["proof"]["heightMax"],
        residual=r and r["proof"]["incidence"],
        mean=r and r["audit"]["average"],
        excess=r and r["audit"]["excess"],
        cost=r and r["cost"],
        worst_source=r and max(r["interval"]["upper"]),
        people_over=r and r["audit"]["fail"],
        worst_person=r and r["audit"]["personal"],
        worst_corner=r and r["audit"]["local"],
        mean_benchmark_over=r and r["audit"]["failMean"],
        tails_over=r and r["tail"]["fail"],
        majority=(s.get("challenge") or {}).get("gain"),
        check_turn=(s.get("turn") or {}).get("flag"),
    )


def write_summary(out, panel, report):
    teams = report["teams"]
    (out / (panel + ".json")).write_text(embed(report), encoding="utf-8")
    records = [summarize(t) for t in teams]
    seats = [v for t in teams for v in export_person(t)]
    ballots = [
        dict(image=t["image"], seat=p["seat"], action=p["action"], **mark)
        for t in teams
        for p in t["people"]
        for mark in p["marks"]
    ]
    if sum(s["n"] for s in teams) != len(seats):
        raise ValueError("Incomplete export")
    for key, arr in (("teams", records), ("seats", seats), ("corners", ballots)):
        if arr:
            fields = list(dict.fromkeys(key for r in arr for key in r))
            write_table(out / (panel + "_" + key + ".csv"), fields, arr)


def solve(project, out, panel, pool):
    groups = ["actual"] if panel == "actual" else ["development", "reserved"]
    teams = []
    version = None
    algorithm = None
    roster = []
    index = []
    for split in groups:
        data = desktop("ballots", project, split, panel)
        if version and (version != data["version"] or algorithm != data["algorithm"]):
            raise ValueError("Versions changed")
        version = data["version"]
        algorithm = data["algorithm"]
        samples = data["samples"]
        index.extend(dict(image=s["image"], index=identity(s)) for s in samples)
        roster.extend(
            (s["image"], [(p["record"], p["revision"], p["person"]) for p in s["members"]])
            for s in samples
        )
        for first in range(0, len(samples), 22):
            part = samples[first : first + 22]
            infos = [prepare(s) for s in part]
            ok = [(s, info) for s, info in zip(part, infos, strict=True) if info["input"]]
            fits = list(pool.map(submit, [(info["input"], True) for _, info in ok]))
            requests = [
                dict(ring=s["ring"], proposals=fit["proposals"])
                for (s, _), fit in zip(ok, fits, strict=True)
            ]
            audits = desktop("audit", payload=requests) if ok else []
            accepted = iter(zip(fits, audits, strict=True))
            for s, info in zip(part, infos, strict=True):
                fit, checks = next(accepted) if info["input"] else (None, [])
                r = finalize(s, info, fit, checks)
                r.update(
                    split=split,
                    manualChanged=s["fv"]["changed"],
                    changes=s["hf"]["events"] if s["hf"] else [],
                    turn=observed(s) if s["frame"] else None,
                )
                check_replay(r, s)
                teams.append(r)
            if next(accepted, None) is not None:
                raise ValueError("Extra candidate")
            print(
                panel,
                split,
                first + len(part),
                "/",
                len(samples),
                dict(Counter(t["status"] for t in teams)),
                flush=True,
            )
    if panel != "actual" and len({t["image"] for t in teams}) != len(teams):
        raise ValueError("Repeated historical team")
    return dict(version=version, algorithm=algorithm, condition=panel, teams=teams), roster, index


def run(args):
    root = args.out
    if args.lookup:
        if args.panel == "all" or args.seat is None:
            raise ValueError("Specify one condition and seat")
        report = json.loads((root / (args.panel + ".json")).read_text(encoding="utf-8"))
        hits = [t for t in report["teams"] if t["image"] == args.lookup]
        if len(hits) != 1:
            raise ValueError("A unique reported image is required")
        r = hits[0]
        data = desktop("ballots", args.project, r["split"], args.panel)
        if data["algorithm"] != report["algorithm"] or data["version"] != report["version"]:
            raise ValueError("Version changed since report")
        current = [s for s in data["samples"] if s["image"] == r["image"]]
        if len(current) != 1:
            raise ValueError("Source team changed")
        private = json.loads((root / "local" / (args.panel + ".json")).read_text(encoding="utf-8"))
        stored = [p["index"] for p in private if p["image"] == r["image"]]
        if len(stored) != 1:
            raise ValueError("Cannot uniquely trace this source")
        check_replay(r, current[0], stored[0])
        print(
            json.dumps(
                lookup(current[0], args.seat, args.point),
                ensure_ascii=False,
                indent=2,
                allow_nan=False,
            )
        )
        return
    root.mkdir(parents=True, exist_ok=True)
    (root / "local").mkdir(exist_ok=True)
    baseline = None
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        for panel in PANELS if args.panel == "all" else [args.panel]:
            report, roster, index = solve(args.project, root, panel, pool)
            if panel != "actual":
                if baseline is not None and roster != baseline:
                    raise ValueError("Source team changed")
                baseline = roster
            write_summary(root, panel, report)
            (root / "local" / (panel + ".json")).write_text(embed(index), encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--out", type=Path, default=DEFAULT)
    ap.add_argument("--jobs", type=int, default=6)
    ap.add_argument("--panel", choices=(*PANELS, "all"), default="straighten")
    ap.add_argument("--lookup")
    ap.add_argument("--seat", type=int)
    ap.add_argument("--point", type=int)
    run(ap.parse_args())
