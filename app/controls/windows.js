const { spawn } = require("node:child_process");
const { win32: path } = require("node:path");
const { cleanName, focusData } = require("./map");

// Windows PowerShell ships with the .NET Framework UI Automation client. Keep
// it out of Electron's UI thread: a single provider call can block indefinitely.
// This entire command is constant. Requests carry only a PID, operation flags,
// window token, point and (after verification) a fixed acknowledgement.
const script = String.raw`
$ErrorActionPreference = 'Stop'
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), [Text.UTF8Encoding]::new($false))
$writer.AutoFlush = $true
# Use the installed .NET Framework's WPF assemblies directly. A name-only
# Add-Type can spend the entire input deadline searching for a module.
$wpf = [IO.Path]::Combine([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory(), 'WPF')
$references = foreach ($lib in 'WindowsBase', 'UIAutomationTypes', 'UIAutomationClient') {
  $file = [IO.Path]::Combine($wpf, $lib + '.dll')
  [void][Reflection.Assembly]::LoadFrom($file)
  $file
}
Import-Module -Name ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'))
Add-Type -ReferencedAssemblies $references -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Automation;

public sealed class ControlInfo {
  public string id, role, name;
  public double x, y, width, height;
  public bool? state;

  public bool Same(ControlInfo other) {
    return other != null && id == other.id && role == other.role && name == other.name &&
      x == other.x && y == other.y && width == other.width && height == other.height &&
      state == other.state;
  }
}

public sealed class Place {
  public string id;
  public double x, y, width, height;

  public static Place From(Rect box) {
    return box.IsEmpty || box.Width < 1 || box.Height < 1 ? null :
      new Place { x = box.X, y = box.Y, width = box.Width, height = box.Height };
  }
}

public sealed class FocusInfo {
  public string window;
  public Place frame, field, outer, visible;
}

public sealed class ActiveWindow {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out WindowRect rect);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(
    IntPtr window, int attribute, out WindowRect rect, int size);
  struct WindowRect {
    public int left, top, right, bottom;
    public Place Box() {
      return new Place { x = left, y = top, width = right - left, height = bottom - top };
    }
  }
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, int flags);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pixel point);
  struct Pixel { public int x, y; }

  public string window;
  public List<ControlInfo> controls = new List<ControlInfo>();
  public bool truncated;
  public bool pointerOnly;
  readonly IntPtr handle;
  readonly Pixel? anchor;
  readonly int owner, self;
  readonly AutomationElement root;
  readonly CacheRequest cache = new CacheRequest();
  readonly TreeWalker walker = TreeWalker.ControlViewWalker;
  readonly Stopwatch timer = Stopwatch.StartNew();
  int remaining = 512;
  AutomationElement target;

  static string Identity(AutomationElement element, string prefix) {
    int[] id = element.GetRuntimeId();
    if (id == null || id.Length == 0) throw new InvalidOperationException();
    using (var sha = SHA256.Create()) {
      var bytes = Encoding.UTF8.GetBytes(prefix + ":" + String.Join(".", id));
      return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
    }
  }

  public ActiveWindow(int self) : this(self, null) {}

  public ActiveWindow(int self, int x, int y) : this(self, new Pixel { x = x, y = y }) {}

  ActiveWindow(int self, Pixel? point) {
    this.self = self;
    // PER_MONITOR_AWARE_V2 keeps the native hit test in UIA physical pixels.
    if (SetThreadDpiAwarenessContext(new IntPtr(-4)) == IntPtr.Zero)
      throw new InvalidOperationException();
    anchor = point;
    handle = point.HasValue ? GetAncestor(WindowFromPoint(point.Value), 2) : GetForegroundWindow();
    GetWindowThreadProcessId(handle, out owner);
    if (self <= 0 || owner == self || owner <= 0 || !Active()) throw new InvalidOperationException();
    root = AutomationElement.FromHandle(handle);
    if (root.Current.ProcessId == self || root.Current.IsPassword || root.Current.IsOffscreen)
      throw new InvalidOperationException();
    using (var app = Process.GetProcessById(owner))
      window = Identity(root, owner + ":" + app.StartTime.Ticks + ":" + handle);
    cache.Add(AutomationElement.ControlTypeProperty);
    cache.Add(AutomationElement.ProcessIdProperty);
    cache.Add(AutomationElement.IsPasswordProperty);
    cache.Add(AutomationElement.IsOffscreenProperty);
    cache.Add(AutomationElement.IsEnabledProperty);
    cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.Add(AutomationElement.IsTogglePatternAvailableProperty);
  }

  public bool Active() {
    int pid;
    var front = GetForegroundWindow();
    bool visible = anchor.HasValue ?
      front != IntPtr.Zero && front != handle && GetAncestor(WindowFromPoint(anchor.Value), 2) == handle :
      front == handle;
    return handle != IntPtr.Zero && visible &&
      GetWindowThreadProcessId(handle, out pid) != 0 && pid == owner &&
      IsWindowVisible(handle) && IsWindowEnabled(handle) && !IsIconic(handle);
  }

  // Which control gets the keys. Only an opaque ID and a place. Its name, kind
  // and text are never asked for.
  public static FocusInfo Focus(int self) {
    var view = new ActiveWindow(self);
    var info = new FocusInfo {
      window = view.window, frame = Place.From(view.root.Current.BoundingRectangle)
    };
    try {
      var element = AutomationElement.FocusedElement;
      if (element != null && element.Current.ProcessId != self && element.Current.HasKeyboardFocus &&
          !Automation.Compare(element, view.root)) {
        var field = Place.From(element.Current.BoundingRectangle);
        if (field != null) {
          field.id = Identity(element, view.window);
          info.field = field;
        }
      }
    } catch (Exception) {
      info.field = null;
    }
    // GetWindowRect includes invisible resize borders on maximized windows.
    // DWM reports the visible frame in the same physical screen coordinates.
    WindowRect outer, visible;
    if (IsZoomed(view.handle) && GetWindowRect(view.handle, out outer) &&
        DwmGetWindowAttribute(view.handle, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */,
          out visible, Marshal.SizeOf(typeof(WindowRect))) == 0) {
      info.outer = outer.Box();
      info.visible = visible.Box();
    }
    return view.Active() ? info : null;
  }

  bool Allowed(AutomationElement element) {
    var info = element.Cached;
    var type = info.ControlType;
    return info.ProcessId > 0 && info.ProcessId != self && info.IsEnabled && !info.IsPassword && !info.IsOffscreen &&
      type != ControlType.Edit && type != ControlType.ComboBox && type != ControlType.Spinner &&
      type != ControlType.Window;
  }

  static string Role(ControlType type) {
    if (type == ControlType.Button) return "button";
    if (type == ControlType.Hyperlink) return "link";
    if (type == ControlType.CheckBox) return "checkbox";
    if (type == ControlType.TabItem) return "tab";
    if (type == ControlType.RadioButton) return "radio";
    if (type == ControlType.MenuItem) return "menuitem";
    return null;
  }

  AutomationElement Hit(int x, int y, AutomationElement expected = null) {
    var hwnd = WindowFromPoint(new Pixel { x = x, y = y });
    if (hwnd == IntPtr.Zero || GetAncestor(hwnd, 2 /* GA_ROOT */) != handle) return null;
    var element = AutomationElement.FromPoint(new Point(x, y));
    // A button's caption or icon can be the deepest element at its center.
    for (int i = 0; i < 4 && element != null; i++) {
      if (expected != null && Automation.Compare(element, expected)) return element;
      var type = element.Current.ControlType;
      if (type != ControlType.Text && type != ControlType.Image) return element;
      element = walker.GetParent(element);
    }
    return null;
  }

  // Ignore UIA defaults. A missing pattern must never look like "off".
  static bool? State(AutomationElement element, string role) {
    if (role == "checkbox" || role == "switch") {
      var value = element.GetCurrentPropertyValue(TogglePattern.ToggleStateProperty, true);
      if (value is ToggleState) {
        if ((ToggleState)value == ToggleState.On) return true;
        if ((ToggleState)value == ToggleState.Off) return false;
      }
    } else if (role == "radio" || role == "tab") {
      return element.GetCurrentPropertyValue(SelectionItemPattern.IsSelectedProperty, true) as bool?;
    } else if (role == "menuitem") {
      var value = element.GetCurrentPropertyValue(ExpandCollapsePattern.ExpandCollapseStateProperty, true);
      if (value is ExpandCollapseState) {
        if ((ExpandCollapseState)value == ExpandCollapseState.Expanded) return true;
        if ((ExpandCollapseState)value == ExpandCollapseState.Collapsed) return false;
      }
    }
    return null;
  }

  ControlInfo Read(AutomationElement element) {
    var info = element.Cached;
    string role = Role(info.ControlType);
    var box = info.BoundingRectangle;
    if (role == null || box.IsEmpty || box.Width < 1 || box.Height < 1) return null;
    int x = checked((int)Math.Floor(box.X + box.Width / 2));
    int y = checked((int)Math.Floor(box.Y + box.Height / 2));
    var hit = Hit(x, y, element);
    if (hit == null || !Automation.Compare(element, hit)) return null;
    if (role == "button" && (bool)element.GetCachedPropertyValue(AutomationElement.IsTogglePatternAvailableProperty))
      role = "switch";
    // Never cache Name across the tree or inspect text/value patterns.
    string name = element.Current.Name;
    if (String.IsNullOrWhiteSpace(name) || name.Length > 96) return null;
    return new ControlInfo {
      id = Identity(element, info.ProcessId.ToString()), role = role, name = name,
      state = State(element, role),
      x = box.X, y = box.Y, width = box.Width, height = box.Height
    };
  }

  bool Done(bool named) {
    // A local name lookup must finish the walk to establish uniqueness.
    // Keep the ordinary model map small even on a busy desktop.
    if (remaining <= 0 || timer.ElapsedMilliseconds >= (named ? 3000 : 600) ||
        (!named && controls.Count >= 96))
      truncated = true;
    return truncated;
  }

  public void Walk(bool named) { Visit(root, 0, named); }

  void Visit(AutomationElement parent, int depth, bool named) {
    if (Done(named) || (!named && depth >= 32)) return;
    var node = walker.GetFirstChild(parent, cache);
    if (depth >= 32 && node != null) { truncated = true; return; }
    while (node != null && !Done(named)) {
      remaining--;
      if (Allowed(node)) {
        var row = Read(node);
        if (row != null) controls.Add(row);
        Visit(node, depth + 1, named);
      }
      if (Done(named)) return;
      node = walker.GetNextSibling(node, cache);
    }
  }

  public void Probe(int x, int y) {
    var hit = Hit(x, y);
    if (hit == null) return;
    var node = hit.GetUpdatedCache(cache);
    var ancestor = node;
    for (int depth = 0; depth < 32 && ancestor != null; depth++) {
      if (!Allowed(ancestor)) return;
      ancestor = walker.GetParent(ancestor, cache);
      if (ancestor != null && Automation.Compare(ancestor, root)) {
        var row = Read(node);
        if (row == null) return;
        // A visible button may have no InvokePattern. Keep its identity for
        // read-only checks, but never arm an invocation for that button.
        object pattern;
        pointerOnly = row.role == "button" &&
          !node.TryGetCurrentPattern(InvokePattern.Pattern, out pattern);
        if (!pointerOnly) target = node;
        controls.Add(row);
        return;
      }
    }
  }

  public bool Press() {
    object pattern;
    if (target == null || controls.Count != 1 || controls[0].role != "button" ||
        !target.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) return false;
    var current = target.GetUpdatedCache(cache);
    if (!Allowed(current) || !controls[0].Same(Read(current)) ||
        !current.Current.IsEnabled || !Active()) return false;
    ((InvokePattern)pattern).Invoke();
    return true;
  }
}
'@
$line = [Console]::ReadLine()
if ($null -eq $line) { exit 0 }
$request = ConvertFrom-Json -InputObject $line
# Compiling takes a second, so this one stays and answers until stdin closes.
if ($request.follow) {
  while ($null -ne $line) {
    $request = ConvertFrom-Json -InputObject $line
    $reply = @{ id = $request.id; focus = $null }
    if ($request.named -and $request.self) {
      # Never cache a previous walk. Only the helper process is reused.
      try {
        $view = [ActiveWindow]::new($request.self)
        $view.Walk($true)
        if ($view.Active()) { $reply.view = $view }
      } catch {}
    } elseif ($request.window) {
      # Read only. Start with the current foreground window every time.
      try {
        $view = [ActiveWindow]::new($request.self)
        if ($view.window -ceq $request.window) {
          $view.Probe($request.x, $request.y)
          if ($view.Active()) { $reply.view = $view }
        }
      } catch {}
    } elseif ($request.self) {
      try { $reply.focus = [ActiveWindow]::Focus($request.self) } catch {}
    }
    $writer.WriteLine((ConvertTo-Json -InputObject $reply -Depth 4 -Compress))
    $view = $reply = $null
    $line = [Console]::ReadLine()
  }
  exit 0
}
# Starting took until here. From now on the app is being asked.
$writer.WriteLine('"ready"')
if ($request.at) {
  $view = [ActiveWindow]::new($request.self, $request.at.x, $request.at.y)
} else {
  $view = [ActiveWindow]::new($request.self)
}
if ($request.window) {
  if ($request.window -cne $view.window) { exit 1 }
  $view.Probe($request.x, $request.y)
} else {
  $view.Walk([bool]$request.named)
}
if (!$view.Active()) { exit 1 }
$writer.WriteLine((ConvertTo-Json -InputObject $view -Depth 4 -Compress))
if ($request.press -and [Console]::ReadLine() -ceq 'invoke') {
  $writer.WriteLine($view.Press().ToString().ToLowerInvariant())
}
`;

