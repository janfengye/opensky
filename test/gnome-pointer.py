"""Exercise the actual portal callbacks without a desktop session or physical input."""
import ctypes
import runpy
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

gi = Mock()
with patch.dict("sys.modules", {"gi": gi, "gi.repository": gi.repository}):
    portal = runpy.run_path(str(Path(__file__).parents[1] / "app/gnome-portal.py"))
pw = portal["pipewire"]


def picture(width, height, pixels, stride=None):
    return pw.Picture(width, height, stride or width * 4, pixels)


class KeyboardTest(unittest.TestCase):
    def setUp(self):
        self.desktop = portal["Desktop"](Mock(), Mock())
        self.desktop.notify = Mock()
        self.settings = self.desktop.keyboard.settings = Mock()
        self.maps = {
            ("us", ""): {"a": (97, 30)},
            ("ir", ""): {"س": (0x5D3, 31)},
            ("de", "nodeadkeys"): {"ß": (0xDF, 12)},
        }
        layouts = patch.dict(
            portal["Keyboard"].layout.__globals__,
            {"layout_keys": lambda name, variant="": self.maps.get((name, variant), {})},
        )
        layouts.start()
        self.addCleanup(layouts.stop)

    def sources(self, available, recent=()):
        def value(key):
            return Mock(unpack=lambda: {"sources": available, "mru-sources": recent}[key])

        self.settings.get_value.side_effect = value

    def assert_paused(self):
        d = self.desktop
        for send, message in (
            (d.typable, {"text": "a"}),
            (d.type, {"text": "a"}),
            (d.press, {"keys": [0xFFE3, "a"]}),
        ):
            with self.subTest(operation=send.__name__):
                with self.assertRaisesRegex(RuntimeError, "^Unknown keyboard layout$"):
                    send(message)
                d.notify.assert_not_called()

    def test_settings_require_the_input_source_schema_and_both_keys(self):
        gio = portal["Gio"]
        source, schema = Mock(), Mock()
        schema.has_key.side_effect = lambda name: name == "sources"
        for registry, entry in ((None, None), (source, None), (source, schema)):
            source.lookup.return_value = entry
            with patch.object(
                gio.SettingsSchemaSource, "get_default", return_value=registry
            ):
                with patch.object(gio.Settings, "new") as new:
                    self.desktop.keyboard = portal["Keyboard"]()
                    new.assert_not_called()
            self.assert_paused()

    def test_empty_ambiguous_and_unknown_sources_do_not_send_keys(self):
        choices = [("xkb", "us"), ("xkb", "ir")]
        for available, recent in (
            ([], []),
            (choices, []),
            (choices, [("xkb", "removed")]),
            (choices, [("xkb", "removed"), choices[0]]),
            ([("xkb", "")], []),
            ([("xkb", "+intl")], []),
            ([("xkb", "unknown")], []),
            ([("unknown", "us")], []),
        ):
            with self.subTest(available=available, recent=recent):
                self.sources(available, recent)
                self.assert_paused()

    def test_recent_variant_and_non_latin_shortcut(self):
        us, de, ir = ("xkb", "us"), ("xkb", "de+nodeadkeys"), ("xkb", "ir")
        self.sources([us, de], [de, us])
        self.desktop.type({"text": "ß"})
        self.assertEqual(self.desktop.notify.call_args_list[0].args[2:], (0xDF, 1))
        self.sources([ir], [de])
        self.desktop.press({"keys": [0xFFE3, "a"]})
        self.desktop.notify.assert_any_call("NotifyKeyboardKeycode", "(oa{sv}iu)", 30, 1)

    def test_input_method_paste_rechecks_the_source_after_the_clipboard_wait(self):
        self.sources([("ibus", "pinyin")])
        self.assertEqual(self.desktop.typable({"text": "a"}), {"typable": False})
        self.desktop.paste({})
        self.assertEqual(self.desktop.notify.call_count, 4)
        self.desktop.notify.reset_mock()
        self.sources([])
        with self.assertRaisesRegex(RuntimeError, "keyboard layout"):
            self.desktop.paste({})
        self.desktop.notify.assert_not_called()


