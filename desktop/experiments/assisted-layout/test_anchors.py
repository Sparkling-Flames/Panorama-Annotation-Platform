import unittest
import numpy as np
from scipy.optimize._numdiff import approx_derivative
from anchors import Anchor, GuardedRoom
from test_arcs import toy
from test_solver import rect, off


class AnchorTests(unittest.TestCase):
    def test_same_votes_circular_median_and_local_height(self):
        # The true first corner is centered on the seam.
        f = np.array([[0.002, 2], [-2, 2], [-2, -2], [1.0, -2.0]])
        s = toy(f, f, n=3)
        for entry, u in zip(s["ledger"][0]["sources"], [0.999, 0.001, 0.0]):
            entry["m"][0] = u
        a = Anchor(s)
        np.testing.assert_allclose(a.xy[0], [0, np.hypot(*f[0])], atol=1e-12)
        h = np.array(s["frame"]["heights"])
        self.assertTrue(a.audit(f, h)["ok"])
        high = h.copy()
        high[1] += 0.20
        self.assertFalse(a.audit(f, high)["ok"])
        self.assertTrue(np.allclose(a.cap, 4.0))
        np.testing.assert_allclose(Anchor(s, tight=True).cap, [1.024, 1.0, 1.0, 1.0], atol=1e-10)

    def test_caps_allow_preexisting_excess_but_forbid_new_motion(self):
        s = toy(rect, rect + 0.4)
        a = Anchor(s)
        h = np.array(s["frame"]["heights"])
        stats = a.audit(rect, h)
        self.assertTrue(stats["ok"])
        self.assertGreater(stats["pixels"], 4)
        self.assertGreater(stats["ground"], 0.25)
        self.assertTrue(a.audit(rect + 0.4, h)["ok"])
        self.assertFalse(a.audit(rect - 0.1, h)["ok"])
        self.assertTrue(np.all(a.pixelLimit >= 4))

    def test_both_limits_distinguish_short_wall_extension_and_shrinkage(self):
        x = np.array([[-2.0, -2.0], [2.0, -2.0], [2.0, 1.9], [1.9, 1.9], [1.9, 2.0], [-2.0, 2.0]])
        s = toy(x, x)
        a = Anchor(s)
        self.assertEqual(a.short.sum(), 2)
        for q in (0.72, 1.4):
            y = x.copy()
            y[[3, 4], 0] = 2 - 0.1 * q
            self.assertFalse(a.audit(y, np.asarray(s["frame"]["heights"]))["shortOK"])
        self.assertTrue(a.audit(x, np.asarray(s["frame"]["heights"]))["shortOK"])

    def test_analytic_constraint_derivative_including_zero_residual_and_fixed_corner(self):
        x = np.array([[-2.0, -1.0], [2.0, -1.0], [2.0, 0.81], [1.8, 0.81], [1.8, 1.0], [-2.0, 1.0]])
        for fixed in (True, False):
            s = toy(x, x + 0.012)
            if fixed:
                s["frame"]["limits"][1] = 0
            model = GuardedRoom(s["frame"], Anchor(s, True))
            u = model.start + 0.054
            legal, jac = model.conditions(u)
            self.assertTrue(np.all(np.isfinite(legal)))
            np.testing.assert_allclose(
                jac, approx_derivative(lambda y: model.conditions(y)[0], u), atol=4e-6, rtol=4e-5
            )

    def test_guard_agrees_with_independent_audit_over_candidates(self):
        s = toy(off, rect - 0.065)
        a = Anchor(s)
        r = GuardedRoom(s["frame"], a)
        counted = set()
        rng = np.random.default_rng(82)
        for u in rng.normal(0, 1.5, (180, len(r.start))):
            p, j, _ = r.coordinates(u)
            margin, _ = a.extra(p, j, r.y)
            ok = margin.min() >= 0
            counted.add(bool(ok))
            self.assertEqual(bool(ok), a.audit(p, np.asarray(s["frame"]["heights"]))["ok"])
        self.assertEqual(counted, {True, False})


if __name__ == "__main__":
    unittest.main()
