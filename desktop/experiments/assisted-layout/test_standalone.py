import unittest
from copy import deepcopy
import numpy as np
from test_construction import examples
from pipeline import desktop
from standalone import independent, search, summarize, artificial, coalitions
from replay_whole import finish
from stress import make_case


class DirectTests(unittest.TestCase):
    def test_perfectly_orthogonal_submissions_can_fail_personal_safeguards(self):
        from test_solver import rect, image

        p = rect.copy()
        p[1, 0] += 0.12
        s = artificial([[image(p, np.ones(4) * 2).tolist()] * 3])[0]
        self.assertEqual(s["reason"], "aligned")
        self.assertEqual(s["applied"], 3)
        q, f = independent(s)
        a = search((q, f))
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=a["requests"])])[0]
        out = finish(q, f, a, checks)
        self.assertEqual(out["grade"], "review")
        self.assertEqual(out["total"], 0)

    def test_candidate_restarts_can_change_group_without_forcing_a_partial_voter(self):
        gap = np.array([[0.1, 0.5, 0.3, 5.0, 0.0], [0.1, 8.0, 1.0, 0.2, 0.0]])
        groups = list(coalitions(gap, [True, True, True, True, False], 3))
        self.assertEqual(groups[0], (0, (0, 1, 2)))
        self.assertIn((1, (0, 2, 3)), groups)
        self.assertEqual({g for i, g in groups}, {(0, 1, 2), (0, 2, 3), (0, 1, 3), (1, 2, 3)})
        self.assertEqual(len(groups), 4)
        self.assertEqual(list(coalitions(gap, [True, True, False, False, False], 3)), [])

    def test_no_previous_optimizer_or_reference_reaches_search(self):
        s = deepcopy(examples()[0])
        s.update(cohort="straighten", image="synthetic")
        skipped = summarize(s, {"grade": "skip", "cause": "wall-dispute"})
        self.assertEqual(skipped["reason"], "wall-dispute")
        t = deepcopy(s)
        t["methods"] = dict(post={"xy": "private"}, M1={"status": "ok", "xy": [1.0]})
        t["reference"] = "private"
        t.pop("calibration")
        a = independent(s)
        b = independent(t)
        self.assertEqual(a[0], b[0])
        self.assertNotIn("private", str(b))
        self.assertFalse(b[0]["methods"])
        self.assertEqual(b[1]["original"], [])
        self.assertFalse(np.allclose(b[0]["frame"]["xy"], b[1]["seed"], atol=1.0e-7))
        job = search(b)
        self.assertTrue(job["requests"])
        self.assertFalse(any(k in ("M1", "M1+", "post") for k in job["names"]))
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=job["requests"])])[0]
        outcome = finish(*b, job, checks)
        self.assertGreater(outcome["total"], 0)
        self.assertLess(outcome["entry"]["right"], 1e-8)
        self.assertTrue(all(t["T"] <= 1.000001 for t in outcome["plans"]))
        self.assertGreaterEqual(summarize(s, outcome)["safe"], 1)

    def test_simulated_slant_and_shared_bias_are_identical_before_hidden_truth(self):
        votes = [make_case(name, 5, 12)["votes"] for name in ("slant5", "bias5", "notch")]
        source = artificial(votes)
        self.assertTrue(all(t.get("ballot") for t in source))
        self.assertEqual(source[0]["frame"], source[1]["frame"])
        self.assertEqual(source[0]["ledger"], source[1]["ledger"])
        self.assertEqual(source[0]["reason"], source[1]["reason"])
        self.assertEqual(len(source[2]["ballot"]["seats"]), 5)
        for p in source[2]["ballot"]["seats"]:
            self.assertEqual(len(p["marks"]), 6)
        source[0]["cohort"] = "actual"
        self.assertRaises(ValueError, independent, source[0])


if __name__ == "__main__":
    unittest.main()
