import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from delivery import save, embed
from summary_stats import build_report
from test_summary import case


class ExportTests(unittest.TestCase):
    def test_inline_payload_cannot_close_its_data_tag(self):
        sample = {"image": "</script><img src=x>", "text": "角度"}
        encoded = embed(sample)
        self.assertNotIn("<", encoded)
        self.assertEqual(json.loads(encoded), sample)

    def test_failed_candidates_stay_empty_in_csv_and_report_is_local(self):
        with TemporaryDirectory() as root:
            sample = case("r-2")
            data = build_report(
                dict(version="v", buildings=["r"], calibration={}, samples=[sample])
            )
            save(data, Path(root))
            with (Path(root) / "cases.csv").open(encoding="utf-8-sig", newline="") as f:
                records = list(csv.DictReader(f))
            self.assertEqual(len(records), 3)
            m = next(r for r in records if r["method"] == "M4-M")
            self.assertEqual(m["iou"], "")
            self.assertEqual(float(m["fallback_iou"]), 0.5)
            self.assertEqual(m["status"], "not-found")
            html = (Path(root) / "report.html").read_text(encoding="utf-8")
            self.assertNotIn("<!--RESULTS-->", html)
            self.assertNotIn("<script src=", html)
            self.assertIn('"image":"r-2"', html)
            self.assertTrue((Path(root) / "contrasts.csv").exists())
            self.assertEqual(
                json.loads((Path(root) / "results.json").read_text(encoding="utf8")), data
            )


if __name__ == "__main__":
    unittest.main()
