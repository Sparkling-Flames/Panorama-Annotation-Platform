"""Paired synthetic stress test, isolated from real projects and external reference files."""
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import argparse
import json
import subprocess
import os

for key in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"):
    os.environ[key] = "1"
import numpy as np
from arc_pipeline import fit_bundle
from delivery import embed, write_table
from evaluation import Layout, metrics
from wall_stats import attempt, delivered

SEED = 20261213
SCENARIOS = (
    "clean",
    "outliers",
    "ceiling",
    "notch",
    "slant2",
    "slant5",
    "slant12",
    "slant22",
    "bias5",
)
FITS = (
    "H",
    "M0",
    "M4-M",
    "guard-H",
    "guard-pair",
    "guard-arc",
    "guard-tight",
    "guard-profile",
    "adaptive-pair",
    "adaptive-arc",
)


def make_case(kind, n, index):
    """One seed shares the geometry, noise and rotation across tests. Units are camera heights."""
    if kind not in SCENARIOS:
        raise ValueError("Unknown scenario")
    rng = np.random.default_rng([SEED, index])
    L, R, D, U = rng.uniform(1.25, 2.2, 4)
    plain = np.array([[-L, -D], [R, -D], [R, U], [-L, U]])
    if kind == "notch":
        plain = np.array(
            [[-L, -D], [R, -D], [R, U - 0.22], [R - 0.56, U - 0.22], [R - 0.56, U], [-L, U]]
        )
    visible = plain.copy()
    tilt = int(kind[5:]) if kind.startswith("slant") else 5 if kind == "bias5" else 0
    if tilt:
        slope = (-1 if (index // 2) % 2 else 1) * np.tan(np.radians(tilt))
        visible[1:3, 0] += slope * (visible[1:3, 1] - (U - D) / 2)
    # Force one corner across the panorama seam in a quarter of the trials.
    rotation = np.pi - np.arctan2(-L, D) if index % 4 == 0 else rng.uniform(-np.pi, np.pi)
    c, t = np.cos(rotation), np.sin(rotation)
    rot = np.array([[c, t], [-t, c]])
    seen = visible @ rot
    truth = (plain if kind == "bias5" else visible) @ rot
    height = rng.uniform(1.62, 2.14, len(plain))

    def rays(h):
        r = np.linalg.norm(seen, axis=1)
        return np.column_stack(
            (
                0.5 + np.arctan2(seen[:, 0], -seen[:, 1]) / (2 * np.pi),
                0.5 - np.arctan2(h - 1, r) / np.pi,
                0.5 + np.arctan2(1, r) / np.pi,
            )
        )

    scale = np.asarray([0.35, 0.60, 0.60] if index % 2 == 0 else [1.6, 2.5, 2.5])
    noise = np.clip(rng.standard_normal((n, len(plain), 3)), -2.5, 2.5) * scale
    # Use a smaller floor jitter on the 0.22-high step, avoiding self-crossing input labels.
    if kind == "notch":
        noise[:, 2:5] = np.clip(noise[:, 2:5], -1.0, 1.0)
    if kind == "outliers":
        noise[: n // 3, 1] += np.array([6.0, -8.0, 9.0])
    observations = np.broadcast_to(rays(height), noise.shape).copy()
    if kind == "ceiling":
        observations[: 2 * n // 5] = rays(height - 0.15)
    observations += noise / np.array([1024.0, 512.0, 512.0])
    observations[:, :, 0] %= 1.0
    return dict(
        scenario=kind,
        n=n,
        index=index,
        xy=truth.tolist(),
        heights=height.tolist(),
        votes=observations.tolist(),
        tilt=0 if kind == "bias5" else tilt,
    )


def bridge(clicks):
    script = Path(__file__).with_name("stress_inputs.ts")
    return json.loads(
        subprocess.run(
            ["node", "--disable-warning=ExperimentalWarning", str(script)],
            input=embed(clicks).encode(),
            stdout=subprocess.PIPE,
            check=True,
        ).stdout
    )


def peak_angle(xy):
    p = np.asarray(xy)
    e = np.roll(p, -1, axis=0) - p
    e = e / np.linalg.norm(e, axis=1)[:, None]
    return float(
        np.degrees(np.arcsin(min(1.0, np.abs(np.sum(e * np.roll(e, 1, axis=0), axis=1)).max())))
    )


def score_case(job):
    case, s = job
    truth = Layout(case["xy"], case["heights"])
    base = s["methods"]["M0"]
    fit = {}
    scores = {}
    unsafe = 0
    cache = {}
    for key in FITS:
        trial = attempt(s, key)
        output = delivered(s, key)
        fit[key] = trial["status"]
        if output["status"] != "ok":
            continue
        if key not in ("H", "M0") and trial["status"] == "ok":
            unsafe += int(
                output["heights"] != base["heights"] or len(output["xy"]) != len(base["xy"])
            )
            if key != "M4-M":
                unsafe += int(not output["movement"]["ok"])
        tag = (np.asarray(output["xy"]).tobytes(), np.asarray(output["heights"]).tobytes())
        if tag not in cache:
            layout = Layout(output["xy"], output["heights"])
            values = metrics(layout, truth)
            peak = peak_angle(output["xy"])
            cache[tag] = dict(iou=values["iou"], sb=values["sb"], peak=peak, count=len(layout.p))
        scores[key] = cache[tag]
    if unsafe:
        raise ValueError("Invalid simulated output")
    t = s["turnCheck"]
    return dict(
        **{k: case[k] for k in ("scenario", "n", "index", "tilt")},
        truthCount=len(truth.p),
        fit=fit,
        scores=scores,
        unsafe=unsafe,
        reason=s["reason"],
        applied=s["applied"],
        altered=s["changedGroups"],
        alert=t["alert"],
        testable=t["testable"],
        adjusted=t["adjusted"]
    )


def run_batch(tests, executor):
    bundle = bridge([t["votes"] for t in tests])
    fit_bundle(bundle, executor)
    jobs = []
    for case, s in zip(tests, bundle["samples"], strict=True):
        item = {k: v for k, v in case.items() if k != "votes"}
        jobs.append((item, s))
        if case["scenario"] == "slant5":
            # Exactly the same fitted coordinates, compared with a different hidden room.
            twin = make_case("bias5", case["n"], case["index"])
            if twin.pop("votes") != case["votes"]:
                raise ValueError("Not identical observations")
            jobs.append((twin, s))
    return list(executor.map(score_case, jobs))


def score_panel(rows, method):
    scored = [r for r in rows if method in r["scores"]]
    paired = [r for r in scored if "M0" in r["scores"]]

    def avg(values):
        return float(np.mean(values)) if values else None

    def collapsed(r, key):
        return (
            r["tilt"] > 0
            and r["scores"][key]["count"] == 4
            and r["scores"][key]["peak"] < r["tilt"] * 0.5
        )

    z = dict(
        total=len(rows),
        applied=sum(r["applied"] for r in rows),
        people=sum(r["n"] for r in rows),
        valid=len(scored),
        paired=len(paired),
        success=sum(r["fit"][method] == "ok" for r in rows),
        wrongCount=sum(r["scores"][method]["count"] != r["truthCount"] for r in scored),
        changed=sum(r["altered"] for r in rows),
        unsafe=sum(r["unsafe"] for r in rows),
        testable=sum(r["testable"] > 0 for r in rows),
        alert=sum(r["alert"] for r in rows),
        collapsed=sum(collapsed(r, method) for r in scored),
        newlyCollapsed=sum(collapsed(r, method) and not collapsed(r, "M0") for r in paired),
        caught=sum(collapsed(r, method) and r["alert"] for r in scored),
        successAlert=sum(r["fit"][method] == "ok" and r["alert"] for r in rows),
        peak=avg([r["scores"][method]["peak"] for r in scored]),
    )
    for metric in ("iou", "sb"):
        z[metric] = avg([r["scores"][method][metric] for r in scored])
        z["delta" + metric.capitalize()] = avg(
            [r["scores"][method][metric] - r["scores"]["M0"][metric] for r in paired]
        )
    return z


def run(out, repeats, jobs):
    rows = []
    with ProcessPoolExecutor(max_workers=jobs) as executor:
        for n in (5, 15):
            for start in range(0, repeats, 8):
                tests = [
                    make_case(kind, n, index)
                    for index in range(start, min(repeats, start + 8))
                    for kind in SCENARIOS
                    if kind != "bias5"
                ]
                rows.extend(run_batch(tests, executor))
                print("synthetic", n, min(start + 8, repeats), "/", repeats, flush=True)
    summary = []
    for n in (5, 15):
        for kind in SCENARIOS:
            cases = [r for r in rows if r["scenario"] == kind and r["n"] == n]
            if len(cases) != repeats:
                raise ValueError("Missing runs")
            for name in FITS:
                summary.append(dict(scenario=kind, n=n, method=name, **score_panel(cases, name)))
    out.mkdir(parents=True, exist_ok=True)
    (out / "stress.json").write_text(
        embed(dict(seed=SEED, repeats=repeats, summary=summary, cases=rows)), encoding="utf-8"
    )
    write_table(out / "stress.csv", list(summary[0]), summary)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--jobs", default=5, type=int)
    p.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    p.add_argument("--repeats", type=int, default=40)
    args = p.parse_args()
    run(args.out, args.repeats, args.jobs)
