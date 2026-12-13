"""Unanimity of direction across readings is much stronger than existential majority."""
import unittest
import numpy as np
from objection import majority, selection
from whole import compare


class ObjectionTests(unittest.TestCase):
    def test_strict_majority_not_half_and_exclude_inadmissible_challengers(self):
        m = np.array([[1, 1, 1, 0], [0, 0, 2, 1], [0, 0, 0, 1]], float)
        z = majority(m, m, np.eye(4), [0, 1])
        self.assertEqual(z["strong"].tolist(), [0.0, 0.0])
        s = majority(m, m, np.eye(4), [0, 1, 2])
        self.assertEqual(s["strong"][0], 1.0)
        self.assertEqual(s["witness"][0], 2)
        self.assertEqual(s["strong"][2], 0.0)

    def test_each_person_may_mix_readings_and_uses_same_room(self):
        m = np.array([[2.0, 0.0] * 3, [0.0, 0.0] * 3, [3.0, 3.0] * 3])
        f = np.array([[0.0, 2.0] * 3, [0.0, 0.0] * 3, [3.0, 3.0] * 3])
        w = np.repeat(np.eye(3), 2, axis=1) / 2
        r = majority(m, f, w, [0, 1, 2])
        self.assertEqual(r["strong"][0], 0.0)
        self.assertEqual(r["possible"][0], 2.0)
        self.assertEqual(r["strong"][2], 3.0)
        d = compare(m, f, w)
        np.testing.assert_allclose(r["strong"], np.median(-d.transpose(1, 0, 2), 2).max(1))
        np.testing.assert_allclose(r["possible"], np.median(d, 2).max(1))

    def test_majority_cycle_has_no_undefeated_option(self):
        m = np.array([[0.0, 2.0, 1.0], [1.0, 0.0, 2.0], [2.0, 1.0, 0.0]])
        z = majority(m, m, np.eye(3), [0, 1, 2])
        self.assertEqual(z["strong"].tolist(), [1.0, 1.0, 1.0])
        self.assertIsNone(selection(z["strong"], m))
        self.assertEqual(selection(z["strong"], m, 1), 0)

    def test_rejection_can_cost_the_minority_even_when_the_mean_improves(self):
        m = np.array([[0.1, 0.1, 0.0], [0.0, 0.0, 0.8]])
        z = majority(m, m, np.eye(3), [0, 1])
        self.assertEqual(m.mean(1).argmin(), 0)
        self.assertEqual(selection(z["strong"], m), 1)
        self.assertEqual(selection(z["strong"], m, 0.1), 0)


if __name__ == "__main__":
    unittest.main()
