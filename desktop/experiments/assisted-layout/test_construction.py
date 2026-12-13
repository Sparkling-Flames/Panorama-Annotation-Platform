"""Two teams which cannot be distinguished after reducing their evidence to medians."""
import unittest
import subprocess, json
from pathlib import Path
import numpy as np
from assembly import abstract, Assembly, ballot_fit
from ballots import angular, choice
from solver import unit_vectors
from pipeline import desktop


def examples():
    path = Path(__file__).with_name("construction.ts")
    return json.loads(subprocess.check_output(["node", str(path)]))


def solve_example():
    s1, s2 = examples()
    x = next(v for v in ballot_fit(abstract(s1), "four")["pool"] if v["name"] == "post")["xy"]
    y = [[-0.99076, -1.0029], [1.01004, -1.0029], [1.01004, 1.0029], [-0.99076, 1.0029]]
    return s1, s2, x, y


class ConstructionTests(unittest.TestCase):
    def test_equal_F_but_opposite_unanimous_rankings(self):
        a, b, x, y = solve_example()
        self.assertEqual((a["ring"], a["frame"]), (b["ring"], b["frame"]))
        for sign, s in ((1, a), (-1, b)):
            self.assertIsNone(s["reason"])
            self.assertEqual(s["applied"], 1)
            self.assertEqual(s["support"], [3] * 4)
            self.assertEqual(s["direct"], [3] * 4)
            fits = desktop(
                "audit", payload=[dict(ring=s["ring"], proposals=[dict(xy=p) for p in [x, y]])]
            )[0]
            s = abstract(s)
            r = Assembly(s, "four")
            p = r.manual

            def cumulative(t):
                self.assertEqual(t["status"], "ok")
                self.assertTrue(r.anchor_guard.audit(t["xy"], t["heights"])["ok"])
                v = r.manual.rays
                u, _ = unit_vectors(np.asarray(t["xy"])[v.index], v.y)
                d = angular(u, v.unit).reshape(-1, 2)
                return np.array(
                    [np.cumsum(np.sort(d[p.people == j].ravel())[::-1]) for j in range(3)]
                )

            order = np.array([p.audit(f["xy"])["person"] for f in fits])
            self.assertTrue(np.all(sign * (order[1] - order[0]) > 1.0e-5))
            tail = sign * (cumulative(fits[1]) - cumulative(fits[0]))
            self.assertTrue(np.all(tail > 1.0e-7), tail)
            self.assertEqual(choice(order, [0, 0])["selected"], int(sign == -1))

    def test_same_original_can_have_different_social_optima(self):
        a, b, _, _ = solve_example()
        x = []
        for sample in (a, b):
            s = abstract(sample)
            rows = ballot_fit(s, "four")["pool"]
            x.append(next(v["xy"] for v in rows if v["name"] == "median"))
        self.assertGreater(np.linalg.norm(np.subtract(*x)), 1e-4)


if __name__ == "__main__":
    unittest.main()
