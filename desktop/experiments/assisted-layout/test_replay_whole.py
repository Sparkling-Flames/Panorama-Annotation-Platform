import unittest
from copy import deepcopy
import numpy as np
from review import prepare, run_case, finalize
from pipeline import desktop
from test_construction import examples
from replay_whole import trial, augment, finish, contours, common_grade, structure
from assembly import abstract


class Recheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        s = examples()[0]
        s.update(image="lab-1", cohort="straighten")
        a = prepare(s)
        q = run_case(a["input"])
        v = desktop("audit", payload=[dict(ring=s["ring"], proposals=q["proposals"])])[0]
        cls.row = finalize(s, a, q, v)
        cls.sample = s

    def test_expanded_pool_votes_are_reprojected_and_anonymous(self):
        t = self.row
        inputs = trial(t)
        job = augment((abstract(self.sample), inputs))
        v = desktop("audit", payload=[dict(ring=self.sample["ring"], proposals=job["requests"])])[0]
        r = finish(abstract(self.sample), inputs, job, v)
        self.assertNotIn("record", str(r))
        self.assertEqual(r["n"], 3)
        self.assertTrue(r["total"] > 0)
        self.assertTrue(all(j["direct"] for j in r["people"]))
        self.assertTrue(r["entry"]["T"] <= 1.000001)
        self.assertLessEqual(r["entry"]["right"], 1.0e-8)
        self.assertGreaterEqual(len(r["plans"]), r["original"])
        self.assertTrue(all(p["seat"] == i + 1 for i, p in enumerate(r["people"])))
        self.assertEqual(len(r["people"][0]["corners"]), 4)
        self.assertTrue(
            all(z["participation"] is None or z["participation"] >= -1e-8 for z in r["people"])
        )
        if r["grade"] == "whole":
            self.assertGreater(sum(z["backs"] for z in r["people"]), 1)
            self.assertTrue(all(z["positive"] <= 1.000001 for z in r["people"]))
        with self.assertRaises(ValueError):
            finish(abstract(self.sample), inputs, job, v[1:])

    def test_fallback_is_visible_and_majority_is_strict(self):
        ids = np.arange(4)
        k, ix = common_grade(dict(strict=ids == 1, extra=[0.5, 0.6, 0.8, 2.0], base=np.zeros(4)))
        self.assertEqual(k, "whole")
        np.testing.assert_array_equal(ix, [1])
        k, ix = common_grade(dict(strict=ids == 8, extra=[1.0, 1.5, 1.0, 2.0], base=np.zeros(4)))
        self.assertEqual(k, "plus")
        np.testing.assert_array_equal(ix, [0, 2])
        k, ix = common_grade(
            dict(strict=ids == 8, extra=np.ones(4) * 2, base=np.array([0.0, 2.0, 3.0, 1.0]))
        )
        self.assertEqual(k, "base")
        np.testing.assert_array_equal(ix, [0, 3])
        t = deepcopy(self.row)
        self.assertTrue(structure(t).all())
        t["walls"][0]["verified"].remove(2)
        self.assertFalse(structure(t)[1])
        t["cohort"] = "actual"
        with self.assertRaises(ValueError):
            structure(t)

    def test_original_full_ring_only_after_choice(self):
        s = deepcopy(self.sample)
        v = contours(s, {"candidate": s["calibration"][0]["xy"]})
        self.assertLess(v[0]["candidate"], 1e-9)
        self.assertGreater(v[1]["candidate"], 0.0)
        s["calibration"].reverse()
        with self.assertRaises(ValueError):
            contours(s, {"candidate": s["frame"]["xy"]})


if __name__ == "__main__":
    unittest.main()
