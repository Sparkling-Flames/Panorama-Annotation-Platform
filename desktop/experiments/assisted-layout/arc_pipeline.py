"""Offline fixed-partition comparison. All geometry is decided before any labels are loaded."""

from arcs import ArcLoss, Design, assemble
from anchors import Anchor, GuardedRoom
from solver import observations, starting_points
from pipeline import desktop, audit_fits
from bounds import check_witness, explain_failure
from dual_bounds import constrained_frame
from turns import turn_check

# Keep an explicit ladder of controls. One change per direct contrast.
DESIGNS = {
    "pair-H": Design(loss="huber", wall="none"),
    "pair-C": Design(wall="none"),
    "arc-C": Design(),
    "guard-H": Design(ray="independent", loss="huber", wall="none", guard="base"),
    "guard-pair": Design(wall="none", guard="base"),
    "guard-line": Design(wall="line", guard="base"),
    "guard-raw": Design(wall="raw", guard="base"),
    "guard-arc": Design(guard="base"),
    "guard-tight": Design(guard="tight"),
    "guard-profile": Design(ray="profile", guard="base"),
    "guard-floor": Design(ray="floor", guard="base"),
    "profile-pair": Design(ray="profile", wall="none", guard="base"),
    "local-pair": Design(wall="none", guard="base", scale="pair"),
    "adaptive-pair": Design(wall="none", guard="base", scale="endpoint"),
    "adaptive-arc": Design(guard="base", scale="endpoint"),
}
METHODS = ("M3", "M4-M", *DESIGNS)


def domain(name):
    return DESIGNS[name].guard if name in DESIGNS else "none"


def private_inputs(sample):
    # Never expose team, image, trial mode, previous comparisons or external references.
    people = {}

    def who(person):
        return people.setdefault(person, len(people))

    ledger = []
    for group in sample["ledger"]:
        sources = [dict(person=who(p["person"]), m=p["m"]) for p in group["sources"]]
        ledger.append(
            dict(
                sources=sources,
                direct=[who(p) for p in group["direct"]],
                manualDirect=[who(p) for p in group["manualDirect"]],
            )
        )
    initial = {
        k: {j: v[j] for j in ("status", "xy") if j in v}
        for k, v in sample["methods"].items()
        if k in ("M1", "M1+strict")
    }
    return dict(
        frame={k: sample["frame"][k] for k in ("xy", "heights", "normal", "theta", "limits")},
        methods=initial,
        ledger=ledger,
    )


def guards(sample):
    if not sample.get("frame") or any(
        s["m"] is None for g in sample["ledger"] for s in g["sources"]
    ):
        return {}
    try:
        return {name: Anchor(sample, tight=name == "tight") for name in ("base", "tight")}
    except ValueError as e:
        if str(e) not in ("ambiguous manual anchor", "invalid manual anchor"):
            raise
        return {}


def fit_group(sample):
    anchors = guards(sample)
    rooms = {name: GuardedRoom(sample["frame"], a) for name, a in {"none": None, **anchors}.items()}
    room = rooms["none"]
    starts = starting_points(room, sample)
    data = assemble(sample)
    output = {}
    pending = {}
    for name in METHODS:
        spec = DESIGNS.get(name)
        missing = None
        if name != "M3" and data is None:
            missing = "manual-missing"
        if spec and not missing and spec.guard not in rooms:
            missing = "manual-anchor"
        if room.conflict or missing:
            output[name] = dict(status=room.conflict or missing, candidates=[])
            continue
        if spec is None or spec.ray == "independent":
            obs = observations(sample, "M3" if name == "M3" else "M4-M")
        else:
            obs = ArcLoss(data, spec)
        active = rooms[spec.guard if spec else "none"]
        output[name] = active.fit(obs, starts)
        if output[name]["status"] == "not-found":
            pending[name] = (active, obs)
    # Simultaneous retry rule. Only a first-pass solution in the same domain
    # supplies a start. The new result must converge and pass its own audit.
    first = {
        k: output[k]["candidates"][0]["xy"]
        for k in ("M4-M", "M3", *DESIGNS)
        if output[k]["candidates"]
    }
    for name, (active, obs) in pending.items():
        witness = next((k for k in first if domain(k) == domain(name)), None)
        if not witness:
            continue
        start = active.seed(first[witness])
        retry = active.fit(obs, [("retry-" + witness, start)], maxiter=270)
        if name == "guard-H":
            retry["retryStart"] = ("retry-" + witness, start)
        retry["failures"] = output[name]["failures"] + retry["failures"]
        output[name] = retry
    output["evidence"] = dict(
        arcs=len(data.edge) if data else 0,
        unavailable=data is None,
        disjoint=data.skipped if data else 0,
        observations=sum(len(g["sources"]) for g in sample["ledger"]),
    )
    return output


