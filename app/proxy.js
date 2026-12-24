const http = require("node:http");
const https = require("node:https");
const WebSocket = require("ws");
const { isLoopback } = require("./gateway-url");

// Some networks only let programs out through a proxy, and VPN programs such as
// V2Ray often set one too. Browsers follow that setting. Node doesn't, so every
// download and online service would fail there. Ask the system where each address
// goes, because the setting can change while Opensky runs.
// Node wants the last one in brackets, and Codex without them.
const local = "localhost,127.0.0.1,[::1],::1";
// Without encryption, a proxy could read keys and screenshots. Opensky only
// allows that for servers on this computer or its own network anyway.
const direct = ({ protocol, hostname }) =>
  !["https:", "wss:"].includes(protocol) || isLoopback(hostname);

// The system answers in order of preference, such as "PROXY 127.0.0.1:7890; DIRECT".
function proxyIn(answer) {
  for (const part of String(answer ?? "").split(";")) {
    const [kind, place] = part.trim().split(/\s+/);
    if (/^direct$/i.test(kind)) break;
    const scheme = { proxy: "http://", https: "https://" }[kind.toLowerCase()];
    // Node can't use the other kinds.
    if (!scheme || !place) continue;
    try {
      return new URL(scheme + place).origin;
    } catch {
      continue;
    }
  }
  return null;
}

function systemProxy({
  resolve,
  use = http.setGlobalProxyFromEnv,
  // Finding out can take a while on a network that sets it by itself.
  limit = 2000,
}) {
  let current = null,
    undo = null;
  // Undefined means that everything stays as it is.
  async function find(address) {
    let url;
    try {
      url = new URL(address);
    } catch {
      return;
    }
    if (direct(url)) return;
    let timer;
    const late = new Promise((done) => {
      timer = setTimeout(done, limit);
    });
    const answer = await Promise.race([
      resolve(url.origin + "/").catch(() => {}),
      late,
    ]);
    clearTimeout(timer);
    return answer === undefined ? undefined : proxyIn(answer);
  }
  function take(next) {
    if (next === undefined || next === current) return;
    undo?.();
    undo = next && use({ https_proxy: next, no_proxy: local });
    current = next;
  }
  return {
    follow: async (address) => take(await find(address)),
    fetch: (request) => async (input, init) => {
      const next = await find(input?.url ?? input);
      // Nothing may come in between. Another address can go another way.
      take(next);
      return request(input, init);
    },
    get current() {
      return current;
    },
  };
}

// Set once, when the app starts. Nothing changes for tests and the CLI.
let proxy = null;
function followSystemProxy(session) {
  if (proxy) return;
  proxy = systemProxy({ resolve: (url) => session.resolveProxy(url) });
  globalThis.fetch = proxy.fetch(globalThis.fetch);
}
// The ones that don't go through fetch. The others follow by themselves.
const addresses = {
  chatgpt: "https://chatgpt.com/",
  api: "https://api.openai.com/",
  gemini: "https://generativelanguage.googleapis.com/",
  routerlive: "https://openrouter.ai/",
};
const followProxy = async (service) =>
  addresses[service] && proxy?.follow(addresses[service]);

// Live conversations bring their own connection, which skips the global one.
class ProxiedSocket extends WebSocket {
  constructor(url, options) {
    super(
      url,
      proxy?.current && !direct(new URL(url))
        ? { ...options, agent: https.globalAgent }
        : options,
    );
  }
}

// For a program that Opensky starts. What somebody set by hand goes first.
function proxyVariables(env, to = proxy?.current) {
  if (
    !to ||
    Object.keys(env).some((name) => /^(?:https?|all)_proxy$/i.test(name))
  )
    return {};
  return { HTTPS_PROXY: to, NO_PROXY: local };
}

module.exports = {
  systemProxy,
  proxyIn,
  followSystemProxy,
  followProxy,
  proxyVariables,
  ProxiedSocket,
};
