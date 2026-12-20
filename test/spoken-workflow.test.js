const test = require("node:test");
const assert = require("node:assert/strict");
const spokenWorkflow = require("../scripts/spoken-workflow");

const server = {
  url: "http://127.0.0.1:1/fixture",
  async start() {
    return this.url;
  },
};

test("the voice benchmark sends mono speech to local transcription and waits for the workflow", async () => {
  const calls = [];
  const result = await spokenWorkflow(
    server,
    async (command) => {
      calls.push(command);
      return "Draft ready";
    },
    async (url, { body, redirect }) => {
      assert.equal(url, server.url + "/inference");
      assert.equal(redirect, "error");
      const clip = Buffer.from(await body.get("file").arrayBuffer());
      assert.equal(clip.toString("ascii", 0, 4), "RIFF");
      assert.equal(clip.readUInt16LE(22), 1);
      assert.equal(clip.readUInt32LE(24), 16000);
      assert.equal(clip.readUInt16LE(34), 16);
      assert.ok(clip.subarray(44).some((byte) => byte !== 0));
      return Response.json({ text: "Run workflow daily report." });
    },
  );
  assert.equal(result, "Draft ready");
  assert.deepEqual(calls, ["Run workflow daily report"]);
});

test("a misheard, empty or failed command cannot pass the speech benchmark", async () => {
  let calls = 0;
  for (const text of [
    "Run workflow other report",
    "Delete workflow daily report",
    "Run workflow daily report with input",
    "Scroll down",
    "[BLANK_AUDIO]",
  ]) {
    await assert.rejects(
      spokenWorkflow(
        server,
        () => calls++,
        async () => Response.json({ text }),
      ),
    );
  }
  assert.equal(calls, 0);
  await assert.rejects(
    spokenWorkflow(
      server,
      async () => {
        throw Error("Draft failed");
      },
      async () => Response.json({ text: "Run workflow daily report" }),
    ),
    /Draft failed/,
  );
});
