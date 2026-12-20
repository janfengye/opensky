"""Read GTK's actual adjustments in a disposable Xvfb server.

A test adapter translates the helper's typed portal packets to X11. No
GNOME session, portal grant, PipeWire stream or real desktop is used.
"""
import json
import os
import re
import runpy
import subprocess
import sys
import time
from pathlib import Path
from unittest.mock import patch

display = os.environ.get("DISPLAY", "")
auth = os.environ.get("XAUTHORITY", "")
if not (
    sys.platform == "linux"
    and os.environ.get("OPENSKY_TEST_GTK") == "1"
    and re.fullmatch(r":\d+", display)
    and re.fullmatch(r"/tmp/xvfb-run\.[^/]+/Xauthority", auth)
):
    raise SystemExit("Run only in the isolated Xvfb job.")
pid = int(Path(f"/tmp/.X{display[1:]}-lock").read_text())
server = Path(f"/proc/{pid}")
args = (server / "cmdline").read_bytes().split(b"\0")
if (
    (server / "exe").resolve(strict=True).name != "Xvfb"
    or display.encode() not in args
    or auth.encode() not in args
):
    raise SystemExit("Expected the private Xvfb server.")

os.environ.update(
    GDK_BACKEND="x11",
    GSETTINGS_BACKEND="memory",
    NO_AT_BRIDGE="1",
    DBUS_SESSION_BUS_ADDRESS="unix:path=/nonexistent/opensky-test",
)
import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
app = runpy.run_path(str(Path(__file__).parents[1] / "app/gnome-portal.py"))
from gi.repository import Gdk, GLib, Gst, GstVideo, Gtk

Gst.init(None)
Gtk.Settings.get_default().set_property("gtk-enable-animations", False)
screen = Gdk.Display.get_default()
pointer = screen.get_default_seat().get_pointer()


def position():
    return tuple(pointer.get_position()[-2:])


def x11(*args):
    subprocess.run(
        ["/usr/bin/xdotool", *map(str, args)],
        check=True,
        timeout=2,
        stdin=subprocess.DEVNULL,
    )
    screen.sync()


def wait_for(condition):
    context = GLib.MainContext.default()
    until = time.monotonic() + 3
    while time.monotonic() < until:
        if context.pending():
            context.iteration(False)
        elif condition():
            return
        else:
            time.sleep(0.002)
    raise AssertionError((sent, position(), target.get_value(), other.get_value()))


# Use the same cursor ROI as pipewiresrc on a scaled stream. The coordinates
# come from Xvfb, independent of the requested target. No pixels are captured.
def observe(cursor=True):
    buf = Gst.Buffer.new()
    if cursor:
        x, y = position()
        GstVideo.buffer_add_video_region_of_interest_meta(
            buf, "cursor", round(x * 2884 / 1648), round(y * 1802 / 1030), 0, 0
        )
    caps = Gst.Caps.from_string("video/x-raw,format=BGRA,width=2884,height=1802")
    desktop.update(Gst.Sample.new(buf, caps, None, None), time.monotonic())


sent = []


def adapter(interface, method, packet):
    assert interface == app["REMOTE"]
    session, options, a, b = packet.unpack()
    assert session == "/test" and not options
    if method == "NotifyPointerMotion":
        assert packet.get_type_string() == "(oa{sv}dd)"
        assert not sent and (a, b) == (-114, -55)
        x, y = position()
        x11("mousemove", x + int(a), y + int(b))
    else:
        assert method == "NotifyPointerAxisDiscrete"
        assert packet.get_type_string() == "(oa{sv}ui)"
        assert a == 0 and b == {1: 6, 2: -6}[len(sent)]
        text = views[0].get_window(Gtk.TextWindowType.TEXT)
        left, top = text.get_origin()[-2:]
        x, y = position()
        assert left <= x < left + text.get_width() and top <= y < top + text.get_height()
        x11("click", "--repeat", abs(b), "--delay", 20, 5 if b > 0 else 4)
    sent.append(method)


# Use GLib's actual Start reply types without opening the bus or a portal.
def start_reply(devices):
    variant = GLib.Variant
    monitor = {
        "position": variant("(ii)", (0, 0)),
        "size": variant("(ii)", (1648, 1030)),
    }
    fields = {
        "devices": variant("u", devices),
        "streams": variant("a(ua{sv})", [(7, monitor)]),
    }
    return variant("(ua{sv})", (0, fields)).unpack()[1]


reply = start_reply(3)
assert app["can_share"](reply) and not app["can_share"](start_reply(0))
with patch.object(app["Gio"], "bus_get_sync", return_value=None):
    desktop = app["Desktop"](None, None)
desktop.call = adapter
desktop.session = "/test"
desktop.node, monitor = reply["streams"][0]
desktop.origin, desktop.size = monitor["position"], monitor["size"]
move, down, up = json.load(sys.stdin)

window = Gtk.Window()
window.set_decorated(False)
window.set_default_size(680, 360)
window.move(540, 280)
box = Gtk.Box(homogeneous=True)
window.add(box)
views, adjustments = [], []
for _ in range(2):
    pane = Gtk.ScrolledWindow()
    view = Gtk.TextView(editable=False)
    document = view.get_buffer()
    document.set_text("## Synthetic line\n" * 600)
    document.place_cursor(document.get_start_iter())
    pane.add(view)
    box.pack_start(pane, True, True, 0)
    views.append(view)
    adjustments.append(pane.get_vadjustment())
target, other = adjustments
window.show_all()
window.get_window().focus(Gdk.CURRENT_TIME)
views[0].grab_focus()
wait_for(lambda: target.get_upper() > target.get_page_size() > 0 and views[0].is_focus())
target.set_value(0)

x11("mousemove", 824, 515)
observe()
result = []
desktop.after_move(move, lambda: result.append(True), result.append)
assert not result
observe()
wait_for(lambda: bool(result))
assert result == [True] and position() == (710, 460), result
# A repeated target should need neither another move nor another frame.
desktop.after_move(move, lambda: result.append(True), result.append)
assert result == [True, True] and len(sent) == 1
observe(cursor=False)
assert desktop.cursor is None and not desktop.confirmed((710, 460))
observe()

before, untouched = target.get_value(), other.get_value()
desktop.scroll(down)
wait_for(lambda: target.get_value() > before)
moved = target.get_value()
assert other.get_value() == untouched
# Focus the other document without moving the pointer. A page key would
# follow focus, whereas the wheel must still reach the original document.
views[1].grab_focus()
wait_for(lambda: views[1].is_focus())
assert target.get_value() == moved
desktop.scroll(up)
wait_for(lambda: target.get_value() < moved)
assert other.get_value() == untouched and len(sent) == 3
print(json.dumps([before, moved, target.get_value()]))
window.destroy()
