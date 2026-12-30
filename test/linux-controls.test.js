const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const { createAdapter } = require("../app/controls/linux");

const env = {
  DISPLAY: ":test",
  DBUS_SESSION_BUS_ADDRESS: "unix:path=/fake",
  OPENSKY_CUSTOM_API_KEY: "private",
};
const platform = "linux";

test("Linux requires X11, a session bus and an uncancelled request", async () => {
  let started = 0;
  const exec = () => {
    started++;
    throw Error();
  };
  for (const changes of [
    { DISPLAY: "" },
    { DBUS_SESSION_BUS_ADDRESS: "" },
    { WAYLAND_DISPLAY: "wayland-0" },
    { HYPRLAND_INSTANCE_SIGNATURE: "test" },
    { XDG_SESSION_TYPE: "wayland" },
  ]) {
    const driver = createAdapter({
      platform,
      env: { ...env, ...changes },
      exec,
    });
    assert.equal(await driver.snapshot(), null);
  }
  const driver = createAdapter({ platform, env, exec });
  assert.equal(await driver.snapshot({ signal: AbortSignal.abort() }), null);
  assert.equal(started, 0);
  assert.equal(await driver.snapshot(), null); // missing helper
  assert.equal(started, 1);
});

test("Linux isolates the helper, passes labels through stdin and bounds the process", async () => {
  const controller = new AbortController();
  const control = {
    id: "a".repeat(32),
    name: "Save '$(command)'",
    role: "button",
    x: 10,
    y: 20,
    width: 30,
    height: 40,
  };
  let call;
  const exec = (file, args, options, done) => {
    call = { file, args, options };
    return {
      stdin: {
        on() {},
        end(input) {
          call.input = JSON.parse(input);
          controller.abort();
          done(null, "true");
        },
      },
    };
  };
  const driver = createAdapter({ platform, env, exec });
  const window = "b".repeat(32);
  assert.equal(
    await driver.press({ window, control, signal: controller.signal }),
    false,
  );
  assert.equal(call.file, "/usr/bin/python3");
  assert.deepEqual(call.args.slice(0, -1), ["-I", "-B", "-c"]);
  assert.ok(!call.args.join(" ").includes(control.name));
  assert.equal(call.options.env.OPENSKY_CUSTOM_API_KEY, undefined);
  assert.equal(call.options.signal, controller.signal);
  assert.equal(call.options.killSignal, "SIGKILL");
  assert.ok(call.options.timeout <= 1000);
  assert.deepEqual(call.input, { op: "press", window, control });
});

test("the reason for missing button names is the desktop, a package or neither", async () => {
  const outcomes = {
    ready: null,
    package: Object.assign(Error("No module named 'Xlib'"), { code: 1 }),
    python: Object.assign(Error("spawn ENOENT"), { code: "ENOENT" }),
    slow: Object.assign(Error("timed out"), { killed: true }),
  };
  const reasons = {};
  for (const [name, error] of Object.entries(outcomes)) {
    const exec = (file, args, options, done) => {
      // It must not read a window or press anything.
      assert.doesNotMatch(args.at(-1), /atspi|DoAction|get_input_focus/);
      return { stdin: { on() {}, end: () => done(error, "") } };
    };
    const env = { DISPLAY: ":1", DBUS_SESSION_BUS_ADDRESS: "unix:path=/bus" };
    const driver = createAdapter({ platform: "linux", env, exec });
    reasons[name] = await driver.blocked();
  }
  assert.deepEqual(reasons, {
    ready: undefined,
    package: "packages",
    python: "packages",
    slow: undefined,
  });
  for (const env of [
    { DISPLAY: ":0", DBUS_SESSION_BUS_ADDRESS: "x", WAYLAND_DISPLAY: "w" },
    {},
  ]) {
    const driver = createAdapter({ platform: "linux", env, exec: assert.fail });
    assert.equal(await driver.blocked(), "desktop");
  }
});

