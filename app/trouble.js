// What went wrong, in words that help, and the way back. The bar shows the
// result as a sheet with two buttons. “act” names what the main process does.
const { serviceName } = require("./ai");

const dismiss = (label) => ({ label, act: "dismiss" });
const retry = { label: "Try again", act: "retry" };
const another = { label: "Use another AI", act: "setup:ai" };

// Google gives the same reason during its key check and Live setup.
// Never show arbitrary provider text, even if it starts with this reason.
const unavailableHere =
  "Gemini isn’t available in your location. Choose another AI.";
function googleLocationError(reason) {
  if (
    typeof reason === "string" &&
    /^User location is not supported for the API use\.?$/i.test(reason.trim())
  )
    return unavailableHere;
}
// OpenAI refuses every key there, and says so with a code.
const openaiUnavailableHere =
  "OpenAI isn’t available in your location. Choose another AI.";
const openaiLocationError = (code) =>
  code === "unsupported_country_region_territory"
    ? openaiUnavailableHere
    : undefined;

// Technical reasons for the AI, or for a log. People get normal words instead.
// The AI sent something that isn’t a plan, or nothing at all.
const unusable =
  /^(?:Invalid (?:region|position|text|response from|tool arguments|(?:local )?model response|OpenAI Realtime response|(?:Gemini Live|Realtime) tool call)|Unsupported tool request|Unknown tool|Duplicate (?:tool request|or missing tool ID)|The completed call changed|Expected 1–\d+ actions|A pointing request can only|The model (?:sent an invalid response|stream failed|response (?:ended early|was too large))|No (?:answer|response) from|Missing local model response|The local model (?:didn’t return valid JSON|stopped before finishing))/;
// Somebody can ask for these as well, such as an unknown shortcut.
const impossible =
  /^(?:Unsupported (?:action|app|shortcut)|Invalid scroll amount|Record 1–15 seconds)/;
const unseen =
  /^(?:Missing (?:Gemini Live screen frame|screen image)|No screen image from the desktop|Expected a PNG screenshot|(?:Gemini Live|MiniCPM) needs a|Cannot check the current screen)/;

// The service or its program stopped, failed or never answered. Neither the
// internet, the key nor the sign-in has to do with it.
const silent =
  /^(?:Gemini Live (?:stopped|timed out|refused|is temporarily)|OpenAI Realtime (?:refused|is temporarily)|Codex (?:disconnected|timed out)|.+ returned 5\d\d\.$)/;

function kind(message, connection) {
  // Whoever runs the server can put this right. Trying again can’t.
  if (connection === "custom" && message.startsWith("Duplicate tool request"))
    return "sameId";
  if (unusable.test(message)) return "unusable";
  if (impossible.test(message)) return "impossible";
  if (unseen.test(message)) return "unseen";
  if (silent.test(message)) return "failed";
  // It took the request. Without a connection, that ends sooner.
  if (message.startsWith("{provider} timed out") && connection !== "custom")
    return "failed";
  if (/microphone/i.test(message)) return "microphone";
  if (/Accessibility in Settings/.test(message)) return "access";
  if (/Windows blocked input/.test(message)) return "protected";
  if (connection === "chatgpt") {
    if (message.startsWith("This ChatGPT model can’t hear you."))
      return "voiceModel";
    if (message.startsWith("This model needs a newer Codex")) return "outdated";
    if (/^(?:ChatGPT refused the request|Codex can’t read)/.test(message))
      return "refused";
    if (/Sign in with ChatGPT|Codex CLI|launch Codex/.test(message))
      return "signedOut";
    if (/usage limit|rate limit|quota|limit reached/i.test(message))
      return "limit";
  }
  // Its advice names the network too, but the server did answer.
  if (/server certificate/.test(message)) return "other";
  if (/API key|provider key|\bsk-/i.test(message)) {
    // Some services fold a lost connection into their advice about the key.
    if (!/network/i.test(message)) return "key";
  }
  if (/rate limit|quota|more credits|usage limit/i.test(message))
    return "limit";
  // Speech has a program of its own, whichever AI answers. Its messages say
  // what to do.
  if (/whisper|^Voice (?:couldn’t start|stopped)/i.test(message))
    return "other";
  if (connection === "here" && /download/i.test(message)) return "missing";
  if (
    /network|DNS|could not (?:reach|resolve)|timed out|refused|disconnected|lost the connection|fetch failed|connection failed/i.test(
      message,
    )
  ) {
    if (connection === "here") return "onDevice";
    return ["custom", "ollama", "studio", "minicpm"].includes(connection)
      ? "server"
      : "offline";
  }
  if (connection === "here")
    return /couldn’t start|server/.test(message) ? "onDevice" : "other";
  // Keep model-specific advice separate from a failure to reach the server.
  // For translated timeouts the original template still has {seconds}.
  if (
    connection === "ollama" &&
    message === "Choose an installed Ollama model with vision support."
  )
    return "vision";
  if (
    ["ollama", "studio"].includes(connection) &&
    /^The local model took more than (?:\{seconds\}|\d+) seconds to reply\. Try a smaller model or a shorter request\.$/.test(
      message,
    )
  )
    return "slowModel";
  if (/Start Ollama|local (?:API|server|model)|Ollama/i.test(message))
    return "server";
  return "other";
}

