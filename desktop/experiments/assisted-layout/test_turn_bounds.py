import unittest
import numpy as np
from turn_bounds import bounds, screen
from test_solver import image, rect
from test_arcs import toy


class AngleBoundsTests(unittest.TestCase):
    def test_individual_endpoint_disks_are_larger_than_one_disk_after_pairing(self):
        p = np.array([[-1.0, -1.0], [1.0, -1.0], [1.0, 1.0]])
        uv = image(p, np.full(3, 2.0))[None, :, :]
        u = 1 / np.sqrt(19.0)
        dv = np.sqrt(1 - u**2)
        uv[0, :, 0] += np.array([-1 - u, 0, 1 + u]) / 2048
        uv[0, :, 2] += np.array([dv, -1, dv]) / 512
        self.assertGreater(np.hypot(0.5 * (1 + u), dv), 1.15)
        d, b = bounds(uv, 1.0)
        self.assertLessEqual(abs(d[0]), b[0])

    def test_independent_top_bottom_directions_and_wrap_branch(self):
        rng = np.random.default_rng(51024)
        n = 4096
        corners = rect[:3][None, :, :] * rng.uniform(0.1, 4, (n, 1, 2))
        v = image(corners.reshape(-1, 2), np.full(3 * n, 1.8)).reshape(n, 3, 3)
        t, b = rng.uniform(0, 2 * np.pi, (2, n, 3))
        v[:, :, 0] = (v[:, :, 0] + (np.cos(t) + np.cos(b)) / 2048) % 1
        v[:, :, 1] += np.sin(t) / 512
        v[:, :, 2] += np.sin(b) / 512
        value, limit = bounds(v, 1.0)
        self.assertTrue(np.all(abs(value) <= limit + 1e-11))
        spans = np.zeros((n, 3))
        spans[:, 1] = 0.499
        self.assertTrue(np.isinf(bounds(v, 1.0, spans)[1]).all())

    def test_exact_right_angle_with_feasible_perturbations_is_never_rejected(self):
        rng = np.random.default_rng(20261213)
        n = 2048
        p = np.broadcast_to(rect[:3], (n, 3, 2)).copy()
        p *= rng.uniform(0.3, 4.0, size=(n, 1, 2))
        phi = rng.uniform(-np.pi, np.pi, n)
        c, t = np.cos(phi), np.sin(phi)
        rot = np.stack((c, t, -t, c), axis=-1).reshape(n, 2, 2)
        p = p @ rot
        v = image(p.reshape(-1, 2), np.full(n * 3, 2)).reshape(n, 3, 3)
        theta = rng.uniform(0, 2 * np.pi, (n, 3))
        v[:, :, 0] = (v[:, :, 0] + np.cos(theta) / 1024) % 1.0
        v[:, :, 2] += np.sin(theta) / 512
        d, b = bounds(v, 1.0)
        self.assertTrue(np.all(np.abs(d) <= b + 1e-11))
        self.assertTrue((b > 0).all())

    def test_interval_contains_random_changes_and_is_rotation_invariant(self):
        rng = np.random.default_rng(422)
        points = rng.uniform(-2, 2, (1000, 3, 2))
        v = image(points.reshape(-1, 2), np.full(3000, 1.9)).reshape(-1, 3, 3)
        d, b = bounds(v, 1.0)
        moved = v.copy()
        moved[:, :, 0] = (moved[:, :, 0] + 0.398) % 1
        a, x = bounds(moved, 1.0)
        np.testing.assert_allclose(x, b, rtol=1e-12)
        np.testing.assert_allclose(a, d, rtol=1e-12, atol=1e-12)
        for _ in range(8):
            direction = rng.uniform(-np.pi, np.pi, (1000, 3))
            changed = v.copy()
            changed[:, :, 0] += np.cos(direction) / 1024
            changed[:, :, 2] += np.sin(direction) / 512
            updated, _ = bounds(changed, 0.0)
            self.assertTrue(np.all(abs(updated - d) <= b + 1e-12))
        v[:, 1, 2] = 0.500000001
        self.assertTrue(np.isinf(bounds(v, 1.0)[1]).all())

    def test_warning_requires_compatible_manual_triples_and_does_not_change_votes(self):
        shape = rect.copy()
        shape[1:3, 0] += [-0.4, 0.4]
        s = toy(shape, shape)
        s["n"] = 5
        for g in s["ledger"]:
            g["manualTurn"] = list(range(5))
        a = screen(s)
        self.assertTrue(a["flag"])
        self.assertEqual(a["checked"], 4)
        self.assertTrue(a["corners"][1]["flag"])
        self.assertFalse(a["corners"][0]["flag"])
        self.assertEqual(a["corners"][1]["n"], 5)
        for g in s["ledger"]:
            g["manualTurn"] = [0, 1]
        self.assertFalse(screen(s)["flag"])
        s["ledger"][0]["manualTurn"] = [0, 0, 1]
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            screen(s)


if __name__ == "__main__":
    unittest.main()
