const { checkRunner } = require("./windows-arrow-fixture");
checkRunner(process);

// The real Windows reader excludes windows owned by its process. Run it
// outside the Chromium test target. Only empty focus queries cross this pipe.
const { platformAccess } = require("../app/controls/platform");
if (!process.send || process.env.ELECTRON_RUN_AS_NODE !== "1")
  throw Error("Expected the isolated Windows fixture.");
const access = platformAccess();
process.once("disconnect", () => access.close());
process.on("message", async (request) => {
  if (request === "warm") {
    const ready = await access.warm(new AbortController().signal);
    if (process.connected) process.send({ ready });
    return;
  }
  if (request !== "focus") return;
  const focus = await access.focus();
  if (process.connected) process.send({ focus });
});
