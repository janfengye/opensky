// Replay "Run workflow daily report." through Opensky's local voice path.
// The fixture is synthetic speech from eSpeak NG 1.52.0, voice en, 165 words
// per minute. Resampled the mono PCM16 output with Python's audioop.ratecv
// (2 bytes, 1 channel, 22050 to 16000 Hz). No microphone or speech engine
// for synthesis is needed on the runner.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { usePackagedWhisper } = require("../app/local-services");
const LocalVision = require("../app/local-vision");
const { isWorkflow } = require("../app/workflows");

// The caller owns the server and supplies an isolated workflow runner.
module.exports = async function spokenWorkflow(server, run, request = fetch) {
  const pcm = readFileSync(
    join(__dirname, "../test/fixtures/daily-report.pcm"),
  );
  const completed = Promise.withResolvers();
  let calls = 0;
  const client = new LocalVision(
    null,
    {
      provider: "ollama",
      language: "en",
      arm() {},
      cancel() {},
      status() {},
      async workflow(text) {
        assert(isWorkflow(text));
        assert.match(text, /^run workflow daily report$/i);
        assert.equal(++calls, 1);
        return run(text);
      },
      act: () => assert.fail("Unexpected direct action"),
      frame: () => assert.fail("Unexpected screen capture"),
      done: completed.resolve,
      error: (message) => completed.reject(Error(message)),
    },
    async (url, options) => {
      if (url !== server.url + "/inference")
        throw Error("Expected packaged Whisper only");
      return request(url, options);
    },
  );
  let timer;
  usePackagedWhisper(server);
  try {
    await client.voiceReady();
    timer = setTimeout(
      () => completed.reject(Error("Voice test timed out")),
      60000,
    );
    // The renderer sends 20 ms blocks. Allow the full pause after the command.
    assert.equal(client.rate, 16000);
    const block = (client.rate / 50) * 2; // 16-bit mono
    const audio = Buffer.concat([pcm, Buffer.alloc(61 * block)]);
    for (let i = 0; i + block <= audio.length; i += block)
      client.audio(audio.subarray(i, i + block));
    const result = await completed.promise;
    assert.equal(calls, 1);
    return result;
  } finally {
    clearTimeout(timer);
    client.close();
    usePackagedWhisper(null);
  }
};
