const { execFile } = require("node:child_process");
const { focusData } = require("./map");

// Optional system bindings (python3-dbus and python3-xlib). Use the AT-SPI
// wire protocol directly so an object is identified by its unique bus owner
// and path across calls. Never request the text, value, or title of a window.
const helper = String.raw`
import dbus, hashlib, json, os, re, sys, time
from collections import deque
from Xlib import Xatom, display

ACCESSIBLE = 'org.a11y.atspi.Accessible'
COMPONENT = 'org.a11y.atspi.Component'
ACTION = 'org.a11y.atspi.Action'
APPLICATION = 'org.a11y.atspi.Application'
REGISTRY = ('org.a11y.atspi.Registry', '/org/a11y/atspi/accessible/root')
# Numeric AtspiRole and AtspiStateType values are stable on the wire.
ROLES = {7: 'checkbox', 35: 'menuitem', 37: 'tab', 43: 'button',
         44: 'radio', 88: 'link', 130: 'switch'}
WINDOWS = {16, 23, 69}  # dialog, frame, window
INPUTS = {11, 40, 51, 52, 61, 79}  # combo, password, slider, spin, text, entry
ACTIVE = 1 << 1
CHECKED = 1 << 4
EXPANDABLE = 1 << 9
EXPANDED = 1 << 10
SELECTED = 1 << 23
INDETERMINATE = 1 << 32
EDITABLE = 1 << 7
FOCUSED = 1 << 12
VISIBLE = (1 << 25) | (1 << 30)  # showing and visible
SENSITIVE = 1 << 24
ENABLED = (1 << 8) | SENSITIVE
DEAD = (1 << 6) | (1 << 15) | (1 << 27)  # defunct, iconified, stale
EXCLUDED = DEAD | EDITABLE
PRESSES = ('click', 'press', 'activate')
PRIVATE = re.compile(r'@|://|www\.|(?:\d[ -]?){6}|[\w+=/-]{24}|\b(?:sk-|gh[pousr]_|xox[baprs]-)|'
                     r'\b(?:bearer|otp|password|passcode|secret|token|api[ _-]?key|verification code)\b', re.I)

def identity(*parts):
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()[:32]

def xproperty(win, name, kind):
    prop = win.get_property(x.intern_atom(name, only_if_exists=True), kind, 0, 1)
    return prop.value[0]

def xframe(wid):
    # Where a window is on the screen, without the shadow it draws itself.
    win = x.create_resource_object('window', wid)
    size, at = win.get_geometry(), root.translate_coords(win, 0, 0)
    shadow = win.get_property(x.intern_atom('_GTK_FRAME_EXTENTS'), Xatom.CARDINAL, 0, 4)
    left, right, top, bottom = shadow.value if shadow else (0, 0, 0, 0)
    return (at.x + left, at.y + top, size.width - left - right, size.height - top - bottom)

def focused():
    wid = xproperty(root, '_NET_ACTIVE_WINDOW', Xatom.WINDOW)
    win = x.create_resource_object('window', wid)
    pid = xproperty(win, '_NET_WM_PID', Xatom.CARDINAL)
    if pid <= 1 or pid == os.getppid() or any('opensky' in s.casefold() for s in win.get_wm_class() or ()):
        return None
    focus = x.get_input_focus().focus
    for _ in range(8):
        if focus == win:
            return (wid, pid)
        if not focus or focus == root:
            break
        focus = focus.query_tree().parent
    return None

def unobstructed(wid, cx, cy):
    # Ask X which stacked window contains this point. Descend through
    # window-manager decorations without moving or sampling the pointer.
    top = root
    for _ in range(8):
        top = top.translate_coords(root, cx, cy).child
        if not top:
            break
        if top.id == wid:
            return True
    return False

def call(obj, method, signature='', *args, interface=ACCESSIBLE):
    return bus.call_blocking(*obj, interface, method, signature, args, timeout=0.15)

def prop(obj, name, interface=ACCESSIBLE):
    return call(obj, 'Get', 'ss', interface, name, interface='org.freedesktop.DBus.Properties')

def state(obj):
    low, high = call(obj, 'GetState')
    bits = int(low) | (int(high) << 32)
    return bits if bits & VISIBLE == VISIBLE and not bits & EXCLUDED else 0

def children(obj):
    items = call(obj, 'GetChildren')
    if len(items) > 512:
        raise ValueError()
    return items

def active_window(pid):
    windows = []
    for app in children(REGISTRY):
        if not app[0].startswith(':'):
            continue
        owner = bus.call_blocking('org.freedesktop.DBus', '/org/freedesktop/DBus',
                                  'org.freedesktop.DBus', 'GetConnectionUnixProcessID',
                                  's', (app[0],), timeout=0.15)
        if owner != pid:
            continue
        if 'opensky' in prop(app, 'Name').casefold():
            return None
        for win in children(app):
            if win[0] == app[0] and state(win) & ACTIVE and call(win, 'GetRole') in WINDOWS:
                windows.append(win)
    return windows[0] if len(windows) == 1 else None

def optional(obj, name, interface):
    # Not every app or control has it. One that doesn't answer is another matter.
    try:
        return prop(obj, name, interface)
    except dbus.DBusException as error:
        if error.get_dbus_name().endswith('.NoReply'):
            raise
        return None

def press_action(obj):
    # Which of its actions presses this button. An app built with Qt can also give
    # it the keyboard. None means that only the pointer can click it for certain.
    count = optional(obj, 'NActions', ACTION)
    if count is None or not 0 < count <= 8:
        return None
    names = [call(obj, 'GetName', 'i', i, interface=ACTION).casefold() for i in range(count)]
    found = [i for i, name in enumerate(names) if name in PRESSES]
    return found[0] if len(found) == 1 else None

def locate(win, wid):
    # Return the window's place, and remember how to turn its controls' places into
    # places on the screen. GTK 4 only knows where things are inside its own window
    # and says 0, 0 for the screen. It also leaves out how large it is drawn.
    global grid
    grid = (0, 0, 0, 1)
    if optional((win[0], REGISTRY[1]), 'ToolkitName', APPLICATION) != 'GTK':
        return extents(win)
    frame = xframe(wid)
    grid = (1, 0, 0, 1)
    grid = (1, *frame[:2], max(1, round(frame[2] / extents(win)[2])))
    return frame

def extents(obj):
    kind, left, top, scale = grid
    ox, oy, width, height = call(obj, 'GetExtents', 'u', kind, interface=COMPONENT)
    return (left + ox * scale, top + oy * scale, width * scale, height * scale)

def hit(win, target):
    # Resolve the current hit independently. Never send a caller-provided
    # object path to D-Bus, and never use a coordinate click as a fallback.
    kind, left, top, scale = grid
    cx = (target['x'] + target['width'] // 2 - left) // scale
    cy = (target['y'] + target['height'] // 2 - top) // scale
    obj = win
    for _ in range(32):
        child = call(obj, 'GetAccessibleAtPoint', 'iiu', cx, cy, kind, interface=COMPONENT)
        if child[0] != win[0] or child == obj or child[1] == '/org/a11y/atspi/null':
            break
        if identity(child) == target['id']:
            return child
        if not state(child) or call(child, 'GetRole') in INPUTS | WINDOWS:
            break
        obj = child
    # GTK 4 answers at once with what's innermost, such as the text on a button.
    for _ in range(32 if kind else 0):
        if obj == win or call(obj, 'GetRole') in INPUTS | WINDOWS:
            break
        if identity(obj) == target['id']:
            return obj
        obj = prop(obj, 'Parent')
    return None

def describe(obj, role, bits, frame, wid):
    # GTK 4 never says enabled, only sensitive.
    usable = SENSITIVE if grid[0] else ENABLED
    if role not in ROLES or bits & usable != usable:
        return None
    left, top, width, height = extents(obj)
    fx, fy, fw, fh = frame
    if not (0 < width and 0 < height and max(0, fx) <= left and max(0, fy) <= top
            and left + width <= min(screen.width_in_pixels, fx + fw)
            and top + height <= min(screen.height_in_pixels, fy + fh)
            and unobstructed(wid, left + width // 2, top + height // 2)):
        return None
    name = prop(obj, 'Name')
    if not (0 < len(name) <= 96 and name.strip() and name.isprintable()) or PRIVATE.search(name):
        return None
    kind = ROLES[role]
    control = dict(id=identity(obj), role=kind, name=name,
                   x=left, y=top, width=width, height=height)
    if kind == 'button' and press_action(obj) is None:
        control['pointer'] = True
    if not bits & INDETERMINATE:
        if kind in ('checkbox', 'radio', 'switch'):
            control['state'] = bool(bits & CHECKED)
        elif kind == 'tab':
            control['state'] = bool(bits & SELECTED)
        elif kind == 'menuitem' and bits & EXPANDABLE:
            control['state'] = bool(bits & EXPANDED)
    return control

def snapshot(win, frame, wid, named):
    controls = []
    pending = deque([(win, 0)])
    seen = set()
    while pending and (named or len(controls) < 64):
        obj, depth = pending.popleft()
        if obj in seen:
            continue
        seen.add(obj)
        bits = state(obj)
        if not bits:
            continue
        role = call(obj, 'GetRole')
        if role in INPUTS or (role in WINDOWS and obj != win):
            continue
        control = describe(obj, role, bits, frame, wid)
        if control and hit(win, control) == obj:
            controls.append(control)
        room = 256 - len(seen) - len(pending) if depth < 32 else 0
        if room > 0 or named:
            branch = [child for child in children(obj) if child[0] == win[0]]
            if named and len(branch) > room:
                return [], True
            for child in branch[:room]:
                pending.append((child, depth + 1))
    return controls, bool(pending)

def verify(win, frame, owner, target, press):
    if press and target.get('pointer'):
        return False
    obj = hit(win, target)
    role = obj and call(obj, 'GetRole')
    same = obj and describe(obj, role, state(obj), frame, owner[0]) == target
    if not state(win) & ACTIVE or focused() != owner:
        return False
    # Nothing was pressed, so the caller can look for it again.
    if not same or press and role != 43:
        return press and 'changed'
    return not press or bool(call(obj, 'DoAction', 'i', press_action(obj), interface=ACTION))

def keyboard(win):
    # The control that gets the keys, as an opaque ID and a place. Never ask for
    # its name or text. The outermost match also covers what is inside it.
    until = time.monotonic() + 0.4
    pending = deque([win])
    seen = {win}
    field = None
    while pending:
        if time.monotonic() > until:
            return None
        obj = pending.popleft()
        bits = call(obj, 'GetState')[0]
        if bits & VISIBLE != VISIBLE or bits & DEAD:
            continue
        if bits & FOCUSED and obj != win:
            # Two live candidates cannot identify which would receive the keys.
            if field is not None:
                return None
            left, top, width, height = extents(obj)
            if width <= 0 or height <= 0:
                return None
            field = dict(id=identity(obj), x=left, y=top, width=width, height=height)
            continue
        # Never look inside a text box or a password field.
        if not bits & EDITABLE and call(obj, 'GetRole') != 40:
            for child in children(obj):
                if child[0] != win[0] or child in seen:
                    continue
                if len(seen) >= 400:
                    return None
                seen.add(child)
                pending.append(child)
    return field if time.monotonic() <= until else None

def main(request):
    global x, root, screen, bus
    x = display.Display()
    screen = x.screen()
    root = screen.root
    owner = focused()
    if not owner:
        return None
    address = dbus.SessionBus().call_blocking('org.a11y.Bus', '/org/a11y/bus',
              'org.a11y.Bus', 'GetAddress', '', (), timeout=0.15)
    bus = dbus.bus.BusConnection(address)
    win = active_window(owner[1])
    if not win:
        return None
    token, frame = identity(owner, win), locate(win, owner[0])
    if request['op'] == 'snapshot':
        controls, truncated = snapshot(win, frame, owner[0], request.get('named', False))
        if state(win) & ACTIVE and focused() == owner:
            return dict(window=token, controls=controls, truncated=truncated)
        return None
    if request['op'] == 'focus':
        try:
            field = keyboard(win)
        except Exception:
            field = None
        if not state(win) & ACTIVE or focused() != owner:
            return None
        left, top, width, height = frame
        return dict(window=token, field=field, source=int(owner[0]),
                    frame=dict(x=left, y=top, width=width, height=height))
    if token != request['window']:
        return False
    return verify(win, frame, owner, request['control'], request['op'] == 'press')

print(json.dumps(main(json.load(sys.stdin))))
`;

