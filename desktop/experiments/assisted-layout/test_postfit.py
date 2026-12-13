import unittest
from test_solver import rect, off
from test_arcs import toy
from postfit import manual_preference, safe_replay, preference_summary


def method(xy, s):
    return dict(status="ok", xy=xy.tolist(), heights=s["frame"]["heights"])


class AuditTests(unittest.TestCase):
    def test_support_is_counted_per_person_even_with_incomplete_wall_coverage(self):
        s = toy()
        s["ledger"][1]["sources"].pop()
        s["ledger"][0]["manualDirect"].pop()
        s["ledger"][1]["manualDirect"].pop()
        m = manual_preference(s, {"x": method(rect, s), "y": method(off, s)})
        self.assertEqual(m["x"]["votes"], 19)
        self.assertEqual(m["x"]["closer"], 5)
        self.assertEqual(m["x"]["farther"], 0)
        self.assertEqual(m["x"]["people"], 5)
        self.assertEqual(m["y"]["same"], 5)
        self.assertAlmostEqual(m["y"]["gain"], 0, places=9)
        self.assertEqual(m["x"]["perCorner"][1]["closer"], 4)
        self.assertTrue(all(p["spread"] < 1e-6 for p in m["x"]["perCorner"]))
        self.assertFalse("person" in str(m))
        self.assertTrue(m["x"]["gain"] > 0)

    def test_unavailable_manual_points_cannot_be_imputed_by_submission_or_reference(self):
        s = toy()
        s["ledger"][1]["sources"][0]["m"] = None
        self.assertEqual(manual_preference(s, {"x": method(rect, s)}), {})
        s = toy()
        s.update(image="a-2", n=5, applied=4, selectedCount=4, changedGroups=False)
        s["methods"] = {"M0": method(off, s)}
        old = {**s, "methods": {"M0": method(rect, s)}}
        with self.assertRaisesRegex(ValueError, "Drift"):
            safe_replay(s, old)

    def test_people_within_image_do_not_form_independent_validation_cases(self):
        def row(gain, delta):
            return dict(
                people=5,
                closer=3 if gain else 2,
                farther=2 if gain else 3,
                same=0,
                deltaIou=delta,
                deltaSb=-delta,
                high=1,
                highWorse=0,
            )

        data = [row(True, 0.1), row(True, -0.2), row(False, 0.3)]
        d = preference_summary(data)
        self.assertEqual(d["n"], 3)
        self.assertEqual(d["majority"], 2)
        self.assertEqual(d["bothWorseDespite"], 1)
        self.assertEqual(d["bothBetterAgainst"], 1)


if __name__ == "__main__":
    unittest.main()