class GrantTest(unittest.TestCase):
    def start(self, result, stopped=False, code=0):
        d = portal["Desktop"](Mock(), Mock())
        d.bus = Mock()
        d.bus.get_unique_name.return_value = ":1.42"
        d.play = Mock()
        d.first_frame = lambda _deadline, done, _fail: done()
        done, fail = Mock(), Mock()
        d.start("saved", done, fail)
        for reply in ({"session_handle": "/mock"}, {}, {}, result):
            response = d.bus.signal_subscribe.call_args.args[-1]
            if stopped and reply is result:
                d.stop()
            params = Mock()
            params.unpack.return_value = (code if reply is result else 0, reply)
            with patch.object(portal["GLib"], "Error", OSError):
                response(None, None, None, None, None, params)
        return d, done, fail

    def test_a_missing_portal_says_what_to_install(self):
        class Failed(Exception):
            message = "GDBus.Error:org.freedesktop.DBus.Error.Any_1: No such: interface"

            def matches(self, _quark, code):
                return code == self.args[0]

        codes, describe = portal["Gio"].DBusError, portal["describe"]
        d = portal["Desktop"](Mock(), Mock())
        d.bus.get_unique_name.return_value = ":1.2"
        with patch.object(portal["GLib"], "Error", Failed):
            for code, text in (
                (codes.UNKNOWN_METHOD, "Install xdg-desktop-portal-gnome"),
                (codes.SERVICE_UNKNOWN, "Install xdg-desktop-portal-gnome"),
                (codes.TIMEOUT, "^No such: interface$"),
            ):
                with patch.object(d, "call", side_effect=Failed(code)):
                    with self.assertRaises(Exception) as raised:
                        d.start(None, Mock(), Mock())
                    self.assertRegex(describe(raised.exception), text)
                    d.bus.signal_unsubscribe.assert_called_once()
                    d.bus.signal_unsubscribe.reset_mock()
                # Later on it's the session that's gone, not the package.
                with patch.object(d, "call", side_effect=Failed(code)):
                    with self.assertRaises(Failed) as raised:
                        d.request("x", "Start", "(oa{sv})", (), {}, Mock(), Mock())
                    self.assertEqual(
                        describe(raised.exception), "No such: interface"
                    )
                    d.bus.signal_unsubscribe.reset_mock()

    def test_incomplete_grants_cannot_be_remembered(self):
        streams = [(7, {"size": (800, 600)})]
        for devices, screens in (
            (0, streams),
            (1, streams),
            (2, streams),
            (3, []),
            (3, streams * 2),
            (3, [(7, {})]),
            (3, [(7, {"size": (0, 600)})]),
            (3, [(7, {"size": (800, 600), "position": (0,)})]),
        ):
            with self.subTest(devices=devices, screens=screens):
                d, done, fail = self.start(
                    dict(devices=devices, streams=screens, restore_token="saved")
                )
                done.assert_not_called()
                fail.assert_called_once()
                d.play.assert_not_called()
                d.emit.assert_called_once_with({"event": "incomplete"})

    def test_valid_one_time_share_needs_no_restore_token(self):
        result = dict(devices=3, streams=[(7, {"size": (800, 600)})])
        d, done, fail = self.start(result)
        d.emit.assert_not_called()
        d.play.assert_called_once()
        done.assert_called_once()
        fail.assert_not_called()

    def test_stop_retains_a_complete_grant_without_starting_the_stream(self):
        result = dict(
            devices=3, streams=[(7, {"size": (800, 600)})], restore_token="new"
        )
        d, done, fail = self.start(result, stopped=True)
        d.emit.assert_called_once_with({"event": "token", "token": "new"})
        d.play.assert_not_called()
        done.assert_not_called()
        fail.assert_not_called()
        d.loop.quit.assert_called_once()

    def test_declining_does_not_change_the_saved_choice(self):
        d, done, fail = self.start({}, code=1)
        d.emit.assert_not_called()
        d.play.assert_not_called()
        done.assert_not_called()
        fail.assert_called_once()


class FrameTest(unittest.TestCase):
    def setUp(self):
        self.desktop = portal["Desktop"](Mock(), Mock())
        self.desktop.origin = (0, 0)
        self.desktop.size = (2, 1)
        self.desktop.cursor = (1, 0)

    def push(self, pixels, point=None):
        shown = picture(2, 1, pixels) if pixels else None
        self.desktop.update(shown, (2, 1), point, 3)

    def test_cursor_only_update_preserves_pixels(self):
        self.push(b"")
        self.assertIsNone(self.desktop.shown)
        self.push(b"abcdefgh")
        self.push(b"", (1, 0))
        self.assertEqual(self.desktop.observed, 3)
        self.assertEqual(self.desktop.cursor, (1, 0))
        self.assertEqual(self.desktop.frame({})[1], b"abcdefgh")
        self.push(b"12345678")
        self.assertEqual(self.desktop.frame({})[1], b"12345678")

    def test_incomplete_frame_is_rejected(self):
        self.push(b"abc")
        with self.assertRaises(RuntimeError):
            self.desktop.frame({})

    def test_padded_rows_are_sent_without_the_padding(self):
        self.desktop.size = (1, 2)
        padded = picture(1, 2, b"abcd----efgh----", stride=8)
        self.desktop.update(padded, (1, 2), None, 3)
        header, pixels = self.desktop.frame({})
        self.assertEqual(header, {"width": 1, "height": 2, "format": "BGRA"})
        self.assertEqual(pixels, b"abcdefgh")


