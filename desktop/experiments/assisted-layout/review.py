"""Independent provenance, orthogonality, motion and individual disagreement audit."""
import numpy as np

from assembly import abstract, anchored, frame_for, ballot_fit, check_input
from solver import angles, dots, wrap
from anchors import lengths
from dual_bounds import constrained_frame
from bounds import explain_failure, check_witness
from pipeline import desktop
from ballots import (
    NUM,
    TIE,
    Panel,
    choice,
    challenge,
    compare_sources,
    interval,
    participation,
    protected_choice,
    within_budget,
)
from dominance import tail_audit, tail_limits, cone_gap


def certificate(frame, xy, heights):
    """Reconstruct every intersection from one common axis and signed offsets."""
    p = np.asarray(xy, float)
    h = np.asarray(heights)
    normal = np.asarray(frame["normal"])
    n = len(normal)
    if (
        n < 4
        or p.shape != (n, 2)
        or not np.isfinite(p).all()
        or h.shape != (n,)
        or not np.array_equal(h, frame["heights"])
        or not np.all(np.isfinite(h))
        or np.any(normal == np.roll(normal, 1))
        or not np.isin(normal, [0, 1]).all()
    ):
        raise ValueError("Identity, family or height changed")
    e = np.roll(p, -1, axis=0) - p
    length = lengths(p)
    if length.min() < 1.0e-9:
        raise ValueError("Collapsed edge")
    u = e / length[:, None]
    right = np.max(np.abs(dots(u, np.roll(u, 1, axis=0))))
    theta = np.arctan2(e[0, 1], e[0, 0]) - (1 - normal[0]) * np.pi / 2
    theta = float(frame["theta"] + wrap(theta - frame["theta"], np.pi))
    if abs(theta - frame["theta"]) > np.pi / 6 + 1e-7:
        raise ValueError("Different wall family")
    if "xy" in frame:
        previous = np.asarray(frame["xy"])
        old = np.roll(previous, -1, axis=0) - previous
        if np.any(dots(old, u) < np.cos(np.pi / 12 + 1.0e-7) * np.linalg.norm(old, axis=1)):
            raise ValueError("Wall turn exceeded the search envelope")
    z = theta + normal * np.pi / 2
    axis = np.column_stack([np.cos(z), np.sin(z)])
    d = dots(axis, p)
    part = d[:, None] * axis
    incidence = max(
        np.linalg.norm(p - part - np.roll(part, 1, axis=0), axis=1).max(),
        np.max(np.abs(dots(axis, e))),
    )
    parallel = np.abs(dots(axis, u)).max()
    if max(right, parallel) > 1.0e-8 or incidence > 1.0e-8:
        raise ValueError("Not one globally orthogonal ring")
    a, v = angles(p, np.column_stack((h - 1, -np.ones(len(p)))))
    uv = np.column_stack(((0.5 + a / (2 * np.pi)) % 1, 0.5 - v / np.pi))
    return dict(
        right=float(right),
        parallel=float(parallel),
        incidence=float(incidence),
        theta=theta,
        offsets=d.tolist(),
        axis=normal.tolist(),
        uv=uv.tolist(),
        heightMax=0.0,
    )


def pair(q):
    u = q["top"]["u"]
    v = q["bottom"]["u"]
    return np.array([(u + ((v - u + 0.5) % 1 - 0.5) / 2) % 1, q["top"]["v"], q["bottom"]["v"]])


