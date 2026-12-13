"""Produce offline, local-only research artifacts from the de-identified summary."""
import csv
import json
from pathlib import Path

from evaluation import SAVED


def embed(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )


def safe_cell(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def write_table(path, fields, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for row in rows:
            writer.writerow({k: safe_cell(v) for k, v in row.items()})


CASE_INFO = (
    "cohort",
    "image",
    "task",
    "n",
    "applied",
    "shown",
    "accepted",
    "retained",
    "originalStatus",
    "originalCount",
    "selectedCount",
    "changedGroups",
    "reason",
    "missingManual",
    "referenceStatus",
)
CASE_COLUMNS = (
    *CASE_INFO,
    "release",
    "reference_version",
    "reference_id",
    "support",
    "direct",
    "caps_tightened",
    "method",
    "status",
    "start",
    "iterations",
    "loss",
    "failed_starts",
    "audit_rejections",
    "max_px1024",
    "max_ground",
    "budget_conflict",
    "checked_span",
    "without_span_cells",
    "remaining_axis_cells",
    "limit_fraction",
    "lengthRatio",
    "shortCount",
    "shortRatio",
    "bendRatio",
    "spanRatio",
    "heightMax",
    *SAVED,
    *("fallback_" + k for k in SAVED),
    *("before_" + k for k in SAVED),
)


def case_rows(data):
    for panel in data["cohorts"].values():
        for s in panel["cases"]:
            info = {key: s.get(key) for key in CASE_INFO}
            info["release"] = data["version"]
            info["reference_version"] = s.get("reference", {}).get("version")
            info["reference_id"] = s.get("reference", {}).get("id")
            info["support"] = "|".join(map(str, s["support"]))
            info["direct"] = "|".join(map(str, s["direct"]))
            info["caps_tightened"] = sum(
                a < b for a, b in zip(s.get("caps", []), s.get("limits", []))
            )
            before = s.get("before", {}).get("scores", {})
            for method, out in s["methods"].items():
                fallback = out if out["status"] == "ok" else s["methods"]["M0"]
                check = (
                    s.get("diagnostic", {}).get("anchor" if method == "M4-A" else "small", {})
                    if out["status"] == "not-found"
                    else {}
                )
                yield {
                    **info,
                    "method": method,
                    "status": out["status"],
                    "start": out.get("start"),
                    "budget_conflict": check.get("excluded"),
                    "checked_span": check.get("width"),
                    "without_span_cells": "|".join(map(str, check.get("withoutWidth", []))),
                    "remaining_axis_cells": "|".join(map(str, check.get("remaining", []))),
                    "loss": out.get("loss"),
                    "iterations": out.get("iterations"),
                    "failed_starts": "|".join(map(str, out.get("failedStarts", []))),
                    "audit_rejections": "|".join(out.get("rejected", [])),
                    "max_px1024": out.get("shift"),
                    "max_ground": out.get("ground"),
                    "limit_fraction": out.get("fraction"),
                    **out.get("guards", {}),
                    **out.get("scores", {}),
                    **{"fallback_" + k: v for k, v in fallback.get("scores", {}).items()},
                    **{"before_" + k: v for k, v in before.items()},
                }


CONTRAST_COLUMNS = (
    "cohort",
    "method",
    "control",
    "policy",
    "n",
    "buildings",
    "bothBetter",
    "bothWorse",
    "metric",
    "mean",
    "median",
    "wins",
    "tie",
    "losses",
    "buildingsBetter",
    "lo95",
    "hi95",
    "loo_min",
    "loo_max",
)


def contrast_rows(data):
    for cohort, panel in data["cohorts"].items():
        for key, stats in panel["comparisons"].items():
            method, control, policy = key.split("/")
            for metric in SAVED:
                info = stats.get(metric, {})
                row = dict(
                    cohort=cohort,
                    method=method,
                    control=control,
                    policy=policy,
                    metric=metric,
                    **{k: stats.get(k) for k in ("n", "buildings", "bothBetter", "bothWorse")},
                    **{
                        k: info.get(k)
                        for k in ("mean", "median", "wins", "tie", "losses", "buildingsBetter")
                    }
                )
                row["lo95"], row["hi95"] = info.get("interval") or (None, None)
                row["loo_min"], row["loo_max"] = info.get("loo") or (None, None)
                yield row


def save(report, directory):
    template = Path(__file__).with_name("report.html").read_text(encoding="utf-8")
    if template.count("<!--RESULTS-->") != 1:
        raise ValueError("Report template must have one data slot")
    payload = embed(report)
    directory.mkdir(parents=True, exist_ok=True)
    write_table(directory / "cases.csv", CASE_COLUMNS, case_rows(report))
    write_table(directory / "contrasts.csv", CONTRAST_COLUMNS, contrast_rows(report))
    (directory / "results.json").write_text(payload, encoding="utf-8")
    (directory / "report.html").write_text(
        template.replace("<!--RESULTS-->", payload), encoding="utf-8"
    )
