"""Anonymity after corner groups are frozen, including partial and duplicate voters."""
import unittest
from copy import deepcopy
from itertools import permutations
import numpy as np
from test_whole import trial
from test_construction import examples
from standalone import independent, search
from replay_whole import finish
from pipeline import desktop
from voter_order import canonical, relabel, restore, compare_fixed


class VoterTests(unittest.TestCase):
    def test_all_orders_reduce_to_the_same_input_without_merging_duplicate_drawings(self):
        q = trial(5)
        q["ledger"][1]["sources"].pop()
        q["ledger"][0]["sources"][2]["m"][1] += 0.01
        q["ledger"][2]["sources"][3]["f"][0] -= 0.001
        # simulated direct input retains no external person identifiers or walls
        for g in q["ledger"]:
            del g["direct"], g["manualDirect"]
        s = q, {"same": np.array([True, True, True, False, False])}
        old = deepcopy(q)
        right, _ = canonical(s)
        self.assertEqual(sum(len(g["sources"]) for g in right[0]["ledger"]), 19)
        for order in permutations(range(5)):
            flipped = relabel(s, order, reverse=True)
            left, index = canonical(flipped)
            self.assertEqual(left[0], right[0])
            np.testing.assert_array_equal(left[1]["same"], right[1]["same"])
            # Tied ballots retain separate seats, even when all their distances coincide.
            seats = [{"seat": j + 1, "label": order[k]} for j, k in enumerate(index)]
            x = restore(seats, index)
            self.assertEqual([t["label"] for t in x], list(order))
        self.assertEqual(q, old)
        with self.assertRaises(ValueError):
            relabel(s, [0, 1, 2, 3, 3])

    def test_member_costs_are_unchanged_for_a_fixed_bank_and_relabelling(self):
        s = deepcopy(examples()[0])
        s.update(cohort="straighten", image="example")
        source = independent(s)
        ordered, index = canonical(source)
        reverse = relabel(source, [2, 1, 0], reverse=True)
        again, _ = canonical(reverse)
        a, b = search(ordered), search(again)
        self.assertEqual(a["requests"], b["requests"])
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=a["requests"])])[0]
        result = finish(*ordered, a, checks)
        self.assertTrue(result["total"])
        exact = compare_fixed(ordered, source, np.argsort(index), result)
        self.assertLess(exact["riskError"], 1e-10)
        self.assertFalse(exact["differentScores"])
        with self.assertRaisesRegex(ValueError, "order"):
            restore(result["people"], [0, 0, 1])