def verify_trace(s):
    b = s["ballot"]
    groups = b["groups"]
    people = b["seats"]
    if len(people) != s["n"] or len({a["person"] for a in people}) != s["n"]:
        raise ValueError("Broken seat roster")
    mapped = {}
    counts = [0] * len(groups)
    for j, (p, r) in enumerate(zip(people, s["members"], strict=True), 1):
        if p["seat"] != j or any(p[k] != r[k] for k in ("person", "record", "revision")):
            raise ValueError("First revision mismatch")
        ids = set()
        for k, m in enumerate(p["marks"], 1):
            q = m["final"]["id"]
            if m["index"] != k or q in ids:
                raise ValueError("Repeated source corner")
            ids.add(q)
            if m["group"] is None:
                if s["n"] >= 3:
                    raise ValueError("Missing vote")
                continue
            g = groups[m["group"] - 1]
            if m["selected"] != g["selected"] or m["order"] != g["order"]:
                raise ValueError("Vote mismatch")
            counts[m["group"] - 1] += 1
            if not m["order"]:
                continue
            key = (m["order"], p["person"])
            if key in mapped:
                raise ValueError("Two ballots in one seat")
            mapped[key] = m
    if any(
        c != g["support"] or (2 * c >= s["n"]) != g["selected"]
        for c, g in zip(counts, groups, strict=True)
    ):
        raise ValueError("Count mismatch")
    ordered = sorted([g for g in groups if g["order"]], key=lambda g: g["order"])
    for i, (g, t) in enumerate(zip(s["ledger"], ordered, strict=True), 1):
        if (
            t["id"] != g["id"]
            or len(g["sources"]) != t["support"]
            or t["support"] != s["support"][i - 1]
        ):
            raise ValueError("Ring order mismatch")
        if s.get("ring") and s["ring"]["pairs"][i - 1]["id"] != g["id"]:
            raise ValueError("Changed group")
        for r in g["sources"]:
            m = mapped.pop((i, r["person"]), None)
            if m is None or m["final"]["id"] != r["pair"] or m["retained"] != r["retained"]:
                raise ValueError("Mismatched original pair")
            for k, field in (("m", "manual"), ("f", "final")):
                q = m[field]
                if (q is None) != (r[k] is None):
                    raise ValueError("Missing paired evidence")
                if q is not None:
                    d = pair(q) - r[k]
                    d[0] = (d[0] + 0.5) % 1 - 0.5
                    if not np.max(abs(d)) < 1.0e-12:
                        raise ValueError("Wrong location source")
        left = {p["person"] for p in people if p["walls"][i - 1] == "direct"}
        if (
            len(left) != s["direct"][i - 1]
            or set(g["direct"]) != left
            or not set(g["manualDirect"]) <= left
            or len(set(g["manualDirect"])) != len(g["manualDirect"])
        ):
            raise ValueError("Unverified wall")
    if mapped:
        raise ValueError("Unmatched trace entry")


def seats_for(s):
    out = []
    for p, r in zip(s["ballot"]["seats"], s["members"], strict=True):
        marks = []
        for m in p["marks"]:
            flag = m["manual"] is not None
            change = None
            if flag:
                change = 0.0
                for key in ("top", "bottom"):
                    a, b = m["manual"][key], m["final"][key]
                    change = max(
                        change,
                        float(
                            np.hypot(
                                1024 * ((a["u"] - b["u"] + 0.5) % 1 - 0.5), 512 * (a["v"] - b["v"])
                            )
                        ),
                    )
            marks.append(
                dict(
                    index=m["index"],
                    group=m["group"],
                    corner=m["order"],
                    selected=m["selected"],
                    retained=m["retained"],
                    move=change,
                    traceable=flag,
                )
            )
        out.append(
            dict(
                seat=p["seat"],
                marks=marks,
                matched=sum(m["selected"] is True for m in marks),
                action=r["action"],
                walls=p["walls"],
                direct=p["walls"].count("direct"),
            )
        )
    return out


def prepare(s):
    verify_trace(s)
    people = seats_for(s)
    walls = []
    for i, g in enumerate(s["ledger"]):
        diagram = [u["walls"][i] for u in people]
        walls.append(
            dict(
                direct=diagram.count("direct"),
                intervening=diagram.count("intervening"),
                both=sum(t in ("direct", "intervening", "virtual") for t in diagram),
                virtual=diagram.count("virtual"),
                verified=[
                    j + 1 for j, r in enumerate(s["members"]) if r["person"] in g["manualDirect"]
                ],
            )
        )
    reason = s["reason"]
    if reason in (None, "aligned"):
        reason = check_input(s) or reason
        if any(w["intervening"] >= w["direct"] for w in walls):
            reason = "wall-dispute"
    public = {
        k: s.get(k)
        for k in (
            "image",
            "n",
            "cohort",
            "applied",
            "retained",
            "originalStatus",
            "originalCount",
            "selectedCount",
            "changedGroups",
            "support",
            "direct",
            "handClosed",
            "handSelected",
        )
    }
    public.update(
        reason=reason,
        people=people,
        walls=walls,
        groups=s["ballot"]["groups"],
        original={k: s["frame"][k] for k in ("xy", "heights", "limits", "wideLimits")}
        if s["frame"]
        else None,
    )
    return dict(reason=reason, public=public, input=abstract(s) if not reason else None)


