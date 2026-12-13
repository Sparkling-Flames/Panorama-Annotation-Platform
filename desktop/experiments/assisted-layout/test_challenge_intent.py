import unittest
from unittest.mock import patch
import numpy as np
from scipy.optimize._numdiff import approx_derivative
from test_whole import trial
from test_solver import rect
from whole import compare
from challenge_intent import Mixed, assignments, regrets, witnesses, validate, analytic


class IntentChallenge(unittest.TestCase):
    def test_exact_enumeration_matches_direct_max_and_unmoved_marks_are_not_copied(self):
        q = trial(3)
        q["ledger"][0]["sources"].pop()
        q["ledger"][1]["sources"][1]["f"] = q["ledger"][1]["sources"][1]["m"]
        a = Mixed(q, "four", np.array([True, True, False]))
        masks = assignments(a)
        self.assertEqual([len(v) for v in masks], [16, 8, 8])
        plans = [a.coordinates(a.start + x)[0] for x in (0.23, 0.6, -0.12, 0.7)]
        m, f = a.measure(plans)
        risks, targets = regrets(a, masks, m, f)
        d = compare(m, f, a.manual.seats)
        np.testing.assert_allclose(risks, d.max(1), atol=1.0e-9)
        for j in range(a.manual.n):
            np.testing.assert_allclose(d[np.arange(4), targets[:, j], j], risks[:, j], atol=1.0e-9)
        worst = analytic(a, m, f)
        self.assertEqual(worst.shape, (4, 3))
        self.assertTrue(
            np.all(
                worst
                >= np.maximum(
                    (m - a.manual.peer) @ a.manual.seats.T,
                    (f - a.submitted.peer) @ a.manual.seats.T,
                )
                - 1.0e-9
            )
        )

    def test_gradient_and_audit_rejection(self):
        a = Mixed(trial(3), "four", np.ones(3, bool))
        mask = assignments(a)[0][6]
        p = a.start + 0.33
        v, d = a.objective(p, (0, mask))
        f = lambda z: a.objective(z, (0, mask))[0]
        np.testing.assert_allclose(d, approx_derivative(f, p), atol=2e-6)
        h = a.h + 0.0 if hasattr(a, "h") else a.y[:, 0] + 1
        out = validate(
            a,
            [dict(status="not-ok"), dict(status="ok", heights=h.tolist(), xy=rect.tolist())],
            trial(3)["frame"],
        )
        self.assertEqual(len(out), 1)
        with self.assertRaises(ValueError):
            validate(
                a,
                [dict(status="ok", heights=(h + 0.2).tolist(), xy=rect.tolist())],
                trial(3)["frame"],
            )

    def test_same_interpretation_at_both_ends_of_the_comparison(self):
        a = Mixed(trial(3), "four", np.ones(3, bool))
        plans = [rect.tolist(), a.coordinates(a.start)[0].tolist()]
        q = witnesses(a, plans, assignments(a))
        self.assertEqual(q["trials"], 48)
        self.assertEqual(q["misses"] + q["success"], 48)
        self.assertTrue(q["plans"])
        self.assertTrue(all(a.accepts(x) for x in q["plans"]))

    def test_search_failure_gets_a_different_start_and_keeps_its_denominator(self):
        a = Mixed(trial(3), "four", np.ones(3, bool))
        plans = [rect.tolist(), a.coordinates(a.start)[0].tolist()]
        masks = [t[:1] for t in assignments(a)]
        with patch.object(
            a,
            "fit",
            side_effect=[
                {"candidates": []},
                {"candidates": [dict(xy=plans[0])]},
                {"candidates": [dict(xy=plans[1])]},
                {"candidates": [dict(xy=plans[1])]},
            ],
        ) as solver:
            q = witnesses(a, plans, masks)
            self.assertEqual(q["trials"], 3)
            self.assertEqual((q["firstMisses"], q["misses"]), (1, 0))
            self.assertFalse(
                np.allclose(
                    solver.call_args_list[0].args[1][0][1], solver.call_args_list[1].args[1][0][1]
                )
            )


if __name__ == "__main__":
    unittest.main()
