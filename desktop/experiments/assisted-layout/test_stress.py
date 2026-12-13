import unittest
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from stress import make_case, bridge, run_batch, SCENARIOS, score_panel


class SyntheticTests(unittest.TestCase):
    def test_slope_and_shared_bias_are_observationally_identical(self):
        a = make_case("slant5", 5, 0)
        b = make_case("bias5", 5, 0)
        self.assertEqual(a["votes"], b["votes"])
        self.assertNotEqual(a["xy"], b["xy"])
        self.assertEqual(a["heights"], b["heights"])
        self.assertEqual(a, make_case("slant5", 5, 0))
        # A minority top bias never moves the observed floor before the tool.
        c = make_case("clean", 5, 0)
        d = make_case("ceiling", 5, 0)
        np.testing.assert_array_equal(
            np.asarray(c["votes"])[:, :, [0, 2]], np.asarray(d["votes"])[:, :, [0, 2]]
        )
        self.assertNotEqual(c["votes"], d["votes"])

    def test_frozen_synthetic_samples_use_real_team_and_audit(self):
        tests = [make_case(kind, 5, 2) for kind in SCENARIOS if kind != "bias5"]
        sample = bridge([t["votes"] for t in tests])["samples"]
        self.assertEqual(len(sample), len(tests))
        self.assertTrue(all(t["n"] == 5 for t in sample))
        self.assertFalse(any(t.get("reference") for t in sample))
        with ThreadPoolExecutor(max_workers=1) as pool:
            outcomes = run_batch(tests, pool)
        a = next(t for t in outcomes if t["scenario"] == "slant5")
        b = next(t for t in outcomes if t["scenario"] == "bias5")
        self.assertEqual(a["fit"], b["fit"])
        self.assertNotEqual(a["scores"]["M0"], b["scores"]["M0"])
        self.assertTrue(any(t["fit"]["guard-arc"] == "ok" for t in outcomes))
        self.assertEqual(len(outcomes), len(SCENARIOS))
        for t in outcomes:
            self.assertEqual(t["unsafe"], 0)
        self.assertEqual(score_panel(outcomes, "adaptive-pair")["total"], len(outcomes))


if __name__ == "__main__":
    unittest.main()