def run_case(q, probe=True):
    """Three step envelopes. The two peer-* sensitivities can never enter the primary set."""
    tested = []

    def run(domain, challenge=False):
        trial = ballot_fit(q, domain, probe=challenge)
        tested.append(trial)
        return trial

    small = run("small")
    primary = run("four", probe)
    if not primary["pool"] and not small["pool"]:
        primary = run("native", probe)
    alternative = None
    if not primary["pool"] and not small["pool"]:
        alternative = run("peer-four", probe)
        if not alternative["pool"]:
            alternative = run("peer-native", probe)
    proposals = []
    for trial in tested:
        f = frame_for(q, trial["domain"])
        for c in trial["pool"]:
            c["request"] = len(proposals)
            proposals.append(dict(xy=c["xy"], caps=f["limits"], wide=trial["domain"] != "small"))
    return dict(
        main=primary, alternative=alternative, small=small, tested=tested, proposals=proposals
    )


def votes_for(panel, rows):
    return np.asarray([r[panel]["person"] for r in rows], float)


def evaluate_pair(m, f, xy, base):
    a = m.audit(xy)
    b = f.audit(xy)
    bounds = interval(
        m,
        np.subtract(a["pairs"], base["audit"]["pairs"]),
        np.subtract(b["pairs"], base["submitted"]["pairs"]),
    )
    return dict(
        audit=a,
        submitted=b,
        interval={k: v.tolist() for k, v in bounds.items()},
        cost=max(a["excess"], float(bounds["upper"].max())),
    )


