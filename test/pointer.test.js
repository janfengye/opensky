const test = require("node:test");
const assert = require("node:assert/strict");
const { Pointer, Unseen } = require("../app/pointer");

// One real pointer, moved by Opensky and by a hand. No desktop.
function desk({ hand = () => {}, pressing = () => false } = {}) {
  const state = { at: { x: 10, y: 20 }, log: [], waits: 0 };
  const driver = {
    move(p) {
      state.at = { ...p };
      state.log.push(["move", p.x, p.y]);
    },
    pressing: () => pressing(state),
  };
  const pointer = new Pointer({
    driver,
    cursor: () => ({ ...state.at }),
    delay: async () => hand(state, ++state.waits),
  });
  return Object.assign(state, { pointer });
}
const target = { x: 500, y: 300 };
const fine = async () => {};

test("a click borrows the mouse and puts it back", async () => {
  const d = desk();
  await d.pointer.borrow(target, fine, (p) => d.log.push(["click", p.x, p.y]));
  assert.deepEqual(d.log, [
    ["move", 500, 300],
    ["click", 500, 300],
    ["move", 10, 20],
  ]);
});

test("a borrowed mouse can rest on the target for longer before the input", async () => {
  const d = desk();
  d.pointer.delay = async (ms) => d.log.push(["wait", ms]);
  const act = () => d.log.push(["input"]);
  await d.pointer.borrow(target, fine, act);
  await d.pointer.borrow(target, fine, act, 100);
  assert.deepEqual(
    d.log.filter(([kind]) => kind !== "move"),
    [["wait", 15], ["input"], ["wait", 30]].concat([
      ["wait", 100],
      ["input"],
      ["wait", 30],
    ]),
  );
});

test("a moving hand doesn't stop the click, and keeps its movement", async () => {
  const d = desk({
    hand: (state) => (state.at = { x: state.at.x + 40, y: state.at.y - 5 }),
  });
  const clicks = [];
  await d.pointer.borrow(target, fine, (p) => clicks.push([p.x, p.y, d.at.x]));
  // It went back on target first, and the click happened once.
  assert.deepEqual(clicks, [[500, 300, 500]]);
  assert.deepEqual(d.at, { x: 50, y: 15 });
});

test("Stop while the mouse is borrowed sends no click and gives it back", async () => {
  const d = desk();
  let checks = 0;
  const check = async () => {
    if (++checks === 2) throw Error("Cancelled");
  };
  await assert.rejects(
    d.pointer.borrow(target, check, () => assert.fail("clicked")),
    /Cancelled/,
  );
  assert.deepEqual(d.at, { x: 10, y: 20 });
});

test("Stop or a changed target during a corrective move prevents input", async () => {
  for (const reason of ["Cancelled", "target changed"]) {
    const d = desk({ hand: (state) => state.at.x++ });
    const { driver } = d.pointer;
    const move = driver.move;
    let stopped = false;
    driver.move = async (p) => {
      move(p);
      if (d.log.length === 2) {
        await Promise.resolve();
        stopped = true;
      }
    };
    const check = async () => {
      if (stopped) throw Error(reason);
    };
    await assert.rejects(
      d.pointer.borrow(target, check, () => assert.fail("sent input")),
      { message: reason },
    );
    assert.deepEqual(d.at, { x: 10, y: 20 });
  }
});

test("a drag starting while the pointer is borrowed releases it without clicking", async () => {
  const d = desk({ pressing: (state) => state.waits > 0 });
  const { driver } = d.pointer;
  driver.pin = () => d.log.push(["pin"]);
  driver.unpin = () => d.log.push(["unpin"]);
  await assert.rejects(
    d.pointer.borrow(target, fine, () => assert.fail("clicked")),
    /You took control/,
  );
  assert.equal(d.waits, 1);
  assert.deepEqual(d.log, [
    ["move", 500, 300],
    ["pin"],
    ["unpin"],
    ["move", 10, 20],
  ]);
});

test("a failed click isn't repeated, and the mouse still goes back", async () => {
  const d = desk();
  let clicks = 0;
  await assert.rejects(
    d.pointer.borrow(target, fine, () => {
      clicks++;
      throw Error("blocked");
    }),
    /blocked/,
  );
  assert.equal(clicks, 1);
  assert.deepEqual(d.at, { x: 10, y: 20 });
});

test("a click that opened something still counts if the mouse can't go back", async () => {
  const d = desk();
  const { driver } = d.pointer;
  const { move } = driver;
  let clicks = 0;
  driver.move = (p) => {
    // An app that runs as administrator came to the front.
    if (clicks) throw Error("Windows blocked input to this window.");
    move(p);
  };
  await d.pointer.borrow(target, fine, () => clicks++);
  assert.equal(clicks, 1);
  // Without a click, it still says why.
  await assert.rejects(
    d.pointer.borrow(target, fine, () => {}),
    /blocked input/,
  );
});

