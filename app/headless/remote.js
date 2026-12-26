// Answering a question moves the focus to the terminal, if it's on the desktop
// that Opensky controls. Somebody who is signed in over SSH answers on another
// computer, so the window in front stays the same. That's only true if all of
// this fits. Anything unclear counts as a terminal on this desktop.
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const { terminals } = require("../controls/cost");

const servers = /^(?:sshd|sshd-session|dropbear)$/;
const plain = (address) =>
  String(address ?? "")
    .replace(/^::ffff:(?=\d+\.)/i, "")
    .replace(/%.*$/, "");

// Linux: name, parent, session and terminal of a process. The name can contain
// spaces and parentheses.
function processInfo(proc, pid) {
  const text = fs.readFileSync(`${proc}/${pid}/stat`, "latin1");
  const end = text.lastIndexOf(")");
  const [, parent, , session, terminal] = text
    .slice(end + 2)
    .split(" ")
    .map(Number);
  return {
    name: text.slice(text.indexOf("(") + 1, end),
    parent,
    session,
    terminal,
  };
}

// Is the terminal that asks on another computer?
function answersElsewhere({
  env = process.env,
  platform = process.platform,
  proc = "/proc",
  pid = process.pid,
  interfaces = os.networkInterfaces,
} = {}) {
  if (platform !== "linux") return false;
  // With X11 forwarding, Opensky controls the desktop that shows the terminal.
  if (
    !env.HYPRLAND_INSTANCE_SIGNATURE &&
    !/^(?:unix)?:\d/.test(env.DISPLAY ?? "")
  )
    return false;
  // SSH from this computer to itself.
  const [client, , server] = (env.SSH_CONNECTION ?? "").split(" ").map(plain);
  const own = Object.values(interfaces()).flat();
  if (
    !net.isIP(client) ||
    client === server ||
    /^(?:127\.|::1$)/.test(client) ||
    own.some(({ address }) => plain(address) === client)
  )
    return false;
  try {
    // The SSH server itself must have opened the terminal. With tmux, sudo or
    // a terminal window in between, it can be shown anywhere.
    const { session, terminal } = processInfo(proc, pid);
    const leader = processInfo(proc, session);
    return (
      terminal !== 0 &&
      leader.terminal === terminal &&
      servers.test(processInfo(proc, leader.parent).name)
    );
  } catch {
    return false;
  }
}

// A terminal window can show this very session too, for example through another
// SSH connection back to this computer. True if that can't be ruled out.
function showsTerminals(pid, proc = "/proc") {
  try {
    if (terminals.test(processInfo(proc, pid).name)) return true;
    const folder = `${proc}/${pid}/fd`;
    return fs.readdirSync(folder).some((fd) => {
      try {
        return /^\/dev\/(?:pts\/)?ptmx$/.test(
          fs.readlinkSync(`${folder}/${fd}`),
        );
      } catch (error) {
        // It was closed in the meantime.
        if (error.code === "ENOENT") return false;
        throw error;
      }
    });
  } catch {
    return true;
  }
}

// `window` had the focus before and after the answer. Can Opensky type into it?
async function safeToType(window, screen, options) {
  if (!answersElsewhere(options)) return false;
  const pid = await screen.owner?.(window).catch(() => null);
  return !!pid && !showsTerminals(pid, options?.proc);
}

module.exports = { safeToType, answersElsewhere, showsTerminals };