class StreamTest(unittest.TestCase):
    """Real PipeWire structures in memory, with a stand-in for its library."""

    def setUp(self):
        self.pipewire = Mock()
        self.pipewire.pw_stream_connect.return_value = 0
        self.received, self.ended = Mock(), Mock()
        self.kept = []
        self.stream = pw.Stream(9, 7, self.received, self.ended, self.pipewire)

    def buffer(self, pixels=b"", point=None, flags=0):
        data = ctypes.create_string_buffer(pixels, 8)
        chunk = pw.Chunk(0, len(pixels), 8, flags)
        cursor = pw.Cursor(id=1 if point else 0)
        cursor.x, cursor.y = point or (0, 0)
        meta = pw.Meta(pw.CURSOR, ctypes.sizeof(cursor), ctypes.addressof(cursor))
        plane = pw.Data(
            type=pw.MEMORY_FILE,
            maxsize=8,
            data=ctypes.addressof(data),
            chunk=ctypes.pointer(chunk),
        )
        contents = pw.Contents(1, 1, ctypes.pointer(meta), ctypes.pointer(plane))
        buffer = ctypes.pointer(pw.Buffer(ctypes.pointer(contents)))
        self.kept.append((data, chunk, cursor, meta, plane, contents))
        return buffer

    def process(self, *buffers):
        self.received.reset_mock()
        self.pipewire.pw_stream_queue_buffer.reset_mock()
        self.pipewire.pw_stream_dequeue_buffer.side_effect = [*buffers, None]
        self.stream.process(None)
        back = [c.args[1] for c in self.pipewire.pw_stream_queue_buffer.call_args_list]
        self.assertCountEqual(
            [ctypes.addressof(b.contents) for b in back],
            [ctypes.addressof(b.contents) for b in buffers],
        )

    def agree(self):
        size = pw.pair(pw.RECTANGLE, 2, 1)
        for agreed in (size, pw.choice(0, size), pw.choice(pw.RANGE, size, size)):
            self.stream.size = None
            fields = {pw.MEDIA_TYPE: pw.number(pw.VIDEO, pw.ID), pw.VIDEO_SIZE: agreed}
            answer = pw.pointers([pw.table(pw.FORMAT_OBJECT, pw.FORMAT, fields)])
            self.stream.agreed(None, pw.FORMAT, answer[0])
            self.assertEqual(self.stream.size, (2, 1))

    def test_a_gone_screen_never_becomes_another_source(self):
        _stream, _direction, node, flags = self.pipewire.pw_stream_connect.call_args.args[:4]
        self.assertEqual(node, 7)
        self.assertTrue(flags & pw.DONT_RECONNECT)
        self.stream.changed(None, 0, pw.UNCONNECTED, None)
        self.ended.assert_not_called()
        self.stream.changed(None, 2, pw.STREAMING, None)
        self.stream.changed(None, 3, pw.UNCONNECTED, None)
        self.ended.assert_called_once()
        self.stream.changed(None, 0, pw.FAILED, b"gone")
        self.assertEqual(self.ended.call_count, 2)

    def test_asking_again_needs_a_running_stream(self):
        active = self.pipewire.pw_stream_set_active
        self.stream.refresh()
        active.assert_not_called()
        self.stream.changed(None, 2, pw.STREAMING, None)
        self.stream.refresh()
        self.assertEqual([c.args[1] for c in active.call_args_list], [False, True])
        self.stream.close()
        self.stream.refresh()
        self.assertEqual(active.call_count, 2)
        # Closing is not the screen going away.
        self.stream.changed(None, 3, pw.UNCONNECTED, None)
        self.ended.assert_not_called()

    def test_the_agreed_size_is_read_and_the_pointer_requested(self):
        self.agree()
        wanted, count = self.pipewire.pw_stream_update_params.call_args.args[1:]
        self.assertEqual(count, 2)
        self.assertEqual(
            pw.read_table(wanted[1])[pw.META_TYPE], pw.number(pw.CURSOR)[8:12]
        )
        self.stream.size = None
        self.stream.agreed(None, pw.FORMAT, None)
        self.assertIsNone(self.stream.size)

    def test_a_pointer_only_update_arrives_without_a_picture(self):
        self.agree()
        # What GNOME sends when the graphics card draws the pointer.
        self.process(self.buffer(point=(320, 100), flags=pw.CORRUPTED))
        picture, size, point, _time = self.received.call_args.args
        self.assertEqual((picture, size, point), (None, (2, 1), (320, 100)))
        self.process(self.buffer(b"abcdefgh"))
        picture, _size, point, _time = self.received.call_args.args
        self.assertEqual((picture.pixels, point), (b"abcdefgh", None))
        self.process(self.buffer(b"abcdefgh", (1, 1), pw.CORRUPTED))
        self.assertIsNone(self.received.call_args.args[0])

    def test_the_newest_picture_and_place_win_and_every_buffer_goes_back(self):
        self.agree()
        self.process(
            self.buffer(b"11111111", (1, 1)),
            self.buffer(point=(2, 2)),
            self.buffer(b"22222222", (3, 3)),
            self.buffer(point=(4, 4)),
        )
        self.received.assert_called_once()
        picture, _size, point, _time = self.received.call_args.args
        self.assertEqual((picture.pixels, picture.stride), (b"22222222", 8))
        self.assertEqual(point, (4, 4))
        self.process()
        self.received.assert_not_called()

    def test_a_picture_never_reads_past_its_memory(self):
        self.agree()
        buffer = self.buffer(b"abcdefgh")
        chunk = buffer.contents.contents.contents.datas[0].chunk.contents
        chunk.offset, chunk.size = 6, 4096
        self.process(buffer)
        self.assertEqual(self.received.call_args.args[0].pixels, b"gh")