def inspect_pool(q, trial, checks, smaller=None):
    domain = trial["domain"]
    a = anchored(q, probe=domain.startswith("peer-"))
    m = Panel(q, q["n"])
    f = Panel(q, q["n"], submitted=True)
    xy0 = q["frame"]["xy"]
    origin = dict(audit=m.audit(xy0), submitted=f.audit(xy0))
    reject = []
    rows = []
    aliases = {}
    indices = {}
    for c in trial["pool"] + ([] if not smaller else smaller["pool"]):
        v = checks[c["request"]]
        if v["status"] != "ok":
            reject.append(v["status"])
            continue
        proof = certificate(q["frame"], v["xy"], v["heights"])
        motion = a.audit(v["xy"], v["heights"])
        if not motion["ok"]:
            reject.append("anchor-limit")
            continue
        # Keep unique positions, collapsing numerical copies only. The map
        # retains the proposal name of every comparator, even on a tie.
        key = tuple(np.round(v["xy"], 10).ravel())
        name = c["name"] if c in trial["pool"] else "small-" + c["name"]
        if key not in indices:
            indices[key] = len(rows)
            rows.append(
                dict(
                    name=name,
                    geometry=v,
                    proof=proof,
                    motion=motion,
                    **evaluate_pair(m, f, v["xy"], origin)
                )
            )
        aliases[name] = indices[key]
    info = dict(
        domain=domain,
        attempted=len(trial["pool"]),
        miss=trial["miss"],
        rejections=reject,
        poolSize=len(rows),
    )
    if not rows:
        return {**info, "selected": None}
    d = votes_for("audit", rows)
    submitted = votes_for("submitted", rows)
    gap = [c["audit"]["excess"] for c in rows]
    cost = [c["cost"] for c in rows]
    peer = choice(d, gap)
    minimum = choice(d, cost)
    half = within_budget(d, gap, cost, 0.5)
    localFirst = protected_choice(d, gap, cost, 1.0)
    choiceInfo = within_budget(d, gap, cost, 1.0)
    idx = choiceInfo["selected"]
    free = choiceInfo["free"]
    allowed = choiceInfo["allowed"]
    win = rows[idx]
    v = win["geometry"]
    check_witness(constrained_frame(frame_for(q, domain), a), v["xy"])
    limits = tail_limits(m)

    def witness(k):
        w = challenge(d, k, q["n"])
        if w is not None:
            w["against"] = rows[w["index"]]["name"]
            w["other"] = rows[w["index"]]["geometry"]["xy"]
        return w

    def expand(r):
        p = r["geometry"]["xy"]
        return dict(**r, tail=tail_audit(m, p, limits), outside=cone_gap(m, p).tolist())

    comparisons = {}
    for key, i in [
        ("free", free),
        ("peer", peer["selected"]),
        ("minimax", minimum["selected"]),
        ("localFirst", localFirst["selected"]),
        ("half", half["selected"]),
        *aliases.items(),
    ]:
        if key not in (
            "peer",
            "post",
            "M1",
            "M1+",
            "median",
            "free",
            "submitted",
            "huber",
            "per-mark",
            "minimax",
            "half",
            "localFirst",
        ):
            continue
        u = rows[i]
        x = d[idx] - d[i]
        y = submitted[idx] - submitted[i]
        changes = interval(
            m,
            np.subtract(win["audit"]["pairs"], u["audit"]["pairs"]),
            np.subtract(win["submitted"]["pairs"], u["submitted"]["pairs"]),
        )
        comparisons[key] = dict(
            candidate=expand(u),
            challenge=witness(i),
            near=int((x < -TIE).sum()),
            far=int((x > TIE).sum()),
            delta=float(x.mean()),
            perCorner={k: changes[k].tolist() for k in ("upper", "lower")},
            submittedDelta=float(y.mean()),
            change=x.tolist(),
            changeF=y.tolist(),
            sources=compare_sources(x, y),
        )
    restricted = challenge(d[allowed], allowed.index(idx), q["n"])
    if restricted is not None:
        restricted["against"] = rows[allowed[restricted["index"]]]["name"]
    gainAll = participation(d, np.arange(len(rows)), free)
    old = choiceInfo["before"]
    frontier = np.flatnonzero(((d < d[idx]).any(axis=1)) & ((d <= d[idx]).all(axis=1)))
    if any(k in allowed for k in frontier):
        raise ValueError("Unanimous loss within the same conditions")
    info["outsideBetter"] = [rows[k]["name"] for k in frontier]
    if old != minimum["selected"]:
        improved = np.flatnonzero((d <= d[old]).all(axis=1) & (d < d[old]).any(axis=1))
        info["unfiltered"] = dict(
            name=rows[old]["name"],
            excess=rows[old]["audit"]["excess"],
            dominatedBy=[rows[k]["name"] for k in improved],
            bestMin=float(np.max(np.min(d[old] - d, axis=1))),
        )
    info["frontSize"] = len(choiceInfo["front"])
    info["needsReview"] = choiceInfo["review"]
    info["safeCount"] = len(choiceInfo["eligible"])
    return dict(
        **info,
        selected=expand(win),
        comparisons=comparisons,
        challenge=witness(idx),
        narrowChallenge=restricted,
        peerPool=len(allowed),
        tolerance=choiceInfo["tolerance"],
        participation=choiceInfo["participation"],
        freeParticipation=gainAll,
        originalAudit=origin,
        dominatedBy=[rows[k]["name"] for k in frontier if k in allowed],
        peers=m.target.tolist(),
        supportRadii=m.peer.tolist(),
        who=(m.people + 1).tolist(),
        tight=int((a.cap < 4).sum()),
        meanPeer=m.meanBudget[m.active].tolist(),
        # Whole-room scores for reproducible fixed-pool checks without observation coordinates.
        ballots=[
            dict(
                name=c["name"],
                person=d[j].tolist(),
                excess=c["audit"]["excess"],
                cost=c["cost"],
                xy=c["geometry"]["xy"],
                peerAdmitted=j in peer["allowed"],
                efficient=j in choiceInfo["front"],
                admitted=j in allowed,
                chosen=j == idx,
            )
            for j, c in enumerate(rows)
        ]
    )


def short_summary(v):
    if not v["selected"]:
        return v
    r = v["selected"]
    return {k: v[k] for k in ("domain", "poolSize", "rejections", "tolerance")} | dict(
        selected=dict(
            average=r["audit"]["average"],
            excess=r["audit"]["excess"],
            shift=r["geometry"]["shift"],
            name=r["name"],
            cost=r["cost"],
        )
    )


