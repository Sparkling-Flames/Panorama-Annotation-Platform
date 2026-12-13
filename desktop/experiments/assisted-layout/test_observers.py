import unittest
import numpy as np
from observers import raw_layout, check_separation, crossed, observed_differences
from test_solver import rect, image


class ExternalObserversTests(unittest.TestCase):
    def test_reconstruct_distinct_local_heights_and_order(self):
        h = np.linspace(1.4, 2.0, 4)
        uv = image(rect, h)
        raw = dict(
            points_1024x512=np.stack([uv[:, [0, i]] * [1024, 512] for i in (1, 2)], axis=1)
            .reshape(-1, 2)
            .tolist(),
            matterport_links_zero_based=[[2 * i, 2 * i + 1] for i in range(4)],
        )
        g = raw_layout(raw)
        np.testing.assert_allclose(g.p, rect, atol=1e-12)
        np.testing.assert_allclose(g.h, h, atol=1e-12)
        raw["matterport_links_zero_based"].reverse()
        with self.assertRaises(ValueError):
            raw_layout(raw)

    def test_no_shared_ids_or_same_person_twice_on_one_image(self):
        a = dict(worker_id="a", image_code="img", object_id=1)
        b = dict(worker_id="b", image_code="img", object_id=2)
        check_separation([a], [b])
        for y in (
            [a],
            [b, b],
            [{**b, "object_id": 1}],
            [{**b, "worker_id": "a", "image_code": "other"}],
        ):
            with self.assertRaises(ValueError):
                check_separation([a], y)

    def test_weights_are_paired_by_image_and_shared_across_buildings(self):
        y = [("a-1", {"u": (0.1, -0.1), "v": (0.1, -0.1)}), ("b-9", {"u": (0.1, -0.1)})]
        r = crossed(y, draws=100)
        np.testing.assert_allclose(r["iou"], [0.1, 0.1], atol=1e-12)
        np.testing.assert_allclose(r["sb"], [-0.1, -0.1], atol=1e-12)
        z = [("a-1", {"u": (0.2, 0), "v": (-0.1, 0)}), ("a-2", {"u": (-0.2, 0), "v": (0.1, 0)})]
        np.testing.assert_allclose(crossed(z, draws=200)["iou"], [0, 0], atol=1e-12)
        d = observed_differences([y[0], ("b-1", {"a": (0.4, -0.4)})])
        self.assertAlmostEqual(d["iou"]["mean"], 0.25)
        self.assertEqual(d["pairs"], 3)


if __name__ == "__main__":
    unittest.main()
