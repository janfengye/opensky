// Worker only. AX identities are retained locally. No window titles, field
// contents, AXValue attributes or native pointers leave this adapter.
const { randomUUID } = require("node:crypto");
const { cleanName } = require("./map");

const roles = new Map([
  ["AXButton", "button"],
  ["AXLink", "link"],
  ["AXCheckBox", "checkbox"],
  ["AXTab", "tab"],
  ["AXTabButton", "tab"],
  ["AXRadioButton", "radio"],
  ["AXMenuItem", "menuitem"],
  ["AXSwitch", "switch"],
]);
const containers = new Set([
  "AXGroup",
  "AXToolbar",
  "AXWebArea",
  "AXScrollArea",
  "AXSplitGroup",
  "AXTabGroup",
  "AXRadioGroup",
  "AXSheet",
  "AXDrawer",
  "AXPopover",
  "AXList",
  "AXTable",
  "AXOutline",
  "AXRow",
  "AXCell",
  "AXGrid",
  "AXMenu",
]);
// macOS draws these without a title. A screen reader gets the name from the
// kind of button.
const windowButtons = new Map([
  ["AXCloseButton", "Close"],
  ["AXMinimizeButton", "Minimize"],
  ["AXZoomButton", "Zoom"],
  ["AXFullScreenButton", "Full screen"],
]);
const windows = new Set(["AXWindow", "AXSheet"]);
// kAXErrorCannotComplete: the app didn't answer in time.
const cannotComplete = -25204;
const fields = ["id", "role", "name", "x", "y", "width", "height"];
const same = (a, b) => fields.every((key) => a[key] === b?.[key]);

