import unittest
import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import numpy as np

from vote_analysis import route, motion, panel, pack, save_votes
from evaluation import SAVED


def base(xy, score=0.75):
    return dict(
        status="ok",
        xy=np.asarray(xy).tolist(),
        heights=[2.0] * len(xy),
        scores={k: score for k in SAVED},
    )


def example(name):
    m = base([[-1, -1], [1, -1], [1, 1], [-1, 1]])
    n = base([[-1, -1], [1, -1], [1, 1], [-1, 1]], 0.80)
    links = dict(changed=False, pairs=[0, 1, 2, 3], exact=[True] * 4, events=[])
    return dict(
        image=name,
        n=5,
        cohort="straighten",
        trace={},
        final=[],
        matched=[],
        hf=links,
        hv=links,
        fv=links,
        routes=dict(H=m, F=m, FJ=m, V=n, VJ=n),
    )


class VoteAnalysisTests(unittest.TestCase):
    def test_review_diagnostic_keeps_missing_separate_and_does_not_censor_large_improvements(self):
        a, b, c, d = map(example, ["a-1", "b-1", "c-1", "d-1"])
        b["routes"]["FJ"] = dict(status="coverage")
        b["fv"] = {**b["fv"], "changed": True}
        for sample, score in [(a, 0.61), (c, 0.81)]:
            sample["routes"]["FJ"] = base([[-1.3, -1], [1, -1], [1, 1], [-1, 1]], score)
        stats = panel([a, b, c, d])
        review = stats["review"]
        self.assertEqual(review["shifted"], 2)
        self.assertEqual(review["flagged"], 3)
        self.assertEqual(review["overlap"], 0)
        self.assertEqual(review["strata"]["motion"]["tails"]["2"], [1, 1])
        self.assertEqual(review["strata"]["membership"]["paired"], 0)
        self.assertEqual(stats["paired"]["FJ/H/all"]["n"], 3)
        self.assertEqual(review["worst"], "a-1")

    def test_delivery_separates_changed_votes_from_missing_and_never_scores_a_missing_ring(self):
        team = example("r-1")
        support = [dict(id="c" + str(i), n=4) for i in range(4)]
        team.update(
            hand=support,
            final=support[:-1],
            matched=support,
            finalDirect=[],
            matchedDirect=[4] * 4,
            handDirect=[4] * 4,
            referenceStatus="ok",
        )
        event = dict(
            left="c3",
            right="c5",
            leftCount=4,
            rightCount=2,
            shared=2,
            leftIn=True,
            rightIn=False,
            match=False,
        )
        team["hf"] = {**team["hf"], "events": [event], "changed": True}
        team["routes"]["F"] = team["routes"]["FJ"] = dict(status="corners", result="missing")
        out = {"cohorts": {"straighten": panel([team])}}
        with TemporaryDirectory() as root:
            p = Path(root)
            save_votes(out, p)

            def read(name):
                with (p / name).open(encoding="utf-8-sig", newline="") as f:
                    return list(csv.DictReader(f))

            rows = read("paths.csv")
            self.assertEqual(len(rows), 5)
            r = next(t for t in rows if t["route"] == "FJ")
            self.assertEqual(
                (r["status"], r["selected"], r["iou"], r["maxPx"]), ("corners", "3", "", "")
            )
            self.assertEqual(read("changes.csv")[0]["shared"], "2")
            self.assertTrue(any(t["match"] == "no-ring" for t in read("walls.csv")))
            self.assertTrue((p / "vote-contrasts.csv").exists())
            self.assertEqual(json.loads((p / "votes.json").read_text(encoding="utf-8")), out)
            self.assertNotIn("<!--RESULTS-->", (p / "votes.html").read_text(encoding="utf-8"))

    def test_failed_fit_keeps_own_branch_or_explicit_absence(self):
        square = base([[-1, -1], [1, -1], [1, 1], [-1, 1]])
        s = {"methods": {"M0": square, "M4-M": {"status": "not-found"}}}
        r = route(s, joint=True)
        self.assertEqual(r["result"], "kept")
        self.assertEqual(r["scores"], square["scores"])
        self.assertEqual(r["reason"], "not-found")
        s["methods"]["M0"] = {"status": "coverage"}
        missing = route(s, joint=True)
        self.assertEqual(missing["result"], "missing")
        self.assertNotIn("scores", missing)

    def test_tracking_short_wall_uses_ids_across_reversal_not_nearest_geometry(self):
        xy = [[-2, -1], [2, -1], [2, 0.8], [1.8, 0.8], [1.8, 1], [-2, 1]]
        p = np.array(xy)
        q = p.copy()
        q[[3, 4], 0] = 1.66
        corr = dict(pairs=[5, 4, 3, 2, 1, 0], exact=[True] * 6)
        result = motion(base(p), base(q[::-1]), corr)
        self.assertEqual(result["matchedEdges"], 6)
        self.assertEqual(result["shortBefore"], 2)
        self.assertEqual(result["shortUnpaired"], 0)
        self.assertEqual(result["shortToLong"], 1)
        self.assertAlmostEqual(result["maxGround"], 0.14)
        corr["pairs"][3] = -1
        r = motion(base(p), base(q[::-1]), corr)
        self.assertEqual(r["shortUnpaired"], 2)
        self.assertEqual(r["matchedEdges"], 4)
        self.assertAlmostEqual(r["maxGround"], 0.14)

    def test_seam_shift_and_missing_layout_do_not_create_measurements(self):
        a = base([[-1, -1], [1, -1], [1, 1], [-0.001, 1]])
        b = base([[-1, -1], [1, -1], [1, 1], [0.001, 1]])
        match = dict(pairs=[0, 1, 2, 3], exact=[True] * 4)
        self.assertLess(motion(a, b, match)["maxPx"], 0.4)
        self.assertIsNone(motion(a, dict(status="coverage"), match)["maxPx"])

    def test_full_counts_and_common_scores_never_drop_or_zero_fill_a_lost_ring(self):
        one, two = example("a-1"), example("b-1")
        two["routes"]["F"] = two["routes"]["FJ"] = dict(status="corners")
        report = panel([one, two])
        self.assertEqual(report["attempts"], 2)
        self.assertEqual(report["common"], 1)
        self.assertEqual(report["paths"]["FJ"]["lost"], 1)
        self.assertEqual(report["paths"]["VJ"]["valid"], 2)
        self.assertEqual(report["paired"]["VJ/H/all"]["n"], 2)
        self.assertEqual(report["paired"]["VJ/H/common"]["n"], 1)
        self.assertAlmostEqual(report["paired"]["VJ/H/common"]["iou"]["mean"], 0.05)
        self.assertEqual(report["paired"]["VJ/FJ/all"]["n"], 1)
        self.assertEqual(report["paired"]["VJ/FJ/all"]["iou"]["wins"], 1)

    def test_roster_and_reference_mismatches_are_fatal(self):
        s = dict(
            members=[dict(record="1", person="A", revision="v")],
            reference={"id": "t", "version": "1"},
        )
        with self.assertRaisesRegex(ValueError, "roster"):
            pack(s, {**s, "members": [dict(record="1", person="A", revision="other")]})
        with self.assertRaisesRegex(ValueError, "reference"):
            pack(s, {**s, "reference": {"id": "t", "version": "2"}})

    def test_largest_iou_case_sensitivity_drops_the_same_pair_for_both_metrics(self):
        small, big = example("a-1"), example("a-2")
        big["routes"]["VJ"]["scores"]["iou"] = 0.43
        big["routes"]["VJ"]["scores"]["sb"] = 2.0
        d = panel([small, big])["leverage"]["VJ/FJ"]
        self.assertEqual(d["image"], "a-2")
        self.assertAlmostEqual(d["iou"], -0.32)
        self.assertAlmostEqual(d["without"]["sb"], 0.05)
        self.assertAlmostEqual(d["without"]["iou"], 0.05)
        self.assertEqual(d["n"], 1)


if __name__ == "__main__":
    unittest.main()
