import unittest
import numpy as np
from test_arcs import toy
from test_solver import rect
from continuous import challenge_room, certify, checked_bound
from assembly import abstract, ballot_fit, Assembly
from test_construction import examples
from pipeline import desktop
from review import prepare, finalize, run_case
from opposition import Opposition


class ContinuousTests(unittest.TestCase):
    def test_known_dominating_alternative_hits_the_upper_bound(self):
        s = toy(n=5)
        s["n"] = 5
        s["frame"]["wideLimits"] = [32] * 4
        # One imperfect yet feasible contender. For all five people the
        # exactly orthogonal reference reaches the theoretical ideal zero.
        a = rect.copy()
        a[:, 0] += 0.005
        o = Opposition(s, "four", a)
        c = challenge_room(s, "four", a, np.arange(5))
        self.assertGreater(c["gain"], 0.1)
        np.testing.assert_allclose(c["xy"], rect, atol=1e-6)
        self.assertLess(abs(o.trivial - c["gain"]), 1e-6)
        self.assertRaises(ValueError, checked_bound, 0.02, 0.3)
        self.assertGreaterEqual(checked_bound(0.3, 0.2), 0.2)

    def test_external_coalition_is_independently_reprojected_and_cannot_change_an_outcome(self):
        s = examples()[0]
        s.update(image="constructed", cohort="straighten")
        p = prepare(s)
        j = run_case(p["input"])
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=j["proposals"])])[0]
        t = finalize(s, p, j, checks)
        before = t["selected"]["geometry"]["xy"]
        u = certify(s, t, steps=3, timeout=1.0)
        self.assertGreaterEqual(u["upper"], u["realized"])
        self.assertGreaterEqual(u["realized"], u["pool"])
        self.assertLessEqual(u["pool"], u["upper"])
        self.assertEqual(u["quota"], 2)
        self.assertEqual(len(t["ballots"]), u["verified"])
        self.assertGreater(u["tested"], 0)
        self.assertLessEqual(u["sameBudget"], u["realized"] + 1e-8)
        self.assertLessEqual(u["unanimousSame"], u["unanimous"] + 1e-8)
        self.assertEqual(t["selected"]["geometry"]["xy"], before)

    def test_coalition_cannot_reuse_the_unguarded_minimum_if_the_step_is_not_accepted(self):
        q = abstract(examples()[0])
        z = ballot_fit(q, "four", True)
        x = next(c["xy"] for c in z["pool"] if c["name"] == "consent")
        r = Assembly(q, "four")
        p = challenge_room(q, "four", x, np.array([0, 1]), protect=True)
        self.assertIsNotNone(p)
        self.assertLessEqual(r.manual.audit(p["xy"])["excess"], 1.000001)
        self.assertLessEqual(max(r.intent(p["xy"])["upper"]), 1.000001)


if __name__ == "__main__":
    unittest.main()