test("losing the pointer after a click preserves the result of the click", async () => {
  for (const blocked of [false, true]) {
    const d = desk();
    d.pointer.driver.unpin = () => {
      d.log.push(["unpin"]);
      d.pointer.cursor = () => {
        throw Error("The target changed");
      };
    };
    const result = d.pointer.borrow(target, fine, () => {
      d.log.push(["click"]);
      if (blocked) throw Error("Windows blocked input");
    });
    if (blocked) await assert.rejects(result, /Windows blocked input/);
    else await result;
    assert.deepEqual(d.log, [["move", 500, 300], ["click"], ["unpin"]]);
  }
});

test("losing the pointer before a click still prevents input", async () => {
  const d = desk();
  d.pointer.driver.pin = () => {
    d.pointer.cursor = () => {
      throw Error("The target changed");
    };
  };
  await assert.rejects(
    d.pointer.borrow(target, fine, () => d.log.push(["click"])),
    /target changed/,
  );
  assert.deepEqual(d.log, [["move", 500, 300]]);
});

test("Windows holds it on the target and always lets go", async () => {
  for (const fails of [false, true]) {
    const d = desk();
    const { driver } = d.pointer;
    driver.pin = (p) => d.log.push(["pin", p.x, p.y]);
    driver.unpin = () => d.log.push(["unpin"]);
    await d.pointer
      .borrow(target, fine, () => {
        d.log.push(["click"]);
        if (fails) throw Error("blocked");
      })
      .catch(() => {});
    assert.deepEqual(
      d.log.map(([name]) => name),
      ["move", "pin", "click", "unpin", "move"],
    );
  }
});

test("a late position never throws the mouse across the screen", async () => {
  const d = desk();
  const moves = [];
  // macOS can report the old position just after a move.
  d.pointer.cursor = () => ({ x: 10, y: 20 });
  d.pointer.driver.move = (p) => moves.push([p.x, p.y]);
  await d.pointer.borrow(target, fine, () => {});
  assert.deepEqual(moves.at(-1), [10, 20]);
});

test("a late position near the target leaves the mouse where it was", async () => {
  const d = desk();
  const moves = [];
  // The target is close, so the distance alone can't show that it's late.
  d.pointer.cursor = () => ({ x: 10, y: 20 });
  d.pointer.driver.move = (p) => moves.push([p.x, p.y]);
  await d.pointer.borrow({ x: 90, y: 60 }, fine, () => {});
  assert.deepEqual(moves.at(-1), [10, 20]);
});

test("it waits for a drag to end, and gives up without touching the mouse", async () => {
  const d = desk({ pressing: (state) => state.waits < 3 });
  await d.pointer.borrow(target, fine, () => d.log.push(["click"]));
  assert.equal(d.waits, 5);
  const stuck = desk({ pressing: () => true });
  await assert.rejects(
    stuck.pointer.borrow(target, fine, () => assert.fail("clicked")),
    /You took control/,
  );
  assert.deepEqual(stuck.log, []);
});

function overlay(extra) {
  const log = [];
  const win = {
    isDestroyed: () => false,
    setOpacity: (value) => log.push(value),
  };
  const delay = async () => log.push("wait");
  const read = async () => (log.push("read"), "picture");
  const unseen = new Unseen({ win, showing: () => true, delay, ...extra });
  return { log, read, unseen };
}

test("it fades its pointer for a picture where Windows can't leave it out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const hidden = overlay({ leftOut: () => false, showing: () => false });
  assert.equal(await hidden.unseen.read(hidden.read), "picture");
  assert.deepEqual(hidden.log, ["read"]);

  const { log, read, unseen } = overlay({ leftOut: () => false });
  assert.equal(await unseen.read(read), "picture");
  assert.deepEqual(log.splice(0), [0, "wait", "read"]);
  // Pictures that follow soon don't blink and wait again.
  t.mock.timers.tick(250);
  await unseen.read(read);
  t.mock.timers.tick(250);
  assert.deepEqual(log.splice(0), ["read"]);
  t.mock.timers.tick(50);
  assert.deepEqual(log.splice(0), [1]);
  // It comes back after a failure, and only after the last of two pictures.
  const failed = unseen.read(() => Promise.reject(Error("no screen")));
  const other = unseen.read(read);
  unseen.show();
  await assert.rejects(failed, /no screen/);
  await other;
  t.mock.timers.tick(300);
  assert.deepEqual(log.splice(0), [0, "wait", "read", 1]);
  // It's back at once when it moves or clicks, and the next picture waits.
  await unseen.read(read);
  unseen.show();
  unseen.show();
  t.mock.timers.tick(300);
  await unseen.read(read);
  assert.deepEqual(log.splice(0), [0, "wait", "read", 1, 0, "wait", "read"]);
});

test("a picture doesn't wait where Windows leaves the pointer out", async () => {
  // Windows refuses for a hidden window. That was the answer Opensky kept, so
  // each picture on Windows 11 took 120 ms longer than it had to.
  let shown = false;
  const { log, read, unseen } = overlay({
    leftOut: () => shown,
    showing: () => shown,
  });
  await unseen.read(read);
  shown = true;
  for (let i = 0; i < 3; i++) await unseen.read(read);
  assert.deepEqual(log.splice(0), ["read", "read", "read", "read"]);
  // Only a label that was up without the pointer has to leave first.
  unseen.leave();
  await unseen.read(read);
  assert.deepEqual(log, ["wait", "read"]);
});
