"""A counterproposal can lower-bound, but cannot by itself upper-bound opposition."""
import unittest
import numpy as np
from test_arcs import toy
from test_solver import rect
from test_construction import examples
from assembly import abstract, Assembly, ballot_fit
from ballots import angular, challenge
from opposition import envelope, Opposition, global_challenge


class OppositionTests(unittest.TestCase):
    def test_tangents_are_global_on_the_sphere_even_beyond_a_quarter_turn(self):
        rng = np.random.default_rng(42)

        def unit():
            x = rng.normal(size=(16000, 3))
            return x / np.linalg.norm(x, axis=1)[:, None]

        u, p, v = unit(), unit(), unit()
        a, b = envelope(u, p)
        self.assertTrue(np.all((a * v).sum(1) + b <= angular(u, v) + 1e-9))
        nearby = (p * u).sum(1) > 0.5
        np.testing.assert_allclose(
            (a * p).sum(1)[nearby] + b[nearby], angular(u, p)[nearby], atol=1e-9
        )
        for q in [u, -u, 2 * p, np.zeros_like(p)]:
            a, b = envelope(u, q)
            self.assertTrue(np.all((a * v).sum(1) + b <= angular(u, v) + 1e-9))

    def test_exact_goal_has_zero_majority_challenge_and_protected_ceilings(self):
        s = toy(n=5)
        s["n"] = 5
        s["frame"]["wideLimits"] = [32] * 4
        self.assertTrue(Assembly(s, "four").accepts(rect))
        o = Opposition(s, "four", rect)
        o.add(o.project(rect))
        self.assertLess(o.verify(rect), 1e-6)
        z = global_challenge(s, "four", rect)
        self.assertLess(z["upper"], 1.0e-5)
        self.assertEqual(z["quota"], 3)

    def test_every_auditable_counterproposal_lies_in_the_relaxation(self):
        s = abstract(examples()[0])
        r = Assembly(s, "four")
        z = ballot_fit(s, "four", True)
        xy = [np.array(c["xy"]) for c in z["pool"]]
        self.assertGreaterEqual(len(xy), 8)
        o = Opposition(s, "four", xy[0])
        d = np.array([r.manual.audit(p)["person"] for p in xy])
        need = challenge(d, 0, 3)["gain"]
        for p in xy:
            o.add(o.project(p))
        for p in xy:
            self.assertLess(o.verify(p), 1.0e-6)
        b = global_challenge(s, "four", xy[0], known=xy[:3], steps=4)
        self.assertGreaterEqual(b["upper"] + 1.0e-6, need)
        self.assertLess(b["upper"], min(b["trivial"], 1.5))
        self.assertGreaterEqual(b["rounds"], 1)

    def test_geometry_boxes_include_floor_motion_fixed_corner_and_nonflat_top(self):
        s = toy(n=5, heights=[1.0, 0.87, 2.0, 1.5])
        s["n"] = 5
        s["frame"]["wideLimits"] = [32] * 4
        s["frame"]["limits"] = [0, 5, 5, 0]
        s["frame"]["wideLimits"] = [0, 32, 32, 0]
        # Pin both adjacent corners to an exactly orthogonal room, free opposite wall.
        s["frame"]["xy"] = rect.tolist()
        r = Assembly(s, "small")
        o = Opposition(s, "small", rect)
        # Zero-shift variables must stay exactly fixed in the relaxation.
        for block in (o.D[0], o.V[0], o.R[0:1]):
            indices = block.any(axis=0)
            self.assertTrue((o.lb[indices] == 0).all() and (o.ub[indices] == 0).all())
        for step in [-0.002, 0, 0.001]:
            p = rect.copy()
            p[[1, 2], 0] += step
            self.assertTrue(r.accepts(p))
            o.add(o.project(p))
            self.assertLess(o.verify(p), 1.0e-6)

    def test_family_switch_cannot_be_hidden_by_quarter_turn_modulo(self):
        s = toy(n=5)
        s["n"] = 5
        s["frame"]["wideLimits"] = [32] * 4
        o = Opposition(s, "four", rect)
        with self.assertRaisesRegex(ValueError, "family"):
            o.verify(rect @ np.array([[0.0, 1.0], [-1.0, 0.0]]))
        s["frame"]["normal"] = [0, 1, 0, 1]
        with self.assertRaisesRegex(ValueError, "family"):
            Opposition(s, "four", rect)

    def test_both_direction_families_close_on_a_concave_room(self):
        x = np.array([[-2.0, -1.0], [1.0, -1.0], [1.0, 2.0], [-1.0, 2.0], [-1.0, 1.0], [-2.0, 1.0]])
        s = toy(p=x, target=x, n=5)
        s["n"] = 5
        s["frame"]["wideLimits"] = [32.0] * 6
        o = Opposition(s, "four", x)
        rows = o.closure
        self.assertEqual(rows.shape, (2, o.size))
        self.assertLess(o.verify(x), 1.0e-7)
        moved = x.copy()
        moved[1, 0] += 0.01
        self.assertGreater(np.max(abs(rows @ o.assignment(moved))), 0.0099)
        moved[2, 0] += 0.01
        self.assertLess(o.verify(moved), 1e-6)


if __name__ == "__main__":
    unittest.main()
