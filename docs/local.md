# Run Opensky locally

**On a Mac or Windows PC, choose Keep it on this Mac or this PC in setup.** Opensky downloads a vision model once, 1.9 GB, and runs it together with the speech recognition that’s already included. There’s nothing else to install, no account, no API key and no charge. After that it works with the internet disconnected.

On Windows the private AI runs on the processor, not the graphics card, so it needs more time than on a Mac. A PC with an ARM processor uses the same download, which includes ARM programs for both. If it seems stuck, type `open Notepad`. That runs without an AI. If it works, wait for the AI’s first answer, because loading the model takes longest.

The rest of this page is for Linux, or for running a model of your own with **Ollama**, [MonstarX Studio](https://github.com/saadkamal/monstarx-studio) or **Rapid-MLX**. Those servers run separately from Opensky. Choose one and connect it with **Connect your own server**.

## Ollama

1. Install [Ollama](https://ollama.com/download), disable its cloud features and start it. Keep the server on this computer.
2. Run `ollama pull qwen3-vl:2b-instruct`. This was the quickest model in my [pointing test](latency.md#local-models).
3. In setup, or under **Settings → Your AI → Switch**, choose **Connect your own server** and enter `http://localhost:11434/v1`. Press **Connect**, pick the model and press **Continue**. Try `point to the mute button` while the call controls are visible. This phrasing draws a label. It won’t click a guessed coordinate.

On this computer or your local network, **Connect** asks for the list without asking the server to load a model. **Continue** sends just the model you picked a tiny test picture. If it can’t identify the colors, choose another model. If yours isn’t listed, type its name and press **Connect** to test it directly. For speech on Linux, add Whisper below.

I’d try [Qwen3-VL 2B Instruct](https://ollama.com/library/qwen3-vl:2b-instruct) first. It placed the marker inside all seven controls in my [screenshot test](latency.md#pointing-at-controls). [4B Instruct](https://ollama.com/library/qwen3-vl:4b-instruct) matched that result and took longer. Gemma 3 4B found one of seven. Check the labels in your own apps before asking a model to click. These results cover seven images and say little about longer tasks.

## MonstarX Studio

1. Open [MonstarX Studio](https://github.com/saadkamal/monstarx-studio) on Mac or Windows. Load a model that accepts pictures. I tested **Qwen4 35B-A3B 4-bit** on Apple silicon. Leave network sharing off.
2. Keep the local API on port `8080`. In Opensky choose **Connect your own server** and enter `http://localhost:8080/v1`. Check that you see the model you loaded. If you change models in Studio, connect again here too.
3. Press **Continue** and try `highlight the Save button`. For a first test, use a window with sample data.

For fast responses, keep Qwen4 in memory if it fits. In the latest Studio source the 10 GB Memory Saver preset can also read screenshots with compatible Qwen4 weights. It was much slower on my Mac. The 5 GB preset is for text. With Studio 0.6.0, switch Memory Saver off for images.

## Rapid-MLX

1. On a Mac with Apple silicon, install [Rapid-MLX](https://github.com/raullenchai/Rapid-MLX) with `pip install rapid-mlx` and run `rapid-mlx --no-telemetry serve qwen3.5-4b-4bit --port 8000`. Official Rapid-MLX builds send anonymous usage metadata by default; `--no-telemetry` turns that off for this run only, without changing your saved preference, so screenshots and requests stay on your Mac. This Qwen3.5 model reads screenshots and returns tool calls. With `--port` set, the server exits instead of moving to another port when 8000 is busy, so check that startup succeeded and that `http://127.0.0.1:8000/v1/models` lists the model before you continue. If you pick another port, use it in the base URL and the models URL below.
2. In Opensky choose **Connect your own server** and enter `http://127.0.0.1:8000/v1`. Pick `mlx-community/Qwen3.5-4B-MLX-4bit`, the ID listed at `http://127.0.0.1:8000/v1/models`. Leave the key blank.
3. Save and try `highlight the Save button`. For a first test, use a window with sample data.

## Follow-up questions about the conversation

After an answer, try “What did I just ask?” or “No, I meant the second suggestion. Why is it faster?” In English, Opensky can answer explicit questions about the conversation and corrections using the recent dialogue without adding a new screenshot or control labels. It keeps up to four exchanges while the same client is open. A question like “Which button is selected?” still uses a fresh screen.

This applies to your own server, Vercel AI Gateway, OpenRouter and TrustedRouter, typed or spoken. It does not change a live conversation. The company or server you chose still receives the question and conversation history.

## Add voice with Whisper

Once you’re listening with Whisper, you can say “Stop” on its own to end what Opensky is doing. It keeps listening, so you can say what you want instead. Say “Stop” again to end listening, or “Stop listening” to do both at once. “Stop, please”, “Never mind”, “停止” and “중지” also work, and “Fill that in. Stop!” takes that request back. Wait for the normal pause at the end of your sentence. To stop immediately, or when a live model hears you directly, press **Stop**. During a spoken approval, “Stop” declines the pending action.

**The app includes Whisper.** There’s nothing to install or start. Opensky runs it when you first use voice and stops it when you quit. While it’s in use, your audio stays on this computer. A live conversation sends your voice to that AI instead. Check **Settings → Voice** before you speak. It shows who hears you.

The rest of this section is for running your own speech server, for example to try the larger `small` model. Set `OPENSKY_WHISPER_PORT` to use it in place of the included one.

**If you set up Opensky on Linux in 0.9.20 or earlier**, your own server on port 8178 goes on as before while it’s running. Stop it to use the included one.

**If non-English speech comes out as English with your own Whisper server**, check which model file the server loaded. `ggml-base.en.bin` is English-only. Use the multilingual `ggml-base.bin` instead and restart the server. Choose the language you’re speaking under **Settings → Voice → Language** to check recognition before trying **Automatic** again.

**On Omarchy or Arch Linux**, there’s nothing to build. Install the ready-made package, download the `base` model (148 MB) and start the server:

```sh
sudo pacman -S whisper-cpp
curl -L -o ~/ggml-base.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin
whisper-server --port 8178 --model ~/ggml-base.bin
```

Install the package with `pacman`. If you only unpack it into a folder, `whisper-server` can’t find its parts in `/usr/lib/ggml` and stops with `GGML_ASSERT(device) failed`.

**On other systems**, use the setup below.

I added two optional servers to the [Studio source tree](https://github.com/saadkamal/monstarx-studio/blob/main/docs/opensky.md). You can run either from a terminal without installing the Studio desktop app. They’re separate from the Studio 0.6.0 downloads. For the setup scripts you’ll need Node.js 22.18+ or 24, CMake, a C++ toolchain, curl and tar. I tested the builds on Apple silicon, and Whisper on Ubuntu 24.04 and Arch Linux too. The other Windows and Linux builds still need testing.

```sh
git clone https://github.com/saadkamal/monstarx-studio.git
cd monstarx-studio
npm run setup:opensky -- whisper
npm run opensky -- whisper
```

Setup builds whisper.cpp and downloads the multilingual `base` model (148 MB). If you already have `base.en`, stop the server, update the Studio checkout and rerun setup. The English-only file stays on disk. The updated helper uses the multilingual model on the next start.

Start with `base` for faster transcription, especially on a CPU. If Whisper often mishears short commands, try `small` (488 MB). In the [12-command test](benchmarks/whisper.md), `small` matched 10 shortcuts and `base` matched 8. Your microphone, language and hardware can change the result.

To switch, stop the server, run `npm run setup:opensky -- whisper --small`, then restart it with `npm run opensky -- whisper`. Repeat without `--small` to switch back.

Leave the server running, set `OPENSKY_WHISPER_PORT=8178` and open Opensky again. If you chose to type during setup, turn on **Settings → Voice → Voice**.

**If you use ChatGPT, check Settings → Voice → Turn speech into text on this computer.** While it’s off, ChatGPT can receive your voice clips even with Whisper running. Set your language under **Settings → Voice → Language**, or use **Automatic**. If Whisper doesn’t know your language, type instead or use a live conversation.

Try “scroll down” in a test window. Requests that need to see the screen go to the AI you chose, as text with a screenshot. [Who receives what](../SECURITY.md#what-leaves-your-computer)

**If a spoken command feels slow**, try typing the same [built-in command](commands.md) first. A match like “scroll down” runs locally. If Whisper hears different words, Opensky may ask the vision model instead. With a cloud model, an action and a follow-up check of the updated screen can take two network round trips after transcription.

Whisper can mishear you. A spoken command can click or type as soon as it’s recognized. Press **Stop** or say “Stop listening” when you’re done.

**If voice seems stuck**, press **Stop** and type `label Hello`. If the label appears, try speaking again. The bar shows **Starting voice…** until it can hear you. Check for a microphone prompt if it stays there.

If the microphone disconnects or stops delivering audio for five seconds, Opensky ends the session and releases screen sharing. A quiet room is fine. If Whisper receives audio but can’t recognize a command, Opensky keeps listening and lets you try again or type it.

If voice can’t start, the bar says why and offers **Try again** or **Type instead**. An address like `127.0.0.1` is on your computer, not a download link.

On Windows, if the bar keeps focus when voice starts, Opensky briefly hides it and shows it again without activating it. If Opensky cannot confirm that focus returned to the intended window, it pauses before opening the microphone. Select the target window and try again. Returning to the bar during a command still pauses it.

### Using Whisper with a ChatGPT subscription

Choose **Use ChatGPT** in setup and sign in. Then look at **Settings → Voice → Turn speech into text on this computer**. While it’s on, the sound stays with you. While it’s off, ChatGPT gets a voice clip of each request, if the model understands speech. It starts on. If it was off in an earlier version, it’s still off. On Linux it started off up to 0.9.20. Try “scroll down”, “a little more” or “new tab”. These run on your computer without sending a screenshot. Try “what does this error mean?” and ChatGPT receives the text and a screenshot. Your usual plan limits apply.

Whisper can start on a short command during the pause at the end. If you keep talking, Opensky discards that attempt. Press Escape to stop. If Whisper goes offline, you can still type.

[See my setup with Terra and rerun the scroll benchmark](fast-voice.md#run-the-test).

## MiniCPM Live

**This can’t be chosen in the new setup.** If you connected MiniCPM Live in an earlier version, it keeps working and these steps still apply. If you’d like it back in setup, [tell us how you use it](https://github.com/saadkamal/opensky/discussions).

MiniCPM-o 4.5 takes both microphone audio and images. It works on its own, without Whisper, Ollama or a second language model. MiniCPM Live answers in text. Its replies can’t click or type. You can still type [built-in commands](../README.md#local-commands) yourself.

From the Studio checkout above, run these commands.

```sh
npm run setup:opensky -- minicpm
npm run opensky -- minicpm --memory-saver
```

The model files total about 6.8 GB. Allow extra space for the build. For repeated sessions you can omit `--memory-saver` to keep the model loaded between connections. In a current source build of Studio, **Settings → Advanced → Opensky** also has Load and Unload controls for both servers. Choose one way to start each server.

Start listening and ask “What color is the button now?” as you switch windows. Opensky sends one second of audio and one JPEG at a time, including during silence. **Stop** closes the session. In Memory Saver this releases the model. Stop the terminal server with Ctrl+C when you’re finished.

## Local services and privacy

| Service | Default address | Port override in Opensky |
| --- | --- | --- |
| Ollama | `127.0.0.1:11434` | `OPENSKY_OLLAMA_PORT` |
| MonstarX Studio | `127.0.0.1:8080` | `OPENSKY_STUDIO_PORT` |
| Whisper | `127.0.0.1:8178` | `OPENSKY_WHISPER_PORT` |
| MiniCPM | `127.0.0.1:9060` | `OPENSKY_MINICPM_PORT` |

If Ollama listens on port 11435, enter `http://localhost:11435/v1` under **Connect your own server**. For an existing Ollama connection from Opensky 0.8, set `$env:OPENSKY_OLLAMA_PORT = '11435'` in PowerShell, then start Opensky from that same session.

Overrides change the client port only. Use trusted local services. Loopback keeps traffic on this computer, but other programs on it could impersonate a service. Opensky rejects redirects and requires Studio’s restricted MiniCPM build. That server uses temporary media files. An interrupted process can leave files behind. [Read the privacy notes](../SECURITY.md) before sharing a sensitive window.

If the model list is empty, start the server and refresh the connection. If you see **Text only**, check Whisper. For MiniCPM, unload other large models and give the first connection time to load the weights. No local route automatically falls back to a cloud provider.
