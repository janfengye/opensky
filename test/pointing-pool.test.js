const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { LabelPool, matchLabel, readWords } = require("../app/pointing");
const { run, getEngine, resetEngine } = require("../app/label-worker");

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class FakeWorker extends EventEmitter {
  constructor() {
    super();
    this.jobs = [];
    this.terminated = false;
    this.refs = 0;
    this.unrefs = 0;
  }
  postMessage(job) {
    this.jobs.push(job);
  }
  ref() {
    this.refs++;
  }
  unref() {
    this.unrefs++;
  }
  terminate() {
    this.terminated = true;
    return Promise.resolve();
  }
}

const decode = () => ({ width: 100, height: 100, data: new Uint8Array(4) });

function poolWith(worker, options = {}) {
  return new LabelPool({
    decode,
    createWorker: () => worker,
    ...options,
  });
}

test("a label needs a complete, unique match with a center on the image", () => {
  const word = (text, left, right, top = 30, bottom = 50) => ({
    text,
    confidence: 0.9,
    flags: 3,
    rect: { left, right, top, bottom },
  });
  const find = (words, name) => matchLabel(words, name, 100, 200);
  const ok = word("OK", 20, 40);
  assert.deepEqual(find([ok], "the OK button"), { x: 300, y: 200 });
  assert.equal(find([ok, ok], "OK"), null);
  for (const label of ["X", "café", "保存"])
    assert.equal(find([word(label, 20, 40)], label), null);
  for (const outside of [
    word("OK", -30, -10),
    word("OK", 110, 130),
    word("OK", 20, 40, -30, -10),
    word("OK", 20, 40, 210, 230),
  ])
    assert.equal(find([outside], "OK"), null);

  // An empty token should not widen the box. The tall middle word should.
  const line = [
    { ...word("---", 0, 5, 0, 2), flags: 1 },
    { ...word("Save", 10, 20), flags: 1 },
    { ...word("all", 22, 35, 10, 110), flags: 1 },
    word("changes", 37, 50),
  ];
  assert.deepEqual(find(line, "Save all changes"), { x: 300, y: 300 });
});

test("only a low confidence bullet at the start can be dropped from a label", () => {
  const find = (text, confidence) =>
    matchLabel(
      [
        {
          text,
          confidence,
          flags: 1,
          rect: { left: 0, right: 10, top: 30, bottom: 50 },
        },
        {
          text: "Save",
          confidence: 0.9,
          flags: 3,
          rect: { left: 20, right: 40, top: 30, bottom: 50 },
        },
      ],
      "Save",
      100,
      200,
    );
  for (const bullet of ["ii", "ll", "il", "li", "1"])
    assert.deepEqual(find(bullet, 0.4), { x: 300, y: 200 });
  assert.equal(find("ii", 0.65), null);
  assert.equal(find("xx", 0.4), null);
});

test("empty, unreadable and cancelled frames never reach the OCR worker", async (t) => {
  const read = t.mock.method(LabelPool.prototype, "read");
  assert.equal(await readWords(""), null);
  assert.equal(await readWords("frame", AbortSignal.abort()), null);
  assert.equal(read.mock.callCount(), 0);
  const pool = new LabelPool({
    decode(frame) {
      if (frame === "broken") throw Error("Bad image");
      return frame;
    },
    createWorker: assert.fail,
  });
  for (const frame of [
    null,
    "broken",
    { width: 0, height: 1 },
    { width: 1, height: 0 },
  ])
    assert.equal(await pool.read(frame), null);
  assert.equal(pool.worker, null);
});

test("reuses one worker across sequential pointing requests", async () => {
  const worker = new FakeWorker();
  let created = 0;
  const pool = new LabelPool({
    decode,
    createWorker: () => {
      created++;
      return worker;
    },
  });
  const first = pool.read("frame-one");
  const second = pool.read("frame-two");
  assert.equal(created, 1);
  // Only one bitmap is in flight; the rest wait in the pool's queue.
  assert.deepEqual(
    worker.jobs.map((job) => job.id),
    [1],
  );
  worker.emit("message", { id: 1, words: [{ text: "First" }] });
  assert.deepEqual(await first, {
    words: [{ text: "First" }],
    width: 100,
    height: 100,
  });
  assert.deepEqual(
    worker.jobs.map((job) => job.id),
    [1, 2],
  );
  worker.emit("message", { id: 2, words: [{ text: "Second" }] });
  assert.deepEqual(await second, {
    words: [{ text: "Second" }],
    width: 100,
    height: 100,
  });
  assert.equal(created, 1);
  assert(worker.unrefs >= 1);
  assert(worker.refs >= 2);
  pool.close();
});