class LeavingTest(unittest.TestCase):
    """The bar covers the middle of a 40 x 20 picture until GNOME draws without it."""

    BAR, PAGE = (40, 28, 20, 255), (250, 250, 250, 255)

    def setUp(self):
        self.desktop = d = portal["Desktop"](Mock(), Mock())
        d.origin, d.size, d.cursor = (0, 0), (40, 20), None
        self.time = 5
        clock = patch("time.monotonic", side_effect=lambda: self.time)
        clock.start()
        self.addCleanup(clock.stop)
        portal["GLib"].timeout_add.reset_mock()
        self.done, self.fail = Mock(), Mock()

    def push(self, bar, page=PAGE, spinner=None):
        pixels = bytearray()
        for y in range(20):
            for x in range(40):
                inside = 10 <= x < 30 and 5 <= y < 15
                color = bar if bar and inside else page
                if spinner and inside and x > 25:
                    color = spinner
                pixels += bytes(color)
        self.desktop.update(picture(40, 20, bytes(pixels)), (40, 20), None, self.time)

    def ask(self):
        self.desktop.picture(self.done, self.fail)

    def later(self, seconds):
        self.time += seconds
        return portal["GLib"].timeout_add.call_args.args[1]()

    def seen(self):
        return bytes(self.done.call_args.args[0][1][4 * (10 * 40 + 20) :][:4])

    def leave(self, area=(0.25, 0.25, 0.5, 0.5)):
        self.desktop.leaving({"area": area})

    def test_a_picture_waits_until_the_bar_has_left_it(self):
        self.push(self.BAR)
        self.leave()
        self.time += 0.055
        self.ask()
        self.done.assert_not_called()
        # This one was already on its way. The spinner in the bar moved.
        self.push(self.BAR, spinner=(255, 255, 255, 255))
        self.assertTrue(self.later(0.008))
        self.done.assert_not_called()
        self.push(None)
        self.assertFalse(self.later(0.008))
        self.assertEqual(self.seen(), bytes(self.PAGE))
        # The next one doesn't wait again.
        self.done.reset_mock()
        self.ask()
        self.done.assert_called_once()

    def test_a_picture_without_the_bar_is_sent_at_once(self):
        self.push(self.BAR)
        self.leave()
        self.push(None)
        self.ask()
        self.assertEqual(self.seen(), bytes(self.PAGE))
        portal["GLib"].timeout_add.assert_not_called()

    def test_a_page_in_the_same_color_waits_only_for_a_moment(self):
        self.push(self.BAR, page=self.BAR)
        self.leave()
        self.push(None, page=self.BAR)
        self.ask()
        self.assertTrue(self.later(0.3))
        self.assertFalse(self.later(0.11))
        self.done.assert_called_once()

    def test_a_bar_that_just_appeared_may_not_be_in_the_last_picture_yet(self):
        self.push(None)
        self.leave(None)
        self.push(self.BAR)
        self.ask()
        self.assertTrue(self.later(0.1))
        self.done.assert_not_called()
        self.push(None)
        self.assertFalse(self.later(0.06))
        self.assertEqual(self.seen(), bytes(self.PAGE))

    def test_stop_ends_the_wait(self):
        self.push(self.BAR)
        self.leave()
        self.ask()
        self.desktop.stopping = True
        self.assertFalse(self.later(1))
        self.done.assert_not_called()
        self.fail.assert_not_called()

    def test_a_broken_picture_after_the_wait_is_reported(self):
        self.push(self.BAR)
        self.leave()
        self.ask()
        self.push(None)
        self.desktop.shown.pixels = b"abc"
        with patch.object(portal["GLib"], "Error", OSError):
            self.assertFalse(self.later(0.5))
        self.done.assert_not_called()
        self.fail.assert_called_once_with("Invalid GNOME screen frame.")


