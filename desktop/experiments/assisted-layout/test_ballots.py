"""Behavioral examples for choosing and challenging strict, whole-room candidates."""
import unittest
import numpy as np
from scipy.optimize._numdiff import approx_derivative
from test_arcs import toy
from test_solver import rect, off
from ballots import Panel, choice, challenge, compare_sources
from solver import Room


class BallotTests(unittest.TestCase):
    def test_whole_seats_include_partial_members_abstain_without_matching(self):
        s = toy(n=4)
        for i, g in enumerate(s["ledger"]):
            if i:
                g["sources"] = g["sources"][:3]
        a = Panel(s, 5)
        np.testing.assert_array_equal(a.count, [4, 4, 4, 1, 0])
        np.testing.assert_allclose(a.weights.sum(axis=1), [1, 1, 1, 1, 0])
        self.assertEqual(a.weights[3, 3], 1.0)
        self.assertEqual(a.weights[0, 0], 0.25)
        self.assertFalse(a.active[-1])
        z = a.audit(rect)
        self.assertLess(z["excess"], 1e-10)
        self.assertEqual(z["unmatched"], 1)
        with self.assertRaises(ValueError):
            Panel(s, 3)
        s["ledger"][1]["sources"][0]["person"] = 1
        with self.assertRaisesRegex(ValueError, "duplicate"):
            Panel(s, 5)

    def test_peer_reference_excludes_self_per_corner_and_handles_seam(self):
        s = toy(n=3)
        # A half degree span across the seam at the equator for the top.
        for p, u in zip(s["ledger"][0]["sources"], [0.998, 0.002, 0.006]):
            p["m"] = [u, 0.5, 0.75]
        a = Panel(s, 3)
        du = 2 * np.pi * 0.004
        d1 = (du + 2 * np.arcsin(np.sin(du / 2) / np.sqrt(2))) * 256 / np.pi
        d2 = (2 * du + 2 * np.arcsin(np.sin(du) / np.sqrt(2))) * 256 / np.pi
        np.testing.assert_allclose(a.peer[:3], [(d1 + d2) / 2, d1, (d1 + d2) / 2], atol=1e-11)
        np.testing.assert_allclose(a.budget, a.peer[:3] / 4)
        # One corner materially disagrees even if the rest are in consensus.
        self.assertGreater(a.audit(rect)["excess"], a.audit(rect)["personal"])
        self.assertEqual(a.audit(rect)["localCount"][0], 0)

    def test_pair_derivatives_include_both_endpoints_and_one_normalized_seat(self):
        s = toy(n=4)
        for i, g in enumerate(s["ledger"]):
            for k, p in enumerate(g["sources"]):
                p["m"][0] += 0.0003 * (i + 1) * (k - 1.5)
                p["m"][1] -= 0.001 * (k - 2)
        r = Room(s["frame"])
        a = Panel(s, 4)

        def values(u):
            p, j, _ = r.coordinates(u)
            return a.distance(p, j, smoothing=1e-5)

        x = r.start + 0.17
        v, g = values(x)
        np.testing.assert_allclose(
            g, approx_derivative(lambda w: values(w)[0], x), atol=1e-7, rtol=1e-6
        )
        exact = a.distance(r.coordinates(x)[0])
        self.assertTrue(np.all(v >= exact - 1e-12))
        self.assertLess(float((v - exact).max()), 1e-5)
        self.assertLess(Panel(s, 4, submitted=True).audit(off)["average"], 1e-9)

    def test_absolute_majority_does_not_shrink_when_a_seat_is_absent(self):
        # Rows are rooms, columns are people. Lower distances are better.
        d = np.array([[1.0, 1.0, 1.0, 1.0], [3.0, 0.1, 0.2, 0.9], [0.2, 0.6, 4.0, 1.0]])
        self.assertAlmostEqual(challenge(d, 0, 4)["gain"], 0.1)
        self.assertAlmostEqual(challenge(d, 0, 6)["gain"], 0.0)
        self.assertIsNone(challenge(d, 0, 8))
        self.assertIsNone(challenge(d[:1], 0, 4))
        self.assertAlmostEqual(challenge(d, 0, 4)["harm"], 2.0)

    def test_welfare_participation_is_within_the_same_allowed_set(self):
        # The best geometry-only compromise violates a personal bound.
        d = np.array([[0.0, 1.0, 1.0], [1.0, 0.8, 1.2], [1.8, 1.1, 0.3]])
        v = choice(d, [0.7, 0.0, 0.0])
        self.assertEqual(v["selected"], 1)
        self.assertEqual(v["free"], 0)
        self.assertEqual(v["allowed"], [1, 2])
        self.assertGreater(v["participation"][0], 0)
        self.assertTrue(min(v["participation"]) >= 0)
        v = choice(d, [0.7, 0.035, 0.5])
        self.assertIsNone(v["participation"])
        self.assertAlmostEqual(v["tolerance"], 0.035)
        # Lower total distance and being majority-preferred can diverge.
        d = np.array([[0, 1.0, 1.0], [5.0, 0.1, 0.1]])
        v = choice(d, [0.0, 0.0])
        self.assertEqual(v["selected"], 0)
        self.assertAlmostEqual(challenge(d, 0, 3)["gain"], 0.9)

    def test_alternative_sources_never_turn_into_extra_people(self):
        r = compare_sources(
            np.array([-2.0, -0.6, 0.8, 0.0, 0.2]), np.array([-0.1, 0.3, 1.0, 0.0, 0.0])
        )
        self.assertAlmostEqual(r["upper"], 1.4 / 5)
        self.assertEqual(r["near"], 1)
        self.assertEqual(r["far"], 1)
        self.assertEqual(r["flip"], 1)
        self.assertEqual(r["tie"], 1)

    def test_local_quotas_cannot_overrule_unanimous_whole_room_evidence(self):
        d = np.array([[1.0, 1.1, 2.0], [0.9, 1.0, 1.6], [1.0, 0.7, 2.2]])
        v = choice(d, [0.0, 0.1, 0.7])
        self.assertEqual(v["before"], 0)
        self.assertEqual(v["selected"], 1)
        self.assertEqual(v["allowed"], [1])
        self.assertEqual(v["front"], [1, 2])
        self.assertAlmostEqual(v["tolerance"], 0.1)
        self.assertEqual(choice(d[::-1], [0.7, 0.1, 0.0])["selected"], 1)
        weak = choice([[1.0, 1.1, 2.0], [0.9, 1.1, 2.0]], [0.0, 0.1])
        self.assertEqual(weak["front"], [1])
        # A trade-off larger than rounding error is a legitimate opposition.
        opposite = choice([[1.0, 1.1, 2.0], [0.9, 1.1, 2.00001]], [0.0, 0.1])
        self.assertEqual(opposite["front"], [0, 1])
        tie = choice([[1.0, 1.1, 2.0], [1.0, 1.1, 2.0]], [0.0, 0.0])
        self.assertEqual(tie["front"], [0, 1])


if __name__ == "__main__":
    unittest.main()
