import unittest
from withheld import aggregate, validate, overlaps
from evaluation import SAVED


def fold(image, v, w):
    def value(x):
        return {k: x for k in SAVED} if x is not None else None

    return dict(
        image=image,
        n=3,
        status="ok",
        scores={"M0": value(w), "guard-arc": value(v)},
        fit={"M0": "ok", "guard-arc": "ok"},
    )


class WithheldTests(unittest.TestCase):
    def test_floor_equivalence_ignores_height_start_and_direction_but_not_wiring(self):
        def node(values, image="a"):
            return dict(image=image, test=dict(xy=[[i, -i * i] for i in values]))

        x = overlaps(
            [
                node([1, 2, 3, 4]),
                node([3, 2, 1, 4]),
                node([1, 3, 2, 4]),
                node([1, 5, 6]),
                node([9, 8, 7]),
                node([1, 5, 6], "b"),
            ]
        )
        self.assertEqual(x["sameFloor"], [True, True, False, False, False, False])
        self.assertEqual(x["sharedPoint"], [True, True, True, True, False, False])

    def test_worker_averages_do_not_overweight_larger_teams(self):
        rows = [fold("a-1", 0.81, 0.8)] * 4 + [fold("b-2", 0.9, 0.8)] + [fold("c-3", None, None)]
        v = aggregate(rows, "guard-arc", "M0")
        self.assertEqual((v["n"], v["folds"], v["total"], v["images"]), (2, 5, 6, 3))
        self.assertAlmostEqual(v["iou"]["mean"], 0.055)
        self.assertEqual(v["complete"], 2)
        self.assertEqual(v["build"]["a"]["n"], 1)

    def test_missing_fold_or_swapped_team_is_an_error(self):
        rows = [fold("a-1", 0.81, 0.8)] * 4
        validate(rows, {"a-1": 4, "other": 3})
        with self.assertRaises(ValueError):
            validate(rows[:-1], {"a-1": 4})
        with self.assertRaises(ValueError):
            validate(rows, {"b-1": 4})


if __name__ == "__main__":
    unittest.main()