class PointerCase(unittest.TestCase):
    def setUp(self):
        self.desktop = d = portal["Desktop"](Mock(), Mock())
        d.origin, d.size = (0, 0), (800, 600)
        self.pixels = d.size
        d.node = 1
        d.notify = Mock()
        d.stream = Mock()
        self.done, self.fail = Mock(), Mock()
        self.request = dict(x=320, y=100, button="left", count=1)
        self.time = 2
        clock = patch("time.monotonic", side_effect=lambda: self.time)
        clock.start()
        self.addCleanup(clock.stop)
        portal["GLib"].timeout_add.reset_mock()

    def frame(self, point, received):
        self.time = max(self.time, received)
        self.desktop.update(picture(1, 1, b"1234"), self.pixels, point, received)

    def move(self):
        self.desktop.after_move(self.request, self.done, self.fail)
        return portal["GLib"].timeout_add.call_args.args[1]


class InitialPointerTest(PointerCase):
    def test_zero_move_keeps_the_original_confirmation_deadline(self):
        self.frame((320, 100), 1.9)
        self.desktop.after_move(self.request, self.done, self.fail)
        self.done.assert_called_once()
        self.fail.assert_not_called()
        self.desktop.notify.assert_not_called()
        portal["GLib"].timeout_add.assert_not_called()
        # Finishing a no-op must not refresh the observation for a later click.
        self.time = 2.26
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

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


