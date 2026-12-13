import unittest
from evaluation import SAVED
from wall_stats import compare, guard_stats, combine


def entry(score):
    if score is None:
        return {"status": "fail"}
    return dict(status="ok", scores={k: score if k == "iou" else 1 - score for k in SAVED})


def row(name, value, old, base=0.5):
    return dict(
        image=name,
        reason=None,
        methods={"M0": entry(base), "guard-arc": entry(value), "M4-M": entry(old)},
    )


class SummaryTests(unittest.TestCase):
    def test_pair_denominators_cover_fallback_not_a_fake_zero_for_no_ring(self):
        rows = [
            row("a-1", 0.72, 0.70),
            row("a-2", 0.8, None),
            row("a-3", None, 0.45),
            row("b-1", None, None),
            row("b-2", None, None, None),
        ]
        r = compare(rows, "guard-arc", "M4-M")
        self.assertEqual(r["n"], 4)
        self.assertEqual(r["buildings"], 2)
        self.assertEqual(r["iou"]["tie"], 1)
        self.assertAlmostEqual(r["iou"]["mean"], 0.37 / 4)
        self.assertAlmostEqual(r["iou"]["equalBuilding"], 0.37 / 6)
        self.assertAlmostEqual(r["cells"]["both"]["iou"], 0.02)
        self.assertAlmostEqual(r["cells"]["oldOnly"]["contributionIou"], 0.05 / 4)
        self.assertEqual(r["cells"]["neither"]["n"], 1)
        self.assertAlmostEqual(sum(x["contributionIou"] for x in r["cells"].values()), 0.37 / 4)
        self.assertEqual(r["bothBetter"], 3)
        self.assertEqual(r["bothWorse"], 0)
        self.assertEqual(r["build"]["b"]["n"], 1)
        self.assertTrue(r["iou"]["loo"][0] <= 0.0000001)
        empty = compare(rows[-1:], "guard-arc", "M4-M")
        self.assertEqual(empty["n"], 0)

    def test_complementary_panels_are_paired_on_images_before_analysis(self):
        a = [row("a-1", 0.41, 0.40), row("a-2", 0.5, 0.45), row("b-1", 0.55, 0.4)]
        b = [row("b-1", 0.46, 0.40), row("a-1", 0.49, 0.50), row("a-2", None, None, None)]
        z = combine(a, b, "guard-arc", "M4-M")
        self.assertEqual(z["n"], 2)
        self.assertEqual(z["iou"]["tie"], 1)
        self.assertAlmostEqual(z["iou"]["mean"], 0.0525)

    def test_anchor_coverage_does_not_treat_missing_measurements_as_safe(self):
        x = [row("a-1", None, 0.55), row("a-2", 0.5, 0.56)]
        x[0]["methods"]["M0"]["movement"] = dict(
            pixels=4.5, ground=0.2, over4=1, over25=0, worsePx=0, worseGround=0, shortOK=True
        )
        r = guard_stats(x, "guard-arc")
        self.assertEqual(r["measured"], 1)
        self.assertEqual(r["over"], 1)
        self.assertEqual(r["regressed"], 0)


if __name__ == "__main__":
    unittest.main()
