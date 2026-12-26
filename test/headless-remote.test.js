const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  safeToType,
  answersElsewhere,
  showsTerminals,
} = require("../app/headless/remote");
const { createScreen } = require("../app/headless/capture");

// Its links look different on Windows, and only Linux has one.
const windows = process.platform === "win32";

// A pretend /proc. The command line tool is 90, in the shell 80 that the SSH
// server 70 started. Chrome is 50, and a terminal window is 60.
function processes(t, changes = {}) {
  const proc = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-proc-"));
  t.after(() => fs.rmSync(proc, { recursive: true, force: true }));
  const all = {
    50: ["chrome", 1, 50, 0, ["/dev/null", "socket:[1]"]],
    60: ["xfce (my) terminal", 1, 60, 0, ["/dev/null", "/dev/ptmx"]],
    61: ["st", 1, 61, 0, ["/dev/pts/ptmx"]],
    62: ["code", 1, 62, 0, []],
    63: ["xterm", 1, 63, 0, null],
    70: ["sshd-session", 1, 70, 0, []],
    80: ["bash", 70, 80, 34816, []],
    90: ["node", 80, 80, 34816, []],
    ...changes,
  };
  for (const [pid, value] of Object.entries(all)) {
    if (!value) continue;
    const [name, parent, session, terminal, files] = value;
    const dir = path.join(proc, pid);
    fs.mkdirSync(dir);
    fs.writeFileSync(
      path.join(dir, "stat"),
      `${pid} (${name}) S ${parent} ${pid} ${session} ${terminal} 0 0\n`,
    );
    // Without permission to look, there is no folder to read.
    if (!files) continue;
    fs.mkdirSync(path.join(dir, "fd"));
    files.forEach((file, i) =>
      fs.symlinkSync(file, path.join(dir, "fd", String(i))),
    );
  }
  return {
    proc,
    pid: 90,
    platform: "linux",
    env: { DISPLAY: ":0", SSH_CONNECTION: "192.0.2.9 50022 192.0.2.4 22" },
    interfaces: () => ({
      lo: [{ address: "127.0.0.1" }, { address: "::1" }],
      eth0: [{ address: "192.0.2.4" }, { address: "2001:db8::4" }],
    }),
  };
}

test(
  "somebody who answers over SSH isn’t at a terminal on this desktop",
  { skip: windows },
  (t) => {
    const session = processes(t);
    assert.equal(answersElsewhere(session), true);
    for (const env of [
      { ...session.env, DISPLAY: "unix:0.0" },
      { ...session.env, SSH_CONNECTION: "2001:db8::9 50022 2001:db8::4 22" },
      {
        ...session.env,
        SSH_CONNECTION: "::ffff:192.0.2.9 1 ::ffff:192.0.2.4 2",
      },
      { ...session.env, DISPLAY: "", HYPRLAND_INSTANCE_SIGNATURE: "x" },
    ])
      assert.equal(answersElsewhere({ ...session, env }), true);
    const older = processes(t, { 70: ["sshd", 1, 70, 0, []] });
    assert.equal(answersElsewhere(older), true);
  },
);

test(
  "anything unclear counts as a terminal on this desktop",
  { skip: windows },
  (t) => {
    const session = processes(t);
    for (const env of [
      {},
      // Not over SSH at all.
      { DISPLAY: ":0" },
      { DISPLAY: ":0", SSH_CONNECTION: "" },
      { DISPLAY: ":0", SSH_CONNECTION: "somewhere 1 192.0.2.4 22" },
      // With X11 forwarding, the desktop is on the other computer as well.
      { ...session.env, DISPLAY: "localhost:10.0" },
      { ...session.env, DISPLAY: "192.0.2.9:0" },
      // From this computer to itself.
      { ...session.env, SSH_CONNECTION: "127.0.0.1 1 127.0.0.1 22" },
      { ...session.env, SSH_CONNECTION: "::1 1 ::1 22" },
      { ...session.env, SSH_CONNECTION: "2001:db8::4 1 192.0.2.4 22" },
      { ...session.env, SSH_CONNECTION: "192.0.2.7 1 192.0.2.7 22" },
    ])
      assert.equal(answersElsewhere({ ...session, env }), false);
    assert.equal(answersElsewhere({ ...session, platform: "darwin" }), false);
    assert.equal(answersElsewhere({ ...session, proc: "/nowhere" }), false);
    for (const changes of [
      // A terminal window or tmux that was started over SSH.
      { 80: ["bash", 60, 80, 34816, []] },
      { 80: ["bash", 71, 80, 34816, []], 71: ["tmux: server", 1, 71, 0, []] },
      // No terminal, or another one than the shell has.
      { 90: ["node", 80, 80, 0, []], 80: ["bash", 70, 80, 0, []] },
      { 90: ["node", 80, 80, 34817, []] },
      { 70: null },
    ])
      assert.equal(answersElsewhere(processes(t, changes)), false);
  },
);

test(
  "a window that can show a terminal never gets typing over SSH",
  { skip: windows },
  async (t) => {
    const session = processes(t);
    const { proc } = session;
    assert.equal(showsTerminals(50, proc), false);
    for (const pid of [60, 61, 62, 63, 404])
      assert.equal(showsTerminals(pid, proc), true, String(pid));

    const owner = (pid) => ({ owner: async () => pid });
    assert.equal(await safeToType("7", owner(50), session), true);
    assert.equal(await safeToType("7", owner(60), session), false);
    assert.equal(await safeToType("7", owner(null), session), false);
    assert.equal(await safeToType("7", {}, session), false);
    const failing = { owner: () => Promise.reject(Error("No such window")) };
    assert.equal(await safeToType("7", failing, session), false);
    const here = { ...session, env: { DISPLAY: ":0" } };
    assert.equal(await safeToType("7", owner(50), here), false);
  },
);

test("X11 and Hyprland say which process a window belongs to", async () => {
  const calls = [];
  const x11 = createScreen({
    platform: "linux",
    env: { DISPLAY: ":0" },
    exec: async (file, args) => {
      calls.push([file, ...args]);
      return args[0] === "getwindowpid" ? "50\n" : "";
    },
  });
  assert.equal(await x11.owner("7"), 50);
  assert.deepEqual(calls, [["xdotool", "getwindowpid", "7"]]);
  const hyprland = createScreen({
    platform: "linux",
    env: { WAYLAND_DISPLAY: "wayland-1", HYPRLAND_INSTANCE_SIGNATURE: "x" },
    exec: async () => JSON.stringify({ address: "0xa1", pid: 50 }),
  });
  assert.equal(await hyprland.owner("0xa1"), 50);
  assert.equal(await hyprland.owner("0xb2"), null);
});
