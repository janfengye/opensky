// An input method such as Pinyin gets the letters from xdotool and wtype too and
// turns them into something else: "hello world" became 合理咯我人类的. Switch it
// off for a text, and return how to switch it on again.
const layout = "xkb:us::eng";

async function plainKeys(exec) {
  // One that's missing, closed or stuck changes nothing. Stop never interrupts
  // these, so an input method can't stay off without anybody knowing.
  const ask = (file, ...args) =>
    exec(file, args, undefined, AbortSignal.timeout(1000)).then(
      (out) => out.toString().trim(),
      () => "",
    );
  // The second name is an older Fcitx. 2 means on, 1 off and 0 closed.
  for (const fcitx of ["fcitx5-remote", "fcitx-remote"])
    if ((await ask(fcitx)) === "2") {
      await ask(fcitx, "-c");
      return () => ask(fcitx, "-o");
    }
  // IBus calls everything an engine, also an ordinary keyboard.
  const engine = await ask("ibus", "engine");
  if (!/^[\w.:+-]{1,200}$/.test(engine) || engine.startsWith("xkb:")) return;
  const address = await ask("ibus", "address");
  if (!address.startsWith("unix:")) return;
  // `ibus engine <name>` would change the keyboard layout as well.
  const use = (name) =>
    ask(
      "gdbus",
      ...["call", "--address", address],
      ...["--dest", "org.freedesktop.IBus"],
      ...["--object-path", "/org/freedesktop/IBus"],
      ...["--method", "org.freedesktop.IBus.SetGlobalEngine", name],
    );
  await use(layout);
  return () => use(engine);
}

// Stop can let a new request start before the old one has restored the
// input method. Don't let that restoration change how new text is typed.
const typing = new WeakSet();
async function typeLiterally(driver, delay, type) {
  if (!driver.literal) return type();
  if (typing.has(driver)) throw Error("Paused · Another action is pending.");
  typing.add(driver);
  try {
    const restore = await driver.literal();
    try {
      await type();
      // The app can still be busy with the last characters.
      if (restore) await delay(100);
    } finally {
      await restore?.();
    }
  } finally {
    typing.delete(driver);
  }
}
module.exports = { plainKeys, typeLiterally };
