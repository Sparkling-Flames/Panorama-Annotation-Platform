import unittest

from study import clean_bundle, verify_roster


def sample(name, tag="u"):
    return dict(
        image=name,
        cohort="straighten",
        members=[dict(person=tag, revision="r", record="d", action="applied")],
        n=1,
        methods={"M0": {"status": "participants"}},
        referenceStatus="ok",
        ledger=[{"sources": [tag]}],
    )


class SafeExportTests(unittest.TestCase):
    def test_raw_records_and_point_ids_never_appear_in_delivery(self):
        out = clean_bundle(dict(samples=[sample("i-1", "privateID")], subset="development"))
        self.assertNotIn("privateID", str(out))
        self.assertEqual(len(out["samples"]), 1)
        self.assertEqual(out["samples"][0]["n"], 1)
        self.assertNotIn("members", out["samples"][0])

    def test_roster_comparison_is_by_image_and_submission_not_just_counts(self):
        a = [sample("i-1"), sample("i-2")]
        verify_roster(a, list(reversed(a)))
        with self.assertRaisesRegex(ValueError, "team"):
            verify_roster(a, [sample("i-1", "new"), sample("i-2")])
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            verify_roster(a, [sample("i-1"), sample("i-1")])


if __name__ == "__main__":
    unittest.main()
