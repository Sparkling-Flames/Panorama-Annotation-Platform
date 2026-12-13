import unittest
import numpy as np
from test_arcs import toy
from test_solver import rect, off
from controls import control_group, control_inputs, check_fixed
from solver import solve


class ControlsTests(unittest.TestCase):
    def test_held_out_control_replays_the_identical_primary_retry_start(self):
        from unittest.mock import patch
        from arc_pipeline import fit_group, GuardedRoom
        from solver import Rays

        s = control_inputs(toy())
        original = GuardedRoom.fit

        def limited(room, obs, starts, **kwargs):
            if (
                isinstance(obs, Rays)
                and room.anchor_guard
                and starts[0][0] == "projection"
                and not limited.blocked
            ):
                limited.blocked = True
                return dict(status="not-found", candidates=[], failures=[9])
            return original(room, obs, starts, **kwargs)

        with patch.object(GuardedRoom, "fit", limited):
            limited.blocked = False
            primary = fit_group(s)
            limited.blocked = False
            rerun = control_group({**s, "repeatH": primary["guard-H"]["retryStart"]})
        for key in ("status", "candidates", "failures"):
            self.assertEqual(rerun["guard-H"][key], primary["guard-H"][key])
        self.assertTrue(rerun["guard-H"]["candidates"][0]["start"].startswith("retry-guard-"))

    def test_manual_center_is_not_the_submission_and_ignores_minority_tail(self):
        s = toy()
        first = control_group(control_inputs(s))
        for g in s["ledger"]:
            g["sources"][0]["m"][2] += 0.003
        other = control_group(control_inputs(s))
        for left, right in (("guard-A", "guard-H"), ("tight-A", "tight-H")):
            self.assertEqual(first[left], other[left])
            x = np.array(first[left]["candidates"][0]["xy"])
            np.testing.assert_allclose(x, rect, atol=1e-5)
            self.assertGreater(
                np.linalg.norm(x - np.array(other[right]["candidates"][0]["xy"])), 0.0001
            )

    def test_manual_center_has_two_observed_latitudes_independent_of_frozen_height(self):
        from controls import center_rays
        from anchors import Anchor
        from solver import observations

        s = toy()
        for g in s["ledger"]:
            for p in g["sources"]:
                p["m"][1] += 0.04
        d = observations(s, "M4-M")
        target = center_rays(Anchor(s), d)
        np.testing.assert_allclose(target.unit, d.unit, atol=1e-13)
        np.testing.assert_array_equal(target.y, d.y)

    def test_submitted_observations_equal_to_medians_make_identical_fits(self):
        s = toy()
        p = control_inputs(s)
        a = control_group(p)
        for suffix in ("guard", "tight"):
            # F rays are projected back through trigonometric functions.
            x, y = a[suffix + "-M3"], a[suffix + "-F"]
            self.assertEqual((x["status"], y["status"]), ("ok", "ok"))
            self.assertEqual(x["failures"], y["failures"])
            for u, v in zip(x["candidates"], y["candidates"], strict=True):
                self.assertEqual(u["start"], v["start"])
                self.assertAlmostEqual(u["loss"], v["loss"], places=13)
                np.testing.assert_allclose(u["xy"], v["xy"], atol=1e-13, rtol=0)
            self.assertEqual(a[suffix + "-H"]["status"], "ok")
            np.testing.assert_allclose(a[suffix + "-H"]["candidates"][0]["xy"], rect, atol=1e-5)
            self.assertGreater(
                np.linalg.norm(np.array(a[suffix + "-F"]["candidates"][0]["xy"]) - rect), 0.001
            )
        self.assertEqual(a["M4-F"], solve(s)["M4-F"])

    def test_score_and_identity_are_unavailable_in_both_observation_streams(self):
        s = toy()
        s["reference"] = "private"
        s["methods"]["M0"] = {"scores": "private"}
        for g in s["ledger"]:
            for src in g["sources"]:
                src.update(record="private", pair="private")
        self.assertNotIn("private", str(control_inputs(s)))
        a = dict(status="ok", xy=off.tolist(), heights=s["frame"]["heights"])
        check_fixed(a, a)
        with self.assertRaises(ValueError):
            check_fixed(a, {**a, "xy": rect.tolist()})
        with self.assertRaises(ValueError):
            check_fixed(a, {"status": "other"})


if __name__ == "__main__":
    unittest.main()
