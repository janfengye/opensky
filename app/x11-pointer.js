const { x11 } = require("./x11");

// Whether the mouse is on the desktop, a panel or no window at all. It asks what
// kind of window is there, never what's in it.
const kind = "_NET_WM_WINDOW_TYPE";
async function atom({ answer }, name) {
  const request = Buffer.alloc(8 + Math.ceil(name.length / 4) * 4);
  request[0] = 16;
  request[1] = 1; // Only if some program uses it already.
  request.writeUInt16LE(request.length / 4, 2);
  request.writeUInt16LE(name.length, 4);
  request.write(name, 8);
  return (await answer(request)).readUInt32LE(8);
}
async function kindOf({ answer }, window, property) {
  const request = Buffer.alloc(24);
  request[0] = 20;
  request.writeUInt16LE(6, 2);
  request.writeUInt32LE(window, 4);
  request.writeUInt32LE(property, 8);
  request.writeUInt32LE(4, 12); // Atoms
  request.writeUInt32LE(8, 20);
  const reply = await answer(request);
  const count = reply[1] === 32 ? reply.readUInt32LE(16) : 0;
  return Array.from({ length: count }, (_, i) =>
    reply.readUInt32LE(32 + i * 4),
  );
}
async function inside({ answer }, window) {
  const request = Buffer.alloc(8);
  request[0] = 38;
  request.writeUInt16LE(2, 2);
  request.writeUInt32LE(window, 4);
  return (await answer(request)).readUInt32LE(12);
}
function x11Bare(options) {
  const ask = x11(options);
  return () =>
    ask(async (server) => {
      const property = (server.kind ??= await atom(server, kind));
      const desktop = (server.desktop ??= await atom(
        server,
        kind + "_DESKTOP",
      ));
      const panel = (server.panel ??= await atom(server, kind + "_DOCK"));
      let window = await inside(server, server.root);
      if (!window) return true;
      // A window manager can put a frame around the window that says what it is.
      for (let depth = 0; window && property && depth < 3; depth++) {
        const kinds = await kindOf(server, window, property);
        if (kinds.length)
          return kinds.some((each) => each === desktop || each === panel);
        window = await inside(server, window);
      }
      return false;
    });
}
module.exports = { x11Bare };
