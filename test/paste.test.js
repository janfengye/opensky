const { test } = require("node:test");
const assert = require("node:assert/strict");
const { paste, MARK } = require("../app/paste");

const raw = (name) => `electron application/osclipboard;format="${name}"`;
class ClipboardItem {
  constructor(data) {
    this.data = data;
    this.types = Object.keys(data);
  }
  async getType(type) {
    const value = this.data[type];
    if (value instanceof Error) throw value;
    if (typeof value === "function") return value();
    return typeof value === "string" ? new Blob([value]) : value;
  }
}
// Like Electron, refuse to write back an item that read() returned.
function place(data) {
  const log = [];
  let items = data ? [new ClipboardItem(data)] : [new ClipboardItem({})];
  return {
    log,
    copy: (next) => (items = [new ClipboardItem(next)]),
    read: async () =>
      items.map((item) =>
        Object.assign(new ClipboardItem(item.data), { old: 1 }),
      ),
    write: async (next) => {
      assert(next.every((item) => !item.old));
      log.push("write");
      items = next;
    },
    clear() {
      log.push("clear");
      items = [new ClipboardItem({})];
    },
    async contents() {
      const entries = items.flatMap((item) =>
        item.types.map(async (type) => [
          type,
          await (await item.getType(type)).text(),
        ]),
      );
      return Object.fromEntries(await Promise.all(entries));
    },
  };
}
const run = (places, send = async () => {}) =>
  paste("سلام", { places, ClipboardItem, send, limit: 50 });

test("paste, then restore every format of both clipboards", async () => {
  const files = {
    "text/plain": "/tmp/a",
    "text/uri-list": "file:///tmp/a",
    [raw("x-special/gnome-copied-files")]: "copy\nfile:///tmp/a",
  };
  const clipboard = place({
    ...files,
    [raw("TARGETS")]: "list",
    [raw("TIMESTAMP")]: "",
  });
  const selection = place({ "text/plain": "selected" });
  let seen;
  await run([clipboard, selection], async () => {
    seen = [await clipboard.contents(), await selection.contents()];
  });
  assert.equal(seen[0]["text/plain"], "سلام");
  assert.equal(seen[1]["text/plain"], "سلام");
  assert.deepEqual(await clipboard.contents(), files);
  assert.deepEqual(await selection.contents(), { "text/plain": "selected" });
});

test("an empty clipboard is empty again afterwards", async () => {
  const clipboard = place();
  await run([clipboard]);
  assert.deepEqual(clipboard.log, ["write", "clear"]);
});

test("a replacement in either selection before Shift+Insert cancels paste", async () => {
  for (const changed of [0, 1]) {
    const places = [
      place({ "text/plain": "left" }),
      place({ "text/plain": "right" }),
    ];
    let sent = false;
    await assert.rejects(
      paste("planned", {
        places,
        ClipboardItem,
        beforeSend: async () =>
          places[changed].copy({ "text/plain": "new copy" }),
        send: () => {
          sent = true;
        },
      }),
      /Clipboard changed/,
    );
    assert.equal(sent, false);
    assert.deepEqual(await places[changed].contents(), {
      "text/plain": "new copy",
    });
    assert.deepEqual(await places[1 - changed].contents(), {
      "text/plain": changed ? "left" : "right",
    });
  }
});

test("Stop during a read, a write or the final check prevents further input", async () => {
  for (const stage of ["read", "write", "check"]) {
    const places = [
      place({ "text/plain": "first" }),
      place({ "text/plain": "second" }),
    ];
    const controller = new AbortController();
    if (stage === "read") {
      const read = places[1].read;
      places[1].read = async () => {
        controller.abort();
        return read();
      };
    }
    if (stage === "write") {
      const write = places[0].write;
      places[0].write = async (items) => {
        await write(items);
        controller.abort();
      };
    }
    let sent = false;
    await assert.rejects(
      paste("planned", {
        places,
        ClipboardItem,
        signal: controller.signal,
        beforeSend: () => controller.abort(),
        send: () => {
          sent = true;
        },
      }),
      { name: "AbortError" },
    );
    assert.equal(sent, false);
    if (stage === "read") assert.deepEqual(places[0].log, []);
    if (stage !== "check") assert.deepEqual(places[1].log, []);
    assert.deepEqual(await places[0].contents(), { "text/plain": "first" });
    assert.deepEqual(await places[1].contents(), { "text/plain": "second" });
  }
});

test("Stop keeps both clipboards reserved until the paste restores them", async () => {
  const originals = [{ "text/plain": "copied" }, { "text/plain": "selected" }];
  const places = originals.map(place);
  const controller = new AbortController();
  const sending = Promise.withResolvers();
  const done = Promise.withResolvers();
  const first = paste("temporary", {
    places,
    ClipboardItem,
    signal: controller.signal,
    send() {
      sending.resolve();
      return done.promise;
    },
  });
  await sending.promise;
  controller.abort();

  // If a second paste gets through, let the first finish while the second
  // still holds the clipboards. Neither would restore the original contents.
  const finish = () => {
    done.resolve();
    return first;
  };
  const error = await run([...places], finish).catch((err) => err);
  await finish();
  for (const [i, clipboard] of places.entries()) {
    assert.deepEqual(await clipboard.contents(), originals[i]);
    assert.deepEqual(clipboard.log, ["write", "write"]);
  }
  assert.match(error.message, /Another action is pending/);
  await run(places);
});

