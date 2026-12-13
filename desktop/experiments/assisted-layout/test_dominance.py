import unittest
import numpy as np
from test_arcs import toy
from test_solver import rect, off
from ballots import Panel
from dominance import tail_reference, tail_gap, tail_audit, cone_gap


class DominanceTests(unittest.TestCase):
    def test_order_all_increasing_convex_losses_and_weakest_point(self):
        # Equal endpoint masses in x. The other person's distribution need
        # not have the same number or weight of observations.
        y = [0.0, 2.0, 8.0]
        w = [0.5, 0.375, 0.125]
        r = tail_reference(y, w, 4)
        np.testing.assert_allclose(r, [5, 3.5, 7 / 3, 1.75])
        self.assertLess(tail_gap([0, 0, 2, 4], r)[0], 0)
        self.assertEqual(tail_gap([0, 0, 0, 6], r), (1.0, 1))
        self.assertEqual(tail_gap([2, 2, 2, 2], r), (0.25, 4))
        rng = np.random.default_rng(20261213)
        for _ in range(60):
            y = rng.uniform(0, 8, 13)
            w = rng.dirichlet(np.ones(13))
            x = rng.uniform(0, 7, 8)
            g, k = tail_gap(x, tail_reference(y, w, len(x)))
            # Independent check at all breakpoints of the stop-loss transform.
            knots = np.r_[0, x, y]
            a = (np.maximum(0, x[:, None] - knots)).mean(axis=0)
            b = w @ np.maximum(0, y[:, None] - knots)
            self.assertEqual(g <= 1.0e-8, (a - b).max() <= 1.0e-8)

    def test_missing_angles_do_not_change_one_seat_mass(self):
        s = toy(n=4)
        s["ledger"][0]["sources"].pop()
        a = Panel(s, 4)
        ok = tail_audit(a, rect)
        self.assertLess(max(ok["gap"]), 1e-8)
        self.assertEqual(ok["fail"], 0)
        far = tail_audit(a, off)
        self.assertEqual(far["fail"], 4)
        np.testing.assert_allclose(far["mean"], a.audit(off)["person"], atol=1.0e-9)
        # With different sources the last partial sum is exactly the
        # difference between mean angular error and mean peer disagreement.
        for i, g in enumerate(s["ledger"]):
            for j, q in enumerate(g["sources"]):
                q["m"][1] += 0.001 * (i + j)
        a = Panel(s, 5)
        v = tail_audit(a, rect)
        np.testing.assert_allclose(
            v["mean"], a.audit(rect)["person"] - a.meanBudget[a.active], atol=1e-10
        )

    def test_spherical_cones_handle_identical_rays_and_all_on_one_side(self):
        s = toy(n=3)
        p = Panel(s, 3)
        self.assertLess(np.max(cone_gap(p, rect)), 1e-9)
        self.assertGreater(np.min(cone_gap(p, off)), 0.001)
        # v can be a nonnegative combination of multiple rays.
        for g in s["ledger"]:
            for j, q in enumerate(g["sources"]):
                q["m"][1] += 0.01 * (-1 if j == 0 else 1)
        self.assertLess(np.max(cone_gap(Panel(s, 3), rect)), 1e-9)


if __name__ == "__main__":
    unittest.main()
