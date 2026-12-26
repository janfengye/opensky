const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { once } = require("node:events");
const WebSocket = require("ws");
const { trustSystem } = require("../app/certificates");
const { inspectServer } = require("../app/connections");
const { download } = require("../app/download");

test("keeps the app's own certificates and adds this computer's once", () => {
  const used = [];
  const lists = { default: ["a", "b"], system: ["b", "c", "c"] };
  assert.equal(
    trustSystem({
      read: (name) => lists[name],
      use: (all) => used.push(all),
    }),
    1,
  );
  assert.deepEqual(used, [["a", "b", "c"]]);
});

test("changes nothing without another certificate or when they can't be read", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const use = () => assert.fail("replaced the list");
  assert.equal(trustSystem({ read: () => ["a", "b"], use }), 0);
  assert.equal(warn.mock.callCount(), 0);
  assert.equal(
    trustSystem({
      read: (name) => {
        if (name === "system") throw new Error("/Users/someone/private");
        return ["a"];
      },
      use,
    }),
    0,
  );
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(warn.mock.calls[0].arguments.join(" "), /someone/);
});

// The certificates are made here, so no key is ever stored with the code.
function certificates(folder) {
  const file = (name) => path.join(folder, name);
  const run = (...args) =>
    execFileSync("openssl", args, { cwd: folder, stdio: "ignore" });
  fs.writeFileSync(
    file("ca.cnf"),
    "[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=Opensky test\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\nsubjectKeyIdentifier=hash\n",
  );
  fs.writeFileSync(
    file("request.cnf"),
    "[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=localhost\n",
  );
  fs.writeFileSync(
    file("site.cnf"),
    "basicConstraints=CA:FALSE\nsubjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n",
  );
  const key = ["-newkey", "rsa:2048", "-nodes"];
  for (const name of ["trusted", "stranger"]) {
    run(
      ..."req -new -x509 -days 2 -config ca.cnf".split(" "),
      ...key,
      ...["-keyout", `${name}.key`, "-out", `${name}.crt`],
    );
    run(
      ..."req -new -config request.cnf".split(" "),
      ...key,
      ...["-keyout", `${name}-site.key`, "-out", `${name}-site.csr`],
    );
    run(
      ..."x509 -req -days 2 -set_serial 7 -extfile site.cnf".split(" "),
      ...["-in", `${name}-site.csr`, "-out", `${name}-site.crt`],
      ...["-CA", `${name}.crt`, "-CAkey", `${name}.key`],
    );
  }
  return (name) => fs.readFileSync(file(name), "utf8");
}

test("connects through a certificate only this computer trusts", async (t) => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
  } catch {
    return t.skip("openssl is not installed");
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-tls-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const read = certificates(folder);
  const serve = async (name) => {
    const server = https.createServer(
      { key: read(`${name}-site.key`), cert: read(`${name}-site.crt`) },
      (_, response) => response.end("hello"),
    );
    new WebSocket.Server({ server });
    server.listen(0, "localhost");
    await once(server, "listening");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    return `localhost:${server.address().port}`;
  };
  const checked = await serve("trusted");
  const stranger = await serve("stranger");
  const load = async (host) => (await fetch(`https://${host}/`)).text();
  const talk = async (host) => {
    const socket = new WebSocket(`wss://${host}/`);
    await once(socket, "open");
    socket.terminate();
  };

  await assert.rejects(load(checked));
  await assert.rejects(talk(checked));
  const { getCACertificates } = require("node:tls");
  trustSystem({
    read: (name) =>
      name === "system" ? [read("trusted.crt")] : getCACertificates(name),
  });
  assert.equal(await load(checked), "hello");
  await talk(checked);
  // Nobody vouches for this one.
  await assert.rejects(load(stranger));
  await assert.rejects(talk(stranger));
  // People hear that it’s the certificate, not that the server is off.
  for (const name of ["", "my-model"])
    await assert.rejects(
      inspectServer(`https://${stranger}/v1`, "", fetch, name),
      /^Error: Could not verify the localhost server certificate\./,
    );
  const model = { url: `https://${stranger}/model`, size: 5, digest: "" };
  await assert.rejects(download(model, path.join(folder, "model")), {
    kind: "certificate",
  });
});
