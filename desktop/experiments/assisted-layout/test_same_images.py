import unittest
from same_images import paired_images, measure, MODELS
from test_solver import rect


class SameImagesTests(unittest.TestCase):
    def test_one_set_of_images_and_same_folds_for_every_target(self):
        def result(name, step):
            return dict(
                image=name,
                count=3,
                values={
                    k: {m: [step, 0] if m == "guard-arc" else [0, 0] for m in MODELS}
                    for k in ("fullRef", "fullOther", "heldRef", "heldOther", "heldHuman")
                },
            )

        rows = [result("a-1", 0.2), result("b-1", -0.1)]
        v = paired_images(rows, "guard-arc", "M0")
        self.assertEqual(v["fullRef"]["n"], 2)
        self.assertEqual(v["heldRef"]["folds"], 6)
        self.assertAlmostEqual(v["heldRef"]["iou"]["mean"], 0.05)
        del rows[0]["values"]["fullRef"]["guard-arc"]
        with self.assertRaises(ValueError):
            paired_images(rows, "guard-arc", "M0")

    def test_shared_geometry_in_multiple_folds_still_contributes_to_each_fold(self):
        q = dict(xy=rect.tolist(), heights=[1.6, 1.7, 1.6, 1.9])
        z = dict(xy=(rect + 0.2).tolist(), heights=q["heights"])
        layouts = {m: q for m in MODELS}
        a = measure(("a-1", layouts, [(layouts, q), (layouts, z)], q, [q]))
        self.assertEqual(a["count"], 2)
        self.assertAlmostEqual(a["values"]["heldRef"]["M0"][0], 1.0)
        self.assertTrue(a["values"]["heldHuman"]["M0"][0] < 1.0)
        self.assertAlmostEqual(a["values"]["heldOther"]["M4-M"][1], 0.0)


if __name__ == "__main__":
    unittest.main()
