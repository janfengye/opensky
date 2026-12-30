const { InvalidPlan } = require("./commands");

// Services wrap every few letters in a few hundred bytes, so long thinking adds
// up to megabytes. A single event never needs that much.
const maxBytes = 16 * 1024 * 1024;
const maxEvent = 1024 * 1024;
const tooLarge = "The model response was too large.";

class IncompleteResponseError extends Error {}

function invalid() {
  throw Error("The model sent an invalid response.");
}

const serviceError = (label, status) =>
  Error(
    {
      401: "Check your " + label + " API key.",
      402: label + " needs more credits.",
      429: label + " rate limit reached. Try again shortly.",
    }[status] ||
      label +
        " returned " +
        status +
        // From 500 on it's the server that failed, not the request.
        (status < 500 ? ". Check model availability." : "."),
  );

// A service can still run into a limit or fail after it accepted the request.
// Only its code says which. Its own words can be private.
const limitCode =
  /^(?:rate_limit_exceeded|slow_down|insufficient_quota|credit_balance_exhausted|[a-z]+_(?:spend|usage)_limit_exceeded)$/;
function failureStatus(error) {
  const code = error?.code;
  if (typeof code !== "string" && typeof code !== "number") return;
  if (limitCode.test(code)) return 429;
  if (code === "server_error") return 500;
  return Number(code);
}
function checkFailure(label, error) {
  const status = failureStatus(error);
  if (status === 402 || status === 429 || (status >= 500 && status < 600))
    throw serviceError(label, status);
}

// The service ran out of room or time in the middle of a reply.
const cutOff = (reason) =>
  ["length", "insufficient_system_resource"].includes(reason);
// It said all it wanted to. Google says “stop” after a streamed call too. Without
// a call, “tool_calls” means that something is missing.
const finished = (reason, called) =>
  reason === "stop" || (called && reason === "tool_calls");
const cutOffReply = () =>
  new InvalidPlan(
    "The model sent an invalid response.",
    "Your reply was cut off before it was finished. Send a short, complete one.",
  );
const wrongCall = (message = "Unsupported tool request.") =>
  new InvalidPlan(
    message,
    "Give each call an ID, the name desktop and one complete JSON object as its arguments.",
  );

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    // JSON parse errors can include private text from the model.
    invalid();
  }
}

const object = (value) =>
  !!value && typeof value === "object" && !Array.isArray(value);

// What a call asks for, or nothing if it isn't a JSON object.
function readArguments(call) {
  try {
    const value = JSON.parse(call.function.arguments);
    if (object(value)) return value;
  } catch {
    // Its text can be private, so the caller only says that it's invalid.
  }
}

// SSE events end on a blank line. A transport chunk can split a UTF-8
// character, a CRLF, a field, or the middle of a tool argument.
async function* events(body, signal) {
  if (!body?.getReader) invalid();
  const reader = body.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0,
    partial = "",
    data = "",
    failed = false,
    lastCR = false;
  try {
    while (true) {
      signal?.throwIfAborted();
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        // A read can reject with AbortError even when the deadline fired.
        signal?.throwIfAborted();
        if (error?.name === "TimeoutError") throw error;
        // A dropped connection is an early end, just like EOF before a finish.
        break;
      }
      signal?.throwIfAborted();
      const { done, value } = chunk;
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Error(tooLarge);
      let text = decoder.decode(value, { stream: true });
      if (!text) continue;
      if (lastCR && text[0] === "\n") text = text.slice(1);
      lastCR = text.endsWith("\r");
      let start = 0;
      for (const sep of text.matchAll(/\r\n?|\n/g)) {
        const line = partial + text.slice(start, sep.index);
        partial = "";
        start = sep.index + sep[0].length;
        if (line.startsWith("data:") || line === "data") {
          data += "\n" + line.slice(line[5] === " " ? 6 : 5);
        } else if (/^event:\s*error\s*$/i.test(line)) {
          failed = true;
        } else if (!line && failed) {
          signal?.throwIfAborted();
          yield { ...(data ? parse(data) : {}), type: "error" };
          return;
        } else if (!line && data) {
          signal?.throwIfAborted();
          if (data.trim() === "[DONE]") return;
          yield parse(data);
          data = "";
        }
      }
      partial += text.slice(start);
      if (partial.length + data.length > maxEvent) throw Error(tooLarge);
    }
    if (failed) yield { type: "error" };
  } finally {
    signal?.removeEventListener("abort", cancel);
    // Do not wait for accounting frames, [DONE], or a remote disconnect.
    cancel();
    reader.releaseLock();
  }
}

// A reply can hold several calls. Each piece names the call it belongs to.
// Google leaves the number out. Another ID then starts the next call.
function appendTool(calls, part) {
  const open = calls.at(-1);
  const next = !open || (open.id && part?.id && part.id !== open.id);
  const index = part?.index ?? calls.length - (next ? 0 : 1);
  if (
    !object(part) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > calls.length ||
    (part.type != null && part.type !== "function")
  )
    throw Error("Unsupported tool request.");
  const call = (calls[index] ??= {
    id: "",
    type: "function",
    function: { name: "", arguments: "" },
  });
  if (part.id != null) {
    // Some providers send the ID once and leave it blank on later pieces.
    const other = part.id !== "" && part.id !== call.id;
    if (typeof part.id !== "string" || (call.id && other))
      throw Error("Unsupported tool request.");
    if (part.id) call.id = part.id;
  }
  const fn = part.function ?? {};
  if (!object(fn)) invalid();
  for (const key of ["name", "arguments"]) {
    if (fn[key] == null) continue;
    if (typeof fn[key] !== "string") invalid();
    call.function[key] += fn[key];
  }
  // Some providers require a signature on the tool in the next turn.
  if (part.extra_content != null) call.extra_content = part.extra_content;
}