const roles = new Set([
  "button",
  "link",
  "tab",
  "checkbox",
  "radio",
  "menuitem",
  "switch",
]);
const token = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function item(value) {
  if (!value) return null;
  const { id, name, role, x, y, width, height, state } = value;
  if (
    !token(id) ||
    !roles.has(role) ||
    (state != null && typeof state !== "boolean") ||
    !cleanName(name) ||
    ![x, y, width, height].every(
      (n) => Number.isFinite(n) && Math.abs(n) <= 1_000_000,
    ) ||
    width < 1 ||
    height < 1
  )
    return null;
  return {
    id,
    name,
    role,
    x,
    y,
    width,
    height,
    ...(state != null && { state }),
  };
}

function snapshotData(value, named) {
  if (
    !token(value?.window) ||
    !Array.isArray(value.controls) ||
    value.controls.length > (named ? 512 : 96) ||
    (value.truncated !== undefined && typeof value.truncated !== "boolean")
  )
    return null;
  const controls = value.controls.map(item).filter(Boolean);
  if (new Set(controls.map((c) => c.id)).size !== controls.length) return null;
  return {
    window: value.window,
    controls,
    ...(value.truncated && { truncated: true }),
  };
}

function sameTarget(reply, window, expected) {
  if (
    reply?.window !== window ||
    !Array.isArray(reply.controls) ||
    reply.controls.length !== 1
  )
    return false;
  const current = item(reply.controls[0]);
  return (
    current &&
    current.state === expected.state &&
    Object.keys(expected).every((key) => current[key] === expected[key])
  );
}

