"""Read-only bridge to the desktop consensus, optional simulation and candidate audit."""
import json
from pathlib import Path
import subprocess

from solver import METHODS, solve
from bounds import diagnose

SCRIPT = Path(__file__).with_name("samples.ts")


def desktop(*args, payload=None):
    response = subprocess.run(
        ["node", "--disable-warning=ExperimentalWarning", str(SCRIPT), *map(str, args)],
        input=None if payload is None else json.dumps(payload, allow_nan=False).encode(),
        stdout=subprocess.PIPE,
        check=True,
    )
    return json.loads(response.stdout)


def generate(project, replay, buildings, executor, vote_study=False):
    flags = ["--votes"] if vote_study else []
    inputs = [project, replay, *buildings] if replay else [project]
    bundle = desktop(*flags, *inputs)
    if vote_study:
        alternatives = []
        for sample in bundle["samples"]:
            variant = sample["votes"].pop("variant")
            if sample["members"] != variant["members"]:
                raise ValueError("Vote analysis changed team or first revision")
            alternatives.append(
                {**{k: sample[k] for k in ("image", "cohort", "task") if k in sample}, **variant}
            )
        bundle["samples"].extend(alternatives)
    return fit_samples(bundle, executor)


def fit_samples(bundle, executor):
    eligible = []
    for sample in bundle["samples"]:
        if sample["reason"]:
            for key in METHODS:
                sample["methods"][key] = dict(status=sample["reason"])
        else:
            eligible.append(sample)
    # A worker gets only the geometry, observations and initializer candidates.
    jobs = ({key: s[key] for key in ("frame", "methods", "ledger", "caps")} for s in eligible)
    fits = list(executor.map(solve, jobs))
    audit_fits(eligible, fits, METHODS)
    jobs = ((s["frame"], s["caps"], s["methods"]) for s in eligible)
    for sample, diagnostic in zip(eligible, executor.map(diagnose, jobs), strict=True):
        sample["diagnostic"] = diagnostic
    return bundle


def audit_fits(eligible, fits, methods, review=None):
    requests = []
    for s, fit in zip(eligible, fits, strict=True):
        proposals = [
            dict(xy=c["xy"], **({"caps": s["caps"]} if m == "M4-A" else {}))
            for m in methods
            for c in fit[m]["candidates"]
        ]
        requests.append(dict(ring=s["ring"], proposals=proposals))
    audits = desktop("audit", payload=requests) if requests else []
    for sample, fit, checks in zip(eligible, fits, audits, strict=True):
        results = iter(checks)
        for method in methods:
            output = fit[method]
            candidates = output["candidates"]
            # Only choose among converged and independently accepted solutions.
            # A failed audit is not a license to substitute an initializer.
            tested = [(c, next(results)) for c in candidates]
            if review is not None:
                tested = [(c, review(sample, method, r)) for c, r in tested]
            valid = [(c, r) for c, r in tested if r["status"] == "ok"]
            if valid:
                best, accepted = valid[0]
                answer = {**best, **accepted}
            else:
                answer = {"status": tested[0][1]["status"] if tested else output["status"]}
            answer["rejected"] = [r["status"] for _, r in tested if r["status"] != "ok"]
            answer["failedStarts"] = output.get("failures", [])
            sample["methods"][method] = answer
        if next(results, None) is not None:
            raise ValueError("Unexpected audit count")