function trouble(message, { connection, platform, tr, original = message }) {
  const own = connection === "custom";
  // The others are names, which stay the same in every language.
  const service = own ? tr(serviceName(connection)) : serviceName(connection);
  const computer = tr(
    platform === "darwin"
      ? "this Mac"
      : platform === "win32"
        ? "this PC"
        : "this computer",
  );
  const id = kind(original, connection);
  const pages = {
    voiceModel: {
      title: "Voice couldn’t start",
      text: original,
      left: dismiss("Type instead"),
      right: { label: "Settings", act: "settings", page: "voice" },
    },
    microphone: {
      title: "Opensky can’t hear you",
      text: "Check that the microphone is on and that Opensky may use it. You can still type.",
      left: dismiss("Type instead"),
      // Linux has no page for it.
      right:
        platform === "linux"
          ? { label: "Try again", act: "listen" }
          : { label: "Turn on", act: "mic" },
    },
    access: {
      title: "Opensky isn’t allowed to click",
      text: "Turn on “Click and type” and Opensky will finish this for you.",
      left: dismiss("Not now"),
      right: { label: "Turn on", act: "setup:access" },
    },
    protected: {
      // SendInput reports how many events went through, not why it stopped.
      title: "Windows blocked this step",
      text: "An app running as administrator or a security program can cause this. Check the result and finish this step before you carry on.",
      left: dismiss("Stop"),
      right: { label: "Carry on", act: "carry" },
    },
    signedOut: {
      title: "ChatGPT needs you to sign in",
      text: "Sign in to carry on. Your settings are still here.",
      left: dismiss("Not now"),
      right: { label: "Sign in", act: "setup:chatgpt" },
    },
    outdated: {
      title: "ChatGPT needs a newer connector",
      text: "The one on {computer} is too old for this model. Opensky adds its own and leaves yours as it is.",
      left: dismiss("Not now"),
      right: { label: "Add it", act: "setup:chatgpt" },
    },
    limit: {
      title: own
        ? "Your server reached its limit"
        : "You’ve reached your {service} limit",
      text:
        connection === "chatgpt"
          ? /more credits/.test(original)
            ? "Upgrade your plan or add credits with ChatGPT, or use another AI. Quick commands still work."
            : "It comes back when your plan resets. Quick commands still work."
          : own
            ? "Check your credit there, or try again soon. Quick commands still work."
            : "Check your credit with {service}, or try again soon. Quick commands still work.",
      left: dismiss("OK"),
      right: another,
    },
    key: {
      title: "{service} didn’t accept your key",
      text: "It may have been deleted or replaced. Paste a new one to carry on.",
      left: dismiss("Not now"),
      // Their own server's key goes with its address. The other page only knows
      // the services, and could send it to one of them.
      right: {
        label: "Paste a new key",
        act: own ? "setup:server" : "setup:key",
      },
    },
    offline: {
      title: "Can’t reach {service}",
      text: "Check your internet connection. Quick commands like “Scroll down” still work.",
      left: dismiss("OK"),
      right: retry,
    },
    vision: {
      title: "That didn’t work",
      text: original,
      left: dismiss("OK"),
      right: another,
    },
    slowModel: {
      title: "Your server isn’t answering",
      text: message,
      left: another,
      right: retry,
    },
    server: {
      title: "Your server isn’t answering",
      text: ["ollama", "studio", "minicpm"].includes(connection)
        ? "Check that {service} is open on {computer}."
        : "Check that it’s on and on the same network as {computer}.",
      left: another,
      right: retry,
    },
    failed: {
      title: "That didn’t work",
      text: "{service} isn’t answering. Try again soon.",
      left: another,
      right: retry,
    },
    refused: {
      title: "That didn’t work",
      text: original,
      left: another,
      right: retry,
    },
    unusable: {
      title: "That didn’t work",
      text: "The AI sent something Opensky can’t use. Try again, or use another AI.",
      left: another,
      right: retry,
    },
    sameId: {
      title: "That didn’t work",
      text: "The AI used the same ID for two tool calls. Opensky stopped so nothing happens twice. Check your server, or use another AI.",
      left: another,
      right: retry,
    },
    impossible: {
      title: "That didn’t work",
      text: "Opensky can’t do one of these steps. Say it another way, or use another AI.",
      left: another,
      right: retry,
    },
    unseen: {
      title: "That didn’t work",
      text: "Opensky couldn’t see the screen.",
      left: dismiss("OK"),
      right: retry,
    },
    missing: {
      title: "The model isn’t here yet",
      text: "The download needs to finish first. Quick commands already work.",
      left: another,
      right: { label: "Open the download", act: "setup:local" },
    },
    onDevice: {
      title: "The model on {computer} stopped",
      text: "Closing other large apps can help. Quick commands still work.",
      left: another,
      right: retry,
    },
    other: {
      title: "That didn’t work",
      text: message,
      left: dismiss("OK"),
      right:
        (["gemini", "google"].includes(connection) &&
          original === unavailableHere) ||
        (["openai", "api"].includes(connection) &&
          original === openaiUnavailableHere)
          ? another
          : retry,
    },
  };
  const page = pages[id];
  const values = { service, computer };
  const button = (b) => b && { ...b, label: tr(b.label) };
  return {
    id,
    title: tr(page.title, values),
    text: id === "other" ? tr(message) : tr(page.text, values),
    left: button(page.left),
    right: button(page.right),
  };
}

