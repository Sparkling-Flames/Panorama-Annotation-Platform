import unittest
import numpy as np
from anchors import Anchor
from bounds import check_witness, excludes
from dual_bounds import constrained_frame, length_compatible, contract_lengths
from test_arcs import toy
from test_solver import rect


class BoundAuditTests(unittest.TestCase):
    def test_second_center_excludes_direction_when_first_is_permissive(self):
        # Displace opposite sides of a nearly rectangular proposal in conflict with the manual rays.
        p = np.array([[-1.98, -1], [2.02, -1], [1.98, 1], [-2.02, 1]])
        s = toy(p, p)
        a = Anchor(s)
        a.pixelLimit[:] = 1e-5
        guarded = constrained_frame(s["frame"], a)
        self.assertFalse(excludes(s["frame"])["excluded"])
        self.assertTrue(excludes(guarded)["excluded"])

    def test_cartesian_and_endpoint_intersection_always_contains_constructed_point(self):
        rng = np.random.default_rng(12345)
        for _ in range(40):
            true = rect * rng.uniform(0.3, 3.0, size=(1, 2))
            true[:, 0] += rng.uniform(-1.0, 1.0)
            phi = rng.uniform(-np.pi, np.pi)
            true = true @ np.array([[np.cos(phi), np.sin(phi)], [-np.sin(phi), np.cos(phi)]])
            p = true + rng.uniform(-0.003, 0.003, true.shape)
            y = rng.uniform(0.4, 2.7, 4)
            y[0] = 1
            s = toy(p, true + 0.001, heights=y)
            a = Anchor(s)
            self.assertTrue(a.audit(true, y)["ok"])
            g = constrained_frame(s["frame"], a)
            check_witness(g, true)
            self.assertFalse(excludes(g)["excluded"])

    def test_interval_length_screen_keeps_constructed_short_wall(self):
        x = np.array([[-2.0, -1.0], [2.0, -1.0], [2.0, 0.9], [1.9, 0.9], [1.9, 1.0], [-2.0, 1.0]])
        s = toy(x, x)
        a = Anchor(s)
        g = constrained_frame(s["frame"], a)
        check_witness(g, x)
        left = np.array([[-1.0, 2.0, 0.9, 1.9, 1.0, -2.0]])
        self.assertTrue(length_compatible(g, left, left)[0])
        left[0, 3] = 1.0
        self.assertFalse(length_compatible(g, left, left)[0])

    def test_short_bounds_propagate_back_to_adjacent_wall_offsets(self):
        x = np.array([[-2.0, -1.0], [2.0, -1.0], [2.0, 0.9], [1.9, 0.9], [1.9, 1.0], [-2.0, 1.0]])
        a = Anchor(toy(x, x))
        f = constrained_frame(toy(x, x)["frame"], a)
        target = np.array([[-1.0, 2.0, 0.9, 1.9, 1.0, -2.0]])
        low = target.copy()
        high = target.copy()
        low[0, 3] = 1.5
        l, r = contract_lengths(f, low, high)
        self.assertGreater(l[0, 3], 1.86)
        self.assertLessEqual(l[0, 3], 1.9)
        self.assertTrue(np.all((l <= target) & (r >= target)))
        l, r = contract_lengths(f, -high, -low)
        self.assertLess(r[0, 3], -1.86)
        self.assertTrue(np.all((l <= -target) & (r >= -target)))


if __name__ == "__main__":
    unittest.main()