def decorate(q, people, selected, details):
    a = Panel(q, q["n"])
    src = selected["audit"]
    values = {
        (int(i + 1), int(j + 1)): k for k, (i, j) in enumerate(zip(a.corner, a.people, strict=True))
    }
    for j, p in enumerate(people):
        p["error"] = src["person"][j]
        p["budget"] = a.target[j]
        p["gap"] = src["gap"][j]
        p["tail"] = selected["tail"]["gap"][j]
        p["worstChange"] = selected["interval"]["upper"][j]
        p["bestChange"] = selected["interval"]["lower"][j]
        p["baseError"] = details["originalAudit"]["audit"]["person"][j]
        p["changeManual"] = selected["interval"]["manual"][j]
        p["changeFinal"] = selected["interval"]["final"][j]
        p["participation"] = (
            details["participation"][j] if details.get("participation") is not None else None
        )
        for m in p["marks"]:
            if not m["corner"]:
                continue
            k = values[m["corner"], p["seat"]]
            m["radius"] = float(a.peer[k])
            m["error"] = src["pairs"][k]
            m["toolError"] = selected["submitted"]["pairs"][k]
            m["baseError"] = details["originalAudit"]["audit"]["pairs"][k]
            m["baseToolError"] = details["originalAudit"]["submitted"]["pairs"][k]
            m["inBudget"] = bool(m["error"] <= m["radius"] + NUM)


def failed_reason(q):
    """Only for absent proposals in the primary native envelope."""
    frame = frame_for(q, "native")
    ordinary = explain_failure(frame)
    dual = explain_failure(constrained_frame(frame, anchored(q)))
    return dict(
        ordinary=ordinary,
        dual=dual,
        code=(
            "excluded"
            if ordinary["excluded"]
            else "joint-excluded"
            if dual["excluded"]
            else "unresolved"
        ),
    )


def finalize(s, info, fit, checks):
    from copy import deepcopy

    row = dict(
        **deepcopy(info["public"]),
        selected=None,
        status="review",
        alternative=None,
        needsReview=True
    )
    reason = info["reason"]
    if reason:
        if not row["original"]:
            row["status"] = "short" if s["n"] < 3 else "open"
        if reason == "aligned":
            q = abstract(s)
            xy = q["frame"]["xy"]
            out = desktop("audit", payload=[dict(ring=s["ring"], proposals=[dict(xy=xy)])])[0][0]
            if out["status"] != "ok":
                row["reason"] = "aligned-check"
                return row
            a = Panel(q, q["n"])
            f = Panel(q, q["n"], submitted=True)
            row["originalAudit"] = dict(audit=a.audit(xy), submitted=f.audit(xy))
            item = dict(
                name="aligned",
                geometry=out,
                proof=certificate(q["frame"], xy, out["heights"]),
                **evaluate_pair(a, f, xy, row["originalAudit"]),
                motion=anchored(q).audit(xy, out["heights"]),
                tail=tail_audit(a, xy),
                outside=cone_gap(a, xy).tolist()
            )
            row.update(
                status="aligned",
                selected=item,
                poolSize=1,
                peerPool=1,
                comparisons={},
                domain="unchanged",
                needsReview=bool(item["cost"] > 1.0 + NUM),
                challenge=None,
                participation=None,
                dominatedBy=[],
            )
            decorate(q, row["people"], item, row)
        return row
    q = info["input"]
    if len(checks) != len(fit["proposals"]):
        raise ValueError("Missing proposal audit")
    small = inspect_pool(q, fit["small"], checks)
    row["small"] = short_summary(small)
    result = inspect_pool(q, fit["main"], checks, fit["small"])
    row.update(result)
    row["tried"] = [z["domain"] for z in fit["tested"]]
    if result["selected"]:
        row.update(reason=None, status="candidate")
        decorate(q, row["people"], result["selected"], result)
    elif fit["main"]["pool"] or fit["small"]["pool"]:
        row["reason"] = "audit"
    else:
        diag = failed_reason(q)
        row.update(reason=diag["code"], diagnosis=diag)
        if fit["alternative"]:
            extra = inspect_pool(q, fit["alternative"], checks)
            if extra["selected"]:
                v = extra["selected"]["geometry"]
                extra["originalLimits"] = anchored(q).audit(v["xy"], v["heights"])
                if diag["ordinary"]["excluded"] or extra["originalLimits"]["ok"]:
                    raise ValueError("Contradiction between search domains")
                row["alternative"] = extra
    return row