// What was not done, and the offer to ask once more.
const stopped = {
  send: "Not sent",
  pay: "Not paid",
  delete: "Nothing deleted",
  move: "Nothing moved",
  record: "Not recorded",
  run: "Not run",
};
function unanswered(why, effect, tr) {
  const timeout = why === "timeout";
  return {
    id: timeout ? "timeout" : "cancelled",
    title: tr(
      timeout ? "No answer, so Opensky stopped" : stopped[effect] || "Stopped",
    ),
    text: tr(
      timeout
        ? "Opensky waits 24 seconds, then cancels to be safe."
        : "Everything is still as it was, in case you cancelled by accident.",
    ),
    left: dismiss(tr("Discard")),
    right: { label: tr(timeout ? "Ask me again" : "Try again"), act: "carry" },
  };
}
function unsure(tr, reason, canLook = true) {
  const advice = {
    scroll:
      "I couldn’t confirm the scroll. Check whether you reached the edge or move the pointer over the list.",
    type: "Check the text in the field before typing again. I couldn’t confirm it appeared.",
    press: "Check which field has the keyboard before pressing the key again.",
    state:
      "The control didn’t confirm its new state. Check it before clicking again.",
    open: "Check whether the app opened behind another window.",
  };
  return {
    id: "unsure",
    title: tr("Did that work?"),
    text: tr(
      advice[reason] ??
        "Opensky couldn’t confirm the result. It stopped to avoid a second click.",
    ),
    ...(canLook
      ? {
          left: dismiss(tr("Stop")),
          right: { label: tr("Look again"), act: "carry" },
        }
      : { right: dismiss(tr("OK")) }),
  };
}
module.exports = {
  trouble,
  unanswered,
  unsure,
  kind,
  googleLocationError,
  openaiLocationError,
};
