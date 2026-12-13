import unittest
import numpy as np
from scipy.optimize._numdiff import approx_derivative

from solver import Room, observations, solve


def image(xy, heights):
    x, z = np.asarray(xy).T
    r = np.hypot(x, z)
    return np.column_stack(
        (
            (0.5 + np.arctan2(x, -z) / (2 * np.pi)) % 1,
            0.5 - np.arctan2(heights - 1, r) / np.pi,
            0.5 + np.arctan2(1, r) / np.pi,
        )
    )


def trial(xy, limit=7.0, truth=None):
    xy = np.array(xy, dtype=float)
    heights = np.linspace(1.75, 1.92, len(xy))
    target = image(xy if truth is None else truth, heights)
    frame = dict(
        xy=xy.tolist(),
        heights=heights.tolist(),
        limits=[limit] * len(xy),
        theta=0.0,
        normal=[1, 0] * (len(xy) // 2),
    )
    return dict(
        frame=frame,
        methods={},
        ledger=[
            {"sources": [{"f": p.tolist(), "m": p.tolist()} for _ in range(4)]} for p in target
        ],
    )


rect = np.array([[-2.0, -1.0], [2.0, -1.0], [2.0, 1.0], [-2.0, 1.0]])
off = rect + [[0.008, -0.005], [-0.006, 0.003], [0.004, 0.003], [-0.003, -0.002]]


class GeometryTests(unittest.TestCase):
    def test_known_target_recovers_wall_rotation_heights_and_closure(self):
        theta = 0.006
        truth = rect @ np.array([[np.cos(theta), np.sin(theta)], [-np.sin(theta), np.cos(theta)]])
        s = trial(off, truth=truth)
        results = solve(s)
        for method in ("M4-F", "M4-M"):
            best = results[method]["candidates"][0]
            np.testing.assert_allclose(best["xy"], truth, atol=3e-6, rtol=0)
            self.assertLess(best["loss"], 1e-8)
        # M3 is blind to the shifted target observations.
        self.assertGreater(
            np.linalg.norm(np.array(results["M3"]["candidates"][0]["xy"]) - truth), 0.01
        )

    def test_same_observations_same_solution_and_corner_weights(self):
        s = trial(off)
        s["ledger"][2]["sources"] = s["ledger"][2]["sources"][:2]
        sol = solve(s)
        np.testing.assert_allclose(
            sol["M3"]["candidates"][0]["xy"], sol["M4-F"]["candidates"][0]["xy"], atol=1e-7
        )
        s["ledger"][1]["sources"][0]["m"] = None
        self.assertIsNone(observations(s, "M4-M"))
        self.assertEqual(solve(s)["M4-M"]["status"], "manual-missing")

    def test_analytic_gradients_with_free_and_fixed_corner(self):
        s = trial(off, truth=rect)
        for locked in (False, True):
            if locked:
                s["frame"]["limits"][0] = 0
            model = Room(s["frame"])
            u = model.start.copy() + 0.037
            data = observations(s, "M4-F")
            value, grad = model.objective(u, data)
            self.assertGreater(value, 0.0)
            np.testing.assert_allclose(
                grad,
                approx_derivative(lambda x: model.objective(x, data)[0], u).ravel(),
                rtol=2e-5,
                atol=2e-6,
            )
            cons, jac = model.conditions(u)
            self.assertTrue(np.isfinite(cons).all())
            np.testing.assert_allclose(
                jac, approx_derivative(lambda x: model.conditions(x)[0], u), rtol=2e-5, atol=3e-6
            )

    def test_seam_outlier_and_hard_motion_budget(self):
        # Translating a narrow room across the panorama seam must not cause a full-turn residual.
        p = rect + [1.999, 0]
        s = trial(p, limit=2.0, truth=p + [0.4, 0])
        s["ledger"][0]["sources"][-1]["f"][0] += 0.4
        ans = solve(s)["M4-F"]["candidates"][0]
        im = image(ans["xy"], np.array(s["frame"]["heights"]))
        base = image(p, np.array(s["frame"]["heights"]))
        du = (im[:, 0] - base[:, 0] + 0.5) % 1 - 0.5
        peak = np.hypot(du[:, None] * 2048, (im[:, 1:] - base[:, 1:]) * 1024).max()
        self.assertLessEqual(peak, 2.00000001)
        self.assertGreater(peak, 1.95)

    def test_locked_point_and_a_short_wall(self):
        poly = np.array([[-2.0, -1], [2, -1], [2, 0.85], [1.98, 0.85], [1.98, 1], [-2, 1]])
        truth = poly.copy()
        truth[[3, 4], 0] = 1.9995
        s = trial(poly, truth=truth)
        s["frame"]["limits"][0] = 0
        best = np.array(solve(s)["M4-F"]["candidates"][0]["xy"])
        np.testing.assert_allclose(best[0], poly[0], atol=1e-11, rtol=0)
        self.assertGreaterEqual(np.linalg.norm(best[3] - best[2]), 0.015 - 1e-9)
        self.assertLessEqual(np.linalg.norm(best[3] - best[2]), 0.0201)

    def test_no_solution_when_a_far_shear_cannot_move(self):
        s = trial([[-2, -1], [2, -1], [2.3, 1], [-1.7, 1]], limit=0.1)
        for m in solve(s).values():
            self.assertFalse(m["candidates"])
            self.assertEqual(m["status"], "not-found")

    def test_double_fixed_edges_determine_rotation_or_conflict(self):
        p = rect @ np.array([[np.cos(0.008), np.sin(0.008)], [-np.sin(0.008), np.cos(0.008)]])
        p[2, 0] += 0.003
        s = trial(p)
        s["frame"]["limits"][:2] = [0, 0]
        best = np.asarray(solve(s)["M3"]["candidates"][0]["xy"])
        np.testing.assert_allclose(best[:2], p[:2], atol=1e-11, rtol=0)
        s["frame"]["limits"][2] = 0
        self.assertEqual(solve(s)["M3"]["status"], "fixed-conflict")
        pinned = solve(trial(rect, limit=0))
        np.testing.assert_allclose(pinned["M3"]["candidates"][0]["xy"], rect, atol=1e-11, rtol=0)

    def test_unequal_tails_at_fixed_medians_change_only_joint_fit(self):
        s = trial(rect)
        other = image(rect + [0.018, 0], np.asarray(s["frame"]["heights"]))
        for group, tail in zip(s["ledger"], other):
            group["sources"][-1]["f"] = tail.tolist()
        out = solve(s)
        for method in ("M3", "M4-M"):
            np.testing.assert_allclose(out[method]["candidates"][0]["xy"], rect, atol=1e-9)
        fitted = out["M4-F"]["candidates"][0]["xy"]
        self.assertGreater(np.mean(np.array(fitted)[:, 0] - rect[:, 0]), 0.002)

    def test_exploratory_anchor_limits_do_not_change_primary_solutions(self):
        s = trial(rect, limit=8.0, truth=rect + [0.08, 0])
        original = solve(s)
        s["caps"] = [2.0, 2.0, 2.0, 2.0]
        tightened = solve(s)
        for key in ("M3", "M4-F", "M4-M"):
            self.assertEqual(original[key], tightened[key])
        h = np.array(s["frame"]["heights"])

        def peak(method):
            im = image(tightened[method]["candidates"][0]["xy"], h) - image(rect, h)
            return np.hypot(im[:, [0]] * 2048, im[:, 1:] * 1024).max()

        self.assertGreater(peak("M4-M"), 3.0)
        self.assertLessEqual(peak("M4-A"), 2.0)
        self.assertGreater(peak("M4-A"), 1.99)


if __name__ == "__main__":
    unittest.main()
