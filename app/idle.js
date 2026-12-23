// X11 doesn't count clicks or keys. It only says how long ago anyone used the
// mouse or keyboard, and Opensky's own input counts too. `exact` asks the X
// server for milliseconds. If that fails, Electron tells whole seconds, rounded
// down. Then it can take up to a second after a click to be sure.
function idleSince({
  exact = async () => null,
  seconds,
  delay,
  now = () => performance.now(),
}) {
  // As of `at`, the last use was no later than `by`.
  let by = Infinity,
    at = -Infinity;
  return async (since, signal, { patient = true } = {}) => {
    const ago = await exact();
    signal.throwIfAborted();
    if (ago != null) return now() - ago <= since;
    // Null means that it would take a while to find out.
    if (!patient) return null;
    for (let i = 0; i < 110; i++) {
      if (i) await delay(10);
      signal.throwIfAborted();
      const from = now(),
        idle = seconds() * 1000;
      const latest = now() - idle;
      // Without any use since the last answer, that one still holds.
      by = latest <= at ? Math.min(by, latest) : latest;
      at = from;
      if (by <= since) return true;
      // Rounded down, so it was less than a second more. Somebody did something.
      if (from - idle - 1000 >= since) return false;
    }
    return false;
  };
}
module.exports = { idleSince };