test("drops a late response after timeout without polluting the next request", async (t) => {
  // Advance the two deadlines independently. A busy event loop can use up
  // the second 20 ms budget before a zero-delay timer gets to run.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const worker = new FakeWorker();
  const pool = poolWith(worker, { timeout: 20, idleMs: 10000 });
  const first = pool.read("frame-one");
  t.mock.timers.tick(19);
  assert.equal(worker.terminated, false);
  t.mock.timers.tick(1);
  assert.equal(await first, null);
  assert.equal(worker.terminated, true);
  assert.equal(worker.jobs.length, 1);
  const second = pool.read("frame-two");
  assert.equal(worker.jobs.length, 2);
  assert.equal(worker.jobs[1].id, 2);
  worker.emit("message", { id: 1, words: [{ text: "Late" }] });
  let settled = false;
  second.then(() => {
    settled = true;
  });
  t.mock.timers.tick(19);
  await Promise.resolve();
  assert.equal(settled, false);
  worker.emit("message", { id: 2, words: [{ text: "Fresh" }] });
  assert.deepEqual(await second, {
    words: [{ text: "Fresh" }],
    width: 100,
    height: 100,
  });
  pool.close();
});

test("AbortSignal cancels a request and ignores its late response", async () => {
  const worker = new FakeWorker();
  const pool = poolWith(worker, { timeout: 1000, idleMs: 10000 });
  const controller = new AbortController();
  const first = pool.read("frame-one", controller.signal);
  assert.equal(worker.jobs.length, 1);
  controller.abort();
  assert.equal(await first, null);
  worker.emit("message", { id: 1, words: [{ text: "Late" }] });
  const second = pool.read("frame-two");
  assert.equal(worker.jobs[1].id, 2);
  worker.emit("message", { id: 2, words: [{ text: "Fresh" }] });
  assert.deepEqual(await second, {
    words: [{ text: "Fresh" }],
    width: 100,
    height: 100,
  });
  assert.equal(await pool.read("frame-three", controller.signal), null);
  assert.equal(worker.jobs.length, 2);
  pool.close();
});