def report_guard(anchors, name, out):
    if out["status"] != "ok":
        return out
    model = DESIGNS.get(name)
    if model and model.guard != "none":
        if model.guard not in anchors:
            return dict(status="manual-anchor")
        checked = anchors[model.guard].audit(out["xy"], out["heights"])
        if not checked["ok"]:
            return dict(status="anchor-limit")
    if "base" in anchors:
        out = {**out, "movement": anchors["base"].audit(out["xy"], out["heights"])}
    return out


def diagnose_panel(job):
    frame, anchors, methods = job
    frames = {"none": frame, **{k: constrained_frame(frame, a) for k, a in anchors.items()}}
    names = tuple(frames)
    evidence = {"witnesses": 0}
    proved = {}
    pending = set()
    for name, candidate in methods.items():
        if name not in (*METHODS, "M1"):
            continue
        group = domain(name)
        if candidate["status"] == "ok":
            check_witness(frames[group], candidate["xy"])
            evidence["witnesses"] += 1
            # Each tighter domain is a subset of all preceding ones.
            for key in names[: names.index(group) + 1]:
                proved.setdefault(key, name)
        elif candidate["status"] == "not-found":
            pending.add(group)
    ruled_out = None
    for group in names:
        if group not in pending:
            continue
        if group in proved:
            evidence[group] = dict(excluded=False, feasible=proved[group])
        elif ruled_out is not None:
            evidence[group] = dict(excluded=True, inherited=ruled_out)
        else:
            evidence[group] = explain_failure(frames[group])
            if evidence[group]["excluded"]:
                ruled_out = group
    return evidence


def fit_panel(project, subset, condition, executor):
    bundle = desktop("arc", project, subset, condition)
    return fit_bundle(bundle, executor)


def fit_bundle(bundle, executor, *, restarts=None):
    eligible = []
    cache = {}
    for s in bundle["samples"]:
        anchors = guards(s)
        cache[id(s)] = anchors
        for name in ("M0", "M1"):
            s["methods"][name] = report_guard(anchors, name, s["methods"][name])
        if s["reason"]:
            for k in METHODS:
                s["methods"][k] = {"status": s["reason"]}
        else:
            eligible.append(s)
    fits = list(executor.map(fit_group, (private_inputs(s) for s in eligible)))
    if restarts is not None:
        restarts.extend(fit["guard-H"].get("retryStart") for fit in fits)
    audit_fits(eligible, fits, METHODS, lambda s, m, r: report_guard(cache[id(s)], m, r))
    jobs = ((s["frame"], cache[id(s)], s["methods"]) for s in eligible)
    for sample, result, diag in zip(
        eligible, fits, executor.map(diagnose_panel, jobs), strict=True
    ):
        sample["evidence"] = result["evidence"]
        sample["diagnostic"] = diag
    for s in bundle["samples"]:
        s["turnCheck"] = turn_check(s.pop("turns"))
        s["methods"] = {k: s["methods"][k] for k in ("M0", "M1", *METHODS)}
        if "tight" in cache[id(s)]:
            s["tightened"] = int((cache[id(s)]["tight"].cap < 4).sum())
        # Remove identifiable per-point observations before dispatching the score jobs.
        for k in ("ledger", "ring", "frame", "caps"):
            s.pop(k, None)
    return bundle
