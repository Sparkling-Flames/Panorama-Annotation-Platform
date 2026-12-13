import unittest
from turns import turn_check


class TurnCheckTests(unittest.TestCase):
    def test_insufficient_sign_evidence_is_unknown_even_in_unanimous_small_teams(self):
        result = turn_check([[1.3] * 5, [], [0.0] * 12, [-0.25] * 5])
        self.assertFalse(result["alert"])
        self.assertEqual(result["testable"], 0)
        self.assertAlmostEqual(result["adjusted"], 0.25)
        self.assertEqual(result["corners"][2]["nonzero"], 0)

    def test_opposing_and_balanced_turns_cannot_cancel_each_other(self):
        result = turn_check([[1.1] * 10, [-1.1] * 10, [2, -3] * 5, [-4, 5] * 5])
        self.assertTrue(result["alert"])
        self.assertEqual(result["testable"], 4)
        self.assertAlmostEqual(result["adjusted"], 8 / 1024)
        self.assertEqual(result["corners"][2]["p"], 1.0)
        self.assertEqual(result["corners"][0]["median"], 1.1)
        self.assertEqual(result["corners"][1]["median"], -1.1)
        self.assertFalse(turn_check([])["alert"])


if __name__ == "__main__":
    unittest.main()
