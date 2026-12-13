"""Retrospective only. Check agreement with supporting humans, never choose a candidate."""
from pathlib import Path
from collections import defaultdict
import argparse
import json
import numpy as np

from anchors import Anchor, PX
from solver import observations, unit_vectors, angles, wrap
from pipeline import desktop
from delivery import embed, write_table

EPS = 1e-9
REVIEW = (
    "M0",
    "M4-M",
    "guard-H",
    "guard-arc",
    "guard-pair",
    "adaptive-pair",
    "guard-tight",
    "tight-H",
    "guard-A",
)


def counts(values):
    v = np.asarray(values)
    return dict(
        closer=int((v > EPS).sum()),
        farther=int((v < -EPS).sum()),
        same=int((np.abs(v) <= EPS).sum()),
        gain=float(np.mean(v)),
    )


def manual_preference(s, methods):
    if not s.get("frame"):
        return {}
    obs = observations(s, "M4-M")
    if obs is None:
        return {}
    try:
        a = Anchor(s)
    except ValueError as err:
        if str(err) not in ("ambiguous manual anchor", "invalid manual anchor"):
            raise
        return {}
    frame = s["frame"]
    y = np.column_stack((np.asarray(frame["heights"]) - 1, -np.ones(len(a.xy))))

    def position(p):
        az, el = angles(p, y)
        return PX * np.hypot(wrap(az - a.az), np.max(np.abs(el - a.el), axis=1))

    def error(p):
        q, _ = unit_vectors(p[obs.index], obs.y)
        distances = np.arctan2(
            np.linalg.norm(np.cross(q, obs.unit), axis=1), (q * obs.unit).sum(axis=1)
        )
        return np.degrees(np.sqrt(np.mean(distances.reshape(-1, 2) ** 2, axis=1)))

    initial = np.asarray(frame["xy"])
    f = error(initial)
    pix0 = position(initial)
    detail = []
    voters = defaultdict(list)
    for i, g in enumerate(s["ledger"]):
        uv = np.asarray([t["m"] for t in g["sources"]])
        az = 2 * np.pi * (uv[:, 0] - 0.5)
        el = np.pi * (0.5 - uv[:, 1:])
        spread = PX * np.hypot(wrap(az - a.az[i]), np.max(np.abs(el - a.el[i]), axis=1))
        detail.append(
            dict(
                n=len(uv),
                spread=float(np.median(spread)),
                baselinePx=float(pix0[i]),
                high=bool(len(uv) >= 3 and np.median(spread) <= 1 + EPS),
                direct=len(g["manualDirect"]),
                anchor=a.xy[i].tolist(),
            )
        )
        indices = np.flatnonzero(obs.index[::2] == i)
        people = [t["person"] for t in g["sources"]]
        if len(set(people)) != len(people):
            raise ValueError("Duplicate voter")
        for person, index in zip(people, indices, strict=True):
            voters[person].append(index)
    output = {}
    for key, m in methods.items():
        if m["status"] != "ok":
            continue
        if m["heights"] != frame["heights"]:
            raise ValueError("Changed candidate heights")
        p = np.asarray(m["xy"])
        gain = f - error(p)
        pix = position(p)
        per = [
            dict(
                **point,
                **counts(gain[obs.index[::2] == i]),
                finalPx=float(pix[i]),
                highWorse=bool(point["high"] and pix[i] > max(1.0, pix0[i]) + 1e-6)
            )
            for i, point in enumerate(detail)
        ]
        output[key] = dict(
            votes=len(f),
            people=len(voters),
            **counts([gain[x].mean() for x in voters.values()]),
            perCorner=per,
            high=sum(t["high"] for t in per),
            highWorse=sum(t["highWorse"] for t in per)
        )
    return output


def safe_replay(raw, record):
    fields = (
        "image",
        "n",
        "applied",
        "selectedCount",
        "changedGroups",
        "retained",
        "reason",
        "support",
        "direct",
    )
    if any(raw.get(k) != record.get(k) for k in fields) or any(
        raw["methods"]["M0"].get(k) != record["methods"]["M0"].get(k)
        for k in ("status", "xy", "heights")
    ):
        raise ValueError("Drift in consensus")
    # Only geometry goes into the evidence audit. Attach outcomes later.
    options = {
        k: {field: t[field] for field in ("status", "xy", "heights") if field in t}
        for k, t in record["methods"].items()
        if k in REVIEW
    }
    return (
        manual_preference(raw, options)
        if any(t["status"] == "ok" for t in options.values())
        else {}
    )


def preference_summary(data):
    more = [r for r in data if 2 * r["closer"] > r["people"]]
    less = [r for r in data if 2 * r["farther"] > r["people"]]
    return dict(
        n=len(data),
        majority=len(more),
        minority=len(less),
        bothWorseDespite=sum(r["deltaIou"] < -EPS and r["deltaSb"] > EPS for r in more),
        bothBetterAgainst=sum(r["deltaIou"] > EPS and r["deltaSb"] < -EPS for r in less),
        high=sum(r["high"] for r in data),
        highWorse=sum(r["highWorse"] for r in data),
    )


def run(project, out):
    team = []
    corner = []
    diagnostics = {}
    for subset in ("development", "reserved"):
        extra = json.loads((out / ("controls_" + subset + ".json")).read_text(encoding="utf-8"))
        diagnostics[subset] = {}
        for panel in ("straighten", "range", "subset-a", "subset-b"):
            bundle = desktop("arc", project, subset, panel)
            data = json.loads((out / subset / (panel + ".json")).read_text(encoding="utf-8"))
            if data["version"] != bundle["version"] or data["buildings"] != bundle["buildings"]:
                raise ValueError("Version drift")
            saved = {}
            for raw, s in zip(bundle["samples"], data["samples"], strict=True):
                s["methods"].update(extra[panel][s["image"]])
                methods = safe_replay(raw, s)
                if not methods:
                    continue
                saved[s["image"]] = methods
                for name, pref in methods.items():
                    index = dict(subset=subset, condition=panel, image=s["image"], method=name)
                    f = s["methods"]["M0"].get("scores")
                    q = s["methods"][name].get("scores")
                    team.append(
                        dict(
                            **index,
                            **{k: v for k, v in pref.items() if k != "perCorner"},
                            deltaIou=q["iou"] - f["iou"] if f and q else None,
                            deltaSb=q["sb"] - f["sb"] if f and q else None
                        )
                    )
                    for i, t in enumerate(pref["perCorner"]):
                        corner.append(
                            dict(
                                **index,
                                corner=i + 1,
                                **{k: v for k, v in t.items() if k != "anchor"}
                            )
                        )
            diagnostics[subset][panel] = saved
            print(subset, panel, len(saved), "teams with an audited candidate", flush=True)
    write_table(out / "support.csv", list(team[0]), team)
    write_table(out / "corners.csv", list(corner[0]), corner)
    (out / "support.json").write_text(embed(diagnostics), encoding="utf-8")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", required=True, type=Path)
    ap.add_argument("--out", type=Path, default=Path(__file__).with_name("dist") / "walls")
    args = ap.parse_args()
    run(args.project, args.out)