// Run the actual helper against in-memory modules. No real X11 or D-Bus
// imports, connection details, or input events are involved.
const desktop = String.raw`
import os, sys
from types import SimpleNamespace as NS
scene = os.environ['SCENE']
pid = os.getppid() + (2 if scene == 'replaced' else 1)
window = NS(id=17, get_wm_class=lambda: ('demo', 'Demo'))
window.get_property = lambda name, *args: (NS(value=[28, 28, 24, 34]) if scene == 'gtk4' else
    None) if name == '_GTK_FRAME_EXTENTS' else NS(value=[pid])
window.get_geometry = lambda: NS(width=896, height=658) if scene == 'gtk4' else NS(width=420, height=300)
backdrop = NS(get_property=lambda *args: NS(value=[17]))
backdrop.translate_coords = lambda *args: NS(child=None if scene == 'covered' else window, x=-20, y=40)
focus_checks = 0
def focus():
    global focus_checks
    focus_checks += 1
    return NS(focus=None if scene == 'blur' and focus_checks > 1 else window)
mock = NS(get_input_focus=focus, create_resource_object=lambda *args: window,
          intern_atom=lambda name, **kwargs: name,
          screen=lambda: NS(root=backdrop, width_in_pixels=800, height_in_pixels=600))
sys.modules['Xlib'] = NS(display=NS(Display=lambda: mock), Xatom=NS(WINDOW=1, CARDINAL=2))

def ref(path):
    return (':1.9', path)

def invoke(owner, path, interface, method, signature, args, timeout):
    assert 0 < timeout < 1
    if method == 'GetAddress': return 'fake'
    if method == 'GetConnectionUnixProcessID': return pid if args[0] == ':1.9' else pid + 1
    assert owner != ':1.2'
    if method == 'GetChildren':
        if owner == 'org.a11y.atspi.Registry': return [(':1.2', '/other'), ref('/app')]
        assert path not in ('/password', '/inactive', '/hidden', '/editable')
        if scene.startswith('focus-'):
            if path == '/win': return [ref('/panel')]
            if path == '/panel':
                if scene == 'focus-cycle': return [ref('/panel')] * 405 + [ref('/editable')]
                if scene == 'focus-foreign': return [(':1.2', '/other')] * 405 + [ref('/editable')]
                if scene in ('focus-limit', 'focus-beyond'):
                    count = 397 if scene == 'focus-limit' else 398
                    return [ref('/cell' + str(i)) for i in range(count)] + [ref('/editable')]
                return [ref('/old'), ref('/editable')]
        if path == '/panel' and scene in ('many', 'cut'):
            return [ref('/cell' + str(i)) for i in range(65 if scene == 'many' else 257)]
        return list(map(ref, {
            '/app': ['/win', '/inactive'],
            '/win': ['/panel', '/password', '/hidden', '/editable', '/outside', '/sensitive'],
            '/panel': ['/button', '/link']
        }.get(path, [])))
    if method == 'GetState':
        enabled = 1 << 8 | 1 << 24
        visible = 1 << 30 | 1 << 25
        flags = visible | enabled
        if path == '/win' or path == '/inactive' and scene == 'ambiguous': flags |= 2
        if path == '/hidden': flags &= ~(1 << 25)
        if path == '/editable': flags |= 1 << 7
        if scene.startswith('focus-') and path in ('/old', '/editable'):
            flags |= 1 << 12
            if path == '/old':
                flags |= {'focus-defunct': 1 << 6, 'focus-iconified': 1 << 15,
                          'focus-stale': 1 << 27}.get(scene, 0)
        if path == '/button' and scene == 'disabled': flags &= ~enabled
        if scene.startswith('gtk4'): flags &= ~(1 << 8) # it only says sensitive
        if scene == 'gtk4-off' and path == '/link': flags &= ~(1 << 24)
        if path == '/button' and scene == 'checked': flags |= 1 << 4
        if path == '/button' and scene == 'mixed': return [flags, 1]
        if path == scene: flags |= 1 << 12
        return [flags, 0]
    if method == 'GetRole':
        if path == '/button' and scene in ('unchecked', 'checked', 'mixed'): return 7
        return {'/win':23, '/inactive':16, '/password':40, '/link':88, '/panel':39}.get(path, 43)
    if method == 'GetExtents' and scene.startswith('gtk4'):
        # GTK 4 only knows places inside its window, without its shadow.
        assert args == (1,)
        return (0, 0, 420, 300) if path == '/win' else (
            {'/link':180, '/outside':390, '/sensitive':300}.get(path, 40), 50, 80, 24)
    if method == 'GetExtents':
        assert args == (0,)
        if path == '/win': return (10, 10, 780, 580)
        if path.startswith('/cell'):
            n = int(path[5:])
            return (20 + n % 20 * 30, 20 + n // 20 * 30, 20, 20)
        return ({'/link':180, '/outside':790, '/sensitive':300}.get(path, 31 if scene == 'moved' else 30), 50, 80, 24)
    if method == 'Get':
        if args[1] == 'NActions':
            if scene == 'inert': raise DBusException('org.freedesktop.DBus.Error.UnknownInterface')
            if scene == 'silent': raise DBusException('org.freedesktop.DBus.Error.NoReply')
            return {'multiple': 2, 'qt': 2, 'toggle': 2, 'none': 0, 'odd': 99}.get(scene, 1)
        if args[1] == 'ToolkitName':
            assert path == '/org/a11y/atspi/accessible/root'
            if scene == 'unnamed': raise DBusException('org.freedesktop.DBus.Error.UnknownInterface')
            return 'GTK' if scene.startswith('gtk4') else 'gtk'
        if args[1] == 'Parent':
            assert scene.startswith('gtk4')
            return ref({'/text':'/button', '/link':'/panel', '/overlay':'/panel', '/panel':'/win'}[path])
        assert args[1] == 'Name'
        if path.startswith('/cell'): return 'Save' if path in ('/cell0', '/cell64') else 'Other'
        return {'/app':'Opensky' if scene == 'self' else 'Demo', '/link':'Help',
                '/sensitive':'sk-private', '/button':'Send' if scene == 'renamed' else 'Save'}[path]
    if method == 'GetAccessibleAtPoint' and scene.startswith('gtk4'):
        # It answers with what's innermost, such as the text on a button.
        assert args[2] == 1 and args[1] == 62
        if path != '/win': return ('', '/org/a11y/atspi/null')
        return ref('/overlay' if scene == 'gtk4-covered' else {80:'/text', 220:'/link'}[args[0]])
    if method == 'GetAccessibleAtPoint':
        if path == '/win': return ref('/panel')
        if path != '/panel': return ('', '/org/a11y/atspi/null')
        if scene in ('many', 'cut'): return ref('/cell' + str((args[1] // 30 - 1) * 20 + args[0] // 30 - 1))
        if scene == 'overlay': return ref('/overlay')
        return ref('/link' if args[0] == 220 else '/button')
    if method == 'GetName':
        if scene in ('qt', 'toggle'):
            return ['SetFocus', 'Press' if scene == 'qt' else 'Toggle'][args[0]]
        return 'delete' if scene == 'unsafe' else 'click'
    if method == 'DoAction':
        assert path == '/button' and interface == 'org.a11y.atspi.Action'
        assert args == ((1,) if scene == 'qt' else (0,))
        print('invoke', file=sys.stderr)
        return scene != 'failed'
    raise AssertionError(method)

class DBusException(Exception):
    def get_dbus_name(self): return self.args[0]

fake_bus = NS(call_blocking=invoke)
sys.modules['dbus'] = NS(DBusException=DBusException, SessionBus=lambda: fake_bus, bus=NS(BusConnection=lambda _: fake_bus))
`;

