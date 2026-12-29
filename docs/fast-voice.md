# How I got a page to scroll in 266 ms

When I say “scroll down”, my computer already knows which window has focus. Sending a picture of it to a model adds a round trip. I let Whisper start transcribing the command during the pause at the end of my sentence. By the time Opensky decides I’ve stopped speaking, the words are usually ready.

**266 ms** was the median time from the last voiced audio block to the first changed pixels in my test window. I had ChatGPT connected and GPT-6.1 Terra selected. **Whisper alone took 267 ms.** Neither set of scrolls called a vision model. I wouldn't buy an API key to speed up a scroll.

[Choose a setup](#choose-a-setup) · [How I measured it](#how-i-measured-it) · [Run the test](#run-the-test) · [Raw timings](benchmarks/README.md)

## Choose a setup

[Opensky 0.9.20](../README.md#download) turns speech into text on your Mac or Windows PC, with nothing to install. If you have an older version, choose **Check for updates** in the menu bar or tray.

<p align="center">
  <img src="screenshots/setup-ai.png" width="60%" alt="Choose your AI: ChatGPT, this computer, an API key or your own server">
</p>

### I want it to follow my screen as I talk

In setup, choose **Use an API key** and paste a [Google AI Studio key](https://aistudio.google.com/apikey). It starts with **Gemini 4 Live**. Already have OpenRouter credits? Paste that key, then turn on **Live conversation** for **Gemini 3.8 Live**. Both stream microphone audio and sample the selected screen while listening, even during silence. Close private windows on that screen before you start. Press **Stop** to end sharing. [What leaves your computer](../SECURITY.md) · [API costs](costs.md)

On Mac, Windows and X11, switching windows while listening can share another entire screen, even while you’re quiet. To keep another display private, choose a screen in **Settings → More → Screen to share until you quit** before listening. Changing the setting ends the current session.

In my [changing-screen test](latency.md), Gemini 4 Live took a median **1.31 seconds** after the voice clip ended to request a label for the new background color. That clock stops before the label appears.

### I have a ChatGPT subscription and want quick commands

1. In setup, choose **Use ChatGPT** and sign in.
2. Check the model under **Settings → Your AI**. I used [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra). If it’s missing, use another one from your account’s list.
3. Choose your spoken language under **Settings → Voice → Language**, or leave it on **Automatic**.
4. With a long page open, try “scroll down” and “a little more”. For something it has to see, try “what does this warning mean?”

Audio stays on your computer while **Settings → Voice → Turn speech into text on this computer** is on. If it’s off, ChatGPT gets a voice clip and even a scroll takes a model call. With it on, a built-in scroll uses none of your plan. For the warning, ChatGPT gets the text and a screenshot. Plan limits apply. Choosing **Fast** can affect requests to ChatGPT. You can always type instead.

### I want speech and vision to stay on my computer

On Mac or Windows, choose **Keep it on this Mac** or **this PC** in setup. It downloads Qwen3-VL 2B once, 1.9 GB, and uses it with the speech recognition that’s already included. To keep everything offline after that, turn off **Settings → More → Updates → Check every day**.

On Linux, or to use your own model, set up [Ollama](local.md#ollama) or [MonstarX Studio](local.md#monstarx-studio) and choose **Connect your own server**.

In my [seven-control test](latency.md#pointing-at-controls), Qwen3-VL 2B in Ollama located all seven controls with a median of **1.14 seconds** from an image already in memory to a checked location. Qwen3-VL 4B also found all seven and took **2.33 seconds**. Seven controls are a small sample. Try pointing before you let a new model click.

### Start Whisper

You only need this on Linux, for the [scroll test](#run-the-test), or to try a larger speech model.

Use Node.js 24, CMake, a C++ toolchain, curl and tar. The [Studio helper](https://github.com/saadkamal/monstarx-studio/blob/main/docs/opensky.md) runs independently of the Studio app. I tested this on Apple silicon. The Windows and Linux helper builds still need testing on those platforms.

```sh
git clone https://github.com/saadkamal/monstarx-studio.git
cd monstarx-studio
npm run setup:opensky -- whisper
npm run opensky -- whisper
```

Setup builds whisper.cpp and downloads the multilingual `base` weights (148 MB). The default address is `127.0.0.1:8178`. If your server uses another port, set `OPENSKY_WHISPER_PORT` for Opensky too. [More local setup help](local.md#add-voice-with-whisper)

## What happens during the pause?

![Two routes through Opensky. Local speech recognition starts during the pause and either runs a built-in action or asks a model. Gemini Live streams audio and samples the screen while acting.](voice-paths.svg)

The [speech detector](../app/speech.js) works in 20 ms blocks. On the local speech path it needs 13 quiet blocks, 260 ms, to end a command. Six blocks in, it can start Whisper. That gives transcription **140 ms** to run while the detector waits for the rest of the pause.

**What you’ve said so far decides how long it waits.** If the words are a whole command that runs on this computer, such as “scroll down”, “open Chrome” or “new tab”, it goes straight to the desktop controller after those 260 ms. Anything else could be half a sentence, so Opensky waits for **1.2 seconds** of quiet before it takes the model route. Go on within that time and it stays one request. That includes “click”, typing and keys such as Return, because “click” is often followed by what to click. The bar keeps listening during the pause, with **Stop** in reach, and nothing goes to an AI until it’s over.

If you keep talking, Opensky discards the early transcript. It starts one ahead of the 260 ms at most twice per utterance, only on clips up to three seconds long. Otherwise it starts when they’re over. If your computer needs 0.3 seconds or more for a clip, Opensky shows no previews, so nothing holds up the final transcript. Above 0.6 seconds it also starts early only once. A short noise doesn’t restart the wait. Stop cancels pending work. Whisper can still mishear a command, so stay at the keyboard.

**A quiet block is quiet compared with the room.** The detector keeps the last three seconds of sound levels. A block counts as speech if it’s above a fixed level and at least three times as loud as the quietest moments in those three seconds. It never asks for more than clear speech, so a spoken “stop” still gets through in a very loud room. Only a room about as loud as speech itself needs more, 1.7 times its own level. Without that, a steady fan above the fixed level never lets a request end.

**A sound during a request only stops it if there are words in it.** Transcription starts about 0.25 seconds after the sound does. Until there’s an answer, the running request doesn’t start another step.

If the AI gets a voice clip directly, Opensky has no words to look at. It waits for 1.2 seconds of quiet, or 0.9 seconds with ChatGPT’s **Fast** mode.

[OpenAI’s Skydive](https://openai.com/index/meet-skydive/) streams voice and screen video while it acts. In Opensky, [Gemini Live](../app/gemini.js) comes closest. The microphone stays live, background samples go out about once a second when the screen changes, and tool feedback can include a fresh image. The [ChatGPT route](../app/codex.js) uses a screenshot when the model needs one. A change between samples can cost time. The local scrolling shortcut avoids that wait entirely.

## How I measured it

I played “Scroll down” and “Scroll up” in real time through the voice pipeline, alternating directions. I used two generated clips, one per direction. Each run started on the green middle section of a three-color page. The controller sent a wheel event to a hidden Electron window. The test checked both the expected new color at the edge of the page and the direction of the document’s scroll position.

| Connection | First action, median | First changed pixels, median | Range | Correct |
| --- | ---: | ---: | ---: | ---: |
| [Whisper with ChatGPT connected](benchmarks/scroll-chatgpt.jsonl) | 260.5 ms | 266 ms | 265–269 ms | 10/10 |
| [Whisper alone](benchmarks/scroll-local.jsonl) | 260.45 ms | 267 ms | 262–271 ms | 10/10 |

Both medians fall in my **200–300 ms** target range for a familiar voice shortcut. Every warm trial finished in under 300 ms. The 1 ms gap is too small to prefer one setup. The pause itself takes about 260 ms.

- **Start** is delivery of the last loud 20 ms block. **Finish** is the first matching paint event in a 500 × 352 offscreen window set to 60 fps. Each log retains a separate warm-up trial, excluded from the table.
- **Machine** was an Apple M3 Max with 48 GB of memory, macOS 27.2.1 and Electron 45.7.0. I used the [speech code at 28cee97](https://github.com/saadkamal/opensky/tree/28cee97/app), macOS Samantha, 16 kHz mono PCM, English, multilingual Whisper `base` and [whisper.cpp](https://github.com/ggml-org/whisper.cpp/tree/96ec4d9823e9d0211944172da35f9f29134af990) with four threads.
- **Limits** include repeated synthetic clips, a warm server and a single machine. The test skips microphone hardware, OS input injection, other applications and physical display scanout. It fails on a screenshot request or a remote model turn. The signed-in test includes an account check and session setup outside the timed section.

[OpenAI’s visual reaction test](https://openai.com/index/meet-skydive/) starts when new information appears on screen and ends at a click. A full desktop task can require many such decisions. The scroll timings above answer a different question and can’t establish a speed advantage over [Skydive](https://learn.chatgpt.com/docs/features/skydive).

## How well it hears

See the [English voice benchmark](voice-recognition.md#results-on-apple-silicon) for the current model comparison, exact commands, critical details and human recordings. The earlier streaming tests below include the time it takes to decide you’ve stopped talking.

On a Mac, [this test](../scripts/check-voice.js) streams 16 spoken requests in two macOS voices through the voice pipeline and the packaged speech server, at the speed of a microphone. It adds room noise to the audio and plays noises while a request is under way. Nothing is recorded or sent. Use the helper built for this checkout. Each request now has its own repeatable noise samples. Compare the audio hashes before comparing builds.

```sh
npm run whisper
npm run test:voice
```

| Room | 0.9.9, requests that ended | 0.9.10, requests that ended | 0.9.10, every word right | From the end of speech |
| --- | ---: | ---: | ---: | ---: |
| Quiet | 32 of 32 | 32 of 32 | 25 | 0.91 s |
| Fan | 0 of 32 | 32 of 32 | 21 | 0.80 s |
| Loud fan | 0 of 32 | 32 of 32 | 15 | 0.69 s |
| Hum | 0 of 32 | 32 of 32 | 25 | 0.72 s |

While Opensky worked on a request, 12 of 15 doors, coughs and similar noises stopped it in 0.9.9. In 0.9.10, 1 or 2 of 15 do, when Whisper hears a word in one. All 32 spoken corrections still interrupted. These are synthetic voices and noises on one Mac, measured on 22 December 2026. The Mac was busy with other work during the last run. A wrong word doesn’t always matter, because the AI is told that words can be misheard.

### Which language you speak

On **Automatic**, the small speech model has to find out the language first. For a short request it often gets that wrong: it took “Abre Chrome” for Polish and “Baja un poco” for Korean. Since 0.9.13, Opensky expects the languages your computer is set to, and gives the model common computer words in five languages.

I had 40 macOS voices say four built-in examples each, or up to nine in English, once in a quiet room and once with a fan. The table shows how many letters were wrong in the text, on a computer set to that language.

| Language | 0.9.12 | 0.9.13 |
| --- | ---: | ---: |
| Spanish | 22% | 14% |
| Portuguese | 32% | 22% |
| German | 48% | 34% |
| Hungarian | 50% | 22% |
| Japanese | 16% | 7% |
| Korean | 67% | 37% |
| Hindi | 100% | 46% |
| All 26 languages without English | 42% | 32% |
| English | 11% | 8% |

French, Arabic and Turkish got 2 to 4 points worse, and Bengali stayed unusable. On an English computer the other languages came to 41%. English requests with a fan in five accents had 12% wrong words instead of 18%, and 6% instead of 8% in a quiet room. English took no longer than before. Another language takes one more reading when you switch to it.

These are synthetic voices on one Mac on 24 December 2026.

The version after 0.9.18 changes three things. English counts for three times as much as other foreign languages on every computer, because an accent can make it sound like Hindi or Malay. French and Chinese get common computer words too. The Chinese ones also tell the model which characters you read. Without them it wrote traditional characters for everyone.

| Wrong letters | 0.9.18 | Now |
| --- | ---: | ---: |
| English from India, Britain and Australia | 13% | 9% |
| French | 15% | 12% |
| Chinese, simplified characters | 55% | 8% |
| Chinese, traditional characters | 16% | 8% |

Arabic, Hindi, Japanese and Korean stayed the same. On a computer that is only set to English, Hindi got worse, from 30% to 37% with the only voice I have. Adding Hindi to the computer’s languages or choosing it in Settings avoids that.

**A cough isn’t a request.** With common words as a hint, the model finds words in noise, most often in Japanese. I played 40 doors, coughs, keyboards and cutlery sounds with a language chosen in Settings, and counted how many became words.

| Noises that became words, of 40 | 0.9.18 | Now |
| --- | ---: | ---: |
| Japanese | 29 | 0 |
| French | 32 | 0 |
| Arabic | 25 | 5 |
| Hindi | 19 | 0 |
| Korean | 14 | 0 |

A voice repeats itself 80 to 400 times a second, and a door doesn’t. If a sound has no voice in it, Opensky reads it again without the hint, in these languages and in Chinese. It counts only if there are words then too, and they’re similar. Whispered requests still get through. I tested that with 65 of them, made from the same voices, and only lost some that 0.9.18 turned into nonsense.

I measured this on the same Mac on 28 December 2026, also with synthetic voices and made-up noises. If Opensky often mishears you, choose your language under **Settings → Voice → Language**.

## Run the test

To inspect the published data without a microphone, model, key or network connection, run `npm run results` from the Opensky checkout.

For a fresh run, [start Whisper](#start-whisper), then in a second terminal use the [Opensky source checkout](../README.md#build-from-source).

```sh
npm ci
npm run test:scroll
npm run test:scroll -- --chatgpt
```

The last command also needs Codex signed in with a ChatGPT account that offers `gpt-6.1-terra`. The local command needs only Whisper. On macOS the [test script](../scripts/check-scroll.js) generates the speech. On other systems set `OPENSKY_TEST_CLIPS` to a directory containing `up.pcm` and `down.pcm` with the two spoken commands. Use raw mono signed 16-bit little-endian PCM at 16 kHz, up to ten seconds per clip.

The JSON lines report `whisperMs` when transcription starts, `actionMs` at dispatch and `paintMs` at the first matching paint, all relative to the same audio block. Look at the warm trials in both directions and count misses as well as elapsed time.
