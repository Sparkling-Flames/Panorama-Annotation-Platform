import unittest
from itertools import product
import numpy as np
from scipy.optimize._numdiff import approx_derivative

from whole import Whole, profile, compare, decide, shape_class, scenario, trace_scenarios
from test_arcs import toy


def trial(n=5):
    s = toy(n=n)
    s["n"] = n
    s["frame"]["wideLimits"] = [24.0] * 4
    return s


class WholeTests(unittest.TestCase):
    def test_intersect_support_instead_of_stitching_corner_majorities(self):
        a = Whole(trial(), "four", np.ones(5, bool))
        m = np.zeros((2, 20))
        m[0, [0, 6, 12]] = 1.2
        m[1, [0, 5, 10]] = 1.2
        f = np.zeros_like(m)
        f[:, 3] = 1.2
        a.manual.peer[:] = a.submitted.peer[:] = 0.0
        a.d0[:] = a.f0[:] = 5.0
        s = profile(a, m, f)
        self.assertTrue(all(t <= 1 for t in s["base"]))
        self.assertEqual(s["openM"].sum(1).tolist(), [2, 4])
        self.assertEqual(s["openBoth"].sum(1).tolist(), [1, 3])
        self.assertEqual(s["strict"].tolist(), [False, True])
        a.same[-1] = False
        self.assertFalse(profile(a, m, f)["strict"].any())
        self.assertEqual(shape_class(dict(matched=4, marks=list(range(5)), direct=3), 4), "extra")
        self.assertEqual(shape_class(dict(matched=3, marks=list(range(3)), direct=2), 4), "missing")
        self.assertEqual(shape_class(dict(matched=2, marks=list(range(4)), direct=0), 4), "both")
        self.assertEqual(shape_class(dict(matched=4, marks=list(range(4)), direct=2), 4), "order")

    def test_only_losses_not_net_change_and_never_count_sources_twice(self):
        a = Whole(trial(), "four", np.ones(5, bool))
        a.manual.peer[:] = a.submitted.peer[:] = 15.0
        a.d0[:] = a.f0[:] = 3.0
        m = np.full((1, 20), 2.0)
        m[0, 0] = 5.4
        f = m.copy()
        f[0, 5] = 5.2
        r = profile(a, m, f)
        self.assertAlmostEqual(r["positive"][0, 0], 1.15)
        self.assertLess(r["base"][0], 1.0)
        self.assertGreater(r["extra"][0], 1.0)
        self.assertFalse(r["strict"][0])
        np.testing.assert_allclose(profile(a, m, m)["positive"][0, 0], 0.6)

    def test_regret_is_exact_for_every_combination_and_personal_alternative(self):
        q = trial(3)
        q["ledger"][0]["sources"].pop()
        a = Whole(q, "four", np.array([True, True, False]))
        w = a.manual.seats
        rng = np.random.default_rng(1924)
        m = rng.uniform(1.0, 4.0, (7, w.shape[1]))
        f = rng.uniform(1.0, 4.0, m.shape)
        both = compare(m, f, w)
        r = both.max(axis=1)
        for j, weights in enumerate(w):
            k = weights > 0
            ds = [
                np.where(i, m[:, k], f[:, k]).mean(axis=1)
                for i in product([True, False], repeat=sum(k))
            ]
            np.testing.assert_allclose(r[:, j], np.max([x - x.min() for x in ds], axis=0))
        original = compare(m, m, w).max(axis=1)
        np.testing.assert_allclose(original, m @ w.T - (m @ w.T).min(axis=0))
        np.testing.assert_allclose(compare(f, m, w), both)
        self.assertTrue(np.allclose(both[np.arange(7), np.arange(7)], 0))
        allowed = np.asarray([1, 2, 5])
        answer = decide(m, f, w, allowed)
        self.assertIn(answer["robust"], allowed)
        self.assertEqual(answer["manual"], int(allowed[(m[allowed] @ w.T).mean(1).argmin()]))
        self.assertEqual(answer["robust"], int(allowed[r[allowed].mean(1).argmin()]))
        self.assertGreaterEqual(min(answer["gains"]), -1.0e-9)
        # A participant cannot become worse in every possible reading.
        for j, k in enumerate(answer["without"]):
            self.assertGreaterEqual(both[k, answer["robust"], j], -1.0e-9)
        self.assertEqual(decide(m, m, w, allowed)["robust"], answer["manual"])

    def test_epigraph_upper_cuts_and_gradients(self):
        q = trial()
        for i, g in enumerate(q["ledger"]):
            for j, v in enumerate(g["sources"]):
                v["m"][0] += 0.00007 * (j + 1) * (i + 1)
                v["f"][2] -= 0.00003 * (j + 2) * (i + 1)
        a = Whole(q, "four", np.ones(5, bool))
        u = a.start + 0.12
        a.level = "whole"
        a.protectIntent = True
        g, j = a.extra(u)
        np.testing.assert_allclose(j, approx_derivative(lambda v: a.extra(v)[0], u), atol=3e-5)
        grid = [a.coordinates(a.start + i * 0.09)[0] for i in range(3)]
        m, f = a.measure(grid)
        w = a.manual.seats
        cuts = trace_scenarios(m[1], f[1], m, f, w)
        e, d = scenario(a, u, cuts)
        np.testing.assert_allclose(
            d, approx_derivative(lambda v: scenario(a, v, cuts)[0], u), atol=3e-5
        )
        h, _ = scenario(a, a.start + 0.09, cuts)
        np.testing.assert_allclose(h, compare(m, f, w)[1].max(axis=0), atol=1e-7)
        self.assertTrue(
            np.all(e <= compare(*a.measure([a.coordinates(u)[0], *grid]), w)[0].max(axis=0) + 1e-7)
        )
        a.target = 1.0000002
        refined = a.polish(grid, 1)
        self.assertIsNotNone(refined)
        self.assertTrue(a.accepts(refined))


if __name__ == "__main__":
    unittest.main()
