const { x11 } = require("./x11");

// Asks the X server how many milliseconds ago anyone last used the mouse or
// keyboard. Electron only tells whole seconds. The server says nothing about
// which key or where, and Opensky asks for nothing else on this connection.
async function saver(server) {
  const extension = Buffer.from("MIT-SCREEN-SAVER"),
    find = Buffer.alloc(8);
  find[0] = 98;
  find.writeUInt16LE(2 + extension.length / 4, 2);
  find.writeUInt16LE(extension.length, 4);
  const known = await server.answer(Buffer.concat([find, extension]));
  if (!known[8]) throw Error("The X server can't tell.");
  const query = Buffer.from([known[9], 1, 2, 0, 0, 0, 0, 0]);
  query.writeUInt32LE(server.root, 4);
  return query;
}
function x11Idle(options) {
  const ask = x11(options);
  return () =>
    ask(async (server) => {
      server.saver ??= await saver(server);
      return (await server.answer(server.saver)).readUInt32LE(16);
    });
}
module.exports = { x11Idle };