test("clears pending requests and rebuilds the worker after a crash or exit", async () => {
  for (const event of ["error", "exit"]) {
    const workers = [];
    const pool = new LabelPool({
      decode,
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const pending = pool.read("frame-one");
    workers[0].emit(event, new Error("boom"));
    assert.equal(await pending, null);
    const next = pool.read("frame-two");
    assert.equal(workers.length, 2);
    workers[1].emit("message", { id: 2, words: [{ text: "Rebuilt" }] });
    assert.deepEqual(await next, {
      words: [{ text: "Rebuilt" }],
      width: 100,
      height: 100,
    });
    pool.close();
  }
});

test("terminates an idle worker and creates a new one for later work", async () => {
  const workers = [];
  const pool = new LabelPool({
    decode,
    idleMs: 20,
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  const first = pool.read("frame-one");
  workers[0].emit("message", { id: 1, words: [] });
  assert.deepEqual(await first, { words: [], width: 100, height: 100 });
  assert.equal(workers[0].terminated, false);
  await wait(60);
  assert.equal(workers[0].terminated, true);
  const second = pool.read("frame-two");
  assert.equal(workers.length, 2);
  workers[1].emit("message", { id: 2, words: [] });
  assert.deepEqual(await second, { words: [], width: 100, height: 100 });
  pool.close();
});

test("rejects frames larger than 4 megapixels without creating a worker", async () => {
  let created = 0;
  const pool = new LabelPool({
    decode: () => ({ width: 3000, height: 3000, data: new Uint8Array(4) }),
    createWorker: () => {
      created++;
      return new FakeWorker();
    },
  });
  assert.equal(await pool.read("large-frame"), null);
  assert.equal(created, 0);
  pool.close();
});

test("serves the next live read on a new worker after one stalls, without unblocking the old worker", async () => {
  for (const how of ["timeout", "abort"]) {
    const workers = [];
    const pool = new LabelPool({
      decode,
      timeout: 30,
      idleMs: 10000,
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const controller = new AbortController();
    const stalled = pool.read(
      "frame-one",
      how === "abort" ? controller.signal : undefined,
    );
    assert.equal(workers.length, 1);
    assert.deepEqual(
      workers[0].jobs.map((job) => job.id),
      [1],
    );
    if (how === "abort") controller.abort();
    else await wait(60);
    assert.equal(await stalled, null);
    assert.equal(workers[0].terminated, true);
    // The next live read starts a fresh worker; the stalled one is never
    // unblocked and never sees another job.
    const next = pool.read("frame-two");
    assert.equal(workers.length, 2);
    assert.equal(workers[0].jobs.length, 1);
    assert.deepEqual(
      workers[1].jobs.map((job) => job.id),
      [2],
    );
    workers[1].emit("message", { id: 2, words: [{ text: "Fresh" }] });
    assert.deepEqual(await next, {
      words: [{ text: "Fresh" }],
      width: 100,
      height: 100,
    });
    pool.close();
  }
});

test("drops queued requests on abort or timeout without ever posting them", async () => {
  const worker = new FakeWorker();
  const pool = poolWith(worker, { timeout: 50, idleMs: 10000 });
  const controller = new AbortController();
  const active = pool.read("frame-one");
  const aborted = pool.read("frame-two", controller.signal);
  const queued = pool.read("frame-three");
  // Only the first read reaches the worker; the others wait in the queue.
  assert.deepEqual(
    worker.jobs.map((job) => job.id),
    [1],
  );
  controller.abort();
  assert.equal(await aborted, null);
  worker.emit("message", { id: 1, words: [] });
  assert.deepEqual(await active, { words: [], width: 100, height: 100 });
  // The aborted request was dropped from the queue and never posted.
  assert.deepEqual(
    worker.jobs.map((job) => job.id),
    [1, 3],
  );
  // The last request times out while running; the worker is replaced.
  await wait(80);
  assert.equal(await queued, null);
  assert.equal(worker.terminated, true);
  const next = pool.read("frame-four");
  assert.deepEqual(
    worker.jobs.map((job) => job.id),
    [1, 3, 4],
  );
  worker.emit("message", { id: 4, words: [{ text: "Fourth" }] });
  assert.deepEqual(await next, {
    words: [{ text: "Fourth" }],
    width: 100,
    height: 100,
  });
  pool.close();
});

test("terminates a worker whose postMessage throws and leaves no live worker", async () => {
  const workers = [];
  const pool = new LabelPool({
    decode,
    createWorker: () => {
      const worker = new FakeWorker();
      if (!workers.length)
        worker.postMessage = () => {
          throw new Error("postMessage failed");
        };
      workers.push(worker);
      return worker;
    },
  });
  assert.equal(await pool.read("frame-one"), null);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].terminated, true);
  const next = pool.read("frame-two");
  assert.equal(workers.length, 2);
  assert.deepEqual(
    workers[1].jobs.map((job) => job.id),
    [2],
  );
  workers[1].emit("message", { id: 2, words: [{ text: "Second" }] });
  assert.deepEqual(await next, {
    words: [{ text: "Second" }],
    width: 100,
    height: 100,
  });
  pool.close();
});

test("clears each image after a read while one model serves every request", async () => {
  const job = () => ({ id: 1, width: 4, height: 4, data: new Uint8Array(64) });
  const modelLoads = [];
  const engines = [];
  const engineFor = async () => {
    if (engines.length) return engines[0];
    const engine = {
      loadModel(bytes) {
        modelLoads.push(bytes);
      },
      loadImage(image) {
        this.image = image;
      },
      getTextBoxes() {
        return [{ text: "Open" }];
      },
      clearImage() {
        this.image = null;
        this.cleared = (this.cleared ?? 0) + 1;
      },
    };
    // Loading the model is part of building the engine, like createEngine.
    engine.loadModel("eng.traineddata");
    engines.push(engine);
    return engine;
  };
  assert.deepEqual(await run(job(), engineFor), [{ text: "Open" }]);
  assert.equal(modelLoads.length, 1);
  assert.equal(engines[0].cleared, 1);
  assert.equal(engines[0].image, null);
  assert.deepEqual(await run(job(), engineFor), [{ text: "Open" }]);
  // The model stays loaded and the image is released between reads.
  assert.equal(modelLoads.length, 1);
  assert.equal(engines[0].cleared, 2);
  assert.equal(engines[0].image, null);
  // The shared engine itself also loads the model exactly once.
  resetEngine();
  let created = 0;
  const create = async () => {
    created++;
    return {
      loadImage() {},
      getTextBoxes: () => [],
      clearImage() {},
    };
  };
  const shared = () => getEngine(create);
  assert.deepEqual(await run(job(), shared), []);
  assert.deepEqual(await run(job(), shared), []);
  assert.equal(created, 1);
  resetEngine();
  assert.equal(created, 1);
});
