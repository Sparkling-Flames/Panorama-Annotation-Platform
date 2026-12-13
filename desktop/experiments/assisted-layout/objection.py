"""Check robust and possible simple-majority objections to a whole protected room."""
import numpy as np
from ballots import NUM, TIE
from whole import compare


def majority(m, f, w, allowed):
    """i is being challenged and k is the alternative. Both belong to C."""
    n = len(allowed)
    quota = len(w) // 2 + 1
    if n < 1 or not np.allclose(w.sum(1), 1):
        raise ValueError("No admissible election")
    x, y = m[allowed], f[allowed]
    possible = np.zeros(n)
    strong = np.zeros(n)
    witness = np.zeros(n, int)
    # O(K^2) pairs of complete layouts but only a thin slab in memory.
    for i in range(0, n, 32):
        rows = slice(i, min(n, i + 32))
        a = np.empty((len(x[rows]), n, len(w)))
        b = np.empty_like(a)
        for j, c in enumerate(w):
            cols = np.flatnonzero(c)
            u = x[:, cols]
            v = y[:, cols]
            d = u[rows, None] - u[None, :]
            e = v[rows, None] - v[None, :]
            a[:, :, j] = np.minimum(d, e) @ c[cols]
            b[:, :, j] = np.maximum(d, e) @ c[cols]
        a.partition(-quota, axis=2)
        b.partition(-quota, axis=2)
        possible[rows] = b[:, :, -quota].max(1)
        strong[rows] = a[:, :, -quota].max(1)
        witness[rows] = a[:, :, -quota].argmax(1)
    if (possible + TIE < strong).any() or (strong < -TIE).any():
        raise ValueError("Invalid majority")
    return dict(strong=strong, possible=possible, witness=witness)


def selection(strong, risk, tolerance=0):
    eligible = np.flatnonzero(strong <= tolerance + NUM)
    if not len(eligible):
        return None
    return int(eligible[risk[eligible].mean(1).argmin()])


def diagnose(m, f, w, allowed, bank, win, initial, risk):
    """Cross-check whether enforcing a finite veto survives independent pool expansion."""
    original = np.flatnonzero(allowed[:initial])
    active = np.flatnonzero(allowed)
    old = majority(m, f, w, original)
    full = majority(m, f, w, active)
    oldrisk = compare(m[:initial], f[:initial], w).max(1)
    if original[oldrisk[original].mean(1).argmin()] != win:
        raise ValueError("Changed election")
    if not np.array_equal(active[: len(original)], original):
        raise ValueError("Lost original")
    i = int(np.flatnonzero(active == win)[0])
    if (full["strong"][: len(original)] < old["strong"] - TIE).any():
        raise ValueError("Lost objection")
    u = selection(old["strong"], oldrisk[original])
    k = selection(full["strong"], risk[active])
    witness = active[full["witness"][i]]
    a = m[win] - m[witness]
    b = f[win] - f[witness]
    gain = w @ np.minimum(a, b)
    if abs(np.partition(gain, -(len(w) // 2 + 1))[-(len(w) // 2 + 1)] - full["strong"][i]) > TIE:
        raise ValueError("Invalid evidence")

    def measure(rule, ix):
        return dict(strong=float(rule["strong"][ix]), possible=float(rule["possible"][ix]))

    item = dict(
        original=len(original),
        admissible=len(active),
        before=measure(old, i),
        after=measure(full, i),
        who=(np.flatnonzero(gain > NUM) + 1).tolist(),
        improvement=gain.tolist(),
        xy=bank[witness],
        riskChange=(risk[witness] - risk[win]).tolist(),
        worstExtra=float((np.maximum(-a, -b) @ w.T).max()),
        extra=float(risk[witness].mean() - risk[win].mean()),
        unopposed=int((full["strong"] <= NUM).sum()),
        beforeVeto=measure(full, u) if u is not None else None,
        best=measure(full, risk[active].mean(1).argmin()),
        selected=None,
    )
    if k is not None:
        # The alternative is reported as a diagnostic; the primary choice is frozen.
        j = active[k]
        item["selected"] = dict(
            **measure(full, k),
            xy=bank[j],
            cost=float(risk[j].mean() - risk[active].mean(1).min()),
            worst=float((risk[j] - risk[win]).max()),
            change=int((risk[j] > risk[win] + NUM).sum())
        )
    return item


def save(out, results, prior):
    from delivery import write_table, embed

    records = []
    data = {}
    for k, d in results.items():
        if (
            k not in prior
            or d["pool"] != prior[k]["pool"]
            or abs(d["methods"]["robust"]["mean"] - prior[k]["methods"]["robust"]["mean"]) > TIE
        ):
            raise ValueError("Different expansion")
        s = data[k] = d["objection"]
        records.append(
            dict(
                image=k,
                initial=s["original"],
                expanded=s["admissible"],
                before=s["before"]["strong"],
                after=s["after"]["strong"],
                possible=s["after"]["possible"],
                voters=len(s["who"]),
                maxLoss=s["worstExtra"],
                delta=s["extra"],
                unopposed=s["unopposed"],
                earlierVeto=(s["beforeVeto"] or {}).get("strong"),
                free=s["best"]["strong"],
                cost=(s["selected"] or {}).get("cost"),
                worst=(s["selected"] or {}).get("worst"),
            )
        )
    write_table(out / "objection.csv", list(records[0]), records)
    (out / "objection.json").write_text(embed(data), encoding="utf8")
