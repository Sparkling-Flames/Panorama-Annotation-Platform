import unittest
from itertools import product
import numpy as np
from scipy.optimize._numdiff import approx_derivative
from test_arcs import toy
from test_solver import off
from assembly import Assembly, ballot_fit
from ballots import Panel, interval, choice, participation, protected_choice, within_budget
from test_construction import examples
from assembly import abstract


class IntentTests(unittest.TestCase):
    def test_intervals_cover_exactly_every_per_corner_selection_and_partial_seats(self):
        s = toy(n=4)
        for g in s["ledger"][:2]:
            g["sources"].pop()
        p = Panel(s, 4)
        dm = np.sin(np.arange(len(p.peer)))
        df = np.cos(np.arange(len(p.peer)))
        v = interval(p, dm, df)
        for j in range(4):
            i = p.people == j
            all_ = [
                np.mean(np.where(option, dm[i], df[i]))
                for option in product([True, False], repeat=p.count[j])
            ]
            self.assertAlmostEqual(min(all_), v["lower"][j])
            self.assertAlmostEqual(max(all_), v["upper"][j])
            self.assertAlmostEqual(dm[i].mean(), v["manual"][j])
            self.assertAlmostEqual(df[i].mean(), v["final"][j])
        self.assertGreater(max(v["upper"] - np.maximum(v["manual"], v["final"])), 0.2)
        np.testing.assert_allclose(interval(p, dm, dm)["upper"], p.seats @ dm)

    def test_jacobian_for_unknown_per_corner_intent_and_unchanged_mark(self):
        s = toy(n=4)
        s["n"] = 4
        s["frame"]["wideLimits"] = [32] * 4
        s["ledger"][0]["sources"][1]["f"] = s["ledger"][0]["sources"][1]["m"]
        r = Assembly(s, "four")
        r.protectIntent = True
        f = lambda z: r.extra(z)
        z = r.start + 0.199
        e, j = f(z)
        self.assertEqual(len(e), 12)
        np.testing.assert_allclose(j, approx_derivative(lambda w: f(w)[0], z), atol=3e-6)
        xy = r.coordinates(z)[0]
        np.testing.assert_allclose(e[-4:], r.intent(xy)["upper"], atol=2e-8)
        np.testing.assert_allclose(r.intent(off)["upper"], 0.0, atol=1e-10)

    def test_one_protective_objective_does_not_drop_the_pure_manual_or_post_control(self):
        s = abstract(examples()[0])
        v = ballot_fit(s, "four", True)
        docs = {c["name"]: c for c in v["pool"]}
        self.assertTrue({"post", "median", "consent"} <= set(docs))
        r = Assembly(s, "four")

        def loss(p):
            return max(r.manual.audit(p)["excess"], max(r.intent(p)["upper"]))

        self.assertLessEqual(
            loss(docs["consent"]["xy"]),
            min(loss(docs[k]["xy"]) for k in ("post", "median")) + 1.0e-6,
        )

    def test_fixed_pool_uses_exact_membership_even_if_local_evidence_changes(self):
        d = np.array([[2.0, 1.0, 2.0], [1.0, 1.0, 3.1], [2.1, 1.1, 2.2]])
        allowed = np.arange(len(d))
        np.testing.assert_allclose(participation(d, allowed, 0), [0, 0, 1.1])
        self.assertIsNone(participation(d, [0], 0))
        self.assertRaises(ValueError, participation, d, [0, 1, 2], 2)
        v = choice(d, [0.0, 0.0, 0.0])
        self.assertEqual(v["front"], [0, 1])

    def test_robust_cap_does_not_reward_excessive_sacrifice_after_protection(self):
        d = np.array([[0.0, 0.7, 1.0], [0.4, 0.5, 1.0], [1.0, 0.4, 0.8], [1.0, 0.3, 1.2]])
        peer = [0.01, 0.0, 0.0, 0.1]
        cost = [0.75, 0.8, 0.1, 1.25]
        # Row 2 has tiny displacement. At the one-unit allowance row 1
        # also clears every peer benchmark and has lower total loss.
        self.assertEqual(protected_choice(d, peer, cost, 0.5)["selected"], 2)
        v = protected_choice(d, peer, cost, 1.0)
        self.assertEqual(v["selected"], 1)
        self.assertEqual(v["allowed"], [1, 2])
        self.assertEqual(v["eligible"], [0, 1, 2])
        self.assertFalse(v["review"])
        self.assertTrue(protected_choice(d, peer, cost, 0.05)["review"])
        self.assertTrue(protected_choice(d, peer, cost, 0.05)["selected"] == 2)

    def test_human_and_tool_budget_are_distinct_in_the_polished_candidate(self):
        s = abstract(examples()[0])
        r = Assembly(s, "four")
        r.protectIntent = True
        r.target = 1.0
        r.peerTarget = 0.1
        u = r.start
        g, _ = r.conditions(u)
        e, _ = r.extra(u)
        n = r.manual.n
        np.testing.assert_allclose(g[-len(e) : -n], 0.1 - e[:-n])
        np.testing.assert_allclose(g[-n:], 1 - e[-n:])

    def test_minimum_peer_excess_is_refined_under_the_intent_limit(self):
        s = abstract(examples()[0])
        obs = Assembly(s, "four")
        obs.protectIntent = True
        x = obs.epigraph(obs.start, cap=2.0)
        self.assertIsNotNone(x)
        self.assertLessEqual(max(obs.intent(x["xy"])["upper"]), 2.000001)
        self.assertLessEqual(obs.manual.audit(x["xy"])["excess"], x["t"] + 1.0e-6)
        fit = ballot_fit(s, "four", probe=True)
        self.assertTrue(any(v["name"].startswith("one-") for v in fit["pool"]))

    def test_unsafe_layout_cannot_veto_a_safe_one_and_local_priority_cannot_veto_everyone(self):
        d = [[2.0, 2.0, 2.0], [1.0, 1.0, 1.0], [0.5, 0.5, 0.5]]
        # The last proposal is closest to all raw votes but violates the
        # per-person guarantee for members who accepted a tool edit.
        v = within_budget(d, [0.0, 0.9, 0.0], [0.4, 0.92, 1.2], 1.0)
        self.assertEqual(v["selected"], 1)
        self.assertFalse(v["review"])
        self.assertEqual(v["allowed"], [0, 1])
        self.assertEqual(within_budget(d, [0.0, 0.9, 0.0], [0.4, 0.92, 1.2], 0.5)["selected"], 0)
        self.assertTrue(within_budget(d, [0.0, 0.9, 0.0], [0.4, 0.92, 1.2], 0.2)["review"])
        self.assertTrue(
            within_budget([[1.0, 2.0], [2.0, 1.0]], [0.0, 0.0], [0.0, 0.4], 1.0)["selected"] == 0
        )

    def test_continuous_equal_seat_fit_exists_on_the_joint_budget(self):
        s = abstract(examples()[0])
        pool = ballot_fit(s, "four", probe=True)["pool"]
        fitted = [v for v in pool if v["name"].startswith("cap-one-")]
        self.assertTrue(fitted)
        a = Assembly(s, "four")
        for v in fitted:
            if "except" in v["name"]:
                continue
            self.assertLessEqual(a.manual.audit(v["xy"])["excess"], 1 + 1e-6)
            self.assertLessEqual(max(a.intent(v["xy"])["upper"]), 1 + 1e-6)


if __name__ == "__main__":
    unittest.main()
