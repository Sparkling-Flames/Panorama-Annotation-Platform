import unittest
from copy import deepcopy
from test_construction import examples
from pipeline import desktop
from standalone import independent, search
from replay_whole import finish
from review import prepare
from consensus_results import merge, layouts, verify, rollup, paired_proportions


class IntegratedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        s = deepcopy(examples()[0])
        s.update(cohort="straighten", image="trial-1")
        q, b = independent(s)
        job = search((q, b))
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=job["requests"])])[0]
        v = finish(q, b, job, checks)
        v.update(
            summary=dict(
                image=s["image"],
                n=s["n"],
                count=s["selectedCount"],
                changed=False,
                cohort=s["cohort"],
                applied=s["applied"],
            )
        )
        for p in v["people"]:
            p.update(category="same", contour=dict(origin=0.0, direct=0.0))
        t = prepare(s)["public"]
        t.update(changedGroups=False, turn=dict(flag=False), status="candidate", needsReview=False)
        cls.row = t
        cls.direct = v

    def test_export_only_whole_with_original_seat_and_corner_links(self):
        t = deepcopy(self.row)
        v = deepcopy(self.direct)
        verify(t, v)
        merged = merge(t, v)
        self.assertEqual(merged["people"][1]["seat"], 2)
        self.assertIn("peerF", merged["people"][1]["marks"][0])
        self.assertNotIn("plans", merged)
        out = layouts([merged])
        self.assertEqual(len(out), int(v["grade"] == "whole"))
        if out:
            from social_report import build_layouts, check_strip

            bundle = build_layouts(
                dict(version="test", algorithm=dict(version="corner-1"), condition="straighten"),
                [merged],
            )
            check_strip(bundle)
            self.assertEqual(bundle["method"]["selection"], "mean-personal-maximum-regret")
            self.assertTrue(bundle["simulation"])
            self.assertEqual(bundle["items"][0]["status"], "research-candidate")
            self.assertFalse(bundle["method"]["uniformHeight"])
            self.assertEqual(
                bundle["items"][0]["wholeSeats"],
                [p["seat"] for p in merged["people"] if p["backs"]],
            )
            self.assertEqual(len(out[0]["votes"][0]), 3)
            self.assertEqual(out[0]["votes"][0][0][0], 1)
            self.assertEqual(out[0]["heights"], t["original"]["heights"])
            wrong = deepcopy(merged)
            wrong["people"][0]["marks"][0]["traceable"] = False
            self.assertRaises(ValueError, layouts, [wrong])
        bad = deepcopy(v)
        bad["summary"]["count"] += 1
        self.assertRaises(ValueError, verify, t, bad)
        bad = deepcopy(v)
        bad["summary"]["cohort"] = "range"
        self.assertRaises(ValueError, verify, t, bad)
        bad = deepcopy(t)
        bad["people"][0]["marks"][0].update(baseError=700.0, baseToolError=700.0)
        self.assertRaises(ValueError, merge, bad, v)
        bad = deepcopy(v)
        bad["people"][0]["corners"][1]["corner"] = 1
        self.assertRaises(ValueError, merge, t, bad)
        bad = deepcopy(v)
        bad["entry"]["proof"]["uv"][1][0] += 0.1
        self.assertRaises(ValueError, verify, t, bad)

    def test_local_review_separates_wrapped_motion_and_personal_loss(self):
        from consensus_results import local_review
        import numpy as np

        x = np.tan(np.pi / 1024)
        origin = dict(xy=[[-x, 1], [1, 0]], heights=[2, 2], limits=[2.1, 1])
        people = [dict(seat=3, marks=[dict(corner=None), dict(corner=2, change=1.5)])]
        info = local_review(origin, [[x, 1], [1.1, 0]], people)
        self.assertEqual(info["over"], [2])
        self.assertEqual(info["worst"], dict(seat=3, corner=2, loss=1.5))

    def test_disagreement_between_local_and_whole_is_visible(self):
        v = deepcopy(self.direct)
        v["grade"] = "plus"
        self.assertEqual(rollup(self.row, v), "partial")
        v["grade"] = "review"
        self.assertEqual(rollup(self.row, v), "guard")
        t = deepcopy(self.row)
        t.update(status="open", original=None)
        self.assertEqual(rollup(t, {"grade": "skip"}), "open")

    def test_building_not_voter_is_resampling_unit(self):
        rows = [
            ("a-1", True, True),
            ("a-2", True, False),
            ("b-1", False, True),
            ("b-2", False, False),
        ]
        u = paired_proportions(rows)
        self.assertEqual(u["n"], 4)
        self.assertEqual(u["buildings"], 2)
        self.assertEqual([u[k] for k in ("both", "gain", "lose", "neither")], [1] * 4)
        self.assertEqual(u["interval"], [-0.5, 0.5])

    def test_reelection_joins_exactly_once_and_never_scores_a_different_ring(self):
        from consensus_results import removal_summary

        a = dict(
            image="v-1",
            n=4,
            grade="whole",
            original={"xy": []},
            selectedCount=4,
            people=[dict(seat=j, backs=True, category="same") for j in range(1, 5)],
        )
        small = dict(
            image="v-2", n=3, grade="whole", original={"xy": []}, selectedCount=4, people=[]
        )
        rows = [
            dict(
                image="v-1",
                seat=j,
                n=3,
                before="whole",
                after="whole" if j != 3 else "review",
                beforeClosed=True,
                afterClosed=True,
                beforeCount=4,
                afterCount=4,
                backed=True,
                category="same",
                reason=None,
                sameOrder=j != 2,
                M=None,
                F=None,
                low=None,
                high=None,
                displacement=None,
                maxGround=None,
                sharedPoint=False,
                sameFloor=False,
            )
            for j in range(1, 5)
        ]
        rows[0].update(M=-0.1, F=0.2, low=-0.2, high=0.3, displacement=0.5, maxGround=0.1)
        rows[3].update(M=-0.2, F=-0.1, low=-0.2, high=-0.1, displacement=0.3, maxGround=0.2)
        s = removal_summary(list(reversed(rows)), [a, small])
        self.assertEqual((s["n"], s["kept"], s["comparable"], s["flip"]), (4, 3, 2, 1))
        self.assertEqual(a["people"][0]["removal"]["M"], -0.1)
        self.assertNotIn("removal", small)
        self.assertRaises(ValueError, removal_summary, rows[:3] + [rows[0]], [a])
        self.assertRaises(ValueError, removal_summary, rows[1:], [a])
        bad = deepcopy(rows)
        bad[1]["M"] = 0.2
        self.assertRaises(ValueError, removal_summary, bad, [a])
        bad = deepcopy(rows)
        bad[2]["before"] = "base"
        self.assertRaises(ValueError, removal_summary, bad, [a])
        bad = deepcopy(rows)
        bad[0]["low"] = 0.1
        self.assertRaises(ValueError, removal_summary, bad, [a])
        bad = deepcopy(rows)
        bad[1]["seat"] = 5
        self.assertRaises(ValueError, removal_summary, bad, [a])

    def test_outward_bounds_have_distinct_domains_and_the_same_target(self):
        from consensus_results import bound_chain

        def row(upper, empirical=0.4):
            return dict(
                observed=empirical,
                upper=upper,
                quota=3,
                violation=0.0,
                verified=12,
                statuses=[1, 0],
                closest=dict(index=1),
            )

        chain = bound_chain(
            [[row(1.6), row(1.3)], [row(1.05), row(1.2)], [row(0.9, 0.2)]], 3, 0.4, 0.2
        )
        self.assertEqual((chain["geometry"], chain["base"], chain["complete"]), (1.3, 1.05, 0.9))
        self.assertEqual(chain["timeouts"], 5)
        self.assertRaises(ValueError, bound_chain, [[row(0.8)], [], [row(0.1, 0.2)]], 3, 0.4, 0.2)
        self.assertRaises(ValueError, bound_chain, [[row(0.8)], [], []], 4, 0.4, 0.2)
        self.assertRaises(ValueError, bound_chain, [[row(0.8)], [], []], 3, 0.6, 0.2)
        self.assertRaises(ValueError, bound_chain, [[row(0.8)], [], []], 3, 0.4, 0.5)

    def test_preserve_sign_and_distinguish_height_from_floor(self):
        from consensus_results import effects

        u = dict(M=0.2, F=0.1, low=0.05, high=0.25)
        p = dict(seat=1, removal=u)
        cases = [dict(image="a", people=[p])]
        row = dict(
            image="a",
            seat="1",
            **u,
            floorM=-0.1,
            floorF=-0.1,
            heightM=0.3,
            heightF=0.2,
            ordinaryFloorShift=0.34
        )
        for k in ("floor", "height", "ordinary", "closest", "vsClosest", "vsOrdinary"):
            for j in ("M", "F", "Low", "High"):
                row.setdefault(k + j, 0.0)
        row.update(floorLow=-0.1, floorHigh=-0.1, heightLow=0.15, heightHigh=0.35)
        for k in ("vsClosest", "vsOrdinary"):
            row.update({k + j: v for j, v in zip(("M", "F", "Low", "High"), u.values())})
        r = effects([row], cases)
        self.assertEqual(r["floor"]["near"], 1)
        self.assertEqual(r["height"]["far"], 1)
        self.assertRaises(ValueError, effects, [{**row, "floorM": 0.2}], cases)
        self.assertRaises(ValueError, effects, [], cases)


if __name__ == "__main__":
    unittest.main()
