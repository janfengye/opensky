const { WhisperGateway } = require("./vercel");
const {
  events,
  serviceError,
  checkFailure,
  cutOffReply,
  refusal,
} = require("./chat-stream");
const { googleLocationError, openaiLocationError } = require("./trouble");
const { desktopTool } = require("./zoom");

// OpenAI's current models only call tools through the Responses API. The rest
// of a request is the same as for the other services, so translate both ways.
function input(messages) {
  return messages.flatMap((message) => {
    const { role, content } = message;
    if (role === "system") return [];
    if (role === "tool")
      return {
        type: "function_call_output",
        call_id: message.tool_call_id,
        output: content,
      };
    // Replay every item, including encrypted reasoning, in its original order.
    if (message.output) return message.output;
    if (role === "assistant") return { role, content };
    return {
      role,
      content:
        typeof content === "string"
          ? content
          : content.map((part) =>
              part.type === "image_url"
                ? { type: "input_image", image_url: part.image_url.url }
                : { type: "input_text", text: part.text },
            ),
    };
  });
}

// A reply in one piece is what the last event of a stream would hold.
async function* wholeResponse(response, signal) {
  // Its text can be private, so only say later that it's invalid.
  const result = await response.json().catch(() => signal?.throwIfAborted());
  yield { type: "response." + result?.status, response: result };
}

async function readResponse(response, signal, onText, label = "the model") {
  let text = "";
  const type = response.headers.get("content-type") ?? "";
  const parts = /^application\/json\b/i.test(type)
    ? wholeResponse(response, signal)
    : events(response.body, signal);
  for await (const event of parts) {
    signal?.throwIfAborted();
    if (event?.type === "response.output_text.delta") {
      if (typeof event.delta !== "string") break;
      text += event.delta;
      onText?.(text);
    }
    if (
      event?.type === "response.incomplete" &&
      event.response?.incomplete_details?.reason === "max_output_tokens"
    )
      throw cutOffReply();
    if (
      ["response.failed", "response.incomplete", "error"].includes(event?.type)
    ) {
      checkFailure(label, event.response?.error ?? event.error ?? event);
      throw Error("The model stream failed.");
    }
    if (event?.type !== "response.completed") continue;
    const output = event.response?.output;
    if (event.response?.status !== "completed" || !Array.isArray(output)) break;
    const calls = output.filter((item) => item?.type === "function_call");
    if (calls.some((call) => call.status && call.status !== "completed")) break;
    const parts = output
      .filter((item) => item?.type === "message")
      .flatMap((item) => (Array.isArray(item.content) ? item.content : []));
    const content = parts
      .filter((part) => part?.type === "output_text")
      .map((part) => part.text)
      .join("");
    const refusal = parts.find((part) => part?.type === "refusal")?.refusal;
    return {
      role: "assistant",
      content: content || refusal || null,
      output,
      ...(calls.length
        ? {
            tool_calls: calls.map((call) => ({
              id: call.call_id,
              type: "function",
              function: { name: call.name, arguments: call.arguments },
            })),
          }
        : {}),
    };
  }
  // The stream ended early. Never act on part of a reply.
  throw Error("The model sent an invalid response.");
}

class OpenAI extends WhisperGateway {
  static label = "OpenAI";
  static endpoint = "https://api.openai.com/v1/responses";
  payload(messages, dialogue, closeups) {
    const { name, description, parameters } = desktopTool(this, closeups);
    return {
      model: this.model,
      stream: !this.whole,
      // Ask OpenAI not to keep the screenshots and replies.
      store: false,
      reasoning: { effort: "low" },
      parallel_tool_calls: false,
      instructions: messages.find(({ role }) => role === "system")?.content,
      input: input(messages),
      tools: dialogue
        ? undefined
        : [{ type: "function", name, description, parameters, strict: false }],
    };
  }
  // OpenAI streams some models only to accounts it has verified, and says so
  // before it answers. The same request works in one piece.
  async send(url, init) {
    const res = await super.send(url, init);
    if (res.status !== 400 || this.whole) return res;
    const { param } = await refusal(res, init.signal);
    if (param !== "stream") return res;
    init.signal.throwIfAborted();
    this.whole = true;
    const body = JSON.stringify({ ...JSON.parse(init.body), stream: false });
    return super.send(url, { ...init, body });
  }
  // A 403 can mean the model, or the country somebody is in.
  async refused(res, signal, label) {
    if (res.status === 403) {
      const elsewhere = openaiLocationError((await refusal(res, signal)).code);
      if (elsewhere) return Error(elsewhere);
    }
    return super.refused(res, signal, label);
  }
  read(...args) {
    return readResponse(...args);
  }
}

// Google's quick models, without sending them your voice.
class Google extends WhisperGateway {
  static stream = true;
  static label = "Google";
  static endpoint =
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
  options() {
    return { reasoning_effort: "low" };
  }
  // A wrong or expired key can get a 400, and a leaked one gets a 403.
  async refused(res, signal, label) {
    if (res.status === 403) return serviceError(label, 401);
    if (res.status !== 400) return super.refused(res, signal, label);
    const { reason } = await refusal(res, signal);
    const elsewhere = googleLocationError(reason);
    if (elsewhere) return Error(elsewhere);
    return serviceError(label, /\bAPI key\b/i.test(reason) ? 401 : 400);
  }
}
module.exports = { OpenAI, Google, input, readResponse };
