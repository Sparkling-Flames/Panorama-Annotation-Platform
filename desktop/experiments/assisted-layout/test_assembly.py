import unittest
import numpy as np
from scipy.optimize._numdiff import approx_derivative
from test_solver import rect, off
from test_arcs import toy
from assembly import anchored, frame_for, Assembly, abstract, ballot_fit, check_input


class AssemblyTests(unittest.TestCase):
    def make(self):
        s = toy(n=5)
        s["n"] = 5
        s["frame"]["wideLimits"] = [29.0] * 4
        return s

    def test_large_only_changes_steps_and_protects_unanimous_manual_positions(self):
        s = self.make()
        s["frame"]["limits"] = [7, 0, 4, 7]
        s["frame"]["wideLimits"][1] = 0.0
        self.assertEqual(frame_for(s, "small")["limits"], [7, 0, 4, 7])
        self.assertEqual(frame_for(s, "four")["limits"], [8, 0, 8, 8])
        self.assertEqual(frame_for(s, "native")["limits"], [29, 0, 29, 29])
        a = anchored(s)
        np.testing.assert_allclose(a.cap, 1.0)
        for j, p in enumerate(s["ledger"][0]["sources"]):
            p["m"][1] += 0.012 * (j - 2)
        self.assertEqual(anchored(s).cap[0], 4.0)
        self.assertEqual(s["frame"]["limits"], [7, 0, 4, 7])
        # A separate sensitivity arm can replace one noisy artificial-median
        # disk. A concentrated group's guard and the floor caps cannot change.
        alt = anchored(s, probe=True)
        np.testing.assert_allclose(alt.pixelLimit[0], 12)
        np.testing.assert_allclose(alt.pixelLimit[1:], anchored(s).pixelLimit[1:])
        np.testing.assert_allclose(alt.groundLimit, anchored(s).groundLimit)
        np.testing.assert_allclose(alt.hi, anchored(s).hi)
        np.testing.assert_allclose(alt.lo, anchored(s).lo)

    def test_derivative_of_minimum_excess_hypograph_and_all_active_constraints(self):
        s = self.make()
        for i, g in enumerate(s["ledger"]):
            for j, p in enumerate(g["sources"]):
                p["m"][1] += 0.0003 * (1 + i + j * j)
        room = Assembly(s, "four")
        u = room.start + 0.316
        f = lambda u: room.extra(u)
        g, dg = f(u)
        self.assertEqual(g.shape, (9,))
        np.testing.assert_allclose(dg, approx_derivative(lambda x: f(x)[0], u), atol=2.0e-6)
        self.assertAlmostEqual(
            max(g),
            max(room.manual.audit(room.coordinates(u)[0])[k] for k in ("personal", "local")),
            places=6,
        )

    def test_everything_remains_strict_even_for_the_minimum_excess_problem(self):
        s = self.make()
        r = Assembly(s, "four")
        candidates = ballot_fit(s, "four", probe=True)
        self.assertIn("median", {c["name"] for c in candidates["pool"]})
        self.assertIn("post", {c["name"] for c in candidates["pool"]})
        best = min(candidates["pool"], key=lambda x: r.manual.audit(x["xy"])["average"])
        np.testing.assert_allclose(best["xy"], rect, atol=2.0e-6)
        for p in candidates["pool"]:
            u = r.seed(p["xy"])
            np.testing.assert_allclose(r.coordinates(u)[0], p["xy"], atol=1e-8)
            self.assertGreaterEqual(r.conditions(u)[0].min(), -1e-8)

    def test_bottleneck_moves_only_as_far_as_needed_at_fixed_nonuniform_heights(self):
        s = self.make()
        # Identical top latitudes with a nonzero systematic error cannot be
        # met exactly along with the bottom rays and the frozen heights.
        for g in s["ledger"]:
            for p in g["sources"]:
                p["m"][1] += 0.008
        r = Assembly(s, "four")
        x = r.epigraph(r.start)
        self.assertIsNotNone(x)
        self.assertGreater(x["t"], 0.1)
        audit = r.manual.audit(x["xy"])
        self.assertLessEqual(audit["excess"], x["t"] + 1e-6)
        self.assertLess(x["t"], r.manual.audit(off)["excess"])

    def test_solver_only_receives_local_seat_numbers_and_two_measurement_streams(self):
        s = self.make()
        ids = ["private" + str(k) for k in range(5)]
        s["members"] = [dict(person=k) for k in ids]
        s["reference"] = "private"
        for g in s["ledger"]:
            for p in g["sources"]:
                p["person"] = ids[4 - p["person"]]
                p["pair"] = "private"
        q = abstract(s)
        self.assertNotIn("private", str(q))
        self.assertEqual(q["ledger"][0]["sources"][0]["person"], 4)
        self.assertEqual(q["n"], 5)

    def test_personal_challenges_exist_in_the_same_peer_restricted_region(self):
        s = self.make()
        result = ballot_fit(s, "four", probe=True)
        names = {v["name"] for v in result["pool"]} | set(result["miss"])
        for i in range(s["n"]):
            self.assertIn("bounded-except-" + str(i + 1), names)
            self.assertIn("bounded-solo-" + str(i + 1), names)
        for c in result["pool"]:
            if c["name"].startswith("bounded-"):
                self.assertLess(Assembly(s, "four").manual.audit(c["xy"])["excess"], 1e-6)

    def test_missing_wall_or_member_cannot_be_laundered_as_full_support(self):
        s = self.make()
        s["ledger"][0]["manualDirect"] = []
        self.assertEqual(check_input(s), "no-manual-wall")
        s = self.make()
        for g in s["ledger"]:
            g["sources"].pop()
        self.assertEqual(check_input(s), "unmatched")
        s = self.make()
        s["ledger"][2]["sources"][2]["m"] = None
        self.assertEqual(check_input(s), "manual-missing")


if __name__ == "__main__":
    unittest.main()
