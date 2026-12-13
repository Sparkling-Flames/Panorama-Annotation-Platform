import unittest
from copy import deepcopy
from test_construction import examples
from review import prepare, run_case, finalize
from pipeline import desktop
from social_report import demonstration, case_totals, paired, check_strip
from consensus_results import compact


class SocialReportTest(unittest.TestCase):
    def test_motion_unknown_is_not_a_geometry_exclusion(self):
        from social_report import barriers

        motions = [
            dict(stage="motion", image="one", n=6, structure=3, quota=4, reason="unresolved"),
            dict(stage="motion", image="two", n=6, structure=5, quota=4, reason="unresolved"),
            dict(stage="motion", image="three", n=6, structure=2, quota=4, reason="excluded"),
        ]
        sources = [
            dict(
                image=r["image"],
                diagnosis=dict(
                    code=r["reason"],
                    ordinary=dict(excluded=r["image"] == "three"),
                    dual=dict(excluded=False),
                ),
            )
            for r in motions
        ]
        out = barriers(motions, sources)
        self.assertEqual((out["geometry"], out["insufficient"], out["possible"]), (1, 1, 1))
        with self.assertRaises(ValueError):
            sources[2]["diagnosis"]["ordinary"]["excluded"] = False
            barriers(motions, sources)

    def test_guard_audit_keeps_all_failures_without_conflating_bounds_and_choices(self):
        from social_report import tolerances

        ids = [("whole", 4), ("guard", 4), ("partial", 2), ("guard", 4), ("motion", None)]
        cases = [
            dict(image=str(i), stage=s, n=5, structure=m, quota=3) for i, (s, m) in enumerate(ids)
        ]
        recs = {}
        for i, (status, low, high, chosen) in enumerate(
            (
                ("passed", 0.4, 0.6, 0.91),
                ("excluded", 1.04, 1.2, None),
                ("structure", None, None, None),
                ("unresolved", 0.94, 1.03, None),
            )
        ):
            recs[str(i)] = dict(
                n=5,
                same=ids[i][1],
                quota=3,
                passed=i == 0,
                status=status,
                lower=low,
                upper=high,
                chosen=chosen,
                initial=low,
                refined=low,
                known=1,
                rounds=0,
                verified=0,
                timeouts=0,
                witness=[[0, 1]],
            )
        out = tolerances(cases, recs)
        self.assertAlmostEqual(cases[0]["tolerance"]["chosen"], 0.91)
        self.assertNotIn("witness", cases[1]["tolerance"])
        self.assertNotIn("tolerance", cases[4])
        self.assertEqual(out["count"], 4)
        self.assertEqual(out["unresolved"], 1)
        self.assertEqual(out["structure"], 1)
        level = next(r for r in out["grid"] if r["at"] == 0.75)
        self.assertEqual((level["chosen"], level["feasible"], level["ceiling"]), (0, 1, 1))
        with self.assertRaises(ValueError):
            tolerances(cases, {k: v for k, v in recs.items() if k != "2"})
        recs["3"]["status"] = "excluded"
        with self.assertRaises(ValueError):
            tolerances(cases, recs)

    @classmethod
    def setUpClass(cls):
        s = examples()[0]
        s.update(image="fake-1", cohort="straighten")
        a = prepare(s)
        q = run_case(a["input"])
        v = desktop("audit", payload=[dict(ring=s["ring"], proposals=q["proposals"])])[0]
        cls.row = finalize(s, a, q, v)
        cls.row.update(turn=dict(flag=False), manualChanged=False, changes=[])

    def test_report_distinguishes_geometry_coverage_from_person_and_round_trip(self):
        t = deepcopy(self.row)
        one = compact(t)
        check_strip(one)
        self.assertEqual(len(one["people"]), 3)
        self.assertNotIn("ballots", one)
        self.assertNotIn("reviewer", str(one))
        self.assertNotIn("A-room", str(one))
        x = case_totals([t])
        self.assertEqual(x["closed"], 1)
        self.assertEqual(x["strict"], 1)
        self.assertEqual(x["proposed"], 1)
        self.assertEqual(x["protected"], int(t["selected"]["cost"] <= 1.000001))
        bad = deepcopy(t)
        bad.update(image="b-2", selected=None, status="review", needsReview=True, reason="oblique")
        u = case_totals([bad, t])
        self.assertEqual((u["eligible"], u["closed"], u["strict"]), (2, 2, 1))
        self.assertEqual(paired([bad, t], "post")["n"], 1)
        self.assertEqual(paired([bad, t], "unavailable")["n"], 0)

    def test_no_original_ids_or_private_keys(self):
        for entry in (
            {"inner": [{"record": "p1"}]},
            {"manualSpan": [1]},
            {"top": {"u": 0.1}},
            {"people": [{"revision": "q"}]},
        ):
            with self.assertRaises(ValueError):
                check_strip(entry)

    def test_same_input_counterexample_uses_actual_projected_l1_distances(self):
        ex = demonstration()
        self.assertEqual(len(ex["teams"]), 2)
        self.assertTrue(all(d > 0 for d in ex["teams"][0]["delta"]))
        self.assertTrue(all(d < 0 for d in ex["teams"][1]["delta"]))
        self.assertTrue(all(p["right"] < 1e-8 for p in ex["plans"]))
        self.assertEqual(ex["votes"], [3, 3, 3, 3])


if __name__ == "__main__":
    unittest.main()
