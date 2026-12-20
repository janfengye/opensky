"""Exercise the actual portal callbacks without a desktop session or physical input."""
import runpy
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

gi = Mock()
with patch.dict("sys.modules", {"gi": gi, "gi.repository": gi.repository}):
    portal = runpy.run_path(str(Path(__file__).parents[1] / "app/gnome-portal.py"))


class FrameTest(unittest.TestCase):
    def setUp(self):
        self.desktop = portal["Desktop"](Mock(), Mock())
        self.desktop.origin = (0, 0)
        self.desktop.size = (2, 1)
        self.desktop.cursor = (1, 0)

    def push(self, pixels, meta=None):
        sample = Mock()
        caps = sample.get_caps().get_structure()
        caps.get_value.side_effect = {"width": 2, "height": 1}.get
        data = sample.get_buffer()
        data.get_size.return_value = len(pixels)
        data.extract_dup.return_value = pixels
        portal["GstVideo"].buffer_get_video_region_of_interest_meta_id.return_value = meta
        self.desktop.update(sample, 3)

    def test_cursor_only_update_preserves_pixels(self):
        self.push(b"")
        self.assertIsNone(self.desktop.sample)
        self.push(b"abcdefgh")
        self.push(b"", Mock(x=1, y=0))
        self.assertEqual(self.desktop.observed, 3)
        self.assertEqual(self.desktop.cursor, (1, 0))
        self.assertEqual(self.desktop.frame({})[1], b"abcdefgh")
        self.push(b"12345678")
        self.assertEqual(self.desktop.frame({})[1], b"12345678")

    def test_incomplete_frame_is_rejected(self):
        self.push(b"abc")
        with self.assertRaises(RuntimeError):
            self.desktop.frame({})


class PointerCase(unittest.TestCase):
    def setUp(self):
        self.desktop = d = portal["Desktop"](Mock(), Mock())
        d.origin, d.size = (0, 0), (800, 600)
        self.pixels = d.size
        d.node = 1
        d.notify = Mock()
        self.done, self.fail = Mock(), Mock()
        self.request = dict(x=320, y=100, button="left", count=1)
        self.time = 2
        clock = patch("time.monotonic", side_effect=lambda: self.time)
        clock.start()
        self.addCleanup(clock.stop)
        portal["GLib"].timeout_add.reset_mock()

    def frame(self, point, received):
        self.time = max(self.time, received)
        sample = Mock()
        sample.get_caps().get_structure().get_value.side_effect = {
            "width": self.pixels[0],
            "height": self.pixels[1],
        }.get
        meta = Mock(x=point[0], y=point[1]) if point else None
        portal["GstVideo"].buffer_get_video_region_of_interest_meta_id.return_value = meta
        self.desktop.update(sample, received)

    def move(self):
        self.desktop.after_move(self.request, self.done, self.fail)
        return portal["GLib"].timeout_add.call_args.args[1]


class InitialPointerTest(PointerCase):
    def test_stream_without_cursor_metadata_cannot_authorize_a_click(self):
        self.frame(None, 1.9)
        check = self.move()
        self.frame(None, 2.1)
        self.time = 2.4
        self.assertFalse(check())
        self.fail.assert_called_once()
        self.done.assert_not_called()
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_called_once_with(
            "NotifyPointerMotionAbsolute", "(oa{sv}udd)", 1, 320.0, 100.0
        )

    def test_click_at_current_position_needs_no_prior_move(self):
        self.frame((320, 100), 1.9)
        self.desktop.click(self.request)
        self.assertEqual(self.desktop.notify.call_count, 2)


