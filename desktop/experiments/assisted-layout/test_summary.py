import unittest

from summary_stats import summarize, contrasts, clean_case, build_report
from evaluation import SAVED


def case(name, group=0):
    m0 = dict(status="ok", scores={k: 0.5 for k in SAVED}, guards={"shortCount": int(group == 1)})
    x = dict(status="ok", scores={k: 0.6 for k in SAVED}) if group else dict(status="not-found")
    return dict(
        image=name,
        cohort="straighten",
        n=5,
        methods={"M0": m0, "M3": x, "M4-M": x},
        reason=None,
        applied=3,
        retained=3,
        changedGroups=False,
        originalCount=4,
        selectedCount=4,
        reference={"version": "v"},
        referenceStatus="ok",
        ledger=[],
        direct=[],
        support=[],
    )


class SummaryTests(unittest.TestCase):
    def test_cluster_uncertainty_resamples_entire_buildings(self):
        rows = [
            dict(image=image, iou=x, sb=-x) for image, x in [("a-1", 1), ("a-2", 1), ("b-1", -1)]
        ]
        result = summarize(rows)
        self.assertEqual(result["buildings"], 2)
        self.assertEqual(result["bothBetter"], 2)
        self.assertEqual(result["bothWorse"], 1)
        self.assertAlmostEqual(result["iou"]["mean"], 1 / 3)
        self.assertEqual(result["iou"]["loo"], [-1, 1])
        self.assertEqual(result["sb"]["interval"], [-1, 1])
        self.assertEqual(summarize(rows), result)
        self.assertIsNone(summarize(rows[:2])["sb"]["interval"])
        self.assertEqual(summarize([])["n"], 0)

    def test_failed_method_never_excluded_from_fallback_denominator(self):
        cases = [case("a-1"), case("b-2", 1)]
        results = contrasts(cases)
        self.assertEqual(results["M4-M/M0/both"]["n"], 1)
        self.assertEqual(results["M4-M/M0/fallback"]["n"], 2)
        self.assertAlmostEqual(results["M4-M/M0/fallback"]["iou"]["mean"], 0.05)
        self.assertEqual(results["M4-M/M3/both"]["iou"]["tie"], 1)
        self.assertEqual(results["M4-M/M3/short"]["n"], 1)
        self.assertEqual(results["M4-M/M3/long"]["n"], 0)

    def test_export_removes_raw_records_and_handles_no_submissions(self):
        row = case("a-1")
        row.update(
            members=[{"record": "private"}],
            ring={"pairs": []},
            ledger=[
                {
                    "id": "c1",
                    "sources": [
                        {"person": "private", "pair": "local", "f": [0, 0.2, 0.8], "m": None}
                    ],
                }
            ],
        )
        cleaned = clean_case(row)
        self.assertNotIn("private", str(cleaned))
        self.assertNotIn("members", cleaned)
        self.assertNotIn("ring", cleaned)
        self.assertEqual(
            build_report(dict(version="1", buildings=[], samples=[], calibration={}))["cohorts"], {}
        )


if __name__ == "__main__":
    unittest.main()
