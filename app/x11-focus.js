const { setTimeout: wait } = require("node:timers/promises");
const { x11 } = require("./x11");

// Hyprland remembers the X11 window that had the keyboard last, even after it
// hid. If nothing had the keyboard since, as on an empty workspace, Hyprland
// brings that window back without giving it the keys, and typed letters go
// nowhere. The window has to take them itself.
const query = (code, window) => {
  const request = Buffer.alloc(window === undefined ? 4 : 8);
  request[0] = code;
  request.writeUInt16LE(request.length / 4, 2);
  if (window !== undefined) request.writeUInt32LE(window, 4);
  return request;
};
const holder = async ({ answer }) => (await answer(query(43))).readUInt32LE(8);
const viewable = async ({ answer }, window) =>
  (await answer(query(3, window)))[26] === 2;
function take({ send }, window) {
  const request = Buffer.alloc(12);
  request[0] = 42;
  // If the window goes away, the keys follow the pointer, as before.
  request[1] = 1;
  request.writeUInt16LE(3, 2);
  request.writeUInt32LE(window, 4);
  send(request);
}
// Only call it with a window that Hyprland says has the keyboard. It never takes
// the keys from another window.
function keyTaker(options, { ask = x11(options), delay = wait } = {}) {
  return async (win) => {
    for (let i = 0; i < 12; i++) {
      const settled = await ask(async (server) => {
        // 0 is nobody, and 1 is whatever the pointer is on.
        const free = (await holder(server)) < 2;
        if (!free || win.isDestroyed() || !win.isFocused()) return true;
        const window = win.getNativeWindowHandle().readUInt32LE();
        if (await viewable(server, window)) take(server, window);
        return false;
      });
      if (settled !== false) return;
      await delay(25);
    }
  };
}
module.exports = { keyTaker };
