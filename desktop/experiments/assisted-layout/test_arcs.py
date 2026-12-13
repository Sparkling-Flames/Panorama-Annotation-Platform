"""Geometric invariants independent of historical drawings and references."""
import unittest

import numpy as np
from scipy.optimize._numdiff import approx_derivative

from solver import Room, unit_vectors
from test_solver import trial, image, rect, off
from arcs import assemble, arc_gram, ArcLoss, Design, normals


def toy(p=off, target=rect, n=5, heights=None):
    s = trial(p, limit=7.0, truth=target)
    h = np.asarray(heights if heights is not None else s["frame"]["heights"])
    s["frame"]["heights"] = h.tolist()
    for i, (g, raw, final) in enumerate(zip(s["ledger"], image(target, h), image(p, h))):
        g["direct"] = list(range(n))
        g["manualDirect"] = list(range(n))
        g["sources"] = [dict(person=j, m=raw.tolist(), f=final.tolist()) for j in range(n)]
    return s


class ArcTests(unittest.TestCase):
    def test_closed_form_equals_dense_uniform_arc_and_correction_is_bounded(self):
        # Long arcs, seams and almost coincident endpoints. Compare independent quadrature.
        for width in (0.0001, 0.2, 1.7, 2.8, np.pi - 1e-4):
            a = np.array([[1.0, 0.0, 0.0]])
            b = np.array([[np.cos(width), np.sin(width), 0.0]])
            raw, corrected = arc_gram(a, b)
            t = (np.arange(16384) + 0.5) * width / 16384
            q = np.column_stack((np.cos(t), np.sin(t), np.zeros(len(t))))
            np.testing.assert_allclose(raw[0], q.T @ q / len(q), atol=1e-9, rtol=1e-8)
            end = (a.T @ a + b.T @ b) / 2
            self.assertGreaterEqual(np.min(np.linalg.eigvalsh(end - corrected[0])), -2e-12)
            self.assertGreaterEqual(np.min(np.linalg.eigvalsh(corrected[0])), -2e-12)
            raw2, corrected2 = arc_gram(b, a)
            np.testing.assert_allclose(raw2, raw)
            np.testing.assert_allclose(corrected2, corrected)
        with self.assertRaises(ValueError):
            arc_gram(a, -a)

    def test_direct_support_conserves_person_corner_mass(self):
        s = toy()
        s["ledger"][1]["manualDirect"].remove(2)
        d = assemble(s)
        self.assertEqual(len(d.edge), 19)
        self.assertEqual(d.weights.sum() + 0.5 * len(d.edge), 20)
        np.testing.assert_array_equal(d.weights.reshape(4, 5)[:, 2], [0.5, 0.75, 0.75, 0.5])
        self.assertTrue((d.weights >= 0.5).all())
        s["ledger"][1]["manualDirect"].append(6)
        with self.assertRaisesRegex(ValueError, "evidence"):
            assemble(s)
        s = toy()
        s["ledger"][0]["sources"][1]["person"] = 0
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            assemble(s)

    def test_along_line_disjoint_segments_cannot_gain_wall_weight(self):
        s = toy(rect, rect)
        offset = rect + np.array([6.0, 0.0])
        for i, point in enumerate(image(offset, np.asarray(s["frame"]["heights"]))):
            s["ledger"][i]["sources"][0]["m"] = point.tolist()
        d = assemble(s)
        self.assertEqual(d.skipped, 2)
        self.assertAlmostEqual(d.weights[0], 0.75)
        # Missing provenance disables manual fitting. Do not substitute a final endpoint.
        s["ledger"][0]["sources"][0]["m"] = None
        self.assertIsNone(assemble(s))

    def test_analytic_gradients_and_minimum_with_nonuniform_heights(self):
        s = toy()
        room = Room(s["frame"])
        d = assemble(s)
        for loss in ["huber", "cauchy"]:
            for variant in ["none", "arc", "raw", "line"]:
                for ray in ["both", "profile", "floor"]:
                    obj = ArcLoss(d, Design(ray=ray, loss=loss, wall=variant))

                    def score(u):
                        p, j, _ = room.coordinates(u)
                        return obj(p, j)

                    u = room.start + np.linspace(-0.37, 0.5, len(room.start))
                    v, g = score(u)
                    self.assertTrue(v > 0)
                    np.testing.assert_allclose(
                        g, approx_derivative(lambda a: score(a)[0], u).ravel(), rtol=4e-5, atol=2e-6
                    )
                    p0, j0, _ = room.coordinates(room.seed(rect))
                    self.assertLess(obj(p0, j0)[0], 1e-13)
        normals0, _ = normals(p0, j0)
        q, _ = unit_vectors(p0, -np.ones(len(p0)))
        np.testing.assert_allclose(np.sum(normals0 * q, axis=1), 0, atol=1e-12)

    def test_ceiling_disagreement_cannot_pull_profile_floor(self):
        ideal = rect / np.abs(rect) * 8 / np.sqrt(2)
        observed = ideal.copy()
        observed[:, 0] += 0.001 * np.sign(ideal[:, 1])
        s = toy(observed, observed, heights=np.full(4, 2.0))
        for g, pair in zip(s["ledger"], image(observed, np.full(4, 1.85))):
            for t in g["sources"][3:]:
                t["m"] = pair.tolist()
        d = assemble(s)
        u = np.zeros((4, 2, 1))
        both = ArcLoss(d, Design(ray="both"))
        orth = ArcLoss(d, Design(ray="profile"))
        larger = ideal * (8.088684 / 8.0)
        self.assertLess(both(larger, u)[0], both(ideal, u)[0])
        self.assertGreater(orth(larger, u)[0], orth(ideal, u)[0])

    def test_pair_budget_has_no_artificial_gain_from_repeat_or_order(self):
        s = toy()
        for g in s["ledger"]:
            g["manualDirect"] = []
        p = np.array(s["frame"]["xy"])
        j = np.zeros((len(p), 2, 1))
        score = lambda data, wall: ArcLoss(assemble(data), Design(wall=wall))(p, j)[0]
        self.assertAlmostEqual(score(s, "arc"), score(s, "none"))
        dup = toy(n=10)
        for g in dup["ledger"]:
            g["sources"].reverse()
        self.assertAlmostEqual(score(dup, "arc"), score(toy(), "arc"))

    def test_local_scales_are_manual_only_and_do_not_invent_precision_from_two_votes(self):
        s = toy()
        for g in s["ledger"]:
            for t, dx in zip(g["sources"], [-0.04, -0.02, 0.0, 0.02, 0.04]):
                t["m"][1] += dx
        d = assemble(s)
        np.testing.assert_allclose(d.endpointScale[:, 0], 0.02 * np.pi, atol=1e-10)
        np.testing.assert_allclose(d.endpointScale[:, 1], np.pi / 512, atol=1e-10)
        # F changes the admissible domain but cannot fake high precision of M.
        for g in s["ledger"]:
            for t in g["sources"]:
                t["f"] = [0.5, 0.4, 0.7]
        np.testing.assert_allclose(d.endpointScale, assemble(s).endpointScale)
        self.assertTrue(np.allclose(assemble(toy(n=2)).endpointScale, np.pi / 180))

    def test_adaptive_loss_and_gradient_share_the_same_per_corner_scales(self):
        s = toy()
        for g in s["ledger"]:
            for t, dx in zip(g["sources"], [-0.03, -0.01, 0.0, 0.01, 0.03]):
                t["m"][1] += dx
        d = assemble(s)
        room = Room(s["frame"])
        for scale in ("pair", "endpoint"):
            obj = ArcLoss(d, Design(scale=scale))

            def score(u):
                p, j, _ = room.coordinates(u)
                return obj(p, j)

            u = room.start + 0.15
            np.testing.assert_allclose(
                score(u)[1],
                approx_derivative(lambda x: score(x)[0], u).ravel(),
                rtol=8e-5,
                atol=2e-6,
            )


if __name__ == "__main__":
    unittest.main()
