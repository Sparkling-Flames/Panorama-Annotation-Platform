import unittest
import numpy as np

from bounds import check_witness, excludes, diagnose, span_filter
from test_solver import rect, trial, image, off


class BoundsTests(unittest.TestCase):
    def test_endpoint_domains_preserve_signed_width_across_both_seam_directions(self):
        angle = np.array([np.pi - 0.02, -np.pi + 0.02, -1.0, 1.0])
        centers = np.array([-0.75, -0.25, 0.25, 0.75])
        limits = np.full((4, 1), 0.02)
        mask = np.ones((1, 4, 4), bool)
        mask[0, 1, 1:] = False
        # The first edge spans .04 rad. A +.01 to -.01 motion leaves at most .02.
        # At the +0 to -.01 boundary, exactly 75% can still be retained.
        result = span_filter(angle, limits, centers)(mask)
        self.assertEqual(result[0, 0].tolist(), [True, True, True, False])
        reverse = span_filter(-angle, limits, centers)(mask[:, :, ::-1])
        np.testing.assert_array_equal(reverse, result[:, :, ::-1])
        self.assertTrue(result[0, 2:].all())

    def test_keeps_known_feasible_rooms_at_seam_and_with_nonuniform_heights(self):
        for p in (
            rect,
            rect + [1.999, 0],
            np.array([[-2, -1], [2, -1], [2, 0.9], [1.992, 0.9], [1.992, 1], [-2, 1]]),
        ):
            frame = trial(p, limit=0.0)["frame"]
            self.assertFalse(excludes(frame)["excluded"])
            check_witness(frame, p)
        with self.assertRaises(ValueError):
            check_witness(trial(off, limit=0.001)["frame"], rect)

    def test_all_axis_bins_excluded_when_wall_offsets_cannot_meet(self):
        frame = trial([[-2, -1], [2, -1], [2.3, 1], [-1.7, 1]], limit=0.5)["frame"]
        result = excludes(frame)
        self.assertTrue(result["excluded"])
        self.assertEqual(result["remaining"][-1], 0)
        self.assertFalse(excludes(trial(off, limit=7.0)["frame"])["excluded"])

    def test_a_wide_witness_does_not_hide_a_narrow_budget_conflict(self):
        frame = trial([[-2, -1], [2, -1], [2.3, 1], [-1.7, 1]], limit=0.5)["frame"]
        frame["wideLimits"] = [90.0] * 4
        methods = {
            "M0": dict(status="ok", xy=frame["xy"]),
            "M1+": dict(status="ok", xy=(rect + [0.15, 0]).tolist()),
            "M3": dict(status="not-found"),
            "M4-A": dict(status="manual-missing"),
        }
        report = diagnose((frame, None, methods))
        self.assertEqual(report["witnesses"], 1)
        self.assertTrue(report["small"]["excluded"])
        self.assertNotIn("anchor", report)
        methods["M3"] = methods["M1+"]
        with self.assertRaises(ValueError):
            diagnose((frame, None, methods))

    def test_random_constructed_witnesses_overlap_even_at_exact_pixel_limits(self):
        rng = np.random.default_rng(20261213)
        for _ in range(36):
            a = rng.uniform(-np.pi, np.pi)
            rot = np.array([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]])
            truth = rect * rng.uniform(0.4, 2, (1, 2)) @ rot
            data = truth + rng.uniform(-0.006, 0.006, truth.shape)
            frame = trial(data)["frame"]
            heights = rng.uniform(0.8, 2.7, len(data))
            frame["heights"] = heights.tolist()
            diff = image(truth, heights) - image(data, heights)
            du = (diff[:, 0] + 0.5) % 1 - 0.5
            frame["limits"] = np.hypot(du[:, None] * 2048, diff[:, 1:] * 1024).max(axis=1).tolist()
            check_witness(frame, truth)
            self.assertFalse(excludes(frame)["excluded"])


if __name__ == "__main__":
    unittest.main()
