import unittest
from copy import deepcopy
import numpy as np
import json
from test_construction import examples
from test_solver import rect, off
from review import certificate, seats_for, prepare, run_case, finalize, verify_trace
from pipeline import desktop


class ReviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples = examples()

    def team(self):
        return {**deepcopy(self.samples[0]), "image": "example", "cohort": "straighten"}

    def test_independent_global_certificate_includes_closing_edge_and_all_heights(self):
        f = dict(heights=[1.7, 1.8, 1.6, 1.9], normal=[1, 0] * 2, theta=0.0)
        p = certificate(f, rect, f["heights"])
        self.assertEqual(len(p["uv"]), 4)
        self.assertLess(p["right"], 1e-12)
        self.assertLess(p["incidence"], 1e-12)
        for xy, h in [
            (off, f["heights"]),
            (rect, [1.7] * 4),
            (rect[:3], f["heights"]),
            (np.zeros_like(rect), f["heights"]),
        ]:
            with self.assertRaises(ValueError):
                certificate(f, xy, h)
        with self.assertRaises(ValueError):
            certificate({**f, "normal": [1, 0, 1, 1]}, rect, f["heights"])

    def test_audit_is_after_reprojection_and_keeps_all_raw_identifiers_out_of_result(self):
        s = self.team()
        info = prepare(s)
        q = run_case(info["input"], probe=True)
        self.assertEqual(q["main"]["domain"], "four")
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=q["proposals"])])[0]
        r = finalize(s, info, q, checks)
        self.assertEqual(r["status"], "candidate")
        self.assertEqual(len(r["people"]), 3)
        self.assertEqual(r["selected"]["audit"]["unmatched"], 0)
        self.assertGreater(r["poolSize"], 1)
        self.assertGreater(r["peerPool"], 1)
        self.assertEqual(len(r["selected"]["audit"]["person"]), 3)
        self.assertTrue(r["selected"]["motion"]["ok"])
        self.assertIn("post", r["comparisons"])
        self.assertIn("peer", r["comparisons"])
        self.assertIn("minimax", r["comparisons"])
        self.assertIn("half", r["comparisons"])
        self.assertEqual(r["needsReview"], r["selected"]["cost"] > 1.000001)
        self.assertFalse(r["dominatedBy"])
        self.assertIn("xy", r["ballots"][0])
        self.assertIn("peerAdmitted", r["ballots"][0])
        self.assertGreaterEqual(r["selected"]["cost"] + 1e-9, r["selected"]["audit"]["excess"])
        v = r["selected"]["interval"]
        self.assertTrue(
            np.all(np.asarray(v["upper"]) >= np.maximum(v["manual"], v["final"]) - 1e-10)
        )
        self.assertAlmostEqual(
            r["selected"]["cost"], max(max(v["upper"]), r["selected"]["audit"]["excess"])
        )
        self.assertTrue(all(k["cost"] >= k["excess"] for k in r["ballots"]))
        self.assertTrue(all(p["worstChange"] == v["upper"][j] for j, p in enumerate(r["people"])))
        self.assertEqual(
            r["originalAudit"]["audit"]["person"], [p["baseError"] for p in r["people"]]
        )
        for k in ("record", "revision"):
            self.assertNotIn(s["members"][0][k], json.dumps(r, allow_nan=False))
        self.assertNotIn('"source":', json.dumps(r))
        # A failed independent audit must never fall back to an unchecked point.
        failed = finalize(s, info, q, [dict(status="depth") for _ in checks])
        self.assertIsNone(failed["selected"])
        self.assertEqual(failed["reason"], "audit")
        self.assertTrue(failed["original"])
        self.assertRaises(ValueError, finalize, s, info, q, checks[:-1])

    def test_trace_cannot_be_swapped_or_counted_twice(self):
        s = self.team()
        v = seats_for(s)
        self.assertEqual(v[0]["seat"], 1)
        self.assertEqual(len(v[0]["marks"]), 4)
        self.assertTrue(all(p["retained"] for p in v[0]["marks"] if p["move"] > 1.0e-9))
        verify_trace(s)
        for field in ("m", "f", "pair"):
            t = self.team()
            p = t["ledger"][1]["sources"][0]
            p[field] = "wrong" if field == "pair" else [0.0, 0.1, 0.7]
            with self.assertRaises(ValueError):
                verify_trace(t)
        t = self.team()
        t["ballot"]["seats"][0]["record"] = "other"
        with self.assertRaises(ValueError):
            verify_trace(t)

    def test_unmatched_and_disputed_walls_are_never_captioned_as_direct_evidence(self):
        s = self.team()
        a = prepare(s)
        self.assertIsNotNone(a["input"])
        for k in ("oblique", "ambiguous", "no-direct", "no-retained", "locked", "space"):
            s["reason"] = k
            self.assertIsNone(prepare(s)["input"])
        s["reason"] = None
        s["ledger"][0]["manualDirect"] = []
        blocked = prepare(s)
        self.assertEqual(blocked["reason"], "no-manual-wall")
        self.assertIsNone(blocked["input"])

    def test_presence_of_aligned_flag_alone_is_not_a_geometric_certificate(self):
        s = self.team()
        s["reason"] = "aligned"
        a = prepare(s)
        self.assertIsNone(a["input"])
        x = finalize(s, a, None, [])
        self.assertNotEqual(x["status"], "aligned")
        self.assertIsNone(x["selected"])


if __name__ == "__main__":
    unittest.main()