// Resolve the interpreter once. A fresh Windows launcher per helper changes
// getppid() and can write warnings to the fixture's invocation log on stderr.
const probe = spawnSync(
  process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import json, sys; print(json.dumps(sys.executable))"],
  { encoding: "utf8" },
);
const python = probe.status === 0 ? JSON.parse(probe.stdout) : null;

test(
  "Linux filters the focused tree, rechecks the live hit and invokes a button once",
  { skip: !python && "Python 3 unavailable" },
  async () => {
    let scene = "normal";
    const calls = [],
      errors = [];
    const driver = createAdapter({
      platform,
      env,
      exec(file, args, options, done) {
        const code = desktop + args.at(-1);
        return execFile(
          python,
          [...args.slice(0, -1), code],
          {
            ...options,
            // The fixture runs under the host's Python (including Xcode or
            // Windows launchers). The production timeout is tested separately.
            timeout: 15_000,
            env: {
              PATH: process.env.PATH,
              SystemRoot: process.env.SystemRoot,
              SCENE: scene,
            },
          },
          (err, out, stderr) => {
            if (err) errors.push(stderr || err.code || err.signal || err.name);
            else if (stderr) calls.push(stderr.trim());
            done(err, out);
          },
        );
      },
    });
    const first = await driver.snapshot();
    assert.deepEqual(errors, []);
    assert.deepEqual(first, await driver.snapshot());
    const { window, controls } = first;
    assert.match(window, /^[a-f0-9]{32}$/);
    assert.deepEqual(
      controls.map(({ id, ...rest }) => rest),
      [
        { role: "button", name: "Save", x: 30, y: 50, width: 80, height: 24 },
        { role: "link", name: "Help", x: 180, y: 50, width: 80, height: 24 },
      ],
    );
    const target = { window, control: controls[0] };
    assert.equal(await driver.matches(target), true);
    assert.equal(await driver.matches({ window, control: controls[1] }), true);
    assert.equal(await driver.press({ window, control: controls[1] }), false);
    assert.equal(
      await driver.press({ ...target, window: "f".repeat(32) }),
      false,
    );
    assert.equal(
      await driver.press({
        window,
        control: { ...target.control, id: controls[1].id },
      }),
      "changed",
    );
    // Where keys go is an opaque ID and a place, never a name. The fixture fails
    // if a name or the inside of a password field is asked for.
    scene = "/link";
    const at = await driver.focus();
    assert.deepEqual(at, {
      window,
      source: "17",
      frame: { x: 10, y: 10, width: 780, height: 580 },
      field: { id: controls[1].id, x: 180, y: 50, width: 80, height: 24 },
    });
    scene = "/editable";
    const editor = await driver.focus();
    assert.notEqual(editor.field.id, at.field.id);
    for (scene of [
      "focus-cycle",
      "focus-foreign",
      "focus-defunct",
      "focus-iconified",
      "focus-stale",
      "focus-limit",
    ])
      assert.deepEqual(await driver.focus(), editor, scene);
    // Ambiguous or incomplete trees require the whole-window check.
    for (scene of ["normal", "/win", "focus-both", "focus-beyond"])
      assert.deepEqual(await driver.focus(), { ...at, field: null }, scene);
    for (scene of ["blur", "self"]) assert.equal(await driver.focus(), null);
    assert.deepEqual(errors, []);
    for (scene of [
      "blur",
      "covered",
      "overlay",
      "ambiguous",
      "self",
      "replaced",
      "moved",
      "disabled",
      "renamed",
      "multiple",
      "none",
      "odd",
      "inert",
      "toggle",
      "unsafe",
    ]) {
      // Only if its window still has the keyboard can the button be looked for
      // again.
      const other = ["blur", "ambiguous", "self", "replaced"];
      const gone = !other.includes(scene);
      const answer = await driver.press(target);
      assert.equal(answer, gone ? "changed" : false, scene);
      assert.equal(await driver.matches(target), false, scene);
    }
    assert.deepEqual(calls, []);
    scene = "failed";
    assert.equal(await driver.press(target), false);
    assert.deepEqual(calls, ["invoke"]);
    scene = "normal";
    assert.equal(await driver.press(target), true);
    assert.deepEqual(calls, ["invoke", "invoke"]);
    // An app built with Qt can also give a button the keyboard.
    scene = "qt";
    assert.deepEqual(await driver.snapshot(), first);
    assert.equal(await driver.press(target), true);
    assert.equal(calls.length, 3);
    // GTK 4 only knows places inside its own window. X11 says where that is.
    scene = "gtk4-plain";
    const plain = await driver.snapshot();
    assert.deepEqual(
      plain.controls.map(({ id, ...rest }) => rest),
      [
        { role: "button", name: "Save", x: 20, y: 90, width: 80, height: 24 },
        { role: "link", name: "Help", x: 160, y: 90, width: 80, height: 24 },
      ],
    );
    assert.deepEqual((await driver.focus()).frame, {
      x: -20,
      y: 40,
      width: 420,
      height: 300,
    });
    // Its window can have a shadow, and be drawn at twice the size.
    scene = "gtk4";
    const large = await driver.snapshot();
    assert.deepEqual(
      large.controls.map(({ id, ...rest }) => rest),
      [
        { role: "button", name: "Save", x: 88, y: 164, width: 160, height: 48 },
        { role: "link", name: "Help", x: 368, y: 164, width: 160, height: 48 },
      ],
    );
    assert.deepEqual((await driver.focus()).frame, {
      x: 8,
      y: 64,
      width: 840,
      height: 600,
    });
    const doubled = { window, control: large.controls[0] };
    assert.equal(await driver.matches(doubled), true);
    assert.equal(await driver.press(doubled), true);
    assert.equal(calls.length, 4);
    scene = "gtk4-off";
    assert.deepEqual((await driver.snapshot()).controls, [plain.controls[0]]);
    scene = "gtk4-covered";
    const under = { window, control: plain.controls[0] };
    assert.equal(await driver.press(under), "changed");
    // Not every app says what it was built with.
    scene = "unnamed";
    assert.deepEqual(await driver.snapshot(), first);
    assert.equal(calls.length, 4);
    // Some buttons can't be pressed for certain. The pointer has to click those,
    // and they're still checked first.
    for (scene of ["multiple", "none", "odd", "inert", "toggle", "unsafe"]) {
      const [button] = (await driver.snapshot()).controls;
      assert.deepEqual(button, { ...target.control, pointer: true }, scene);
      const aim = { window, control: button };
      assert.equal(await driver.matches(aim), true, scene);
      assert.equal(await driver.matches(target), false, scene);
      assert.equal(await driver.press(aim), false, scene);
      scene = "normal";
      assert.equal(await driver.matches(aim), false);
    }
    assert.equal(calls.length, 4);
    assert.deepEqual(errors, []);
    scene = "silent";
    assert.equal(await driver.snapshot(), null);
    assert.equal(await driver.press(target), false);
    assert.equal(calls.length, 4);
    errors.length = 0;
    scene = "unchecked";
    const box = (await driver.snapshot()).controls[0];
    assert.equal(box.state, false);
    const checked = { window, control: { ...box, state: true } };
    assert.equal(await driver.matches(checked), false);
    scene = "checked";
    assert.equal(await driver.matches(checked), true);
    assert.equal(await driver.matches({ window, control: box }), false);
    scene = "mixed";
    assert.equal(await driver.matches(checked), false);
    assert.equal(await driver.matches({ window, control: box }), false);
    assert.equal((await driver.snapshot()).controls[0].state, undefined);
    scene = "many";
    assert.equal((await driver.snapshot()).controls.length, 64);
    const all = await driver.snapshot({ named: true });
    assert.equal(all.controls.filter((c) => c.name === "Save").length, 2);
    assert(!all.truncated);
    scene = "cut";
    assert.equal((await driver.snapshot({ named: true })).truncated, true);
    assert.deepEqual(errors, []);
  },
);