function openHelper(start) {
  const { SystemRoot = "C:\\Windows", TEMP, TMP } = process.env;
  const dir = path.join(SystemRoot, "System32", "WindowsPowerShell", "v1.0");
  return start(
    path.join(dir, "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Mta", "-Command", script],
    {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      cwd: dir,
      env: {
        SystemRoot,
        WINDIR: SystemRoot,
        TEMP,
        TMP,
        // PowerShell and the .NET compiler need their normal per-user cache
        // directories. Keep provider keys and third-party module paths out.
        USERPROFILE: process.env.USERPROFILE,
        APPDATA: process.env.APPDATA,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        ProgramData: process.env.ProgramData,
        ProgramFiles: process.env.ProgramFiles,
        ComSpec: path.join(SystemRoot, "System32", "cmd.exe"),
        PATH: [path.join(SystemRoot, "System32"), SystemRoot, dir].join(";"),
        PSModulePath: path.join(dir, "Modules"),
      },
    },
  );
}

const maxStartupFailures = 3;

function createAdapter(
  start = process.platform === "win32" && spawn,
  { timeout = 1850, reader, names, startup = { failures: 0 } } = {},
) {
  function run(method, options) {
    const { window, control, signal, check } = options ?? {};
    const reading = method === "snapshot",
      press = method === "press";
    const failure = reading ? null : false;
    if (!start || signal?.aborted || startup.failures >= maxStartupFailures)
      return Promise.resolve(failure);
    const request = { self: process.pid };
    if (reading && options?.named === true) {
      // Keep long local walks off the keyboard helper. A separate display
      // still requires its own point-bound one-shot lookup.
      if (names && !options.at) return names.snapshot(signal);
      request.named = true;
    }
    if (options?.at) {
      const { x, y } = options.at;
      if (
        ![x, y].every(
          (v) => Number.isSafeInteger(v) && Math.abs(v) <= 1_000_000,
        )
      )
        return Promise.resolve(failure);
      request.at = { x, y };
    }
    let expected;
    if (!reading) {
      expected = item(control);
      if (!token(window) || !expected || (press && expected.role !== "button"))
        return Promise.resolve(false);
      request.window = window;
      request.x = Math.floor(expected.x + expected.width / 2);
      request.y = Math.floor(expected.y + expected.height / 2);
      if (!press && !request.at) {
        const probe = reader?.probe(request, signal);
        if (probe)
          return probe.then(
            (reply) =>
              !signal?.aborted && !!sameTarget(reply, window, expected),
          );
      }
      request.press = press;
    }

    return new Promise((resolve) => {
      let child,
        buffer = "",
        checking = false,
        confirmed = false,
        result,
        done = false;
      const finish = (value, failed = false) => {
        if (done) return;
        done = true;
        // The same failure can close both pipes and the process. Count it
        // once. Cancelling a request or reaching its deadline doesn't count.
        if (failed && !ready && !signal?.aborted) startup.failures++;
        clearTimeout(timer);
        clearTimeout(ready);
        signal?.removeEventListener("abort", cancel);
        if (child?.exitCode === null) child.kill();
        resolve(value);
      };
      const cancel = () => finish(failure);
      const broken = () => finish(failure, true);
      // Starting PowerShell takes about a second, and longer on a slow computer.
      // If it wasn't ready in time, that doesn't mean the control changed, so
      // the caller is told: "late" for a check, "unsent" for a press. That's
      // only said while nothing can have been pressed. Once it's ready, an app
      // that keeps it waiting is a different matter and counts as a no.
      const unknown = reading ? null : press ? "unsent" : "late";
      let ready, stuck;
      const late = (error) => {
        if (error?.code === "EACCES" || error?.code === "EPERM")
          return broken();
        finish(confirmed || checking || stuck ? failure : unknown, !!error);
      };
      const deadline = performance.now() + timeout;
      const timer = setTimeout(late, timeout);
      try {
        child = openHelper(start);
        signal?.addEventListener("abort", cancel, { once: true });
        child.once("error", late);
        child.stdin.once("error", broken);
        child.stdout.once("error", broken);
        child.once("close", (code) => {
          if (code !== 0 || result === undefined || buffer) return broken();
          finish(signal?.aborted ? failure : result);
        });
        child.stdout.setEncoding("utf8").on("data", async (chunk) => {
          if (done) return;
          buffer += chunk;
          if (
            checking ||
            buffer.length > (request.named ? 512 : 96) * 1024 ||
            result !== undefined
          )
            return cancel();
          if (!ready && /^"ready"\r?\n/.test(buffer)) {
            startup.failures = 0;
            buffer = buffer.replace(/^"ready"\r?\n/, "");
            ready = setTimeout(() => (stuck = true), 600);
          }
          if (!buffer.includes("\n")) return;
          try {
            const reply = JSON.parse(buffer);
            buffer = "";
            if (reading) return (result = snapshotData(reply, request.named));
            if (confirmed) return (result = reply === true);
            if (signal?.aborted || !sameTarget(reply, window, expected))
              return cancel();
            if (!press) return (result = true);
            if (
              reply.pointerOnly !== undefined &&
              typeof reply.pointerOnly !== "boolean"
            )
              return cancel();

            // A user may take over while PowerShell or a provider starts.
            if (check) {
              checking = true;
              if ((await check()) === false) return cancel();
              checking = false;
            }
            if (done || signal?.aborted) return cancel();
            if (reply.pointerOnly) return finish("pointer");
            // Too little time left to hear how the press went. Nothing was
            // pressed yet, so say that instead.
            if (performance.now() >= deadline - 400) return finish(unknown);
            confirmed = true;
            child.stdin.end("invoke\n");
          } catch {
            cancel();
          }
        });
        const line = JSON.stringify(request) + "\n";
        if (press) child.stdin.write(line);
        else child.stdin.end(line);
      } catch {
        broken();
      }
    });
  }
  return {
    close: () => names?.dispose(),
    snapshot: (options) => run("snapshot", options),
    matches: (options) => run("matches", options),
    press: (options) => run("press", options),
  };
}