// The message in a reply that arrived in one piece, if the model finished it.
function wholeMessage(result, label = "the model") {
  if (result == null) return;
  checkFailure(label, result.error ?? result.choices?.[0]?.error);
  if (!object(result) || result.error != null || result.type === "error")
    invalid();
  const { choices } = result;
  if (choices === undefined) return;
  if (!Array.isArray(choices) || choices.length > 1) invalid();
  if (!choices.length) return;
  const [choice] = choices;
  if (!object(choice)) invalid();
  const { message } = choice;
  if (message != null && !object(message)) invalid();
  // Some gateways omit finish_reason. When present, it must match the
  // reply before we save an answer in history or dispatch a tool.
  const called = !!message?.tool_calls?.length;
  const cut = cutOff(choice.finish_reason);
  if (
    choice.error != null ||
    (choice.index !== undefined && choice.index !== 0) ||
    (choice.finish_reason !== undefined &&
      !finished(choice.finish_reason, called) &&
      !cut)
  )
    invalid();
  if (message == null && !cut) return message;
  if (
    message?.error != null ||
    message?.refusal ||
    (message?.role != null && message.role !== "assistant") ||
    message?.function_call != null ||
    (message?.tool_calls != null && !Array.isArray(message.tool_calls))
  )
    invalid();
  if (cut) throw cutOffReply();
  return message;
}

async function readMessage(response, signal, onText, label = "the model") {
  const type = response.headers?.get?.("content-type") ?? "";
  if (!/^\s*text\/event-stream\s*(?:;|$)/i.test(type)) {
    signal?.throwIfAborted();
    let result;
    try {
      result = await response.json();
    } catch {
      signal?.throwIfAborted();
      throw Error("Invalid response from " + label + ".");
    }
    signal?.throwIfAborted();
    return wholeMessage(result, label);
  }

  const message = { role: "assistant", content: null };
  const calls = [];
  let generation;
  for await (const chunk of events(response.body, signal)) {
    signal?.throwIfAborted();
    if (chunk?.error != null || chunk?.type === "error") {
      checkFailure(label, chunk.error ?? chunk);
      throw Error("The model stream failed.");
    }
    if (!Array.isArray(chunk?.choices)) invalid();
    if (!chunk.choices.length) continue; // usage only
    if (chunk.id != null) {
      generation ??= chunk.id;
      if (typeof chunk.id !== "string" || generation !== chunk.id) invalid();
    }
    const [choice] = chunk.choices;
    if (
      chunk.choices.length !== 1 ||
      !object(choice) ||
      (choice.index !== undefined && choice.index !== 0)
    )
      invalid();
    // Some gateways put the error on the choice, as in a reply in one piece.
    if (choice.error != null) {
      checkFailure(label, choice.error);
      invalid();
    }
    const delta = choice.delta ?? {};
    if (
      !object(delta) ||
      choice.message != null ||
      delta.error != null ||
      delta.function_call != null ||
      delta.refusal ||
      (delta.role != null && delta.role !== "assistant")
    )
      invalid();

    for (const key of ["content", "reasoning", "reasoning_content"]) {
      if (delta[key] == null) continue;
      if (typeof delta[key] !== "string") invalid();
      message[key] = (message[key] ?? "") + delta[key];
    }
    if (delta.reasoning_details != null) {
      if (!Array.isArray(delta.reasoning_details)) invalid();
      message.reasoning_details ??= [];
      for (const detail of delta.reasoning_details)
        message.reasoning_details.push(detail);
    }
    if (delta.tool_calls != null) {
      if (!Array.isArray(delta.tool_calls))
        throw Error("Unsupported tool request.");
      for (const part of delta.tool_calls) appendTool(calls, part);
    }
    if (delta.content) onText?.(message.content);
    signal?.throwIfAborted();

    // Even valid JSON may be followed by another tool, an error, or more
    // arguments. Only an explicit, matching finish reason commits the choice.
    if (choice.finish_reason == null) continue;
    if (cutOff(choice.finish_reason)) throw cutOffReply();
    const done = finished(choice.finish_reason, !!calls.length);
    if (calls.length) {
      if (!done) throw Error("Unsupported tool request.");
      if (
        calls.some(
          (call) =>
            !call.id.trim() ||
            !call.function.name.trim() ||
            !readArguments(call),
        )
      )
        throw wrongCall();
      message.tool_calls = calls;
    } else if (!done) invalid();
    return message;
  }
  throw new IncompleteResponseError("The model response ended early.");
}

// Why a service refused a request, if the status alone doesn't say. It's for a
// decision. Never show its words. Read only a small error, within the request's
// own deadline.
async function refusal({ body }, signal) {
  if (!body?.getReader) return {};
  const reader = body.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const bytes = Buffer.alloc(4096);
    let size = 0;
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (signal.aborted) break;
      if (done) {
        const result = JSON.parse(bytes.toString("utf8", 0, size));
        // Google can put the error in a list.
        const { message, metadata, param, type, code } =
          [result].flat()[0]?.error ?? {};
        return {
          reason: typeof message === "string" ? message : "",
          limited: !!metadata?.limit_source,
          param,
          type,
          code,
        };
      }
      if (size + value.byteLength > bytes.length) break;
      bytes.set(value, size);
      size += value.byteLength;
    }
  } catch {
    // A malformed or interrupted reply is still a refusal.
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
  return {};
}

module.exports = {
  events,
  serviceError,
  failureStatus,
  checkFailure,
  cutOffReply,
  wrongCall,
  readArguments,
  readMessage,
  wholeMessage,
  refusal,
  IncompleteResponseError,
};
