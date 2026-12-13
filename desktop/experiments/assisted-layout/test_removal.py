import unittest
import numpy as np
from test_whole import trial
from test_solver import rect, off
from ballots import Panel
from removal import correspondence, assessment


def row(k, missing=None):
    a = []
    for j in range(5):
        if j == missing:
            continue
        a.append(dict(marks=[dict(index=i + 1, corner=u) for i, u in enumerate(k)]))
    return a


class DropOne(unittest.TestCase):
    def test_active_pair_sets_must_be_identical_on_all_other_seats(self):
        x = row([1, 2, 3, 4])
        y = row([2, 3, 4, 1], 2)
        self.assertEqual(correspondence(x, y, 3), [1, 2, 3, 0])
        z = row([4, 3, 2, 1], 2)
        self.assertEqual(correspondence(x, z, 3), [3, 2, 1, 0])
        self.assertIsNone(correspondence(x, row([2, 4, 3, 1], 2), 3))
        y[0]["marks"][1]["corner"] = None
        self.assertIsNone(correspondence(x, y, 3))
        self.assertIsNone(correspondence(x, row([2, None, 3, 1], 2), 3))
        self.assertRaises(ValueError, correspondence, x, row([1, 2, 3, 4]), 3)

    def test_two_sources_one_member_and_local_heights_may_change_on_revote(self):
        q = trial()
        h = np.asarray(q["frame"]["heights"])
        v = assessment(q, 1, rect, h, off, h)
        self.assertLess(v["M"], 0.0)
        self.assertGreater(v["F"], 0.0)
        self.assertLessEqual(v["low"], v["M"])
        self.assertGreaterEqual(v["high"], v["F"])
        d = Panel(q, 5)
        self.assertAlmostEqual(v["M"], d.audit(rect)["person"][0] - d.audit(off)["person"][0])
        a = assessment(q, 1, rect, h, rect, h + 0.1)
        self.assertLess(a["M"], 0.0)
        self.assertGreater(a["displacement"], 0.0)
        z = assessment(q, 1, rect, h, rect, h)
        self.assertAlmostEqual(z["high"], 0.0)
        self.assertAlmostEqual(z["displacement"], 0.0)

    def test_strict_control_sees_the_same_choices_and_only_the_relevant_voters(self):
        from removal import nearest

        q = trial()
        h = np.asarray(q["frame"]["heights"])
        x = np.asarray(q["frame"]["xy"])
        opts = [
            dict(xy=x, strict=False),
            dict(xy=x + 0.05, strict=True),
            dict(xy=x + 0.01, strict=True),
        ]
        self.assertEqual(nearest(opts, x, h, [5] * 4), 2)
        opts[0]["strict"] = True
        self.assertEqual(nearest(opts, x, h, [5] * 4), 0)
        opts[0].update(xy=x + 0.06)
        opts[1].update(xy=x + 0.1)
        opts[2].update(xy=x + 0.1)
        opts[1]["xy"][0] = x[0]
        opts[2]["xy"][1] = x[1]
        self.assertEqual(nearest(opts, x, h, [50, 1, 1, 1]), 1)
        self.assertEqual(nearest(opts, x, h, [1, 50, 1, 1]), 2)
        self.assertRaises(ValueError, nearest, [dict(xy=x, strict=False)], x, h, [5] * 4)

    def test_influence_uses_common_source_for_each_difference_and_adds_height_only_once(self):
        from removal import influence

        q = trial()
        h = np.asarray(q["frame"]["heights"])
        p = rect
        a = influence(q, 1, [p, p, off], h, [p, p, off], h + 0.1)
        for k in ("M", "F"):
            self.assertAlmostEqual(a["floor" + k], 0.0)
            self.assertAlmostEqual(a["height" + k], a[k])
            self.assertAlmostEqual(a[k], a["ordinary" + k])
        self.assertEqual(a["vsOrdinaryLow"], 0.0)
        self.assertEqual(a["vsOrdinaryHigh"], 0.0)
        b = influence(q, 1, [rect, off, rect], h, [off, rect, off], h + 0.1)
        for k in ("M", "F"):
            self.assertAlmostEqual(b["floor" + k] + b["height" + k], b[k])
            self.assertAlmostEqual(b["vsOrdinary" + k], b[k] - b["ordinary" + k])
            self.assertAlmostEqual(b["vsClosest" + k], 0.0)
        self.assertAlmostEqual(b["vsClosestLow"], 0.0)
        self.assertAlmostEqual(b["vsClosestHigh"], 0.0)


if __name__ == "__main__":
    unittest.main()