function windowsFocus(value) {
  const focus = focusData(value, token);
  if (!focus?.frame || !value.outer || !value.visible) return focus;
  // Discard only a border Windows can account for on this exact window.
  // Never trim a field, guess an allowance or clip to the chosen display.
  const { frame, field } = focus;
  if (!Object.keys(frame).every((key) => frame[key] === value.outer[key]))
    return focus;
  const visible = focusData(
    { window: focus.window, frame: value.visible },
    token,
  ).frame;
  const inside = (a, b) =>
    a.x >= b.x &&
    a.y >= b.y &&
    a.x + a.width <= b.x + b.width &&
    a.y + a.height <= b.y + b.height;
  if (
    visible &&
    inside(visible, frame) &&
    (!value.field || (field && inside(field, visible)))
  )
    focus.frame = visible;
  return focus;
}

// One helper that stays ready between requests, because starting it takes about
// a second. It only looks when asked, and leaves after a while without work.
function createKeys(
  start = process.platform === "win32" && spawn,
  idle = 600_000,
  startup = { failures: 0 },
) {
  let helper,
    count = 0;
  function close(old = helper) {
    if (!old) return;
    if (helper === old) helper = undefined;
    clearTimeout(old.idle);
    for (const resolve of old.waiting.values()) resolve(null);
    old.waiting.clear();
    if (old.child.exitCode === null) old.child.kill();
  }
  function open() {
    if (helper) return helper;
    const current = (helper = {
      child: openHelper(start),
      waiting: new Map(),
      buffer: "",
    });
    const gone = () => {
      if (helper === current && !current.ready) startup.failures++;
      close(current);
    };
    current.gone = gone;
    const { child } = current;
    child.once("error", gone).once("close", gone);
    child.stdin.once("error", gone);
    child.stdout.once("error", gone);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (helper !== current) return;
      current.buffer += chunk;
      const lines = current.buffer.split("\n");
      current.buffer = lines.pop();
      const limit = current.named ? 512 * 1024 : 4096;
      if (
        current.buffer.length > limit ||
        lines.some((line) => line.length > limit)
      )
        return gone();
      for (const line of lines)
        try {
          const reply = JSON.parse(line);
          if (!current.ready && current.waiting.has(reply.id)) {
            current.ready = true;
            startup.failures = 0;
          }
          current.waiting.get(reply.id)?.(reply);
        } catch {
          return gone();
        }
    });
    child.unref?.();
    return current;
  }
  function ask(request, signal) {
    if (
      !start ||
      signal?.aborted ||
      (!helper && startup.failures >= maxStartupFailures)
    )
      return Promise.resolve(null);
    return new Promise((resolve) => {
      let current;
      try {
        current = open();
      } catch {
        startup.failures++;
        helper = undefined;
        return resolve(null);
      }
      current.named = request.named === true;
      const id = ++count;
      // A helper that never answers is stuck, so it goes. The first answer can
      // take several seconds on a slow computer.
      const stuck = setTimeout(
        () => current.gone(),
        current.ready ? 5000 : 30_000,
      );
      stuck.unref();
      // A partially read map is never usable. Stop the slow walk as soon
      // as its owner cancels so it cannot delay a subsequent request.
      const abort = () => (request.named ? close(current) : resolve(null));
      current.waiting.set(id, (value) => {
        clearTimeout(stuck);
        current.waiting.delete(id);
        signal?.removeEventListener("abort", abort);
        resolve(value);
      });
      signal?.addEventListener("abort", abort, { once: true });
      clearTimeout(current.idle);
      current.idle = setTimeout(() => close(current), idle);
      current.idle.unref();
      current.child.stdin.write(
        JSON.stringify({ ...request, follow: true, id }) + "\n",
      );
    });
  }
  // Warming up never reads a window. A command that needs the display can
  // wait for this handshake, then ask about focus as it is at that moment.
  function warm(signal) {
    if (helper?.ready) return;
    const deadline =
      signal && AbortSignal.any([signal, AbortSignal.timeout(4800)]);
    return ask({}, deadline).then(Boolean);
  }
  return {
    // Until it's ready, the answer is unknown. Waiting would only hold up the
    // request, and by then the picture is too old for the answer.
    async focus({ signal } = {}) {
      if (helper?.ready) {
        const reply = await ask({ self: process.pid }, signal);
        return windowsFocus(reply?.focus);
      }
      if (!helper && !signal?.aborted) warm();
      return null;
    },
    async snapshot(signal) {
      const reply = await ask({ self: process.pid, named: true }, signal);
      return signal?.aborted ? null : snapshotData(reply?.view, true);
    },
    // Only use an already running helper. A failed probe is final.
    probe(request, signal) {
      if (helper?.ready)
        return ask(request, signal).then((reply) => reply?.view);
    },
    warm,
    // Keep the read-only process between normal requests. Stop and quit
    // also release a helper that is still compiling its first response.
    close: ({ keepWarm } = {}) => {
      if (!keepWarm) close();
    },
    dispose: () => close(),
  };
}

module.exports = { createAdapter, createKeys, ...createAdapter() };