class PointerTest(PointerCase):
    def setUp(self):
        super().setUp()
        self.sample(320, 1)
        self.check = self.move()
        self.desktop.notify.assert_called_once_with(
            "NotifyPointerMotionAbsolute", "(oa{sv}udd)", 1, 320.0, 100.0
        )
        self.desktop.notify.reset_mock()

    def sample(self, x, when):
        self.frame(None if x is None else (x, 100), when)

    def test_delayed(self):
        self.sample(320, 1.99)
        self.assertTrue(self.check())
        self.done.assert_not_called()
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.done.assert_called_once()
        self.desktop.click(self.request)
        self.assertEqual(self.desktop.notify.call_count, 2)

    def test_no_metadata(self):
        self.sample(None, 2.1)
        self.time = 2.4
        self.assertFalse(self.check())
        self.fail.assert_called_once()
        self.done.assert_not_called()
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

    def test_moved_after_confirmation(self):
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.sample(321, 2.2)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

    def test_cursor_leaves_the_shared_display_after_confirmation(self):
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.sample(None, 2.2)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

    def test_timeout_cannot_be_reversed_by_a_late_matching_frame(self):
        self.time = 2.4
        self.assertFalse(self.check())
        self.fail.assert_called_once()
        self.sample(320, 2.4)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

    def test_superseded_timer_cannot_approve_a_new_move_to_the_same_point(self):
        check = self.move()
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.fail.assert_called_once()
        self.done.assert_not_called()
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.assertFalse(check())
        self.done.assert_called_once()

    def test_stopped(self):
        self.desktop.stopping = True
        self.sample(320, 2.1)
        self.assertFalse(self.check())
        self.done.assert_not_called()
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()


class ScaledPointerTest(PointerCase):
    def setUp(self):
        super().setUp()
        self.desktop.size = (1648, 1030)
        self.pixels = (2884, 1802)
        self.request.update(x=710, y=460)

    def test_fractional_scale_uses_logical_delta_and_waits_for_cursor(self):
        # GNOME 46 interprets an absolute (710, 460) as stream pixels,
        # which would put the pointer at logical (406, 263).
        self.frame((1442, 901), 1.9)
        check = self.move()
        d = self.desktop
        d.notify.assert_called_once_with(
            "NotifyPointerMotion", "(oa{sv}dd)", -114.0, -55.0
        )
        self.frame((1243, 805), 1.99)
        self.assertTrue(check())
        with self.assertRaises(RuntimeError):
            d.click(self.request)
        self.frame((1243, 805), 2.1)
        self.assertFalse(check())
        self.done.assert_called_once()
        d.click(self.request)
        self.assertEqual(d.notify.call_count, 3)

    def test_scaled_secondary_screen_uses_the_fractional_cursor(self):
        d = self.desktop
        d.origin, d.size = (-1440, -100), (1440, 960)
        self.pixels = (2880, 1920)
        self.frame((201, 401), 1.9)
        self.request.update(x=-1, y=859)
        check = self.move()
        d.notify.assert_called_once_with(
            "NotifyPointerMotion", "(oa{sv}dd)", 1338.5, 758.5
        )
        self.frame((2878, 1918), 2.1)
        self.assertFalse(check())
        self.done.assert_called_once()

    def test_no_relative_move_from_unknown_old_or_outside_cursor(self):
        for point, received in [((35, 40), 1), (None, 1.8), ((2884, 0), 1.9)]:
            with self.subTest(point=point):
                self.frame(point, received)
                self.desktop.after_move(self.request, self.done, self.fail)
                self.fail.assert_called_once()
                self.fail.reset_mock()
                self.done.assert_not_called()
                self.desktop.notify.assert_not_called()

    def test_old_matching_frame_cannot_reverse_a_move_away(self):
        self.frame((1442, 901), 1.9)
        check = self.move()
        self.frame((1243, 805), 2.1)
        self.assertFalse(check())
        self.frame((1300, 820), 2.2)
        self.frame((1243, 805), 2.15)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.assertEqual(self.desktop.notify.call_count, 1)

    def test_no_move_outside_the_shared_monitor(self):
        self.frame((1442, 901), 1.9)
        for x, y in [(-1, 0), (1648, 1), (0, -1), (1, 1030)]:
            self.request.update(x=x, y=y)
            self.desktop.after_move(self.request, self.done, self.fail)
            self.fail.assert_called_once()
            self.fail.reset_mock()
        self.desktop.notify.assert_not_called()

    def test_rounded_cursor_must_still_be_inside_the_shared_monitor(self):
        self.desktop.size = (1440, 960)
        self.pixels = (2880, 1920)
        self.frame((2879, 480), 1.9)
        self.request.update(x=1440, y=240)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

    def test_off_target_and_stop_prevent_input(self):
        self.frame((1442, 901), 1.9)
        check = self.move()
        self.frame((710, 460), 2.1)
        self.time = 2.4
        self.assertFalse(check())
        self.fail.assert_called_once()
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.stopping = True
        self.frame((1243, 805), 2.5)
        self.desktop.after_move(self.request, self.done, self.fail)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.assertEqual(self.desktop.notify.call_count, 1)
        self.done.assert_not_called()


if __name__ == "__main__":
    unittest.main()