function createAdapter(lib) {
  const bind = (prototype) => lib.func(prototype);
  const trusted = bind("bool AXIsProcessTrusted(void)");
  const system = bind("void *AXUIElementCreateSystemWide(void)");
  const application = bind("void *AXUIElementCreateApplication(int)");
  const getPid = bind("int AXUIElementGetPid(void *, _Out_ int *)");
  const timeout = bind("int AXUIElementSetMessagingTimeout(void *, float)");
  const attribute = bind(
    "int AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)",
  );
  const multiple = bind(
    "int AXUIElementCopyMultipleAttributeValues(void *, void *, uint32_t, _Out_ void **)",
  );
  const children = bind(
    "int AXUIElementCopyAttributeValues(void *, void *, long, long, _Out_ void **)",
  );
  const hit = bind(
    "int AXUIElementCopyElementAtPosition(void *, float, float, _Out_ void **)",
  );
  const actions = bind("int AXUIElementCopyActionNames(void *, _Out_ void **)");
  const perform = bind("int AXUIElementPerformAction(void *, void *)");
  const unbox = bind("bool AXValueGetValue(void *, uint32_t, void *)");
  const retain = bind("void *CFRetain(void *)");
  const release = bind("void CFRelease(void *)");
  const equal = bind("bool CFEqual(void *, void *)");
  const type = bind("unsigned long CFGetTypeID(void *)");
  const bool = bind("bool CFBooleanGetValue(void *)");
  const length = bind("long CFStringGetLength(void *)");
  const makeString = bind(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const getString = bind(
    "bool CFStringGetCString(void *, void *, long, uint32_t)",
  );
  const makeArray = bind("void *CFArrayCreate(void *, void **, long, void *)");
  const count = bind("long CFArrayGetCount(void *)");
  const at = bind("void *CFArrayGetValueAtIndex(void *, long)");
  const elementType = bind("unsigned long AXUIElementGetTypeID(void)")();
  const arrayType = bind("unsigned long CFArrayGetTypeID(void)")();
  const stringType = bind("unsigned long CFStringGetTypeID(void)")();
  const booleanType = bind("unsigned long CFBooleanGetTypeID(void)")();
  const valueType = bind("unsigned long AXValueGetTypeID(void)")();
  const utf8 = 0x08000100;

  function string(ref) {
    if (!ref || type(ref) !== stringType || length(ref) > 96) return "";
    const buf = Buffer.alloc(384);
    if (!getString(ref, buf, buf.length, utf8)) return "";
    const text = buf.toString("utf8", 0, buf.indexOf(0));
    return text.length === length(ref) ? text : "";
  }
  function flag(ref) {
    return ref != null && type(ref) === booleanType ? bool(ref) : null;
  }
  // Some apps use a number for AXValue. Ordinary buttons, boolean controls
  // and keyboard focus checks don't need the Core Foundation number API.
  let numeric;
  function choice(ref) {
    if (ref == null) return null;
    const kind = type(ref);
    if (kind === booleanType) return bool(ref);
    if (kind === stringType || kind === valueType) return null;
    numeric ??= {
      type: bind("unsigned long CFNumberGetTypeID(void)")(),
      get: bind("bool CFNumberGetValue(void *, long, void *)"),
    };
    if (kind !== numeric.type) return null;
    const out = new Float64Array(1);
    // kCFNumberDoubleType. A checkbox can also be mixed.
    if (!numeric.get(ref, 13, out) || (out[0] !== 0 && out[0] !== 1))
      return null;
    return out[0] === 1;
  }
  function pid(el) {
    const out = [0];
    return el && type(el) === elementType && !getPid(el, out) ? out[0] : 0;
  }
  function bounds(position, size) {
    // kAXValueTypeCGPoint and kAXValueTypeCGSize both store two CGFloats.
    const point = new Float64Array(2),
      extent = new Float64Array(2);
    if (
      !position ||
      !size ||
      type(position) !== valueType ||
      type(size) !== valueType ||
      !unbox(position, 1, point) ||
      !unbox(size, 2, extent)
    )
      return null;
    const [x, y] = point,
      [width, height] = extent;
    return [x, y, width, height].every(Number.isFinite) &&
      width > 0 &&
      height > 0
      ? { x, y, width, height }
      : null;
  }

  // The control that gets the keys, kept only to tell whether it's still the
  // same one. Its name and text are never read.
  // A few are kept, because a busy app can fail to answer once, and people go
  // back and forth.
  const kept = { win: [], el: [] };
  function forget() {
    for (const list of Object.values(kept))
      for (const { ref } of list.splice(0)) release(ref);
  }
  function remember(list, ref) {
    const i = list.findIndex((known) => equal(known.ref, ref));
    const [found] = i < 0 ? [] : list.splice(i, 1);
    if (!found) retain(ref);
    list.unshift(found ?? { ref, id: randomUUID() });
    if (list.length > 4) release(list.pop().ref);
    return list[0].id;
  }

  // Whether the last look at an app got no answer in time.
  let busy = false;
  let saved;
  function dispose() {
    forget();
    drop();
  }
  function drop() {
    if (!saved) return;
    for (const { el } of saved.items) release(el);
    release(saved.win);
    saved = undefined;
  }

  function run(
    target,
    press,
    { signal, at: anchor, owner: above, front, named = false } = {},
  ) {
    const asking = target === "focus";
    const reading = target === null;
    const fail = reading || asking ? null : false;
    const previousSnapshot = saved;
    const deadline = performance.now() + (reading ? 160 : 240);
    const owned = [],
      keys = new Map();
    busy = false;
    function check() {
      if (signal?.aborted) throw Error("AX cancelled");
      busy ||= performance.now() >= deadline;
      if (performance.now() >= deadline) throw Error("AX late");
    }
    function own(ref) {
      if (!ref) throw Error("Missing AX result");
      owned.push(ref);
      return ref;
    }
    function key(name) {
      if (!keys.has(name)) keys.set(name, own(makeString(null, name, utf8)));
      return keys.get(name);
    }
    function copy(fn, el, ...args) {
      check();
      const out = [null];
      const code = fn(el, ...args, out);
      busy ||= code === cannotComplete;
      if (code) {
        // Unsupported attributes and absent values are normal. A stale
        // element or failed call could hide another match for the name.
        if (named && code !== -25205 && code !== -25212)
          throw Error("Incomplete AX search");
        return null;
      }
      return own(out[0]);
    }
    function read(el, ...names) {
      const id = names.join();
      if (!keys.has(id))
        keys.set(id, own(makeArray(null, names.map(key), names.length, null)));
      const values = copy(multiple, el, keys.get(id), 0);
      if (
        !values ||
        type(values) !== arrayType ||
        count(values) !== names.length
      )
        return [];
      return names.map((_, i) => at(values, i));
    }

    try {
      check();
      if (!trusted()) return fail;
      const desktop = own(system());
      // macOS can't name Google Chrome or an app made with Electron, such as Slack
      // or VS Code, and at first not Safari. The app in front answers for itself.
      function keyboardApp() {
        if (!(front > 0))
          return copy(attribute, desktop, key("AXFocusedApplication"));
        check();
        const out = [null];
        const code = attribute(desktop, key("AXFocusedApplication"), out);
        return own(code ? application(front) : out[0]);
      }
      // Never ask the system-wide element what is at a point. If one of our own
      // windows is there, even for a moment, it calls AppKit on this worker.
      // With a screen reader, or another app that reads Opensky's windows, that
      // ends Opensky. An app only answers for itself, so the caller checks what
      // is on top.
      function focus() {
        // The user is in a different app. Resolve the visible window at the
        // chosen point without raising it or sending a mouse event.
        let app, background;
        if (anchor) {
          if (!(above > 0) || above === process.pid) return null;
          app = own(application(above));
          if (timeout(app, 0.04)) return null;
          const point = copy(hit, app, anchor.x, anchor.y);
          if (!point || timeout(point, 0.04)) return null;
          background = copy(attribute, point, key("AXWindow")) || point;
        } else app = keyboardApp();
        const owner = pid(app);
        // Setting a timeout on the system-wide object changes the entire
        // process. Limit individual application/element calls instead.
        if (owner <= 0 || owner === process.pid || timeout(app, 0.04))
          return null;
        const [frontmost, hidden, focused] = read(
          app,
          "AXFrontmost",
          "AXHidden",
          "AXFocusedWindow",
        );
        const win = background || focused;
        if (
          flag(frontmost) !== !anchor ||
          flag(hidden) !== false ||
          pid(win) !== owner ||
          timeout(win, 0.04)
        )
          return null;
        const [role, minimized, pos, size] = read(
          win,
          "AXRole",
          "AXMinimized",
          "AXPosition",
          "AXSize",
        );
        const rect = bounds(pos, size);
        // While a window asks something in a sheet, the sheet has the keyboard.
        if (!rect || !windows.has(string(role)) || flag(minimized)) return null;
        return { app, win, owner, rect, sheet: string(role) === "AXSheet" };
      }
      const active = focus();
      if (!active) return fail;
      const { app, win, owner, rect } = active;
      const current = saved && saved.owner === owner && equal(saved.win, win);
      function stillFocused() {
        const latest = focus();
        return (
          latest?.owner === owner &&
          equal(latest.win, win) &&
          Object.keys(rect).every((key) => rect[key] === latest.rect[key])
        );
      }
      if (asking) {
        let el = copy(attribute, app, key("AXFocusedUIElement")),
          box = null;
        // A window or an app that names itself says nothing about the control.
        // Web pages can live in another process of the same app.
        const from = pid(el);
        if (
          from > 0 &&
          from !== process.pid &&
          !equal(el, win) &&
          !equal(el, app)
        ) {
          timeout(el, 0.04);
          box = bounds(...read(el, "AXPosition", "AXSize"));
        }
        if (!box) el = null;
        if (!stillFocused()) return null;
        return {
          window: remember(kept.win, win),
          frame: { ...rect },
          field: box && { id: remember(kept.el, el), ...box },
          ...(active.sheet && { sheet: true }),
        };
      }
      function hitControl(el, x, y) {
        // Some AX providers hit the caption/icon inside a control. Do not
        // follow an interactive child, a different process or an overlay.
        const top = copy(hit, app, x, y);
        if (!top) return false;
        if (equal(el, top)) return true;
        if (pid(top) !== owner || timeout(top, 0.04)) return false;
        const [kind, parent] = read(top, "AXRole", "AXParent");
        return (
          ["AXStaticText", "AXImage"].includes(string(kind)) &&
          pid(parent) === owner &&
          equal(el, parent)
        );
      }

      function inspect(el, enqueue) {
        const processId = pid(el);
        if (processId && processId !== owner) return null;
        if (!processId || timeout(el, 0.04)) {
          if (named) throw Error("Incomplete AX search");
          return null;
        }
        const [kind, sub, hidden, enabled] = read(
          el,
          "AXRole",
          "AXSubrole",
          "AXHidden",
          "AXEnabled",
        );
        const role = string(kind),
          subrole = string(sub);
        if (
          flag(hidden) ||
          flag(enabled) === false ||
          subrole === "AXSecureTextField"
        )
          return null;
        if (containers.has(role)) {
          enqueue?.(el);
          return null;
        }
        if (!roles.has(role) || flag(enabled) !== true) return null;
        // Only request labels on known controls. Never visit a field's children.
        // In a sheet, they name the sheet instead of a window.
        const [parent, top, pos, size, title, description] = read(
          el,
          "AXWindow",
          "AXTopLevelUIElement",
          "AXPosition",
          "AXSize",
          "AXTitle",
          "AXDescription",
        );
        if (![parent, top].some((ref) => pid(ref) === owner && equal(win, ref)))
          return null;
        const box = bounds(pos, size);
        if (!box) return null;
        if (
          box.x < rect.x ||
          box.x + box.width > rect.x + rect.width ||
          box.y < rect.y ||
          box.y + box.height > rect.y + rect.height
        )
          return null;
        const name = cleanName(
          string(title) || string(description) || windowButtons.get(subrole),
        );
        if (!name) return null;
        // Something else of this app can be in front of it.
        if (!hitControl(el, box.x + box.width / 2, box.y + box.height / 2))
          return null;
        const canonical =
          subrole === "AXSwitch"
            ? "switch"
            : subrole === "AXTabButton"
              ? "tab"
              : roles.get(role);
        // AXValue can contain private text. Only ask on these non-editable
        // roles and never copy a string or an indeterminate value.
        let state;
        if (canonical === "menuitem") state = flag(read(el, "AXExpanded")[0]);
        else if (canonical === "tab") {
          const [selected, value] = read(el, "AXSelected", "AXValue");
          state = flag(selected) ?? choice(value);
        } else if (["checkbox", "radio", "switch"].includes(canonical))
          state = choice(read(el, "AXValue")[0]);
        // Some buttons only listen to the mouse. Nobody knows while the app is
        // busy, and then it's asked again before anything is pressed.
        const press = canonical !== "button" || pressable(el);
        if (press == null && !reading) return null;
        return {
          role: canonical,
          name,
          ...box,
          ...(state != null && { state }),
          ...(press === false && { pointer: true }),
        };
      }
      function pressable(el) {
        const list = copy(actions, el);
        if (!list || type(list) !== arrayType) return null;
        for (let i = 0; i < Math.min(64, count(list)); i++)
          if (equal(at(list, i), key("AXPress"))) return true;
        return false;
      }

      if (!reading) {
        if (!current || saved.used || target?.window !== saved.id) return false;
        const item = saved.items.find(({ control }) =>
          same(control, target.control),
        );
        if (!item) return false;
        const { el, control } = item;
        if (press && (control.role !== "button" || control.pointer))
          return false;
        const action = key("AXPress");
        const live = inspect(el);
        if (!stillFocused()) return false;
        // Nothing was pressed, so the caller can look for it again.
        if (
          !live ||
          !same({ id: control.id, ...live }, control) ||
          live.state !== target.control.state ||
          live.pointer !== control.pointer
        )
          return press && "changed";
        check();
        if (!press) return true;
        // Preserve identity across a fresh snapshot, but never replay an
        // activation, including when the application fails to acknowledge it.
        saved.used = true;
        // A Mac button answers after it has shown the press, which takes a tenth
        // of a second, or only once what it opened has closed. Without an answer
        // in time, the app was still asked to press it.
        timeout(el, 0.25);
        const code = perform(el, action);
        return code === cannotComplete ? "sent" : code === 0;
      }

      let truncated = false;
      const queue = [],
        items = [];
      function enqueue(el) {
        const room = 256 - queue.length;
        if (!room && !named) return;
        // Ask for one extra reference to tell a full list from a cut one.
        // Only the first 256 nodes can ever be inspected.
        const list =
          copy(children, el, key("AXVisibleChildren"), 0, room + 1) ||
          copy(children, el, key("AXChildren"), 0, room + 1);
        if (!list || type(list) !== arrayType) return;
        if (count(list) > room) truncated = true;
        for (let i = 0; i < Math.min(room, count(list)); i++)
          queue.push(at(list, i));
      }
      enqueue(win);
      for (const el of queue) {
        if (named && truncated) break;
        if (
          (!named && items.length >= 64) ||
          performance.now() > deadline - 30
        ) {
          truncated = true;
          break;
        }
        const data = inspect(el, enqueue);
        if (!data || items.some((item) => equal(item.el, el))) continue;
        const previous =
          current && saved.items.find((item) => equal(item.el, el));
        items.push({
          el,
          control: { id: previous?.control.id ?? randomUUID(), ...data },
        });
      }
      if (!stillFocused()) return null;
      check();
      const id = current ? saved.id : randomUUID();
      drop();
      saved = { owner, id, win: retain(win), items };
      for (const item of items) retain(item.el);
      return {
        window: id,
        owner,
        frame: { ...rect },
        truncated,
        controls: items.map(({ control }) => ({ ...control })),
      };
    } catch {
      return fail;
    } finally {
      if (reading && saved === previousSnapshot) drop();
      while (owned.length) release(owned.pop());
    }
  }
  // An app that is busy, such as with a page that just loaded, may not answer in
  // time. That says nothing about the control. Nothing was pressed either.
  function ask(target, press) {
    const answer = run(target ?? {}, press, target ?? {});
    const unsure = answer === false || answer === "changed";
    return unsure && busy && !saved?.used ? "late" : answer;
  }
  return {
    snapshot: (options) => run(null, false, options),
    matches: (target) => ask(target, false),
    press: (target) => ask(target, true),
    focus: (options) => run("focus", false, options),
    dispose,
  };
}

module.exports = { createAdapter };
if (process.platform === "darwin") {
  const lib = require("koffi").load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const adapter = createAdapter(lib);
  process.once("exit", adapter.dispose);
  Object.assign(module.exports, adapter);
}
