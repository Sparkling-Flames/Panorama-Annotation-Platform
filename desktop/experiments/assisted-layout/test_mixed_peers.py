from copy import deepcopy
import unittest
import numpy as np
from itertools import product
from test_whole import trial
from whole import Whole, profile
from ballots import angular
from mixed_peers import conservative, identify, mixed_solve
from test_construction import examples
from standalone import independent, search
from pipeline import desktop
from replay_whole import finish


class ConditionalPeerTests(unittest.TestCase):
    def test_all_peer_assignments_not_merely_the_two_homogeneous_groups(self):
        s = trial(4)
        for i, g in enumerate(s["ledger"]):
            for j, e in enumerate(g["sources"]):
                e["m"][0] += (i + 1) * (j - 1) * 0.0013
                e["f"][0] += (2 - j) * 0.0015
        a = Whole(s, "four", np.array([True, True, True, False]))
        b = conservative(a)
        for panel, new in ((a.manual, b.manual), (a.submitted, b.submitted)):
            self.assertTrue(np.all(new.peer <= panel.peer + 1e-8))
            for cols in panel.groups:
                for i in cols:
                    others = [k for k in cols if k != i]
                    y = []
                    for bit in product([0, 1], repeat=len(others)):
                        v = np.stack(
                            [(a.manual, a.submitted)[c].units[k] for c, k in zip(bit, others)]
                        )
                        y.append(np.median(angular(panel.units[i], v).mean(-1)))
                    self.assertAlmostEqual(new.peer[i], min(y))
        self.assertGreater(np.max(a.manual.peer - b.manual.peer), 1e-3)
        self.assertTrue(np.array_equal(a.same, b.same))
        self.assertTrue(np.array_equal(a.manual.units, b.manual.units))
        m, f = a.measure([a.coordinates(a.start)[0]])
        self.assertTrue(np.all(profile(b, m, f)["joint"] >= profile(a, m, f)["joint"] - 1.0e-8))

    def test_confirmed_majority_remains_within_regular_criteria(self):
        s = deepcopy(examples()[0])
        s.update(image="lab", cohort="straighten")
        args = independent(s)
        job = search(args)
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=job["requests"])])[0]
        base = finish(*args, job, checks)
        if base["grade"] == "whole":
            z = mixed_solve((args[0], args[1]["same"], s["ring"], base))
            self.assertGreaterEqual(z["support"], 0)
            if z["witness"] is not None:
                a = Whole(args[0], "four", args[1]["same"])
                b = conservative(a)
                self.assertTrue(identify(b, [z["witness"]["xy"]])["strict"][0])
                self.assertTrue(identify(a, [z["witness"]["xy"]])["strict"][0])
        else:
            self.assertRaises(ValueError, mixed_solve, (args[0], args[1]["same"], s["ring"], base))


if __name__ == "__main__":
    unittest.main()
