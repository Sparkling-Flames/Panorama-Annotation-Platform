import copy
import unittest

import numpy as np

from evaluation import Layout, metrics, paired, reference_for, protection

SQUARE = [[-2, -2], [2, -2], [2, 2], [-2, 2]]


class EvaluationTests(unittest.TestCase):
    def setUp(self):
        self.ref = Layout(SQUARE, [2] * 4)

    def test_identical_shifted_and_zero_overlap(self):
        self.assertAlmostEqual(metrics(self.ref, self.ref)["q"], 100)
        other = Layout(np.array(SQUARE) + [1, 0], [2] * 4)
        a, b = metrics(self.ref, other), metrics(other, self.ref)
        self.assertAlmostEqual(a["iou"], 0.6)
        self.assertGreater(a["sb"], 0.0)
        self.assertAlmostEqual(a["sb"], b["sb"], places=10)
        self.assertEqual(metrics(Layout(np.array(SQUARE) + [5, 0], [2] * 4), self.ref)["q"], 0)
        with self.assertRaises(ValueError):
            Layout([SQUARE[i] for i in (0, 2, 1, 3)], [2] * 4)

    def test_nonuniform_heights_and_vertical_translation_are_different(self):
        raised = metrics(Layout(SQUARE, [2.2] * 4), self.ref)
        self.assertAlmostEqual(raised["hm"], 0.1)
        self.assertAlmostEqual(raised["hc"], 0)
        self.assertAlmostEqual(raised["q"], 100 / (1 + (0.1 / 0.8) ** 2))
        slope = metrics(Layout(SQUARE, [1.6, 1.6, 2.4, 2.4]), self.ref)
        self.assertAlmostEqual(slope["hm"], 0)
        self.assertAlmostEqual(slope["hc"], 0.2 * np.sqrt(2 / 3), places=6)
        self.assertAlmostEqual(slope["q"], 70.09346, places=4)

    def test_sampling_continuous_walls_and_axis_period(self):
        more = Layout([SQUARE[0], [0, -2], *SQUARE[1:]], [2] * 5)
        m = metrics(more, self.ref)
        self.assertLess(m["sb"], 1e-9)
        self.assertAlmostEqual(m["q"], 100)
        # A rhombus with directions +44 and +136 degrees folds across 45 degrees.
        t = np.deg2rad(44)
        rhombus = Layout(
            [[0, -np.sin(t)], [np.cos(t), 0], [0, np.sin(t)], [-np.cos(t), 0]], [2] * 4
        )
        self.assertAlmostEqual(metrics(rhombus, self.ref)["direction"], 1.0)

    def test_short_walls_and_height_identity(self):
        a = Layout([[-2, -1], [2, -1], [2, 0.8], [1.8, 0.8], [1.8, 1], [-2, 1]], [2] * 6)
        b = Layout([[-2, -1], [2, -1], [2, 0.8], [1.84, 0.8], [1.84, 1], [-2, 1]], [2] * 6)
        s = protection(a, b)
        self.assertEqual(s["shortCount"], 2)
        self.assertAlmostEqual(s["shortRatio"], 0.8)
        self.assertLess(s["bendRatio"], 0.9)
        self.assertGreater(s["bendRatio"], 0.75)
        self.assertEqual(s["heightMax"], 0)
        self.assertIsNone(protection(self.ref, self.ref)["shortRatio"])

    def test_missing_reference_never_resolved_by_filename_alone(self):
        s = {
            "image": "a",
            "members": [{"record": "rec-one", "person": "p"}, {"record": "rec-two", "person": "q"}],
        }
        inventory = {
            "rec-one": dict(
                worker_id="p", image_code="a", reference_id="target", reference_version="v"
            )
        }
        catalog = {
            ("target", "v"): dict(
                image_code="a", current_target=True, full_reference_available=True
            )
        }
        self.assertEqual(reference_for(s, inventory, catalog)[0], "missing-member")
        inventory["rec-two"] = dict(inventory["rec-one"], worker_id="q", reference_version="v0")
        self.assertEqual(reference_for(s, inventory, catalog)[0], "multiple-targets")
        inventory["rec-two"]["reference_version"] = "v"
        self.assertEqual(reference_for(s, inventory, catalog)[0], "ok")
        inventory["rec-two"]["worker_id"] = "z"
        self.assertEqual(reference_for(s, inventory, catalog)[0], "identity-mismatch")

    def test_paired_denominators_include_fallback_but_never_an_absent_ring_or_score(self):
        ok = lambda q: dict(status="ok", scores={"q": q})
        bad = dict(status="not-found")
        rows = [
            dict(image=str(i), methods=dict(M0=m, M1=a, M3=b))
            for i, (m, a, b) in enumerate(
                [
                    (ok(70), ok(74), ok(80)),
                    (ok(70), bad, ok(68)),
                    (ok(60), ok(62), bad),
                    (ok(77), bad, bad),
                    (bad, bad, bad),
                    (dict(status="ok"), bad, bad),
                ]
            )
        ]
        saved = copy.deepcopy(rows)
        self.assertEqual([r["q"] for r in paired(rows, "M3", "M1", "both")], [6])
        self.assertEqual([r["q"] for r in paired(rows, "M3", "M1", "fallback")], [6, -2, -2, 0])
        self.assertEqual([r["q"] for r in paired(rows, "M3", "M1", "added")], [-2])
        self.assertEqual(rows, saved)


if __name__ == "__main__":
    unittest.main()
