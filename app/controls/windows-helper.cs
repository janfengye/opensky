// Reads the buttons of the window in front through Windows UI Automation.
// It runs in its own process, because a single app that doesn't answer can block
// it for good. Requests carry only a process ID, flags, a window token and a point.
//
// Releases contain it already built and signed, so nothing is compiled on
// people's computers. Build it with "npm run windows-helper".
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Automation;

[assembly: AssemblyTitle("Opensky screen controls")]
[assembly: AssemblyProduct("Opensky")]
[assembly: AssemblyDescription("Reads the buttons of the window in front for Opensky.")]
[assembly: AssemblyCompany("Saad Kamal and Opensky contributors")]
[assembly: AssemblyCopyright("Copyright \u00a9 2026 Saad Kamal and Opensky contributors")]
[assembly: AssemblyVersion("1.0.0.0")]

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

  // An app can say anything about its own controls, also that one is nowhere.
  // JSON has no word for that, and a pixel that far away doesn't exist.
  static bool Real(double value) { return Math.Abs(value) <= 1000000; }

  public static Place From(Rect box) {
    return !Real(box.X) || !Real(box.Y) || !Real(box.Width) || !Real(box.Height) ||
      box.Width < 1 || box.Height < 1 ? null :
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
  readonly Stopwatch timer = new Stopwatch();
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
    cache.Add(AutomationElement.IsSelectionItemPatternAvailableProperty);
    cache.Add(AutomationElement.IsInvokePatternAvailableProperty);
    cache.Add(AutomationElement.NativeWindowHandleProperty);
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

  // Windows loads the part that reads apps when it's first used. On a slow
  // computer that takes longer than an answer may, so do it while starting. This
  // looks at the desktop itself, never at a window, and says nothing about it.
  public static void Load() {
    var desktop = AutomationElement.RootElement;
    Identity(desktop, "");
    Place.From(desktop.Current.BoundingRectangle);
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
    // GetWindowRect includes the invisible borders that resize a window. A
    // picture of it doesn't. DWM reports the frame that people see, in the same
    // physical screen coordinates.
    WindowRect outer, visible;
    if (GetWindowRect(view.handle, out outer) &&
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
      (type != ControlType.Window || Inner(info.NativeWindowHandle));
  }

  // Settings, Calculator and other Store apps draw everything in a window inside
  // of the one in front. A dialog has its own, and is only read once it's in front.
  bool Inner(int native) {
    return native == 0 || GetAncestor(new IntPtr(native), 2 /* GA_ROOT */) == handle;
  }

  static string Role(ControlType type) {
    if (type == ControlType.Button) return "button";
    if (type == ControlType.Hyperlink) return "link";
    if (type == ControlType.CheckBox) return "checkbox";
    if (type == ControlType.TabItem) return "tab";
    if (type == ControlType.RadioButton) return "radio";
    if (type == ControlType.MenuItem) return "menuitem";
    if (type == ControlType.ListItem || type == ControlType.TreeItem) return "listitem";
    return null;
  }

  AutomationElement Hit(int x, int y, AutomationElement expected = null) {
    var hwnd = WindowFromPoint(new Pixel { x = x, y = y });
    if (hwnd == IntPtr.Zero || GetAncestor(hwnd, 2 /* GA_ROOT */) != handle) return null;
    var element = AutomationElement.FromPoint(new Point(x, y));
    // A button's caption or icon can be the deepest element at its center. In a
    // list it can be a group of them, or a detail such as the date of a file.
    for (int i = 0; i < 4 && element != null; i++) {
      if (expected != null && Automation.Compare(element, expected)) return element;
      var type = element.Current.ControlType;
      if (type != ControlType.Text && type != ControlType.Image &&
          type != ControlType.Group && type != ControlType.Edit) return element;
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
    var box = Place.From(info.BoundingRectangle);
    if (role == null || box == null) return null;
    // A bullet point on a web page is a list item too, but there's nothing to choose.
    if (role == "listitem" &&
        !(bool)element.GetCachedPropertyValue(AutomationElement.IsSelectionItemPatternAvailableProperty) &&
        !(bool)element.GetCachedPropertyValue(AutomationElement.IsInvokePatternAvailableProperty))
      return null;
    int x = (int)Math.Floor(box.x + box.width / 2);
    int y = (int)Math.Floor(box.y + box.height / 2);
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
      x = box.x, y = box.y, width = box.width, height = box.height
    };
  }

  // Apps change while they're being read. A control that has just gone must not
  // hide the rest. Without it, a name can't be shown to be the only one.
  T Try<T>(Func<T> read, bool named) where T : class {
    try {
      return read();
    } catch (Exception) {
      if (named) truncated = true;
      return null;
    }
  }

  bool Done(bool named) {
    // A local name lookup must finish the walk to establish uniqueness.
    // Keep the ordinary model map small even on a busy desktop.
    if (remaining <= 0 || timer.ElapsedMilliseconds >= (named ? 3000 : 600) ||
        (!named && controls.Count >= 96))
      truncated = true;
    return truncated;
  }

  public void Walk(bool named) {
    // Opening a window through UI Automation can take the whole 600 ms.
    // The caller still limits the entire request, including startup.
    timer.Restart();
    Visit(root, 0, named);
  }

  void Visit(AutomationElement parent, int depth, bool named) {
    if (Done(named) || (!named && depth >= 32)) return;
    var node = Try(() => walker.GetFirstChild(parent, cache), named);
    if (depth >= 32 && node != null) { truncated = true; return; }
    while (node != null && !Done(named)) {
      remaining--;
      var here = node;
      bool allowed = false;
      var row = Try(() => (allowed = Allowed(here)) ? Read(here) : null, named);
      if (row != null) controls.Add(row);
      if (allowed) Visit(here, depth + 1, named);
      if (Done(named)) return;
      node = Try(() => walker.GetNextSibling(here, cache), named);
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

  // `pressing` runs right before the app gets the press. The app may only answer
  // once the dialog that this button opened has closed.
  public bool Press(Action pressing) {
    object pattern;
    if (target == null || controls.Count != 1 || controls[0].role != "button" ||
        !target.TryGetCurrentPattern(InvokePattern.Pattern, out pattern)) return false;
    var current = target.GetUpdatedCache(cache);
    if (!Allowed(current) || !controls[0].Same(Read(current)) ||
        !current.Current.IsEnabled || !Active()) return false;
    pressing();
    ((InvokePattern)pattern).Invoke();
    return true;
  }
}

// Reads one request per line from Opensky and answers on its own output. It has
// no window, opens no files and no connections, and ends with its input.
public static class Helper {
  static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 1 << 20 };
  static StreamWriter writer;

  static void Send(object value) { writer.WriteLine(json.Serialize(value)); }

  static object Get(IDictionary<string, object> request, string key) {
    object value;
    return request.TryGetValue(key, out value) ? value : null;
  }
  static int Number(IDictionary<string, object> request, string key) {
    object value = Get(request, key);
    return value is int ? (int)value : 0;
  }
  static bool Flag(IDictionary<string, object> request, string key) {
    object value = Get(request, key);
    return value is bool && (bool)value;
  }

  [MTAThread]
  public static int Main() {
    writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
    var reader = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    try {
      string line = reader.ReadLine();
      if (line == null) return 0;
      var request = json.Deserialize<Dictionary<string, object>>(line);
      return Flag(request, "follow") ? Follow(reader, line) : Once(reader, request);
    } catch (Exception) {
      // The reason could quote another app, so only say that it failed.
      return 1;
    }
  }

  // Starting takes a moment, so this one stays and answers until its input
  // closes. It only reads, and looks again every time.
  static int Follow(TextReader reader, string line) {
    for (; line != null; line = reader.ReadLine()) {
      var request = json.Deserialize<Dictionary<string, object>>(line);
      int self = Number(request, "self");
      var window = Get(request, "window") as string;
      var reply = new Dictionary<string, object> { { "id", Get(request, "id") }, { "focus", null } };
      try {
        if (Flag(request, "named") && self != 0) {
          // Never cache a previous walk. Only the process is reused.
          var view = new ActiveWindow(self);
          view.Walk(true);
          if (view.Active()) reply["view"] = view;
        } else if (window != null) {
          var view = new ActiveWindow(self);
          if (view.window == window) {
            view.Probe(Number(request, "x"), Number(request, "y"));
            if (view.Active()) reply["view"] = view;
          }
        } else if (self != 0) reply["focus"] = ActiveWindow.Focus(self);
        else ActiveWindow.Load();
      } catch (Exception) {
        // An app that can't be read right now is unknown.
      }
      Send(reply);
    }
    return 0;
  }

  static int Once(TextReader reader, IDictionary<string, object> request) {
    // Starting took until here. From now on the app is being asked.
    Send("ready");
    int self = Number(request, "self");
    var at = Get(request, "at") as IDictionary<string, object>;
    var window = Get(request, "window") as string;
    var view = at == null ? new ActiveWindow(self) :
      new ActiveWindow(self, Number(at, "x"), Number(at, "y"));
    if (window == null) view.Walk(Flag(request, "named"));
    else if (window != view.window) return 1;
    else view.Probe(Number(request, "x"), Number(request, "y"));
    if (!view.Active()) return 1;
    Send(view);
    if (Flag(request, "press") && reader.ReadLine() == "invoke")
      Send(view.Press(() => Send("pressing")));
    return 0;
  }
}
