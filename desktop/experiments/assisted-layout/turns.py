"""Exploratory, worker-level right-angle compatibility check. Not a slant classifier."""
import numpy as np
from scipy.stats import binom


def turn_check(groups):
    corners = []
    k = len(groups)
    for angles in groups:
        x = np.asarray(angles)
        if not np.isfinite(x).all():
            raise ValueError("Invalid manual angle")
        pos = int((x > 1e-7).sum())
        neg = int((x < -1e-7).sum())
        n = pos + neg
        probability = min(1.0, float(2 * binom.cdf(min(pos, neg), n, 0.5))) if n else 1.0
        # Even unanimity cannot reach the stipulated threshold in small teams.
        possible = k * 2.0 ** (1 - n) <= 0.05
        corners.append(
            dict(
                n=len(x),
                nonzero=n,
                positive=pos,
                p=probability,
                median=float(np.median(x)) if len(x) else None,
                testable=possible,
            )
        )
    adjusted = min(1.0, k * min((c["p"] for c in corners), default=1.0)) if k else 1.0
    return dict(
        corners=corners,
        adjusted=adjusted,
        alert=adjusted <= 0.05,
        testable=sum(c["testable"] for c in corners),
    )
