import unittest
from copy import deepcopy
from test_construction import examples
from replay_people import lookup, export_person, check_replay, identity
from review import prepare


class TraceTests(unittest.TestCase):
    def test_replacing_a_source_preserving_aggregates_is_detected(self):
        from review import run_case, finalize
        from pipeline import desktop

        s = examples()[0]
        s.update(image="lab", cohort="straighten")
        raw = identity(s)
        self.assertNotIn("person", str(raw))
        self.assertNotIn("manual", str(raw))
        info = prepare(s)
        q = run_case(info["input"])
        checks = desktop("audit", payload=[dict(ring=s["ring"], proposals=q["proposals"])])[0]
        r = finalize(s, info, q, checks)
        self.assertTrue(check_replay(r, s, raw))
        t = deepcopy(s)
        t["members"][0]["record"] = t["ballot"]["seats"][0]["record"] = "new-record"
        with self.assertRaises(ValueError):
            check_replay(r, t, raw)
        t = deepcopy(s)
        mark = t["ballot"]["seats"][1]["marks"][0]
        for k in ("manual", "final"):
            mark[k]["top"]["v"] += 1e-5
        v = next(
            p
            for p in t["ledger"][mark["order"] - 1]["sources"]
            if p["person"] == t["members"][1]["person"]
        )
        v["m"][1] += 1e-5
        v["f"][1] += 1e-5
        with self.assertRaises(ValueError):
            check_replay(r, t, raw)

    def test_reverse_lookup_includes_only_requested_member_and_pair(self):
        s = examples()[0]
        s.update(image="lab", cohort="straighten")
        r = prepare(s)["public"]
        ref = lookup(s, 2, 4)
        self.assertEqual(ref["seat"], 2)
        self.assertEqual(ref["record"], s["members"][1]["record"])
        self.assertEqual(ref["marks"][0]["index"], 4)
        self.assertEqual(len(ref["marks"]), 1)
        self.assertEqual(len(lookup(s, 3, None)["marks"]), 4)
        self.assertRaises(ValueError, lookup, s, 0, None)
        self.assertRaises(ValueError, lookup, s, 4, None)
        self.assertRaises(ValueError, lookup, s, 3, 0)
        self.assertRaises(ValueError, lookup, s, 3, 6)
        self.assertTrue(check_replay(r, s))
        r["people"][0]["marks"][0]["group"] = 9
        self.assertRaises(ValueError, check_replay, r, s)

    def test_same_seat_cannot_change_marks_across_reruns(self):
        s = examples()[0]
        s.update(image="lab", cohort="straighten")
        r = prepare(s)["public"]
        other = deepcopy(s)
        other["members"][0]["action"] = "unseen"
        with self.assertRaises(ValueError):
            check_replay(r, other)
        r.update(status="review", selected=None)
        v = list(export_person(r))
        self.assertEqual(len(v), 3)
        self.assertTrue(all(x["error"] is None and x["input"] == 4 for x in v))
        self.assertTrue(all("record" not in x and "person" not in x for x in v))


if __name__ == "__main__":
    unittest.main()