// Fails if something the helper needs isn't installed. It opens no window and
// asks no app.
const needs = `
import dbus, Xlib.display
bus = dbus.SessionBus()
raise SystemExit('org.a11y.Bus' not in bus.list_activatable_names() + bus.list_names())
`;

const token = (value) =>
  typeof value === "string" && /^[0-9a-f]{32}$/.test(value);

function createAdapter({
  platform = process.platform,
  env = process.env,
  exec = execFile,
} = {}) {
  const {
    DISPLAY,
    XAUTHORITY,
    HOME,
    DBUS_SESSION_BUS_ADDRESS,
    XDG_RUNTIME_DIR,
  } = env;
  const supported =
    platform === "linux" &&
    DISPLAY &&
    DBUS_SESSION_BUS_ADDRESS &&
    !env.WAYLAND_DISPLAY &&
    !env.HYPRLAND_INSTANCE_SIGNATURE &&
    (!env.XDG_SESSION_TYPE || env.XDG_SESSION_TYPE === "x11");

  const python = (code, input, signal) =>
    new Promise((resolve, reject) => {
      const child = exec(
        "/usr/bin/python3",
        ["-I", "-B", "-c", code],
        {
          env: {
            DISPLAY,
            XAUTHORITY,
            HOME,
            DBUS_SESSION_BUS_ADDRESS,
            XDG_RUNTIME_DIR,
          },
          timeout: 1000,
          killSignal: "SIGKILL",
          maxBuffer: 256 * 1024,
          signal,
        },
        (error, out) => (error ? reject(error) : resolve(out)),
      );
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  // Why no button here has a name: “desktop” if it can't work on this one,
  // “packages” if something isn't installed. Too slow to answer is neither.
  async function blocked(signal) {
    if (!supported) return "desktop";
    try {
      await python(needs, "", signal);
    } catch (error) {
      if (!error.killed && !signal?.aborted) return "packages";
    }
  }

  async function run(request, signal) {
    if (!supported || signal?.aborted) return null;
    try {
      const output = await python(helper, JSON.stringify(request), signal);
      if (signal?.aborted) return null;
      const reply = JSON.parse(output);
      if (
        request.op === "snapshot" &&
        (!token(reply?.window) || !Array.isArray(reply.controls))
      )
        return null;
      return reply;
    } catch {
      // Missing bindings, a stale object, a timeout, or a cancelled command.
      return null;
    }
  }

  async function check(op, target) {
    const { window, control, signal } = target ?? {};
    if (!control || !token(window)) return false;
    const { id, role, name, x, y, width, height } = control;
    if (
      !token(id) ||
      typeof role !== "string" ||
      typeof name !== "string" ||
      name.length > 96 ||
      ![x, y, width, height].every(Number.isSafeInteger) ||
      width <= 0 ||
      height <= 0 ||
      (op === "press" && role !== "button")
    )
      return false;
    const expected = { id, role, name, x, y, width, height };
    if (typeof control.state === "boolean") expected.state = control.state;
    if (control.pointer === true) expected.pointer = true;
    const answer = await run({ op, window, control: expected }, signal);
    return op === "press" && answer === "changed" ? answer : answer === true;
  }

  async function focus({ signal } = {}) {
    const reply = await run({ op: "focus" }, signal);
    const result = focusData(reply, token);
    if (
      result &&
      Number.isSafeInteger(reply.source) &&
      reply.source > 1 &&
      reply.source <= 0xffffffff
    )
      result.source = String(reply.source);
    return result;
  }

  return {
    blocked,
    focus,
    snapshot: ({ signal, named } = {}) =>
      run({ op: "snapshot", named }, signal),
    matches: (target) => check("matches", target),
    press: (target) => check("press", target),
  };
}

module.exports = { createAdapter, ...createAdapter() };
