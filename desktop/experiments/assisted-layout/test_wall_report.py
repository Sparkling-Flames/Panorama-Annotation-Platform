import unittest
from wall_report import observation_decomposition, measure_case, validate_sources, building_signs
from test_arcs import toy
from evaluation import SAVED
from test_solver import rect


def fixture(i, value):
    keys = ("M0", "guard-M3", "guard-A", "guard-H")
    s = toy(rect, rect)

    def pred(v):
        return dict(
            status="ok",
            xy=rect.tolist(),
            heights=s["frame"]["heights"],
            scores={k: v for k in SAVED},
        )

    s["methods"] = {k: pred(value + t * 0.03) for t, k in enumerate(keys)}
    s.update(
        before=pred(value),
        image=i,
        n=5,
        referenceStatus="ok",
        reference={"id": "ref", "version": "v1"},
        applied=3,
        originalCount=4,
        selectedCount=4,
        changedGroups=False,
        originalStatus="ok",
        reason=None,
        hf=dict(pairs=[0, 1, 2, 3], exact=[True] * 4),
        trace=dict(mixed=0),
        support=[5] * 4,
        direct=[5] * 4,
        retained=3,
    )
    return s


class WallReportTests(unittest.TestCase):
    def test_only_informative_building_directions_count_and_smaller_error_is_better(self):
        q = dict(
            build={
                str(i): {
                    "iou": 0.02 if i < 5 else 0.0,
                    "sb": -0.01 if i < 4 else 0.02 if i == 4 else 0.0,
                }
                for i in range(7)
            }
        )
        a = building_signs(q, "iou")
        self.assertEqual((a["wins"], a["losses"], a["ties"]), (5, 0, 2))
        self.assertAlmostEqual(a["twoSided"], 0.0625)
        b = building_signs(q, "sb")
        self.assertEqual((b["wins"], b["losses"], b["ties"]), (4, 1, 2))
        self.assertAlmostEqual(b["twoSided"], 0.375)
        self.assertIsNone(building_signs({"build": {}}, "sb")["twoSided"])

    def test_common_denominator_and_telescoping_source_contrast(self):
        s = fixture("a-1", 0.6)
        t = fixture("b-1", 0.4)
        t["methods"]["guard-A"] = {"status": "not-found"}
        w = observation_decomposition([s, t])
        self.assertEqual(w["n"], 2)
        self.assertAlmostEqual(w["iou"]["switch"], 0.0)
        self.assertAlmostEqual(w["iou"]["distribution"], 0.06)
        self.assertAlmostEqual(w["iou"]["total"], 0.06)
        self.assertEqual(w["allConverged"], 1)

    def test_failed_and_missing_scores_are_separate_from_fallback(self):
        s = fixture("a-1", 0.6)
        s["methods"]["guard-H"] = {"status": "not-found"}
        s["diagnostic"] = {"base": {"excluded": True}}
        item = measure_case(s, "guard-H")
        self.assertIsNone(item["fit_iou"])
        self.assertEqual(item["delivered_iou"], 0.6)
        self.assertEqual(item["result"], "kept")
        self.assertEqual(item["diagnosis"], "excluded")
        s["methods"]["M0"] = {"status": "coverage"}
        out = measure_case(s, "guard-H")
        self.assertIsNone(out["delivered_iou"])
        self.assertEqual(out["result"], "missing")

    def test_panels_must_match_buildings_teams_and_fixed_reference(self):
        a = fixture("a-1", 0.6)
        b = fixture("b-1", 0.5)
        validate_sources({"development": {"straighten": [a]}, "reserved": {"straighten": [b]}})
        with self.assertRaises(ValueError):
            validate_sources({"development": {"straighten": [a]}, "reserved": {"straighten": [a]}})
        with self.assertRaises(ValueError):
            validate_sources(
                {
                    "development": {"straighten": [a], "range": [{**a, "n": 4}]},
                    "reserved": {"straighten": [b]},
                }
            )


if __name__ == "__main__":
    unittest.main()
