const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { once } = require("node:events");
const {
  systemProxy,
  proxyIn,
  followSystemProxy,
  followProxy,
  proxyVariables,
  ProxiedSocket,
} = require("../app/proxy");

test("reads which way the system sends an address", () => {
  for (const [answer, way] of [
    ["DIRECT", null],
    ["", null],
    [undefined, null],
    ["PROXY 127.0.0.1:7890", "http://127.0.0.1:7890"],
    ["PROXY proxy.example:8080; DIRECT", "http://proxy.example:8080"],
    ["HTTPS proxy.example:8443", "https://proxy.example:8443"],
    ["DIRECT; PROXY proxy.example:8080", null],
    // Node can't use the first kind.
    ["SOCKS5 127.0.0.1:1080; PROXY 127.0.0.1:7890", "http://127.0.0.1:7890"],
    ["SOCKS5 127.0.0.1:1080", null],
    ["PROXY", null],
    ["PROXY [", null],
  ])
    assert.equal(proxyIn(answer), way, answer);
});

test("follows the setting while Opensky runs, and only when it changes", async () => {
  const used = [],
    asked = [];
  let answer = "DIRECT";
  const proxy = systemProxy({
    resolve: async (url) => {
      asked.push(url);
      return answer;
    },
    use: (settings) => {
      used.push(settings.https_proxy);
      return () => used.push("undo");
    },
  });
  const address = "https://models.example/private/file?key=secret";
  await proxy.follow(address);
  assert.deepEqual(used, [], "Without a proxy everything stays as it was");
  answer = "PROXY 127.0.0.1:7890";
  await proxy.follow(address);
  await proxy.follow(address);
  answer = "PROXY 127.0.0.1:7891";
  await proxy.follow(address);
  answer = "DIRECT";
  await proxy.follow(address);
  assert.deepEqual(used, [
    "http://127.0.0.1:7890",
    "undo",
    "http://127.0.0.1:7891",
    "undo",
  ]);
  assert.equal(proxy.current, null);
  // A script that sets the way out learns the server, not the whole address.
  assert.deepEqual([...new Set(asked)], ["https://models.example/"]);
});

test("a server on this computer never goes through a proxy", async () => {
  const proxy = systemProxy({
    resolve: () => assert.fail("asked the system"),
    use: assert.fail,
  });
  for (const address of [
    "http://127.0.0.1:11434/api/tags",
    "http://localhost:8080/",
    "http://[::1]:8080/",
    "https://localhost:8443/",
    // On the same network, without encryption.
    "http://192.168.1.20:1234/v1/models",
    "http://studio.local:1234/v1/models",
    "no address",
    undefined,
  ])
    await proxy.follow(address);
});

test("a system that can't tell in time changes nothing", async () => {
  let resolve = async () => "PROXY 127.0.0.1:7890";
  const proxy = systemProxy({
    resolve: () => resolve(),
    use: () => () => {},
    limit: 20,
  });
  await proxy.follow("https://a.example/");
  for (resolve of [
    () => new Promise(() => {}),
    () => Promise.reject(Error("No answer")),
  ]) {
    await proxy.follow("https://a.example/");
    assert.equal(proxy.current, "http://127.0.0.1:7890");
  }
});

test("two addresses at once each go their own way", async () => {
  let now = "direct";
  const went = {};
  const proxy = systemProxy({
    resolve: async (url) =>
      url.includes("abroad") ? "PROXY far:80" : "DIRECT",
    use: () => {
      now = "proxy";
      return () => (now = "direct");
    },
  });
  const request = proxy.fetch((address) => (went[address] = now));
  const all = ["https://abroad.example/", "https://near.example/"];
  await Promise.all([...all, ...all.toReversed()].map((one) => request(one)));
  assert.deepEqual(went, { [all[0]]: "proxy", [all[1]]: "direct" });
});

test("a program that Opensky starts gets the way out, unless somebody set one", () => {
  const to = "http://127.0.0.1:7890";
  assert.deepEqual(proxyVariables({ PATH: "/bin" }, to), {
    HTTPS_PROXY: to,
    NO_PROXY: "localhost,127.0.0.1,[::1],::1",
  });
  assert.deepEqual(proxyVariables({ PATH: "/bin" }, null), {});
  for (const name of ["https_proxy", "HTTPS_PROXY", "Http_Proxy", "ALL_PROXY"])
    assert.deepEqual(proxyVariables({ [name]: "http://other" }, to), {}, name);
});

// Electron has it, and so does Node.js 24.
const skip = !http.setGlobalProxyFromEnv && "Needs a newer Node.js";
test(
  "downloads, services and live conversations leave through the system's proxy",
  { skip },
  async (t) => {
    const seen = [];
    const server = http.createServer((request, response) => {
      seen.push("readable: " + request.url);
      response.end();
    });
    server.on("connect", (request, socket) => {
      seen.push(request.url);
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const before = globalThis.fetch;
    let answer = "PROXY 127.0.0.1:" + server.address().port;
    followSystemProxy({ resolveProxy: async () => answer });
    t.after(async () => {
      answer = "DIRECT";
      await followProxy("gemini");
      globalThis.fetch = before;
      server.close();
      server.closeAllConnections();
    });
    // The names don't exist, so nothing can get there without the proxy.
    await assert.rejects(fetch("https://models.invalid/file"));
    assert.deepEqual(seen, ["models.invalid:443"]);
    await followProxy("gemini");
    const socket = new ProxiedSocket("wss://live.invalid/session", {
      handshakeTimeout: 5000,
    });
    await once(socket, "error");
    assert.deepEqual(seen, ["models.invalid:443", "live.invalid:443"]);
    // A proxy could read what goes to these, such as a key or a screenshot.
    const own = http.createServer((request, response) => response.end("own"));
    t.after(() => (own.close(), own.closeAllConnections()));
    own.listen(0);
    await once(own, "listening");
    const { port, family } = own.address();
    for (const host of [
      "127.0.0.1",
      "localhost",
      ...(family === "IPv6" ? ["[::1]"] : []),
    ]) {
      const answer = await fetch(`http://${host}:${port}/v1/chat/completions`, {
        method: "POST",
        headers: { Authorization: "Bearer test" },
        body: "a screenshot",
      });
      assert.equal(await answer.text(), "own", host);
    }
    await assert.rejects(fetch("http://studio.invalid:1234/v1/models"));
    assert.equal(seen.length, 2, "Only encrypted connections use the proxy");
    // Back to a direct connection.
    answer = "DIRECT";
    await assert.rejects(fetch("https://models.invalid/file"));
    assert.equal(seen.length, 2);
  },
);
