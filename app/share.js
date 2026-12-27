// Without a choice, Opensky works on the screen with the window in use. A choice
// lasts until quit. Keep it separate from saved preferences: the same display ID
// on another day can mean a different screen.
const missing = "Choose a screen in Settings → More.";
class WorkScreen {
  constructor(screen, { x11 = false } = {}) {
    this.screen = screen;
    this.x11 = x11;
  }
  get automatic() {
    return this.id == null;
  }
  all() {
    return this.screen.getAllDisplays?.() ?? [];
  }
  options() {
    const displays = this.all();
    if (displays.length < 2 && this.automatic) return [];
    const main = this.screen.getPrimaryDisplay().id;
    return [
      { id: "auto", selected: this.automatic },
      ...displays
        .filter((d) => this.unique(d.id, displays))
        .map(({ id, label, bounds }) => ({
          id,
          main: id === main,
          label,
          width: bounds.width,
          height: bounds.height,
          selected: !this.disconnected && id === this.id,
        }))
        .sort((a, b) => Number(b.main) - Number(a.main)),
    ];
  }
  // X11 builds an ID from the display's maker and model. It can be too long for
  // JavaScript to hold exactly, but it's still the same number each time.
  unique(id, displays = this.all()) {
    if (
      !(this.x11 ? Number.isInteger(id) : Number.isSafeInteger(id)) ||
      id === -1 ||
      id === -10
    )
      return;
    const matches = displays.filter((d) => d.id === id);
    if (matches.length === 1) return matches[0];
  }
  choose(id) {
    if (!this.options().some((d) => d.id === id)) throw Error(missing);
    this.id = id === "auto" ? undefined : id;
    this.followed = undefined;
    this.disconnected = false;
  }
  // Work on this display from now on, unless the person chose one. Returns
  // whether that's another screen than before.
  follow(id) {
    if (!this.automatic || !this.unique(id) || id === this.display().id)
      return false;
    this.followed = id;
    return true;
  }
  removed(id) {
    // Even if the OS reuses the ID, don't share a replacement unasked.
    if (this.id === id) this.disconnected = true;
    if (this.followed === id) this.followed = undefined;
  }
  display() {
    if (this.automatic)
      return this.unique(this.followed) ?? this.screen.getPrimaryDisplay();
    const found = this.unique(this.id);
    if (!found || this.disconnected) throw Error(missing);
    return found;
  }
  // `number` asks Windows for the number of a display.
  source(sources, number) {
    const display = this.display();
    const { id } = display;
    const displays = this.all();
    if (
      sources.length === 1 &&
      !sources[0].display_id &&
      (displays.length > 1 || id !== this.screen.getPrimaryDisplay().id)
    )
      return null;
    if (this.x11) {
      // Several different displays can have the same low 32 bits. Require
      // a unique match in both directions, including exact IDs.
      const matches = (source, display) =>
        source.display_id === String(display.id) ||
        x11Source(source, display.id);
      const found = sources.filter((s) => matches(s, display));
      if (found.length) {
        if (sources.length !== displays.length) return null;
        const owners = displays.filter((d) => matches(found[0], d));
        if (found.length === 1 && owners.length === 1)
          return owners[0].id === id ? found[0] : null;
        return pairX11(displays, sources, id);
      }
    }
    if (number && unlisted(sources, displays, id))
      return numbered(sources, number(display));
    return primarySource(sources, id, () =>
      number && sources.length === displays.length ? number(display) : null,
    );
  }
}

// On Windows, DirectX only lists the screens it can read. In a laptop with two
// graphics cards, those of one card can be missing. Chromium reads such a screen
// without DirectX if it's asked for by the number that Windows gives it.
function unlisted(sources, displays, id) {
  const names = new Set(sources.map((s) => s.display_id));
  return (
    sources.length > 0 &&
    names.size === sources.length &&
    !names.has(String(id)) &&
    [...names].every((name) => displays.some((d) => String(d.id) === name))
  );
}
function numbered(sources, number) {
  const id = `screen:${number}:0`;
  if (!Number.isSafeInteger(number)) return null;
  const others = sources.every((s) => /^screen:\d+:0$/.test(s.id));
  return others && sources.every((s) => s.id !== id) ? { id, name: id } : null;
}

// Electron 45's X11 desktop capturer stores the EDID display ID in a
// uint32_t map. The screen API returns the full 56-bit ID as a Number.
// Rebuild it from the source's low bits so both round the same way.
function x11Source(source, id) {
  if (
    !Number.isInteger(id) ||
    id < 2 ** 40 ||
    id > 2 ** 56 ||
    typeof source.display_id !== "string" ||
    !/^screen:\d+:0$/.test(source.id) ||
    !/^[1-9]\d{0,9}$/.test(source.display_id)
  )
    return false;
  const low = Number(source.display_id);
  // A 56-bit ID can round up into the next group of 2^32. Subtract the
  // unrounded low part first to recover the original high bits.
  const high = Math.round((id - low) / 2 ** 32);
  return low <= 0xffffffff && high * 2 ** 32 + low === id;
}

// A rounded ID can fit the source of another display too. That's still clear if
// there's just one way to give every display a source of its own, so keep taking
// a display that a single source is left for. If there is none, several ways
// would do, and nobody can tell which one is right.
function pairX11(displays, sources, id) {
  const fits = (source, display) =>
    (display.id <= 0xffffffff && source.display_id === String(display.id)) ||
    x11Source(source, display.id);
  let found = null;
  while (displays.length) {
    const sure = displays.find(
      (d) => sources.filter((s) => fits(s, d)).length === 1,
    );
    if (!sure) return null;
    const source = sources.find((s) => fits(s, sure));
    if (sure.id === id) found = source;
    displays = displays.filter((d) => d !== sure);
    sources = sources.filter((s) => s !== source);
  }
  return found;
}

// Electron names the display of each screen, except on Windows when it
// captures without DirectX. There `screen:<number>:0` carries the number
// Windows gives the display, and `number()` asks Windows for the selected one.
function primarySource(sources, id, number) {
  const only = (list) => (list.length === 1 ? list[0] : null);
  const named = sources.filter((s) => s.display_id === String(id));
  if (named.length) return only(named);
  if (sources.length <= 1) return sources[0]?.display_id ? null : only(sources);
  if (!number || sources.some((s) => s.display_id)) return null;
  // Check the whole enumeration before selecting one. Filtering for an
  // exact ID first could hide a second claim such as screen:0:1.
  const screens = new Map();
  for (const source of sources) {
    const match = /^screen:(0|[1-9]\d*):0$/.exec(source.id);
    if (!match) return null;
    const index = Number(match[1]);
    if (!Number.isSafeInteger(index) || screens.has(index)) return null;
    screens.set(index, source);
  }
  return screens.get(number()) ?? null;
}

// Finding the screens can take a second. Speaking or asking for something else
// in that time must not withdraw the share. Stop and display changes do.
function createShare(find) {
  let session = 0;
  return {
    end: () => session++,
    async answer(callback) {
      const mine = session;
      let video = null;
      try {
        const found = await find();
        if (mine === session) video = found;
      } catch {}
      // Electron accepts one answer and throws if the window is gone.
      try {
        callback(video ? { video } : null);
      } catch {}
    },
  };
}

module.exports = { createShare, primarySource, WorkScreen };
