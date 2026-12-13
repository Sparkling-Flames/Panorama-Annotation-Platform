"""A one-pixel compatibility screen for near-right angles. No voting or refitting."""
from pathlib import Path
import argparse
import json
import numpy as np

from pipeline import desktop
from delivery import write_table, embed
from turns import turn_check
from stress import SCENARIOS, make_case, bridge, SEED

RADII = (0.5, 1.0, 2.0)
REPEATS = 80
START = 1000


def bounds(uv, pixels, spans=None):
    """Bound changes to (A-B).(C-B) from six independent endpoint disks, width 1024.
    uv contains paired azimuth, top and lower latitude coordinates. spans is the
    original within-pair azimuth separation in turns (zero for aligned synthetic pairs).
    """
    delta = pixels * np.pi / 512
    theta = (uv[:, :, 0] - 0.5) * 2 * np.pi
    beta = (uv[:, :, 2] - 0.5) * np.pi
    if delta < 0 or (beta <= 0).any():
        raise ValueError("Invalid floor observations")
    r = 1 / np.tan(beta)
    q = np.stack((np.sin(theta), -np.cos(theta)), axis=2)
    t = np.stack((np.cos(theta), np.sin(theta)), axis=2)
    p = q * r[:, :, None]
    a = p[:, 0] - p[:, 1]
    c = p[:, 2] - p[:, 1]
    d = (a * c).sum(axis=1)
    gradient = np.stack((c, -a - c, a), axis=1)
    radial = -(gradient * q).sum(axis=2) * (1 + r * r)
    angular = (gradient * t).sum(axis=2) * r
    # The paired longitude changes by (du_top+du_bottom)/2, the floor
    # latitude only by dv_bottom. Take the support functions of both disks.
    linear = (np.abs(angular) * 0.5 + np.hypot(radial, 0.5 * angular)) * delta
    # Max over |x|<=1 of ((1+x)/2)^2 + 1-x^2 is 4/3 at x=1/3.
    paired = 2 * delta / np.sqrt(3)
    # Worst r in the sector. Sectors crossing the horizon are uninformative.
    large = 1 / np.tan(np.maximum(1e-12, beta - delta))
    lipschitz = 1 + large**2
    radius = lipschitz * paired
    # Hessian norm bound uses 2|dtheta dbeta| <= paired^2.
    remainder = 0.5 * paired**2 * (large + lipschitz + 2 * large * lipschitz)
    bound = (linear + remainder * np.linalg.norm(gradient, axis=2)).sum(axis=1)
    bound += (radius[:, 0] + radius[:, 1]) * (radius[:, 1] + radius[:, 2])
    ambiguous = np.min(beta, axis=1) <= delta
    if spans is not None:
        # A crossing of the half-turn branch can move the paired midpoint by pi.
        ambiguous |= np.max(spans, axis=1) + 2 * pixels / 1024 >= 0.5 - 1e-12
    return d, np.where(ambiguous, np.inf, bound)


def screen(sample):
    ledger = sample["ledger"]
    threshold = max(3, (sample["n"] + 1) // 2)
    maps = [{s["person"]: s["m"] for s in g["sources"]} for g in ledger]
    span_maps = [{s["person"]: s.get("manualSpan", 0.0) for s in g["sources"]} for g in ledger]
    spans = []
    triples = []
    counts = []
    for i, g in enumerate(ledger):
        ids = g["manualTurn"]
        if len(ids) != len(set(ids)):
            raise ValueError("Duplicate turn support")
        if not set(ids).issubset(set(g["manualDirect"]) & set(ledger[i - 1]["manualDirect"])):
            raise ValueError("Unsupported turn")
        counts.append(len(ids))
        for member in ids:
            triple = [maps[k].get(member) for k in (i - 1, i, (i + 1) % len(maps))]
            if any(p is None for p in triple):
                raise ValueError("No common manual evidence")
            triples.append(triple)
            spans.append([span_maps[k][member] for k in (i - 1, i, (i + 1) % len(maps))])
    data = np.array(triples, dtype=float).reshape(-1, 3, 3)
    flags = []
    for px in RADII:
        d, change = bounds(data, px, np.asarray(spans).reshape(-1, 3))
        pad = 1e-10 * (1 + abs(d))
        flags.append(np.where(abs(d) > change + pad, -np.sign(d), 0))
    votes = np.stack(flags, axis=1)
    start = 0
    corners = []
    for i, n in enumerate(counts):
        v = votes[start : start + n]
        start += n
        if n >= threshold:
            flag = (np.abs(v.sum(axis=0)) == n).tolist()
        else:
            flag = [False] * len(RADII)
        corners.append(
            dict(
                n=n,
                checked=n >= threshold,
                low=flag[0],
                flag=flag[1],
                high=flag[2],
                acute=int((v[:, 1] < 0).sum()),
                obtuse=int((v[:, 1] > 0).sum()),
            )
        )
    return dict(
        corners=corners,
        checked=sum(t["checked"] for t in corners),
        **{k: any(t[k] for t in corners) for k in ("low", "flag", "high")}
    )


def observed(s):
    t = turn_check(s["turns"])
    result = screen(s)
    if [v["n"] for v in result["corners"]] != list(map(len, s["turns"])):
        raise ValueError("Support counts differ")
    return dict(**result, sign=t["alert"], either=result["flag"] or t["alert"])


def simulated():
    table = []
    for n in (5, 15):
        by = {}
        for start in range(START, START + REPEATS, 10):
            cases = [
                make_case(k, n, i)
                for i in range(start, start + 10)
                for k in SCENARIOS
                if k != "bias5"
            ]
            samples = bridge([q["votes"] for q in cases])["samples"]
            for q, s in zip(cases, samples, strict=True):
                item = observed(s)
                by.setdefault(q["scenario"], []).append(item)
        # The physical slant and the shared-bias twin have precisely the same input.
        by["bias5"] = by["slant5"]
        for k, items in by.items():
            for group, sub in (("all", items), ("fine", items[::2]), ("coarse", items[1::2])):
                table.append(
                    dict(
                        n=n,
                        scenario=k,
                        noise=group,
                        runs=len(sub),
                        possible=sum(t["checked"] > 0 for t in sub),
                        **{
                            key: sum(t[key] for t in sub)
                            for key in ("sign", "low", "flag", "high", "either")
                        }
                    )
                )
        print(n, "synthetic turn bounds complete", flush=True)
    return table


def run(project, out):
    data = {}
    for subset in ("development", "reserved"):
        samples = desktop("arc", project, subset, "straighten")["samples"]
        fixed = json.loads((out / subset / "straighten.json").read_text(encoding="utf8"))
        values = {}
        for s, r in zip(samples, fixed["samples"], strict=True):
            record = observed(s)
            if (
                s["image"] != r["image"]
                or s["methods"]["M0"].get("xy") != r["methods"]["M0"].get("xy")
                or record["sign"] != r["turnCheck"]["alert"]
            ):
                raise ValueError("Frozen sample mismatch")
            values[s["image"]] = record
        data[subset] = values
    table = simulated()
    write_table(out / "turn_stress.csv", list(table[0]), table)
    (out / "turns.json").write_text(
        embed(dict(history=data, simulation=table, seed=SEED, start=START, repeats=REPEATS)),
        encoding="utf-8",
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--project", type=Path, required=True)
    p.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    args = p.parse_args()
    run(args.project, args.out)
