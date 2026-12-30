// Gemini Live uses two different WebSocket protocols. Keep the Google key on
// Google's endpoint and the OpenRouter bearer token on OpenRouter's endpoint.
const { tool: baseTool } = require("./commands");
const { instructions } = require("./realtime");

function prompt(preferences) {
  return (
    instructions +
    "\nYou receive a live desktop view. Wait for a spoken or typed request. Never act on a screen change alone. Call desktop immediately without narration. Wait for its result and the new screen before the next batch. For a single action, call the tool once. Do not repeat a scroll, keypress, click or label while the interface is updating. After success reply with one short sentence. Opensky shows your replies only as text. It has no voice and plays no sound, so say that if the user can't hear you.\nUser preferences: " +
    (preferences || "")
  );
}

// What goes with the picture after a step.
const nextStep =
  "The screen after that step. Don’t repeat what the result says was sent. If nothing is left to do, answer in one short sentence. Otherwise do the next step.";
// A spoken request whose answer Google lost. Its words are in the conversation.
const spokenAgain =
  "Your answer to what I just said got lost, and nothing was done. This is the screen now. Do what I asked.";
// Google remembers a request that never got its answer, and would say that it's
// done. New instructions don't count in an old conversation, so it hears this
// first. The next request may be spoken.
const cutOff =
  "Note from Opensky: the user stopped your last request before it was finished. Its last step may not have run, so don’t say that it’s done. Do nothing about it now. If the user asks you to carry on, look at the screen and do what is missing then.";

// Whether the account has run out, by what the service says about an error. Its
// words can hold private details, so nobody gets to see them.
const usedUp = (reason) =>
  /\b(?:402|429)\b|quota|rate.?limit|exhausted|credits/i.test(reason);
const failure = (error) => ({
  error: true,
  limit: usedUp(
    [error?.code, error?.status, error?.type, error?.message].join(" "),
  ),
});

function google(key, model, preferences, tool = baseTool) {
  // Realtime audio/video streams can be reordered. For a typed command and
  // after a step, deliver the exact screen and the words together as an
  // ordered user turn.
  const turn = (text, data) => ({
    clientContent: {
      turns: [
        {
          role: "user",
          parts: [{ inlineData: { mimeType: "image/jpeg", data } }, { text }],
        },
      ],
      turnComplete: true,
    },
  });
  return {
    url:
      "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=" +
      encodeURIComponent(key),
    rate: 16000,
    setup: (handle) => ({
      setup: {
        model: "models/" + model,
        generationConfig: {
          responseModalities: ["AUDIO"],
          // Otherwise a video frame counts for only 70 tokens, which is enough
          // to follow what happens but too blurry to hit a small button.
          mediaResolution: "MEDIA_RESOLUTION_HIGH",
        },
        systemInstruction: { parts: [{ text: prompt(preferences) }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: { silenceDurationMs: 260 },
        },
        contextWindowCompression: { slidingWindow: {} },
        sessionResumption: handle ? { handle } : {},
        tools: [
          {
            functionDeclarations: [
              {
                name: tool.name,
                description: tool.description,
                parametersJsonSchema: tool.parameters,
                behavior: "NON_BLOCKING",
              },
            ],
          },
        ],
      },
    }),
    audio: (data) => ({
      realtimeInput: { audio: { mimeType: "audio/pcm;rate=16000", data } },
    }),
    image: (data) => ({
      realtimeInput: { video: { mimeType: "image/jpeg", data } },
    }),
    text: (text, data) => [turn(text, data)],
    // Adds to the conversation without asking for an answer.
    cutOff: {
      clientContent: {
        turns: [{ role: "user", parts: [{ text: cutOff }] }],
        turnComplete: false,
      },
    },
    // Google shrinks a picture inside of a result to a thumbnail, without
    // saying so. The next click then misses by far. So the results wait
    // silently for the picture, which arrives in full as its own turn.
    results: (calls, data, finished = false) => {
      for (const call of calls) call.scheduling = "SILENT";
      const results = { toolResponse: { functionResponses: calls } };
      return finished ? [results] : [results, turn(nextStep, data)];
    },
    read(e) {
      const content = e.serverContent;
      const parts = content?.modelTurn?.parts;
      return {
        ready: !!e.setupComplete,
        resume: e.sessionResumptionUpdate,
        renew: !!e.goAway,
        started: e.voiceActivity?.type === "ACTIVITY_START",
        spoken:
          e.voiceActivity?.type === "ACTIVITY_END" ||
          !!content?.inputTranscription?.text?.trim(),
        transcript: content?.inputTranscription?.text,
        interrupted: content?.interrupted,
        cancelled: e.toolCallCancellation?.ids,
        delta: content?.outputTranscription?.text,
        visible: Array.isArray(parts)
          ? parts
              .filter(
                (part) =>
                  typeof part?.text === "string" &&
                  (part.thought === undefined || part.thought === false),
              )
              .map((part) => part.text)
              .join("")
          : "",
        calls: e.toolCall?.functionCalls,
        done:
          content?.turnComplete && content.interactionStatus !== "IN_PROGRESS",
        ...(e.error && failure(e.error)),
      };
    },
  };
}

function router(key, model, preferences, tool = baseTool) {
  const item = (item) => ({ type: "conversation.item.create", item });
  const message = (part) =>
    item({ type: "message", role: "user", content: [part] });
  const respond = { type: "response.create" };
  return {
    url:
      "wss://openrouter.ai/api/alpha/realtime?model=" +
      encodeURIComponent(model),
    headers: { Authorization: "Bearer " + key, "X-Title": "Opensky" },
    rate: 24000,
    setup: () => ({
      type: "session.update",
      session: {
        type: "realtime",
        output_modalities: ["audio"],
        instructions: prompt(preferences),
        tools: [tool],
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            turn_detection: { type: "server_vad", silence_duration_ms: 260 },
          },
        },
      },
    }),
    audio: (audio) => ({ type: "input_audio_buffer.append", audio }),
    image: (data) =>
      message({
        type: "input_image",
        image_url: "data:image/jpeg;base64," + data,
      }),
    text: (text) => [message({ type: "input_text", text }), respond],
    results: (calls, _data, finished = false) => [
      ...calls.map((c) =>
        item({
          type: "function_call_output",
          call_id: c.id,
          output: c.response.output,
        }),
      ),
      ...(finished ? [] : [respond]),
    ],
    read(e) {
      switch (e.type) {
        case "session.created":
          return { setup: true };
        case "session.updated":
          return { ready: true };
        case "input_audio_buffer.speech_started":
          return { started: true };
        case "input_audio_buffer.speech_stopped":
          return { spoken: true };
        case "conversation.item.input_audio_transcription.completed":
          return { spoken: !!e.transcript?.trim(), transcript: e.transcript };
        case "response.output_audio_transcript.delta":
        case "response.output_text.delta":
          return { delta: e.delta };
        case "response.done": {
          if (e.response.status === "cancelled") return { interrupted: true };
          if (e.response.status !== "completed")
            return failure(e.response.status_details?.error);
          const calls = e.response.output?.filter(
            (i) => i.type === "function_call",
          );
          if (!calls?.length) return { done: true };
          return {
            calls: calls.map((c) => ({
              id: c.call_id,
              name: c.name,
              args: c.status === "completed" ? JSON.parse(c.arguments) : null,
            })),
          };
        }
        case "error":
          return failure(e.error);
        case "openrouter.session.cost":
          return { cost: e.cost_dollars };
        default:
          return {};
      }
    },
  };
}
module.exports = { google, router, usedUp, nextStep, spokenAgain };
