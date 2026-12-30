const { serviceName } = require("./ai");
const { untrusted } = require("./certificates");
const { googleLocationError, openaiLocationError } = require("./trouble");
const { wholeMessage, failureStatus, refusal } = require("./chat-stream");
const {
  normalizeBaseUrl,
  chatCompletionsPath,
  isLoopback,
  isPrivateHost,
} = require("./gateway-url");

// Prove that a key works before replacing the connection someone already has.
// These reads cost nothing and carry no voice, screen or request.
const checks = {
  openai: (model) => ["https://api.openai.com/v1/models/" + model],
  gemini: (model) => [
    "https://generativelanguage.googleapis.com/v1beta/models/" + model,
    "x-goog-api-key",
  ],
  openrouter: () => ["https://openrouter.ai/api/v1/key"],
  vercel: () => ["https://ai-gateway.vercel.sh/v1/credits"],
  deepseek: () => ["https://api.deepseek.com/models"],
};
checks.api = checks.openai;
checks.google = checks.gemini;
checks.routerlive = checks.openrouter;

class Refused extends Error {
  constructor(text, values) {
    super(text.replace(/\{(\w+)\}/g, (match, name) => values?.[name] ?? match));
    Object.assign(this, { text, values });
  }
}
class Unusable extends Error {}
// Nothing answered, unless something did and its certificate was refused.
function unanswered(error, provider, text, values) {
  return untrusted(error?.cause?.code)
    ? new Refused(
        "Could not verify the {provider} server certificate. Check your device clock or contact your network administrator.",
        { provider },
      )
    : new Refused(text, values);
}
async function checkKey(id, model, key, request = fetch) {
  const service = serviceName(id);
  const values = { service };
  // TrustedRouter lists its models to anyone, so only a real request can tell.
  const [url, header] = checks[id]?.(encodeURIComponent(model)) || [
    "https://api.trustedrouter.com/v1/chat/completions",
  ];
  const init = checks[id]
    ? {}
    : {
        method: "POST",
        body: JSON.stringify({
          model,
          max_tokens: 1,
          messages: [{ role: "user", content: "Hi" }],
        }),
      };
  const signal = AbortSignal.timeout(10000);
  const response = await request(url, {
    ...init,
    headers: {
      ...(header ? { [header]: key } : { Authorization: "Bearer " + key }),
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    redirect: "error",
    signal,
  }).catch((error) => {
    throw unanswered(
      error,
      service,
      "Couldn’t reach {service}. Check your internet connection, then try again.",
      values,
    );
  });
  const { status } = response;
  // A Google 400 or an OpenAI 403 can also mean that it's unavailable in this
  // location. OpenAI uses the same status for a model this key can't use.
  const google = header === "x-goog-api-key" && status === 400;
  const openai = checks[id] === checks.openai && status === 403;
  const { reason, code } =
    google || openai ? await refusal(response, signal) : {};
  response.body?.cancel().catch(() => {});
  const location = google
    ? googleLocationError(reason)
    : openaiLocationError(openai && code);
  if (location) throw new Refused(location);
  const noModel = status === 404 || (openai && code === "model_not_found");
  if (
    status === 401 ||
    (status === 403 && !noModel) ||
    (header && status === 400)
  )
    throw new Refused(
      "{service} didn’t accept this key. Copy the whole key and try again.",
      values,
    );
  if (noModel)
    throw new Refused(
      "This key can’t use that model. Choose another one.",
      values,
    );
  if (status === 402 || status === 429)
    throw new Refused(
      "{service} accepted the key, but the account is out of credit or over its limit.",
      values,
    );
  if (status >= 500)
    throw new Refused("{service} isn’t answering. Try again soon.", values);
  if (!(status >= 200 && status < 300))
    throw new Refused(
      "{service} didn’t accept the request. Check your access or try again.",
      values,
    );
}

// Red on the left, blue on the right. Only a model that sees can say so.
const testPicture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAO0lEQVR42u3PMQ0AAAgDMKRMCv5VIAUNHHxNaqA1yav0vCoBAQEBAQEBAQEBAQEBAQEBAQEBAQEBgasFzfqAiJsnL68AAAAASUVORK5CYII=";
const likelySighted = (id) =>
  /vl|vision|llava|gemma|pixtral|mini-?cpm|gpt-|claude|gemini|moondream|internvl|glm.*v|llama-?4|qwen3\.5|omni/i.test(
    id,
  );
const unlikely = (id) =>
  /embed|whisper|tts|rerank|moderation|dall-e|speech|guard/i.test(id);

const modelId = /^[^\p{Cc}]{1,256}$/u;
// The server can’t test a model right now. That says nothing about the model.
class Busy extends Refused {
  constructor(root, limited) {
    super(
      limited
        ? "{service} accepted the key, but the account is out of credit or over its limit."
        : "{service} isn’t answering. Try again soon.",
      { service: new URL(root).hostname },
    );
  }
}

async function serverRequest(root, path, key, request, data, ms = 8000) {
  const signal = AbortSignal.timeout(ms);
  const response = await request(root + path, {
    ...(data ? { method: "POST", body: JSON.stringify(data) } : {}),
    headers: {
      ...(key ? { Authorization: "Bearer " + key } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    redirect: "error",
    signal,
  });
  if (response.status === 401 || response.status === 403)
    throw new Refused(
      "This server needs a key, or didn’t accept the one you entered.",
    );
  // Not 500. Some servers answer that when a model can’t take pictures.
  const limit = response.status === 402 || response.status === 429;
  if (data && (limit || response.status === 408 || response.status > 501))
    throw new Busy(
      root,
      // Without a key there might be no account at all.
      key && limit,
    );
  if (!response.ok)
    throw Object.assign(Error("The server returned " + response.status), {
      status: response.status,
    });
  // The deadline covers the whole reply. Reading the body can report a
  // generic AbortError even when the request timed out.
  return response
    .json()
    .catch((error) => {
      if (error?.name === "TimeoutError") throw error;
      throw new Unusable();
    })
    .finally(() => signal.throwIfAborted());
}
async function look(root, model, key, request) {
  const ask = (limit) =>
    serverRequest(
      root,
      chatCompletionsPath(root),
      key,
      request,
      {
        model,
        ...limit,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "This picture has two colors side by side. Name the color on the left, then the color on the right. Answer with two words.",
              },
              { type: "image_url", image_url: { url: testPicture } },
            ],
          },
        ],
      },
      60000,
    ).then((reply) => {
      // A gateway can report a limit in the reply after accepting the request.
      const status = failureStatus(reply?.error ?? reply?.choices?.[0]?.error);
      const limit = status === 402 || status === 429;
      if (limit || (Number.isInteger(status) && status > 501 && status < 600))
        throw new Busy(root, key && limit);
      return reply;
    });
  // Newer OpenAI and Azure models refuse this way of limiting a reply.
  let limited = true;
  let reply = await ask({ max_tokens: 300 }).catch((error) => {
    if (error.status !== 400) throw error;
    limited = false;
    return ask();
  });
  // A model that thinks before it answers may need more room than that.
  if (limited && reply?.choices?.[0]?.finish_reason === "length")
    reply = await ask({ max_tokens: 4000 });
  const text = answer(reply);
  return /red\b[\s\S]*\bblue/i.test(text);
}
// The same rules as for a real request. Anything else would fail later, after
// replacing a connection that worked.
function answer(reply) {
  let message;
  try {
    message = wholeMessage(reply);
  } catch {}
  const text = message?.content;
  if (typeof text !== "string" || !text.trim() || message.tool_calls?.length)
    throw new Unusable();
  return text;
}
function localServer(root) {
  const { hostname } = new URL(root);
  return isLoopback(hostname) || isPrivateHost(hostname);
}

