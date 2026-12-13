"""Check the mixed continuous bound against completely enumerated tiny ballots."""
import unittest
import numpy as np
from test_whole import trial
from test_solver import rect, image
from ballots import Panel
from itertools import product
from opposition import Opposition
from mixed_bound import MixedBound, upper_bound


def shift(q, x):
    for row, uv in zip(q["ledger"], image(x, np.asarray(q["frame"]["heights"]))):
        for a in row["sources"]:
            a["f"] = uv.tolist()
    return q


class MixedTests(unittest.TestCase):
    def test_zero_manual_bound_does_not_preclude_submitted_improvement(self):
        alt = rect + [0.007, 0.0]
        q = shift(trial(3), alt)
        old = Opposition(q, "four", rect)
        self.assertLess(old.trivial, 1.0e-8)
        m = MixedBound(q, rect)
        gain = Panel(q, 3, submitted=True).audit(rect)["person"][0]
        self.assertGreater(gain, 0.1)
        self.assertGreaterEqual(m.trivial, gain - 1.0e-7)
        for p in (rect, alt):
            m.add(m.project(p))
        self.assertLess(m.verify_all([rect, alt]), 1.0e-6)
        self.assertAlmostEqual(m.G @ m.assignment(alt), gain)
        r = upper_bound(q, rect, [rect, alt], 3, 1.0)
        self.assertGreaterEqual(r["upper"], gain - 1.0e-7)
        self.assertAlmostEqual(r["found"], gain)

    def test_reading_uses_one_pair_at_a_time_and_every_candidate_is_admissible(self):
        q = trial(5)
        q["ledger"][1]["sources"].pop()
        h = np.array(q["frame"]["heights"])
        x = rect + [0.005, 0.001]
        for i, (g, v) in enumerate(zip(q["ledger"], image(x, h))):
            for j, u in enumerate(g["sources"]):
                if (i + j) % 3 == 0:
                    u["f"] = u["m"]
                if (i + j) % 3 == 1:
                    u["m"], u["f"] = u["f"], u["m"]
                if (i + j) % 3 == 2:
                    u["m"] = v.tolist()
        points = [rect + [a, b] for a in (-0.007, 0.0, 0.004) for b in (-0.003, 0.0, 0.006)]
        m = MixedBound(q, x)
        for p in points:
            m.add(1.01 * m.project(p))
        A = Panel(q, 5)
        B = Panel(q, 5, submitted=True)
        for p in points:
            d = A.distance(x) - A.distance(p)
            e = B.distance(x) - B.distance(p)
            g = []
            for w in A.seats:
                k = w > 0
                g.append(
                    max(np.where(z, d[k], e[k]).mean() for z in product([0, 1], repeat=sum(k)))
                )
            self.assertAlmostEqual(np.median(g), m.G @ m.assignment(p))
        self.assertLess(m.verify_all(points), 1.0e-6)
        z = m.maximize(3.0)
        self.assertIsNotNone(z)
        self.assertGreaterEqual(z[0] + 0.0002, max(m.G @ m.assignment(p) for p in points))

    def test_locked_coincident_observations_cannot_improve(self):
        q = shift(trial(3), rect)
        q["frame"]["xy"] = rect.tolist()
        q["frame"]["limits"] = [0.0] * 4
        m = MixedBound(q, rect)
        m.add(m.project(rect))
        self.assertEqual(len(m.switches), 0)
        self.assertLess(m.verify(rect), 1.0e-6)
        self.assertLess(m.trivial, 1.0e-7)
        self.assertGreater(m.verify(rect + 0.003), 0.0001)

    def test_affine_majorants_cover_both_sources_for_whole_pairs(self):
        from mixed_bound import support

        rng = np.random.default_rng(454)

        def random():
            v = rng.normal(size=(1000, 2, 3))
            return v / np.linalg.norm(v, axis=2, keepdims=True)

        u, v, w, x = random(), random(), random(), random()
        from ballots import angular

        for a, b, t in [(u, v, w), (u, u, w), (v, w, 2 * w), (u, v, u), (v, u, (u + v) / 2)]:
            costs = np.stack([angular(s, x).mean(1) for s in (a, b)])
            p, c = support(a, b, costs, t)
            for y in [a, b, w, x, random()]:
                trial = np.stack([angular(s, y).mean(1) for s in (a, b)])
                truth = (costs - trial).max(0)
                upper = (p * y).sum((1, 2)) + c
                self.assertLess((truth - upper).max(), 1.0e-9)

    def test_protected_subset_can_reject_a_geometry_without_widening_the_claim(self):
        q = shift(trial(2), rect)
        q["frame"]["xy"] = rect.tolist()
        for d in (False, True):
            m = MixedBound(q, rect, binary=d, personal=True)
            rejected = rect + [0.0, 0.04]
            geometry = MixedBound(q, rect, binary=d)
            geometry.add(geometry.project(rejected))
            self.assertLess(geometry.verify(rejected), 1.0e-6)
            for p in [rect, rejected]:
                m.add(m.project(p))
            self.assertLess(m.verify(rect), 1.0e-6)
            self.assertGreater(m.verify(rejected), 0.1)
            residual = m.verify_all([rect, rect + 0.001])
            self.assertLess(residual, 1.0e-6)

    def test_the_objection_group_may_differ_from_the_structural_majority(self):
        q = shift(trial(5), rect)
        q["frame"]["xy"] = rect.tolist()
        for a in q["ledger"]:
            for p in a["sources"][:2]:
                p["m"][0] += 0.01
                p["f"][0] += 0.01
        for binary in (True, False):
            m = MixedBound(q, rect, binary=binary, personal=True, complete=[0, 0, 1, 1, 1])
            m.add(m.project(rect))
            self.assertLess(m.verify(rect), 1.0e-6)
            b = m.assignment(rect)
            self.assertEqual((m.Y @ b).tolist(), [1.0, 1.0, 1.0])
            self.assertTrue(np.any((m.Z @ b)[:2]))
            self.assertRaises(
                ValueError,
                MixedBound,
                q,
                rect,
                binary=binary,
                personal=True,
                complete=[0, 0, 0, 1, 1],
            )
            self.assertIsNotNone(m.maximize(1.0))


if __name__ == "__main__":
    unittest.main()