test("write nothing unless every clipboard can be saved", async () => {
  const unreadable = {
    "read fails": Object.assign(place(), {
      read: async () => {
        throw Error("no access");
      },
    }),
    "read hangs": Object.assign(place(), { read: () => new Promise(() => {}) }),
    "a format fails": place({
      "text/plain": "text",
      "image/png": Error("gone"),
    }),
    "a format hangs": place({ "text/plain": () => new Promise(() => {}) }),
    // Electron reports a hung app this way, without an error.
    "every format is empty": place({ "text/plain": "", "text/html": "" }),
    "only bookkeeping is left": place({ [raw("TARGETS")]: "list" }),
  };
  for (const [name, broken] of Object.entries(unreadable)) {
    const healthy = place({ "text/plain": "keep" });
    let sent = false;
    for (const places of [
      [healthy, broken],
      [broken, healthy],
    ])
      await assert.rejects(
        run(places, async () => (sent = true)),
        /nothing was pasted/,
        name,
      );
    assert.deepEqual([...healthy.log, ...broken.log], [], name);
    assert.equal(sent, false, name);
  }
});

test("leave a copy made during the paste alone, even with the same text", async () => {
  for (const newer of ["new copy", "سلام"]) {
    const clipboard = place({ "text/plain": "old" });
    const selection = place({ "text/plain": "selected" });
    await run([clipboard, selection], async () =>
      clipboard.copy({ "text/plain": newer }),
    );
    assert.deepEqual(await clipboard.contents(), { "text/plain": newer });
    assert.deepEqual(clipboard.log, ["write"]);
    assert.deepEqual(await selection.contents(), { "text/plain": "selected" });
  }
  // The same goes for a clipboard that started out empty.
  const empty = place();
  await run([empty], async () => empty.copy({ "text/plain": "new" }));
  assert.deepEqual(empty.log, ["write"]);
});

test("restore after Stop or a takeover, and keep that reason", async () => {
  const clipboard = place({ "text/plain": "old" });
  await assert.rejects(
    run([clipboard], async () => {
      assert(MARK in (await clipboard.contents()));
      throw Error("Cancelled");
    }),
    /Cancelled/,
  );
  assert.deepEqual(await clipboard.contents(), { "text/plain": "old" });
});

test("report a failed ownership check after paste and restore the other selection", async () => {
  const clipboard = place({ "text/plain": "old" });
  const selection = place({ "text/plain": "selected" });
  await assert.rejects(
    run([clipboard, selection], async () => {
      clipboard.read = async () => {
        throw Error("unavailable");
      };
    }),
    /put your clipboard back/,
  );
  assert.deepEqual(clipboard.log, ["write"]);
  assert.deepEqual(await selection.contents(), { "text/plain": "selected" });
});

test("say so if the clipboard can't be put back", async () => {
  const clipboard = place({ "text/plain": "old" });
  const { write } = clipboard;
  clipboard.write = async (items) => {
    if (clipboard.log.length) throw Error("refused");
    return write(items);
  };
  await assert.rejects(run([clipboard]), /put your clipboard back/);
});

test("every clipboard ownership read honors the paste deadline before sending", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const slow of ["read", "getType", "text"]) {
    const clipboard = place({ "text/plain": "original" });
    const read = clipboard.read;
    const reply = (stage, value) => {
      if (slow === stage) now += 100;
      return value;
    };
    await assert.rejects(
      paste("planned", {
        ClipboardItem,
        places: [clipboard],
        limit: 50,
        beforeSend() {
          clipboard.read = async () => {
            clipboard.read = read;
            const [item] = await read();
            const mark = await item.getType(MARK);
            return reply("read", [
              {
                types: [MARK],
                getType: () =>
                  reply("getType", { text: () => reply("text", mark.text()) }),
              },
            ]);
          };
        },
        send: assert.fail,
      }),
      /Clipboard changed/,
      slow,
    );
    assert.deepEqual(await clipboard.contents(), { "text/plain": "original" });
  }
});

test(
  "a stalled paste mark during recovery leaves that clipboard alone",
  { timeout: 3000 },
  async () => {
    const stalled = () => new Promise(() => {});
    for (const stage of ["getType", "text"]) {
      const clipboard = place();
      const selection = place({ "text/plain": "original" });
      await assert.rejects(
        run([clipboard, selection], async () => {
          clipboard.read = async () => [
            {
              types: [MARK],
              getType:
                stage === "getType" ? stalled : async () => ({ text: stalled }),
            },
          ];
        }),
        /put your clipboard back/,
      );
      assert.deepEqual(clipboard.log, ["write"]);
      assert.deepEqual(await selection.contents(), {
        "text/plain": "original",
      });
    }
  },
);

test("a failed asynchronous clipboard clear is reported to the caller", async () => {
  const empty = place();
  empty.clear = async () => {
    throw Error("unavailable");
  };
  await assert.rejects(run([empty]), /put your clipboard back/);
});
