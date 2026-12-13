"""A bound on how much tolerance one *same* majority actually needs."""
import unittest

import numpy as np

from test_mixed_bound import shift
from test_solver import rect
from test_whole import trial
from tolerance import Tolerance, minimum, scores
from whole import Whole, profile


class ToleranceTests(unittest.TestCase):
    def test_conditional_projection_keeps_candidates_on_both_sides(self):
        from tolerance import TightTolerance

        q = trial(5)
        q = shift(q, rect + [0.004, 0.001])
        points = [rect + [x, z] for x in (-0.005, 0.0, 0.006) for z in (0.0, 0.005)]
        exact = scores(q, [True] * 5, points)
        cut = np.median(exact)
        tight = TightTolerance(q, [True] * 5, cut)
        tight.add(tight.project(rect))
        self.assertTrue(tight.tighten())
        for p, expected in zip(points, exact, strict=True):
            physical = tight.assignment(p)
            self.assertAlmostEqual(-tight.G @ physical, expected)
            self.assertEqual(tight.bypass @ physical, float(expected > cut))
        self.assertLess(tight.verify_all(points), 1e-6)
        dual, _ = tight.maximize(3.0)
        self.assertLessEqual(-dual, min(exact) + 1e-6)

    def test_invalid_or_rounded_dual_does_not_overstate_a_lower_bound(self):
        from tolerance import box_bound

        # min x + 2y over x+y>=1, 0<=x,y<=2 has optimum 1
        A = np.array([[-1, -1], [1, 0]])
        b = np.array([-1, 2])
        c = np.array([1, 2])
        for dual in ([2.0, -1.0], [-1.0, 2.0], [-1.002, 0.0], [-2, 0]):
            v = box_bound(c, A, b, np.zeros(2), 2 * np.ones(2), np.array(dual))
            self.assertLessEqual(v, 1.0)

    def test_only_change_not_peer_gap_is_clipped_at_zero(self):
        from test_solver import image

        q = trial(5)
        q["frame"].update(xy=rect.tolist(), limits=[0.0] * 4)
        t = image(rect, np.asarray(q["frame"]["heights"]))
        front = [(1, -2), (1, 2), (1, 0), (5, 0), (5, 0)]
        back = [(-2, 0), (2, 0), (0, -2), (0, 0), (0, 0)]
        for i, g in enumerate(q["ledger"]):
            shifts = front if i < 2 else back
            for u, (x, y) in zip(g["sources"], shifts, strict=True):
                point = (t[i] + [0.003 * x, 0.006 * y, 0.006 * y]).tolist()
                u.update(m=point, f=point)
        same = [True, True, True, False, False]
        model = Tolerance(q, same)
        gap = model.panel.distance(rect) - model.panel.peer
        self.assertGreater((model.panel.seats @ np.maximum(0.0, gap)).max(), 1.0)
        value, _, _ = minimum(q, same, [rect], steps=4, timeout=2.0)
        self.assertEqual(value, 0.0)
        self.assertAlmostEqual(model.G @ model.assignment(rect), 0.0)

    def test_quota_is_of_everybody_and_never_filled_with_incomplete_rings(self):
        q = trial(4)
        with self.assertRaisesRegex(ValueError, "majority"):
            Tolerance(q, [True, True, False, False])
        q["ledger"][1]["sources"].pop()
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            Tolerance(q, [True] * 4)

    def test_exact_scores_constrain_outer_model_even_at_nonunit_contacts(self):
        q = trial(5)
        q["ledger"][1]["sources"].pop()
        same = [True, True, True, False, False]
        for i, g in enumerate(q["ledger"]):
            for u in g["sources"]:
                if (i + u["person"]) % 2 == 0:
                    u["m"], u["f"] = u["f"], u["m"]
        a = Whole(q, "four", same)
        b = Tolerance(q, same)
        plans = [rect + (x, z) for x in [-0.002, 0.0, 0.002] for z in [0.0, 0.003]]
        b.add(b.project(rect + 0.01) * 1.04)
        for p in plans:
            b.add(b.project(p))
        scores = profile(a, *a.measure(plans))
        t = np.maximum(scores["extra"], scores["whole"])
        for p, expected in zip(plans, t, strict=True):
            v = b.assignment(p)
            self.assertAlmostEqual(-b.G @ v, expected, places=9)
            self.assertEqual((b.Z @ v).tolist(), [1, 1, 1, 0, 0])
        self.assertLess(b.verify_all(plans), 1.0e-6)
        low, _, _ = minimum(q, same, plans, steps=5, timeout=2.0)
        self.assertLessEqual(low, min(t))

    def test_real_conflict_and_locked_zero_against_known_optima(self):
        q = shift(trial(3), rect + [0.1, 0.0])
        q["frame"]["xy"] = rect.tolist()
        q["frame"]["limits"] = [0.0] * 4
        a = Whole(q, "four", [True] * 3)
        exact = profile(a, *a.measure([rect]))
        self.assertGreater(exact["whole"][0], 1.0)
        low, _, _ = minimum(q, a.same, [rect], steps=4, timeout=2.0)
        self.assertGreater(low, 1.0)
        self.assertLessEqual(low, exact["whole"][0])
        self.assertAlmostEqual(low, exact["whole"][0], delta=0.001)
        q = shift(q, rect)
        low, _, _ = minimum(q, a.same, [rect], steps=4, timeout=2.0)
        self.assertEqual(low, 0.0)
