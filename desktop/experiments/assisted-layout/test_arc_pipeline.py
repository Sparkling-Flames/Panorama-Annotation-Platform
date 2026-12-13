from copy import deepcopy
import unittest
from unittest.mock import patch
import arc_pipeline

import numpy as np

from test_arcs import toy
from test_solver import rect, off
from solver import solve
from arc_pipeline import fit_group, private_inputs, DESIGNS, guards, report_guard


class ArcPipelineTests(unittest.TestCase):
    def test_failed_start_requires_new_optimization_in_same_domain(self):
        s = toy()
        original = arc_pipeline.GuardedRoom.fit
        calls = []

        def limited(room, obs, starts, **kwargs):
            if getattr(obs, "spec", None) == DESIGNS["pair-C"]:
                calls.append([x[0] for x in starts])
                if len(calls) == 1:
                    return dict(status="not-found", candidates=[], failures=[9])
            return original(room, obs, starts, **kwargs)

        with patch.object(arc_pipeline.GuardedRoom, "fit", limited):
            r = fit_group(s)
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[1], ["retry-M4-M"])
        self.assertEqual(r["pair-C"]["candidates"][0]["start"], "retry-M4-M")
        self.assertEqual(r["pair-C"]["failures"], [9])
        self.assertTrue(r["pair-C"]["status"] == "ok")

    def test_diagnostic_never_calls_a_missed_witness_infeasible(self):
        s = toy()
        a = guards(s)
        methods = {
            "M0": {"status": "ok", "xy": off.tolist()},
            "M3": {"status": "not-found"},
            "guard-arc": {"status": "ok", "xy": rect.tolist()},
            "guard-H": {"status": "not-found"},
        }
        with patch("arc_pipeline.explain_failure", side_effect=AssertionError):
            r = arc_pipeline.diagnose_panel((s["frame"], a, methods))
        self.assertEqual(r["witnesses"], 1)
        self.assertEqual(r["base"]["feasible"], "guard-arc")
        self.assertEqual(r["none"]["feasible"], "guard-arc")
        self.assertFalse(r["none"]["excluded"])

    def test_retry_witness_order_does_not_penalize_first_in_family(self):
        s = toy()
        original = arc_pipeline.GuardedRoom.fit

        def limited(room, obs, starts, **kwargs):
            if room.anchor_guard and not isinstance(obs, arc_pipeline.ArcLoss) and not kwargs:
                return dict(status="not-found", candidates=[], failures=[9])
            return original(room, obs, starts, **kwargs)

        with patch.object(arc_pipeline.GuardedRoom, "fit", limited):
            r = fit_group(s)
        self.assertEqual(r["guard-H"]["status"], "ok")
        self.assertTrue(r["guard-H"]["candidates"][0]["start"].startswith("retry-guard-"))
        self.assertEqual(r["guard-H"]["failures"], [9])

    def test_diagnostic_distinguishes_unresolved_boxes_and_inherited_exclusions(self):
        s = toy()
        methods = {k: {"status": "not-found"} for k in ("M4-M", "guard-arc", "guard-tight")}
        with patch(
            "arc_pipeline.explain_failure",
            side_effect=[dict(excluded=False, remaining=[8]), dict(excluded=True, remaining=[0])],
        ) as detect:
            r = arc_pipeline.diagnose_panel((s["frame"], guards(s), methods))
        self.assertEqual(detect.call_count, 2)
        self.assertFalse(r["none"]["excluded"])
        self.assertTrue(r["tight"]["excluded"])
        self.assertEqual(r["tight"]["inherited"], "base")

    def test_no_target_or_real_identity_can_reach_workers(self):
        x = toy()
        for g in x["ledger"]:
            g["direct"] = [f"private-{p}" for p in g["direct"]]
            g["manualDirect"] = g["direct"].copy()
            for i, r in enumerate(g["sources"]):
                r["person"] = f"private-{i}"
                r["pair"] = "private-point"
        x.update(reference="private-answer", n=5, image="private-image", before="private-before")
        x["methods"]["M0"] = {"scores": "private-score"}
        x["methods"]["M1"] = {"status": "ok", "xy": rect.tolist(), "scores": "private-score"}
        x["methods"]["M1+strict"] = {"status": "test"}
        q = private_inputs(x)
        self.assertNotIn("private", str(q))
        self.assertEqual(set(q), {"frame", "ledger", "methods"})
        self.assertEqual(len(q["ledger"][0]["manualDirect"]), 5)

    def test_fit_keeps_old_comparison_and_recovers_known_orthogonal_truth(self):
        s = toy()
        s["methods"] = {"M1": {"status": "ok", "xy": rect.tolist()}}
        target = solve(s)
        new = fit_group(s)
        for name in ("M3", "M4-M"):
            self.assertEqual(target[name], new[name])
        for k in DESIGNS:
            self.assertEqual(new[k]["status"], "ok", k)
            np.testing.assert_allclose(new[k]["candidates"][0]["xy"], rect, atol=8e-6, rtol=0)

    def test_evidence_missing_keeps_baseline_and_disables_all_manual_models(self):
        s = toy()
        s["ledger"][0]["sources"][0]["m"] = None
        solved = fit_group(s)
        self.assertEqual(solved["M3"]["status"], "ok")
        for k in ("M4-M", *DESIGNS):
            self.assertEqual(solved[k]["status"], "manual-missing")

    def test_independent_guard_fails_without_altering_legacy_candidate(self):
        s = toy()
        support = guards(s)
        x = {"status": "ok", "xy": (off + 0.3).tolist(), "heights": s["frame"]["heights"]}
        self.assertEqual(report_guard(support, "guard-arc", deepcopy(x))["status"], "anchor-limit")
        self.assertEqual(report_guard(support, "M4-M", deepcopy(x))["status"], "ok")
        self.assertEqual(
            report_guard(support, "guard-arc", {"status": "structure"}), {"status": "structure"}
        )


if __name__ == "__main__":
    unittest.main()