// Find out what a server has and which models can see.
// Azure lists its base models, not the names people gave their own copies, so
// a typed name is tested by itself.
async function inspectServer(address, key, request = fetch, name = "") {
  const root = normalizeBaseUrl(address);
  const { hostname } = new URL(root);
  const open = root.startsWith("http:") && !isLoopback(hostname);
  if (name) {
    if (typeof name !== "string" || !modelId.test(name.trim()))
      throw new Refused("That model name can’t be used.");
    const id = name.trim();
    try {
      const passed = await look(root, id, key, request);
      return {
        root,
        open,
        models: [{ id, sees: passed || null, named: true }],
      };
    } catch (error) {
      if (error instanceof Refused) throw error;
      throw unanswered(
        error,
        hostname,
        error instanceof Unusable || error.status === 500
          ? "“{name}” didn’t give a usable answer. Check the name, or try another model."
          : error.status
            ? "The server didn’t accept “{name}”. Check the name."
            : "No answer from this address.",
        { name: id },
      );
    }
  }
  const listPath = chatCompletionsPath(root).replace(
    "/chat/completions",
    "/models",
  );
  const list = await serverRequest(root, listPath, key, request).catch(
    (error) => {
      if (error instanceof Refused) throw error;
      // A server can reject the list request but still accept a named model.
      if ([400, 404, 405, 422, 501].includes(error.status)) return {};
      throw unanswered(error, hostname, "No answer from this address.");
    },
  );
  const deferred = localServer(root);
  const listed = (Array.isArray(list?.data) ? list.data : [])
    .map((m) => m?.id)
    .filter((id) => typeof id === "string" && modelId.test(id))
    // Testing a name trims it. Never test a different ID from the selection.
    .filter((id) => !deferred || id === id.trim())
    .filter((id) => !unlikely(id));
  const ids = [...new Set(listed)];
  if (!ids.length)
    throw new Refused(
      "This server didn’t list any models. Load one, or type its name.",
    );
  ids.sort((a, b) => Number(likelySighted(b)) - Number(likelySighted(a)));
  // A completion can load gigabytes of weights and displace the running
  // model. Let people choose from the catalogue before asking for a picture.
  if (deferred)
    return {
      root,
      open,
      deferred,
      models: ids.slice(0, 200).map((id) => ({ id, sees: null })),
    };
  // A hosted catalogue can have hundreds. Test a few and leave the rest open.
  const test = ids.slice(0, 4);
  const models = [];
  const refused = [];
  for (const id of test) {
    const result = await look(root, id, key, request).then(
      (sees) => ({ sees }),
      (error) => {
        // Setup tests this one again before it replaces a connection.
        if (error instanceof Busy || error?.name === "TimeoutError")
          return { sees: null, busy: true };
        if (error instanceof Refused) refused.push(error);
        return { sees: false };
      },
    );
    models.push({ id, ...result });
  }
  // One model can need another plan. If all of them refuse, it's the key.
  if (refused.length === test.length) throw refused[0];
  for (const id of ids.slice(4, 200)) models.push({ id, sees: null });
  models.sort(
    (a, b) =>
      Number(b.sees ?? 0.5) - Number(a.sees ?? 0.5) || a.id.localeCompare(b.id),
  );
  return { root, models, open };
}
module.exports = { checkKey, inspectServer, localServer, Refused, testPicture };