class SilentScreenTest(PointerCase):
    """GNOME only sends something when the screen or the pointer changes."""

    def setUp(self):
        super().setUp()
        self.frame((1, 1), 1)

    def test_an_answer_can_arrive_before_the_request_returns(self):
        def notify(*_args):
            self.frame((320, 100), 2.001)
            self.time = 2.002

        self.desktop.notify.side_effect = notify
        check = self.move()
        self.assertFalse(check())
        self.done.assert_called_once()
        self.fail.assert_not_called()

    def test_silence_after_a_move_is_asked_about_once(self):
        check = self.move()
        refresh = self.desktop.stream.refresh
        self.time = 2.1
        self.assertTrue(check())
        refresh.assert_not_called()
        for self.time in (2.13, 2.2):
            self.assertTrue(check())
        refresh.assert_called_once()
        self.frame((320, 100), 2.21)
        self.assertFalse(check())
        self.done.assert_called_once()
        # Asking never moves the pointer again.
        self.desktop.notify.assert_called_once()

    def test_a_withheld_picture_is_asked_for(self):
        d = self.desktop
        d.update(picture(1, 1, b"1234"), self.pixels, (5, 5), 2.1)
        for i in range(2):
            d.update(None, self.pixels, (5, 5), 2.2 + i / 10)
        d.update(None, self.pixels, (6, 5), 2.4)
        d.stream.refresh.assert_not_called()
        for i in range(3):
            d.update(None, self.pixels, (6, 5), 2.5 + i / 10)
        d.stream.refresh.assert_called_once()
        d.update(picture(1, 1, b"5678"), self.pixels, (6, 5), 3)
        d.update(None, self.pixels, (6, 5), 3.1)
        d.stream.refresh.assert_called_once()

    def test_the_first_picture_is_asked_for_again_until_the_limit(self):
        d = self.desktop
        d.shown = None
        d.first_frame(7, self.done, self.fail)
        ready = portal["GLib"].timeout_add.call_args.args[1]
        for self.time, asked in ((2.1, 0), (2.2, 1), (2.3, 1), (2.4, 2)):
            self.assertTrue(ready())
            self.assertEqual(d.stream.refresh.call_count, asked)
        self.time = 7.1
        self.assertFalse(ready())
        self.fail.assert_called_once()
        self.done.assert_not_called()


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

    def test_pending_confirmation_cannot_be_reused_by_a_repeated_move(self):
        self.sample(320, 2.1)
        check = self.move()
        self.done.assert_not_called()
        self.assertFalse(self.check())
        self.fail.assert_called_once()
        self.assertTrue(check())
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.sample(320, 2.2)
        self.assertFalse(check())
        self.done.assert_called_once()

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

    def test_repeated_target_needs_no_motion_or_second_frame(self):
        self.frame((1442, 901), 1.9)
        check = self.move()
        self.frame((1243, 805), 2.1)
        self.assertFalse(check())
        self.done.assert_called_once()
        self.done.reset_mock()
        self.desktop.notify.reset_mock()
        portal["GLib"].timeout_add.reset_mock()
        self.desktop.after_move(self.request, self.done, self.fail)
        self.done.assert_called_once()
        self.fail.assert_not_called()
        self.desktop.notify.assert_not_called()
        portal["GLib"].timeout_add.assert_not_called()
        # A one-pixel move before the click invalidates the old point.
        self.frame((1244, 805), 2.2)
        with self.assertRaises(RuntimeError):
            self.desktop.click(self.request)
        self.desktop.notify.assert_not_called()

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

    def test_an_old_place_is_asked_for_again_before_a_relative_move(self):
        # Nothing on the screen has changed for a while, so GNOME said nothing.
        self.frame((1442, 901), 1)
        check = self.move()
        d = self.desktop
        d.stream.refresh.assert_called_once()
        self.assertTrue(check())
        d.notify.assert_not_called()
        # Someone moved the mouse since then. Start from there.
        self.frame((1050, 700), 2.02)
        self.assertTrue(check())
        method, signature, dx, dy = d.notify.call_args.args
        self.assertEqual((method, signature), ("NotifyPointerMotion", "(oa{sv}dd)"))
        self.assertAlmostEqual(dx, 710 - 1050 * 1648 / 2884)
        self.assertAlmostEqual(dy, 460 - 700 * 1030 / 1802)
        self.frame((1243, 805), 2.1)
        self.assertFalse(check())
        self.done.assert_called_once()

    def test_a_pointer_on_another_monitor_is_brought_over_first(self):
        d = self.desktop
        self.frame(None, 1.9)
        check = self.move()
        d.stream.refresh.assert_called_once()
        self.frame(None, 2.01)
        self.assertTrue(check())
        # GNOME 46 lands somewhere else on the monitor, which is enough to start.
        d.notify.assert_called_once_with(
            "NotifyPointerMotionAbsolute", "(oa{sv}udd)", 1, 710.0, 460.0
        )
        self.time = 2.02
        self.assertTrue(check())
        d.notify.reset_mock()
        self.frame((710, 460), 2.03)
        with self.assertRaises(RuntimeError):
            d.click(self.request)
        self.assertTrue(check())
        self.assertEqual(d.notify.call_args.args[0], "NotifyPointerMotion")
        self.frame((1243, 805), 2.05)
        self.assertFalse(check())
        self.done.assert_called_once()
        self.fail.assert_not_called()

    def test_no_relative_move_without_a_place_to_start_from(self):
        for point, received in [((35, 40), 1), (None, 1), ((2884, 0), 1.9)]:
            with self.subTest(point=point):
                self.time = 2
                self.frame(point, received)
                check = self.move()
                self.time = 2.4
                self.assertFalse(check())
                self.fail.assert_called_once()
                self.fail.reset_mock()
                self.done.assert_not_called()
                self.desktop.notify.assert_not_called()

    def test_a_refused_move_is_reported(self):
        self.frame((1442, 901), 1)
        check = self.move()
        self.frame((1050, 700), 2.02)
        self.desktop.notify.side_effect = RuntimeError("Invalid position")
        with patch.object(portal["GLib"], "Error", OSError):
            self.assertFalse(check())
        self.fail.assert_called_once_with("Invalid position")
        self.done.assert_not_called()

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
