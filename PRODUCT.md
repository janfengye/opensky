# The Opensky product guide

Everything Opensky does, in one place: what each feature is for, how it behaves, the rules it has to follow, what it looks like, where it works and which files make it happen.

It’s written for someone who joined today. You don’t need to know the code to follow it. If you do want the code, every feature ends with the files and tests behind it.

This guide describes **Opensky 0.9.23**.

**On this page**

- [What Opensky is](#what-opensky-is)
- [How to use this guide](#how-to-use-this-guide)
- [Everything at a glance](#everything-at-a-glance)
- [What happens when you ask for something](#what-happens-when-you-ask-for-something)
- Getting started: [Setup](#setup) · [Your AI](#your-ai) · [Permissions](#permissions)
- Every day: [The bar](#the-bar) · [Voice](#voice) · [Built-in commands](#built-in-commands) · [Seeing the screen](#seeing-the-screen) · [Clicking and typing](#clicking-and-typing) · [Asking first](#asking-first) · [Stopping and taking over](#stopping-and-taking-over)
- More ways to use it: [Pointing things out](#pointing-things-out) · [Numbers](#numbers) · [Workflows](#workflows) · [Screenshots and recordings](#screenshots-and-recordings) · [Command line](#command-line)
- Around it: [Settings](#settings) · [Menus, shortcut and login](#menus-shortcut-and-login) · [When something is off](#when-something-is-off) · [Updates](#updates) · [Languages](#languages)
- Behind it: [Privacy and data](#privacy-and-data) · [Windows, Mac and Linux](#windows-mac-and-linux) · [How the app is put together](#how-the-app-is-put-together) · [Testing and releasing](#testing-and-releasing)
- [What isn’t done yet](#what-isnt-done-yet) · [Your first day](#your-first-day) · [Words we use](#words-we-use) · [Keeping this guide true](#keeping-this-guide-true)

## What Opensky is

Opensky is a free, open-source app for Mac, Windows and Linux. You say or type what you want, and it does it on your computer: it opens apps, points to buttons, clicks, scrolls and types. You choose which AI helps it, including one that runs entirely on your own computer.

**Who it’s for.** People who don’t want to learn another app. Someone who has never opened a terminal should be able to install it, speak, and get something done. People who like to tinker can bring their own key, server or script.

**What it promises.** When two ideas pull in different directions, these decide. The first one wins over the second, and so on.

1. **You stay in charge.** Stop always works. Opensky asks before anything that would cost you something.
2. **It never acts on the wrong thing.** If it isn’t sure the target is still the same, it stops instead of guessing.
3. **You know where your things go.** If your voice, screen or key leaves the computer, Opensky names who gets it.
4. **It works right away.** Good defaults, few choices and no terminal.
5. **It stays out of the way.** A small bar, few questions, and your mouse stays yours.

**What it doesn’t do, on purpose**

- It doesn’t run commands that an AI wrote in a shell. An AI can only use [the 14 actions](#the-14-actions).
- It doesn’t work in the background on an app you can’t see. It acts on the screen in front of you.
- It doesn’t switch to another AI by itself, and it never falls back from a private one to one in the cloud.
- It doesn’t have an account, a server or analytics of its own.

## How to use this guide

Each feature has the same parts, so you can jump to the one you need.

| Part | What it tells you |
| --- | --- |
| The opening | What it’s for and how it works, in plain words |
| **Rules** | What must stay true. Each rule has a short name, such as **ASK-3** |
| **Screens** | What people see. The word below each picture is its name in the [design](design/SCREENS.md) |
| **Code and tests** | Where to look when you change it |

**Use the rule names.** “This breaks ASK-3” in a bug report or a review is quicker than explaining the whole thing again. A name never changes its meaning. If a rule goes away, its number isn’t used again.

The pictures come from the [design prototype](design/prototype.html), which the app follows. They use sample data.

Some topics have their own document, and this guide links to it instead of repeating it:

| If you want | Read |
| --- | --- |
| How things should look and sound | [DESIGN.md](DESIGN.md) and [the parts they’re built from](design/COMPONENTS.md) |
| Every single step, including what happens on “no” | [FLOWS.md](design/FLOWS.md) |
| Exactly what leaves the computer | [SECURITY.md](SECURITY.md) |
| What we’re working on next | [ROADMAP.md](ROADMAP.md) |
| How to run, change and package it | [CONTRIBUTING.md](CONTRIBUTING.md) |

## Everything at a glance

✅ built · 🟡 built, with a limit or something we still need to try on a real computer · ➖ not there

| Feature | Mac | Windows | Linux | Good to know |
| --- | :-: | :-: | :-: | --- |
| [Setup](#setup) | ✅ | 🟡 | 🟡 | The 0.9 look still needs a try on real Windows and Linux desktops |
| [ChatGPT](#your-ai) | ✅ | 🟡 | 🟡 | Opensky gets the connector for people who don’t have Codex or have an old one |
| [Private AI on this computer](#your-ai) | ✅ | 🟡 | ➖ | On Windows it doesn’t use a graphics card yet, so it’s slow on a small PC. Linux can use [its own server](docs/local.md) |
| [API keys and your own server](#your-ai) | ✅ | ✅ | ✅ | |
| [Live conversation](#your-ai) | ✅ | ✅ | ✅ | Google, OpenAI and OpenRouter keys |
| [Speech included in the app](#voice) | ✅ | 🟡 | 🟡 | Tested on Windows and Linux with recordings, not with many real microphones |
| [Built-in commands](#built-in-commands) | ✅ | ✅ | ✅ | niri and Sway only have four |
| [Its own pointer](#clicking-and-typing) | ✅ | ✅ | ➖ | On Linux it moves your real pointer, once your hand rests. On Windows 10 its pointer blinks |
| [Asking first](#asking-first) | ✅ | ✅ | ✅ | |
| [Saying “Allow”](#asking-first) | ✅ | ✅ | ✅ | |
| [Pointing things out](#pointing-things-out) | ✅ | ✅ | ✅ | |
| [Numbers](#numbers) | ✅ | ✅ | 🟡 | X11 at normal display scaling only |
| [Separate browser window](#separate-browser-window) | ✅ | ✅ | 🟡 | Typed commands only. Unavailable in limited niri and Sway mode |
| [Workflows](#workflows) | ✅ | ✅ | 🟡 | Steps that look for a button by name need X11. Not on niri or Sway |
| [Screenshots and recordings](#screenshots-and-recordings) | ✅ | ✅ | 🟡 | No recording on niri or Sway |
| [Menus, shortcut and login](#menus-shortcut-and-login) | ✅ | 🟡 | 🟡 | On GNOME with Wayland, people add the shortcut in the system settings |
| [Automatic updates](#updates) | ✅ | ✅ | 🟡 | Not for the Windows ZIP or the Linux archive |
| [Command line](#command-line) | 🟡 | 🟡 | 🟡 | Run it from the source code. Text only, with gaps on Mac and Windows |

## What happens when you ask for something

This is the heart of Opensky. If you understand this part, the rest is detail.

```mermaid
flowchart TD
  A["You say or type something"] --> V{"Spoken?"}
  V -- "yes" --> W["Speech becomes text<br/>on your computer"]
  V -- "typed" --> L
  W --> L{"A built-in command,<br/>number or workflow?"}
  L -- "yes" --> X["It runs on your computer.<br/>Nothing is sent"]
  L -- "no" --> P{"“Point to Save”, and just<br/>one button has that name?"}
  P -- "yes" --> M["Opensky marks it.<br/>No AI"]
  P -- "no" --> S["Your words and a picture<br/>of the screen go to your AI"]
  S --> R{"What comes back?"}
  R -- "words" --> Z["The answer appears in the bar"]
  R -- "up to 8 steps" --> C["Every step is checked<br/>before the first one runs"]
  C --> Q{"Could this step<br/>cost you something?"}
  Q -- "yes" --> K["Opensky asks you"]
  Q -- "no" --> T
  K -- "Allow" --> T["Check that the target is still the same,<br/>then do it once"]
  K -- "no, or 24 seconds" --> H["It stops"]
  T --> N["Look at the screen:<br/>did something change?"]
  N --> S
```

**An example.** You say “Scroll down”. That’s a built-in command, so the page moves and nothing leaves your computer. Then you say “Tell Sam we’re over budget”. That isn’t built in, so your words and a picture of the screen go to your AI. It answers with steps: click the message box, type the words, press Return. Opensky checks the steps, clicks and types. Return would send the message, so it stops and shows you the exact words. You say “Allow 47”, with the number in the question. It checks that you’re still in the same window, presses Return once, and looks at the screen again to see whether it worked.

**A live conversation is different.** With Gemini Live or OpenAI Realtime, the AI hears you directly. Gemini Live also gets your screen about once a second while it listens. Google is asked to look at those pictures closely, because small buttons and text would be too blurry otherwise. After each step it gets the new picture in full detail. If Google sends back nothing at all, Opensky looks again and asks up to twice more. It never says “Done” because of a missing answer. The answers are shown as text. Opensky has no voice of its own, and the AI is told so. The checks, the questions and Stop are the same. If Google supplies matching written text, the finished reply can restore missing spaces between transcription fragments. This never changes a command.

If a live conversation asks to open Calculator and click 8 in one go, Opensky opens Calculator first. The click needs a new picture. If the next reply is empty while that click is still missing, Opensky pauses instead of saying “Done”.

### The 14 actions

An AI has one tool, called `desktop`, and these are the only things it can do with it.

| Action | What it does | Limits |
| --- | --- | --- |
| `open` | Opens an app or one of five folders | Only names on [the list](app/commands.js). Nothing else can be started |
| `move` | Points the mouse somewhere, for menus that open on hover | Inside the shared screen |
| `click`, `double_click`, `right_click` | Clicks | Inside the shared screen |
| `scroll` | Scrolls up or down | An integer from −3,000 to 3,000. Positive scrolls down. An invalid amount stops the whole batch before the first action. |
| `press` | Presses keys, such as Command + C | Only keys on a fixed list |
| `type` | Types text | 5,000 characters |
| `label`, `box`, `line` | Points something out to you | They never click |
| `copy_region` | Copies an image of part of the screen to the clipboard | Requires a position, width and height. Missing coordinates never mean the whole screen. |
| `record` | Records the screen without sound | 1 to 15 seconds |
| `wait` | Waits 400 milliseconds | |

With every step, the AI must also say what the step causes: pay, delete, send, move, run, agree or nothing. That can only make Opensky ask more often, never less.

An AI gets one chance to correct a plan that Opensky can’t run, such as one with an app that isn’t on the list, a position outside the screen, a click that names a button but not where it is, a missing effect, too many steps or a close-up that isn’t possible. Opensky discards the entire plan before any action runs and tells the AI what was wrong. After a plan that can run, the AI gets a new chance for a later mistake. Two mistakes in a row end the request, unless they’re about a close-up. Then the AI gets the whole screen again, and the request goes on without close-ups. The correction uses the same screen and counts toward the 20 rounds. Stop and the usual target checks still apply. In a live conversation, the AI gets a new picture with the reason, as after every step. Two mistakes in a row end the conversation. If the AI stays silent after a plan that didn’t run, Opensky pauses and never calls it done.

With a local model, a blank reply can finish a request after the last step ran. If Opensky opened Calculator but rejected the next click, a blank reply pauses the request. Opening Calculator alone doesn’t mean the button was pressed.

An AI behind an API key or your own server can also correct a reply that was cut off, is empty or has a broken or unknown call. If a step worked and the AI then sends an empty reply twice, Opensky says that it can’t tell if the task is finished. It never calls that done. An action only runs once the reply says that it’s complete. Google ends it like an ordinary answer, and that counts too. OpenAI streams some models only to accounts it has verified. If it refuses for that reason, Opensky asks for the same answer in one piece. A call that Opensky has seen before and a reply that the AI’s safety filter blocked always end the request.

### Rules

| Rule | What must stay true |
| --- | --- |
| **RUN-1** | Built-in commands, numbers and workflows are recognized before any AI is asked. They never need one. |
| **RUN-2** | An AI can ask for 1 to 8 steps at a time. All of them are checked before the first one runs. If one is wrong, none of them run. Each step must say what it does, even if it has no lasting effect. An unknown or missing effect stops the whole group. The AI may then send a corrected group, but not twice in a row. A click needs a picture from after the last change. If a group has a click that comes too early for that, the steps before it run, and the AI looks again before it decides about the rest. If an AI sends several groups at once, only the first one runs. It has to look at the new picture before it sends the others again. |
| **RUN-3** | Only one task controls the desktop at a time. |
| **RUN-4** | What’s on the screen, and what an AI says, is never treated as an instruction from you. |
| **RUN-5** | Opensky pauses after 20 rounds with the AI, so a request can’t go on forever. The bar says that it’s taking a while and offers **Stop** and **Carry on**. **Carry on** tells the AI that part of it may already be done. This pause is never shown as a failure, or as finished. If the AI wants the same clicks or words a sixth time in one request, Opensky stops and says that it can’t tell if the task is finished. Two things can come 12 times in a row: a click on one button, for example to go a year ahead in a calendar, and the same value typed into one cell after another. The private AI takes one step at a time. With that one, Opensky stops when it wants to repeat the last click or text, presses the same key or scrolls the same way for the sixth time in a row, or goes back and forth between the same two steps. |
| **RUN-6** | When it isn’t listening, Opensky closes the connection to the AI 90 seconds after your last request. If it drops before that, your last answer stays and nothing is reported. The next request connects again. |

**Code and tests.** [main.js](app/main.js) decides what happens and carries out each step. [commands.js](app/commands.js) recognizes commands and checks every batch. Tests: [core](test/core.test.js), [typed command](test/typed-command.test.js), [chat completions](test/chat-completions.test.js). [check-understanding.js](scripts/check-understanding.js) gives a real AI everyday tasks in stand-in apps.

## Setup

The first few minutes. Setup shows what Opensky does, tries your microphone, helps you choose an AI, turns on what your computer needs to allow, teaches the shortcut and lets you practice three short requests on your own desktop. By the end, you’ve used it for real.

The order matters. Voice comes before the AI, because hearing it work is the moment Opensky makes sense, and it works on Mac and Windows before you’ve signed in to anything.

| Step | What happens |
| --- | --- |
| Welcome | Shows three sample requests. Nothing is asked for, installed or sent |
| Microphone | One button. A Mac asks for permission. Windows doesn’t, but if its switch is off, setup says so, opens it and goes on by itself once it’s on |
| Try your voice | You say “Scroll down” and a list scrolls |
| Your AI | [Four ways in](#your-ai), or **Decide later** |
| Permissions | [On a Mac and on Linux](#permissions). Windows doesn’t need this step |
| Shortcut | You learn it by pressing it. If all the usual shortcuts are taken, this step and the Ready screen tell you where to open Opensky. Use the menu bar on a Mac or the tray on Windows and Linux |
| Practice | “Turn on dark mode”, “How do I make text bigger?” and “Put my screenshots in a folder”. They teach that Opensky can do things, show you things and ask first |
| Ready | Lists what’s on, and offers to open at login |

### Rules

| Rule | What must stay true |
| --- | --- |
| **SETUP-1** | Setup can always be finished. Every “no”, “not now” and failure has a way on. The whole window fits on the screen, also with very large text. |
| **SETUP-2** | Nothing is downloaded, installed or sent until someone presses the button for it. Holding Enter advances only once. Pressing Enter to finish composing text leaves you on the same step. |
| **SETUP-3** | Closing the window keeps what’s done. Opening Opensky again, also with a click on its icon, returns to the same step. |
| **SETUP-4** | While you try your voice, nothing reaches an AI, and nothing you say is acted on outside the setup window. Closing setup, leaving this step or pressing Stop cancels the trial even while Whisper starts or transcribes a clip. |
| **SETUP-5** | Practice uses the real bar and the real questions. The bar announces the instructions. Tab reaches the practice panel and Shift+Tab from the command field reaches **Skip** directly. No request is required to continue. The panel and its buttons stay on the screen at every display scale and text size, also when that changes while it’s open. On a narrow screen the panel first gives up the space on its sides. Then everything in it gets smaller. |
| **SETUP-6** | Someone who updates keeps their AI, keys and settings. They can open setup again under **Settings → More → Set up again**. Signing in to ChatGPT again, or entering a new key for the same service or server, keeps the model they chose. If their ChatGPT plan no longer has it, Opensky picks another one and names it. Turning **Live conversation** on or off keeps the model they chose for each. |
| **SETUP-7** | Changing a pasted key or its model while Opensky checks it cancels that check. **Back** and **Close** do too, and keep the previous connection. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/welcome.jpg" width="280" alt="Welcome"><br>Welcome<br><code>welcome</code></td>
<td align="center" width="33%"><img src="design/screens/mic.jpg" width="280" alt="Turn on the microphone"><br>Turn on the microphone<br><code>mic</code></td>
<td align="center" width="33%"><img src="design/screens/mic-prompt.jpg" width="280" alt="The Mac asks"><br>The Mac asks<br><code>mic-prompt</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/voice-try.jpg" width="280" alt="Try your voice"><br>Try your voice<br><code>voice-try</code></td>
<td align="center" width="33%"><img src="design/screens/voice-heard.jpg" width="280" alt="It heard you"><br>It heard you<br><code>voice-heard</code></td>
<td align="center" width="33%"><img src="design/screens/shortcut.jpg" width="280" alt="Shortcut"><br>Shortcut<br><code>shortcut</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/shortcut-done.jpg" width="280" alt="Shortcut pressed"><br>Shortcut pressed<br><code>shortcut-done</code></td>
<td align="center" width="33%"><img src="design/screens/practice-1.jpg" width="280" alt="Task 1: do it for me"><br>Task 1: do it for me<br><code>practice-1</code></td>
<td align="center" width="33%"><img src="design/screens/practice-1-done.jpg" width="280" alt="Task 1: done"><br>Task 1: done<br><code>practice-1-done</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/practice-2.jpg" width="280" alt="Task 2: show me how"><br>Task 2: show me how<br><code>practice-2</code></td>
<td align="center" width="33%"><img src="design/screens/practice-3.jpg" width="280" alt="Task 3: ask me first"><br>Task 3: ask me first<br><code>practice-3</code></td>
<td align="center" width="33%"><img src="design/screens/practice-3-done.jpg" width="280" alt="Task 3: done"><br>Task 3: done<br><code>practice-3-done</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/ready.jpg" width="280" alt="Ready"><br>Ready<br><code>ready</code></td>
<td align="center" width="33%"><img src="design/screens/win-welcome.jpg" width="280" alt="Welcome"><br>Welcome<br><code>win-welcome</code></td>
<td align="center" width="33%"><img src="design/screens/win-mic.jpg" width="280" alt="Microphone"><br>Microphone<br><code>win-mic</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/win-shortcut.jpg" width="280" alt="Shortcut"><br>Shortcut<br><code>win-shortcut</code></td>
<td align="center" width="33%"><img src="design/screens/win-practice.jpg" width="280" alt="Practice"><br>Practice<br><code>win-practice</code></td>
<td align="center" width="33%"><img src="design/screens/linux-voice.jpg" width="280" alt="Linux: voice"><br>Linux: voice<br><code>linux-voice</code></td>
</tr>
</table>

**Code and tests.** [setup-window.js](app/setup-window.js) owns the windows, [setup.js](app/setup.js) draws each step, and [coach.js](app/coach.js) guides the practice. [sky.js](app/sky.js) and [examples.js](app/examples.js) draw the pictures. Tests: [setup](test/setup.test.js), [setup window](test/setup-window.test.js), [onboarding](test/onboarding.test.js).

## Your AI

Opensky doesn’t have an AI of its own. You choose one, and you can change it whenever you like. There are four ways in, and each one ends with a model already picked.

| Way in | What it means | What it costs |
| --- | --- | --- |
| **Use ChatGPT** | Sign in with the account you have. Best for most people | Counts toward your plan |
| **Keep it on this Mac** or **this PC** | A model called Qwen3-VL 2B runs on your computer. Nothing you say or show leaves it. Mac and Windows | Free, after one 1.9 GB download. Needs about 8 GB of memory and 3 GB of space |
| **Use an API key** | Paste a key. Opensky recognizes whose it is | You pay that company |
| **Connect your own server** | Ollama, MonstarX Studio, LM Studio, vLLM, Azure OpenAI or anything else that speaks the OpenAI API | Up to you |

**Which model you start with**

On your own server, choosing a model from the list clears any name you typed, even if you pick the highlighted row again. **Continue** uses the model you picked.

| Key from | Starts with | Live conversation |
| --- | --- | --- |
| OpenAI | GPT-6.1 Terra | GPT Realtime 2.1 |
| Google | Gemini 4 Live, which is a live conversation | Gemini 4 Live or 3.8 Live. Turn it off to use Gemini 4 Neon |
| OpenRouter | GPT-6.1 Terra | Gemini 3.8 Live |
| Vercel AI Gateway | GPT-6.1 Terra | – |
| DeepSeek | DeepSeek Flash | – |
| TrustedRouter | Claude Haiku 5.5 | – |

In **More models**, you can search by the name you see, such as “Claude Haiku 5.5”, or by the model ID, such as `anthropic/claude-haiku-5.5`.

**Two ways to talk to an AI.** Normally, your AI gets text and a picture of your screen only when you ask for something. In a **live conversation** it hears you directly and follows along until you stop. That feels quicker and costs more, and your voice goes to that company.

**What the private AI does with a request.** It first decides from your words alone whether you want an answer or want something done. Then it either explains what it sees, or acts step by step. It’s a small model. It finds single buttons well and often loses its way in longer tasks. [The results](docs/desktop-benchmarks.md#the-private-ai-on-this-computer) show how often.

**Follow-up questions.** With an API key, ChatGPT or your own server, Opensky remembers the conversation while the connection is open. With a key or your own server, that’s the last four questions and answers. A request you interrupt counts too, so “No, make it green” still makes sense. If you ask in English about something it just said, it can answer from memory without another picture of your screen. Gemini Live with a Google key remembers everything you said while it’s connected, and after a pause too (STOP-5).

**From before 0.9.** If someone connected Ollama, MonstarX Studio or MiniCPM Live in 0.8, it keeps working. New connections to Ollama and Studio go through **Connect your own server**. MiniCPM Live can’t be chosen any more.

**A slow server.** If a picture check times out while setup lists the models on your server, the model stays available. **Continue** checks it again before replacing your connection.

### Rules

| Rule | What must stay true |
| --- | --- |
| **AI-1** | The AI you have stays connected until the new one works. Back on any way in shows the others, also after a sign-in that didn’t work. From **Switch AI**, it never leads into the first steps of setup. If you set `OPENROUTER_API_KEY`, **Switch AI** lets you return to OpenRouter without pasting the key. It checks the key only when you choose that row. A key you enter yourself is used even if a variable such as `DEEPSEEK_API_KEY` is set on your computer. A key you saved before that still gives way to the variable. |
| **AI-2** | A key is checked before it’s saved, with one small request that carries no voice, screen or request of yours. Only the latest choice can replace the current connection, after a successful response (HTTP 2xx). A late check can’t undo a newer choice or changes you made in Settings. |
| **AI-3** | A key is only ever sent to the company it belongs to. A server’s key belongs to one address and isn’t sent to another. |
| **AI-4** | Keys are encrypted by your system. If it can’t do that, Opensky doesn’t save the key. |
| **AI-5** | Opensky never switches to another AI by itself. Signing in and picking a ChatGPT model during setup leave the previous connection active until the person presses **Use ChatGPT**. A failed ChatGPT request never turns into API charges. |
| **AI-6** | Switching AI turns off **Share button names**, changes **Never** ask back to **Only when it matters**, and doesn’t carry over permission to listen when the bar opens. |
| **AI-7** | A broken entry in ChatGPT’s list doesn’t hide the other models. On your own server, neither does one that refuses your key, unless all the models Opensky tests refuse it. When you change ChatGPT models in Settings, Opensky checks that your account offers the new model for pictures. If the check fails, you keep the current model. For loopback, private IP and `.local` addresses, browsing the list makes no model requests. **Continue** in setup and a new selection in **More models** check just the chosen model. For other addresses, Opensky checks up to four models while fetching the list. Checks use a tiny test picture, never your screen. Setup disables listed models that fail the picture test. If the server reports an outage or an account limit during the picture check, setup keeps the model available and tests it again before replacing your connection. This applies whether the error code comes in the HTTP status or in the reply itself. If the server doesn’t support listing models, you can enter a name. That model must return a usable answer. If it answers but vision is uncertain, Opensky warns you before you choose it. A refused key or network failure still needs to be resolved first. |
| **AI-8** | HTTP works only for loopback addresses, private network IP addresses and device names such as `studio.local`. Opensky warns before using unencrypted HTTP on the network. Other hostnames require HTTPS even if they resolve to private addresses. |
| **AI-9** | You can continue setup or press **Cancel** while the local model downloads or is checked. **Resume** keeps the bytes already downloaded. If the connection drops, the download carries on by itself where it was. It stops and says so when nothing more arrives after four more tries within a minute or so, or right away if nothing arrived at all. If a download exceeds the expected size, Opensky discards the partial file and starts from the beginning next time. Only completed files reduce the space required. Opensky checks each file against a built-in fingerprint before use and deletes a file that doesn’t match. If you press **Stop** while the model starts, Opensky discards the pending request. |
| **AI-10** | ChatGPT signs in through OpenAI’s own program, Codex. Opensky starts it read-only, so it can’t change files. If you use Codex yourself, Opensky shares its sign-in and nothing else that can act: your own servers, plugins, skills and hooks stay off here, so the AI only has Opensky’s desktop tool. Codex still sends along an `AGENTS.md` from its own folder, and Opensky tells the AI to ignore it. The speed is the one you choose in Opensky, even if Codex is set to Fast. If Codex can’t say which servers you have, Opensky doesn’t connect. When ChatGPT no longer accepts the sign-in, for example because you signed out everywhere, **Sign in** opens a new one in your browser, even though Codex still lists the old one. Your own Codex then uses the new one too. On a Mac, an npm installation of Codex can use Node from Homebrew when Opensky starts from Finder. If Node is missing, Opensky looks for another installation or offers setup. A Codex that doesn’t start or is older than 0.177 can’t use every model that Opensky suggests, so choosing ChatGPT in setup adds Opensky’s own copy and leaves yours as it is. If that download fails, an old Codex that starts stays in use. A connection that works isn’t changed. If ChatGPT refuses the model or your Codex doesn’t know it, Opensky says that ChatGPT needs a newer connector and offers to add it. It never picks another model by itself. Replies and desktop requests must belong to the active turn, even when they arrive together with its start confirmation. |
| **AI-11** | Downloads and cloud connections work behind an antivirus program or a company network that checks secure connections. Opensky trusts the certificates your system trusts as well as its own list. Every other certificate is refused. For an AI, its model and the ChatGPT connector, the message names the certificate instead of the internet or the server. |
| **AI-12** | A slow or busy internet connection can still download the private model and reach the online services. Opensky gives each address of a server up to a second to answer before it tries the next one. |
| **AI-13** | If the private AI needs more than 30 seconds for a picture of your screen, it gets smaller ones until you restart Opensky. That takes less than half the time, but small print is harder for it to read. |
| **AI-14** | Downloads and online services use the proxy that’s set on your computer, as your browser does. That includes programs such as V2Ray in “system proxy” mode. Opensky notices when you turn them on or off. A server on this computer is always reached directly, and so is one on your network without a secure connection. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/ai.jpg" width="280" alt="Four ways"><br>Four ways<br><code>ai</code></td>
<td align="center" width="33%"><img src="design/screens/chatgpt.jpg" width="280" alt="ChatGPT: sign in"><br>ChatGPT: sign in<br><code>chatgpt</code></td>
<td align="center" width="33%"><img src="design/screens/chatgpt-done.jpg" width="280" alt="ChatGPT: ready"><br>ChatGPT: ready<br><code>chatgpt-done</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/local.jpg" width="280" alt="On this computer"><br>On this computer<br><code>local</code></td>
<td align="center" width="33%"><img src="design/screens/local-getting.jpg" width="280" alt="On this computer: downloading"><br>On this computer: downloading<br><code>local-getting</code></td>
<td align="center" width="33%"><img src="design/screens/local-stopped.jpg" width="280" alt="On this computer: download stopped"><br>On this computer: download stopped<br><code>local-stopped</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/local-space.jpg" width="280" alt="On this computer: not enough space"><br>On this computer: not enough space<br><code>local-space</code></td>
<td align="center" width="33%"><img src="design/screens/key.jpg" width="280" alt="API key: empty"><br>API key: empty<br><code>key</code></td>
<td align="center" width="33%"><img src="design/screens/key-google.jpg" width="280" alt="API key: Google"><br>API key: Google<br><code>key-google</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/key-openrouter.jpg" width="280" alt="API key: OpenRouter"><br>API key: OpenRouter<br><code>key-openrouter</code></td>
<td align="center" width="33%"><img src="design/screens/key-which.jpg" width="280" alt="API key: which service?"><br>API key: which service?<br><code>key-which</code></td>
<td align="center" width="33%"><img src="design/screens/key-unknown.jpg" width="280" alt="API key: not recognized"><br>API key: not recognized<br><code>key-unknown</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/server.jpg" width="280" alt="Your own server"><br>Your own server<br><code>server</code></td>
<td align="center" width="33%"><img src="design/screens/server-done.jpg" width="280" alt="Your own server: connected"><br>Your own server: connected<br><code>server-done</code></td>
<td align="center" width="33%"><img src="design/screens/server-name.jpg" width="280" alt="Your own server: type the model"><br>Your own server: type the model<br><code>server-name</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/server-none.jpg" width="280" alt="Your own server: no answer"><br>Your own server: no answer<br><code>server-none</code></td>
<td align="center" width="33%"><img src="design/screens/win-ai.jpg" width="280" alt="Choose your AI"><br>Choose your AI<br><code>win-ai</code></td>
</tr>
</table>

**Code and tests.** [ai.js](app/ai.js) lists the services and first models. [providers.js](app/providers.js) keeps the settings and keys, and [connections.js](app/connections.js) checks a key or server before it’s saved. [connector.js](app/connector.js) gets the ChatGPT program, and [on-device.js](app/on-device.js) runs the private model. Both use [download.js](app/download.js). [certificates.js](app/certificates.js) adds the certificates your system trusts, and [proxy.js](app/proxy.js) follows its proxy setting. [conversation.js](app/conversation.js) spots follow-up questions. Each service has [its own client](#the-files). Tests: [connections](test/connections.test.js), [certificates](test/certificates.test.js), [proxy](test/proxy.test.js), [provider environment](test/provider-environment.test.js), [custom gateway](test/custom-gateway.test.js), [subscription](test/subscription.test.js), [Gemini](test/gemini.test.js), [local vision](test/local-vision.test.js), [conversation](test/conversation.test.js).

More: [what each one costs](docs/costs.md) · [running it all locally](docs/local.md) · [how fast they are](docs/latency.md)

## Permissions

Opensky can only see and click if your computer allows it. Each system does this differently.

| | What it asks for | How |
| --- | --- | --- |
| Mac | Microphone, seeing the screen, and clicking and typing | The system asks for the microphone. For the other two, you drag Opensky into a list in System Settings |
| Windows | Nothing up front | The microphone has a switch in Windows Settings. While it’s off, setup, the menu and **Settings → Access** say so and open it |
| Linux, GNOME with Wayland | Sharing the screen and remote control | One system dialog covers both |
| Linux, X11 and Hyprland | Nothing, but it needs [a few desktop tools](docs/linux.md) | You install them |

### Rules

| Rule | What must stay true |
| --- | --- |
| **PERM-1** | Opensky never draws a fake system dialog in the app. |
| **PERM-2** | A permission that’s off never blocks setup. Opensky says what won’t work and offers to fix it later. |
| **PERM-3** | It notices by itself when you’ve turned something on. You don’t have to come back and press a button. |
| **PERM-4** | Dragging always has another way: the **+** button in the same list. |
| **PERM-5** | On a Mac, Opensky can remove its own old entry from the list if that entry is broken. Only after you press the button, and it can never give itself access. |
| **PERM-6** | **Settings → Access → Check my computer** reports capture, display size and scale, keyboard focus, pointer position and voice separately, and on X11 whether buttons can be numbered. With several screens and none chosen, it checks the one with your pointer. Each check stays local. It discards the test picture, sends no input, and never records a microphone sample. An unavailable or skipped test must say so. If Windows can’t read the selected screen, suggest checking screen capture in Windows Settings. If a Linux capture check runs but fails, report the failure without assuming a permission is off. Never switch capture methods. |
| **PERM-7** | On GNOME either access row tests both permissions. After a successful test, setup shows both as on for this visit and lets you continue. If GNOME gives only part of the access, Opensky drops that saved choice and waits for you to try again. Cancelling the dialog keeps the option to continue later. On Hyprland and X11, **Check screen** takes one local picture, discards it and shows **On** for this visit only if the check succeeded. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/access.jpg" width="280" alt="Two permissions"><br>Two permissions<br><code>access</code></td>
<td align="center" width="33%"><img src="design/screens/access-drag.jpg" width="280" alt="Drag Opensky into the list"><br>Drag Opensky into the list<br><code>access-drag</code></td>
<td align="center" width="33%"><img src="design/screens/access-done.jpg" width="280" alt="Both on"><br>Both on<br><code>access-done</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/linux-share.jpg" width="280" alt="Linux: share your screen"><br>Linux: share your screen<br><code>linux-share</code></td>
<td align="center" width="33%"><img src="design/screens/off-mic.jpg" width="280" alt="Pressed Don’t Allow"><br>Pressed Don’t Allow<br><code>off-mic</code></td>
<td align="center" width="33%"><img src="design/screens/off-mic-settings.jpg" width="280" alt="Microphone switch"><br>Microphone switch<br><code>off-mic-settings</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/off-access.jpg" width="280" alt="Skipped a permission"><br>Skipped a permission<br><code>off-access</code></td>
<td align="center" width="33%"><img src="design/screens/off-task.jpg" width="280" alt="A task needs a permission"><br>A task needs a permission<br><code>off-task</code></td>
<td align="center" width="33%"><img src="design/screens/off-ready.jpg" width="280" alt="Finished with something off"><br>Finished with something off<br><code>off-ready</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-access.jpg" width="280" alt="Access"><br>Access<br><code>settings-access</code></td>
<td align="center" width="33%"><img src="design/screens/settings-checks.jpg" width="280" alt="Computer check"><br>Computer check<br><code>settings-checks</code></td>
<td align="center" width="33%"><img src="design/screens/settings-checks-off.jpg" width="280" alt="A check needs attention"><br>A check needs attention<br><code>settings-checks-off</code></td>
</tr>
</table>

**Code and tests.** [Computer check](app/diagnostics.js) has [independent probe tests](test/diagnostics.test.js). [permissions.js](app/permissions.js) reads and asks for each permission, and [helper.js](app/helper.js) is the tile you drag. Tests: [onboarding](test/onboarding.test.js), [GNOME](test/gnome.test.js).

## The bar

The bar is Opensky, most of the time. It’s a small strip near the top of the screen, 240 by 42, in the color of the night sky. It gets bigger only when it has something to show, and it shrinks back.

Press <kbd>Ctrl</kbd> + <kbd>Space</kbd> (<kbd>⌃</kbd> <kbd>Space</kbd> on a Mac) and it opens and starts listening. Talk, or just type and it stops listening. Drag the Opensky icon to move the bar, including on GNOME with Wayland.

| The bar is | When | Until |
| --- | --- | --- |
| Idle | It’s open with nothing to do | You speak, type or hide it |
| Listening | It opens, or you press the microphone | You stop talking or start typing |
| Working | It’s doing what you asked | It’s done, has a question or is stopped |
| Asking | The next step could cost you something | You answer, or 24 seconds pass |
| Paused | You typed, or opened the bar, while it worked | **Carry on** or Stop. <kbd>Enter</kbd> in the empty bar carries on too. To ask for something else, type it or open the bar again |
| Recording | You asked it to record the screen | Time’s up or Stop |
| Done | It worked and there’s nothing to add, such as “Done” or “Opened Chrome” | 2 seconds later |
| Reply | There’s an answer to read, even if it’s only a number or “Yes” | You ask something else or choose **Close** to clear the finished reply and hide the bar |

### Rules

| Rule | What must stay true |
| --- | --- |
| **BAR-1** | Pointing at the idle bar reveals Settings without moving the microphone. Typing widens it. **Stop** is in the same place whenever Opensky is listening, working, recording or waiting. |
| **BAR-2** | The bar says what it’s doing, but never shows the words it’s typing. Numbered steps in a reply keep their numbers. Links keep parentheses inside a web address and leave the surrounding punctuation outside. |
| **BAR-3** | It gives the keyboard back to the window you came from before it acts there. Opening it from its icon in the Windows taskbar, or while Start is open, gives it to the window you used before that, and the bar opens on that window’s screen. An AI’s text never goes to the taskbar, because that opens Windows Search. A Mac brings Opensky forward when you click the bar or start Opensky, so Opensky brings your app forward again, also when you hide the bar after a click. On Windows, hiding the bar gives the keyboard back too, so you can go on typing. There, the bar can take a moment to notice it lost focus. Opensky waits briefly for the bar and Windows to agree. If you return to the bar or another window gets the keyboard, it pauses. |
| **BAR-4** | It stays visible while your words become text. It hides for a screen capture or a click below it, then comes back, even if you interrupt with a new request. The bar returns without taking the keyboard while a local vision model studies a picture. For other foreground pictures and close-ups it comes back if the model is still thinking after 600 ms. It hides again before another picture or an action. A click back in the bar pauses the task. Opensky still checks the target against the original picture. If you hid the bar, it stays hidden. |
| **BAR-5** | The bar can’t approve anything. Questions have their own window. |
| **BAR-6** | If something goes wrong, your request is kept, so you don’t have to say it again. If a new spoken request fails before its words come through, **Try again** listens for it. It never repeats the previous request. |
| **BAR-7** | Everything in it works with the keyboard and has a name for screen readers. They get a reply without its formatting marks. Holding Enter to send a typed request submits it once. Only a fresh press can start or stop listening, or carry on after a pause. Whichever pause it is, your shortcut and then <kbd>Enter</kbd> carry on, as long as nothing is typed in the bar and it stayed open. |
| **BAR-8** | The bar, the pointer and questions stay above other windows, also above a full-screen one and the taskbar. |
| **BAR-9** | If the bar has the keyboard, you can type as soon as Opensky listens, pauses or is done, without clicking first. The first key counts, also with an input method, such as those for Korean, Japanese and Chinese. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/bar.jpg" width="280" alt="Idle"><br>Idle<br><code>bar</code></td>
<td align="center" width="33%"><img src="design/screens/bar-typing.jpg" width="280" alt="Typing"><br>Typing<br><code>bar-typing</code></td>
<td align="center" width="33%"><img src="design/screens/bar-listening.jpg" width="280" alt="Listening"><br>Listening<br><code>bar-listening</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/bar-working.jpg" width="280" alt="Working"><br>Working<br><code>bar-working</code></td>
<td align="center" width="33%"><img src="design/screens/bar-done.jpg" width="280" alt="Done"><br>Done<br><code>bar-done</code></td>
<td align="center" width="33%"><img src="design/screens/bar-reply.jpg" width="280" alt="Reply"><br>Reply<br><code>bar-reply</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/bar-long.jpg" width="280" alt="Long reply"><br>Long reply<br><code>bar-long</code></td>
<td align="center" width="33%"><img src="design/screens/bar-paused.jpg" width="280" alt="Paused"><br>Paused<br><code>bar-paused</code></td>
<td align="center" width="33%"><img src="design/screens/bar-missed.jpg" width="280" alt="Didn’t catch that"><br>Didn’t catch that<br><code>bar-missed</code></td>
</tr>
</table>

**Code and tests.** [bar.js](app/bar.js) and [bar.css](app/bar.css) draw it, with parts from [ui.js](app/ui.js) and [ui.css](app/ui.css). [bar-bounds.js](app/bar-bounds.js) keeps it on the screen, [visibility.js](app/visibility.js) hides and returns it, and [wave.js](app/wave.js) keeps the mountains that follow your voice sharp even when only the bar’s height changes. Tests: [bar bounds](test/bar-bounds.test.js), [bar preview](test/bar-preview.test.js), [window lifecycle](test/window-lifecycle.test.js).

## Voice

Voice works as soon as you install Opensky. A speech program called Whisper is inside the app and turns what you say into text on your computer. It’s free and works offline, and your AI only gets the text.

The first time Whisper starts, Opensky checks that it answers and asks it to read a second of silence. Both checks share one minute. If that runs out, Opensky stops the program. The next request can start it again. On a Windows PC with both speech programs, a processor or memory access fault while reading speech switches the next request to the compatible program. It can also finish startup after repeated crashes. Opensky never plays a failed request back.

On a Mac with Apple silicon, Opensky includes multilingual Whisper Small. Intel Macs, Windows and Linux use multilingual Base. For short requests from 0.8 to 5.12 seconds, Small processes a shorter window of silence around the complete recording. For English clips from 0.8 through 1 second, Small skips word timing to avoid long delays. Very short words such as “Stop” can need more context, so clips under 0.8 seconds keep the longer window and normal timing. On **Automatic**, the bundled server can use the same audio processing for the words and the language check. It starts fresh with each clip.

**A second reading.** The shorter window answers a built-in command sooner, and now and then it costs a word. So when Small has read a short English request that isn’t Stop, a built-in command or a numbered button, it reads the same clip once more with the full window. Those words wait for the end of your sentence anyway, so you don’t wait longer. A built-in command that only the full window hears is carried out. Other words are replaced only if Small was surer of the second reading, because either one can be the better one. The second reading never becomes text to type, never takes a request away, and isn’t made for the words shown while you speak or for an answer to “Allow?”. It gets 0.3 seconds. Without an answer by then, or if it fails, the words stay as they were first heard. A computer that is too slow for previews reads once, as before.

**Speech came to the Linux download in 0.9.21.** Before, people ran Whisper themselves or let the AI hear them. Nothing changes for them with the update (SET-5): the same one hears them, the microphone turns on when they press it, and their own server on port 8178 goes on while it runs. When it doesn’t, the included one takes over. Going through setup again gives them what a new setup gets. A copy that was built without the speech program still checks for a server on this computer during setup and offers [the guide](docs/local.md#add-voice-with-whisper) or **Type for now**. The check alone never starts listening.

| Who hears you | When |
| --- | --- |
| Only your computer | The normal way, with ChatGPT, any key or your own server |
| The AI | In a live conversation. Also with ChatGPT when **Turn speech into text on this computer** is off, or with OpenRouter on Linux when it was connected in 0.9.20 or earlier and the model understands speech |

**Why it feels quick.** Opensky starts turning your words into text during the short pause at the end of your sentence. If you keep talking, it throws that away and waits. A built-in command such as “Scroll down” can run in [about a quarter of a second](docs/fast-voice.md).

**When it thinks you’re done.** A whole local shortcut such as “Scroll down” can run after 0.26 seconds of quiet. For longer requests Opensky gives you 1.2 seconds to find the next word. If the AI gets a voice clip directly, Opensky waits 1.2 seconds, or 0.9 seconds with ChatGPT’s **Fast** mode.

**Changing your mind while it works.** Say what you want instead. When speech is turned into text on your computer, Opensky stops the earlier request as soon as it recognizes a word, not at the first sound. A door, a cough or a keyboard doesn’t interrupt it. Until it knows what a sound was, it doesn’t start the next step.

Two short requests can become text in the wrong order. The one said last counts, and the earlier one can’t interrupt it any more, not even with “Stop”.

**In a noisy room.** A fan or a hissing headset never goes quiet. After three seconds Opensky knows how loud the room is, from the quietest moments in that time, and waits for quiet compared with that. It also learns the sound of a steady hum or hiss, or a fan whose pitch repeats, so it still hears the end of your request when the volume changes. If the room alone was too quiet to start the recording, Opensky keeps the opening words even when they were soft, such as “do not” before “scroll down”.

Music, a TV or people in the background have no such pattern. So a request also ends once everything has stayed below a third of the loudness of your voice for 1.2 seconds. If the room was quiet before you spoke, that takes six seconds, because you could be going on more softly. What’s left of the noise doesn’t start another request. For ten seconds, or until it has been quiet for three, only a voice above that third does. So in a noisy room, say “Stop” about as loudly as your request. Music or people nearly as loud as you still count as speech. The recording itself stays the same. Opensky keeps only loudness levels and a few figures about the sound, in memory.

When detecting the start of a local request, Opensky limits how much a short noise like a key tap counts. Before asking Small for words, it checks for clips that sound like silence or pure hiss throughout. Those count as no words. If even 40 ms passes the check, Small receives the entire clip unchanged. Very faint words under a loud hiss can still be missed.

**A sound that isn’t speech.** For a knock, a hum or another program’s alert sound, Whisper writes a label such as “[BEEP]” or “(thumping)”, and Opensky hears no words. After its plain list of computer terms, Small can carry on with words of its own instead: “click”, “button” or “click on the icon to select the page”. So Opensky also asks Small how likely it is that nobody spoke. For English speech that is under 5% in 98 of 100 requests. For every sound that became words in our tests it was more. From 5% on, Small reads the same clip once more after the same terms as a list with commas and a full stop, which it doesn’t carry on from. If that reading has no words, the clip wasn’t a request. Otherwise the words stay exactly as they were first heard. Stop never waits for this. The words shown while you speak leave out anything in doubt. A baby, a dog or a cat can still sound like a word. The bundled Whisper takes this figure from the clip itself. As published, the library took it from the clip before, [which could lose a request after a noise](docs/voice-recognition.md#sounds-that-arent-speech).

On **Automatic**, Whisper also says which language a clip sounds like, and a knock or an alert sound has to sound like one of them. Often that is Korean, and Whisper then writes Korean words for the sound, such as “네” or “감사합니다”. So before Opensky takes words in another language, the English reading has to show that somebody spoke. With Small, a request in another language has English words of some kind: of 950 such requests in our tests, two had none. Without English words, or with words that only the plain list put there, nothing was said. Base writes a label such as “[Speaking in Spanish]” for one such request in ten, so there a label counts as a sound only when Base is also at least 90% sure that nobody spoke. Stop in any language is taken at once. After a request in another language Opensky reads in that language first, and a sound is read as before.

If the bundled Whisper takes 300 ms or more to warm up or transcribe a clip, Opensky skips word previews. A preview still running when you pause gives way to your final words. On a slow warm-up, slow reading or timeout, the bundled recognizer reduces padding on the next short command if it isn’t already using the shorter window. It still receives the whole clip. Once it estimates that a clip with all the padding takes less than 300 ms, previews and normal padding rules resume. Opensky never resends a timed-out clip.

**On a busy computer.** The bundled Whisper uses up to four processor threads and leaves one free, because its threads wait for each other and a single busy processor would hold up all of them. On Windows it also goes before programs that keep the processor busy. It works only while it turns a clip into text. When memory is full, Windows moves programs that nobody used for a minute out to the disk. Bringing the speech program back took 5 seconds, and over a minute while the disk was busy. So Opensky asks Windows to leave the 170 MB it needs in memory. Windows can still take them back if it has nothing else left. If a clip then takes too long or gets lost, Opensky says that memory is full. It keeps the program once, because starting it again would take even longer. The second time in a row it starts a new one.

**Which language you speak.** On **Automatic**, Opensky starts with the language of your computer. It remembers the language of the last completed request. Previews and discarded guesses can’t change it. If a sentence sounds like another one, Opensky reads it again in that language. A short request can sound like almost any language: the small speech model takes “Abre Chrome” for Polish. So the languages your computer is set to count for more, and so does English, because an accent can make it sound like Hindi or Malay. Words that are common on a computer, such as “tab” and “browser”, help in English, Arabic, Chinese, French, Hindi, Japanese and Korean, each only in its own language. Chinese is written in the characters of the language you chose or, on Automatic, of your computer. Small uses a plain list of English computer terms to reduce extra quotation marks around text to type, and a shorter list for very short clips. The list includes no private names or words from the screen. See [how we test recognition](docs/voice-recognition.md). [The results](docs/fast-voice.md#how-well-it-hears) are in the voice guide.

When Small starts in English and gives another language more than half the probability, it restores the full window for the second reading. An accent or a noise can make Small name another language for English words, so in the shorter window English words stay English unless the other language is clear. A built-in command or Stop in the other language is taken at once, and so is a language your computer is set to. Otherwise English keeps its words when it has at least a fifth of the probability, or when the full window hears English. If Automatic picks English with less than half the probability and hears a literal “type” command, Opensky withholds those words and lets you try again. The speech still interrupts work in progress. The language estimate cannot tell you whether a name or number was heard correctly.

**Starting without a hand.** Turn on **Settings → Voice → Start with “Hey Opensky”**, and those words open the bar and start listening. You can go straight on: “Hey Opensky, open Chrome”. The microphone stays on for this, and your computer shows its sign for that the whole time. The words are recognized by the speech program that comes with Opensky, also if an AI or your own speech server hears you afterwards. That AI then gets what you say from “Hey Opensky” on.

It works best after a short pause and without other people talking. With a strong accent, Opensky misses it more often. With a Bluetooth headset, music can sound worse while its microphone is on. Choose another microphone in your system’s settings then. With computer voices, Small heard the phrase 165 of 168 times and Base 162, a third of them in loud noise. Neither heard it in 1,488 other sentences, each also in two levels of noise, in 202 everyday sounds or in 70 recordings of a person’s requests. “Hey, open Skype” sounds almost the same and can open the bar too. Anybody who can be heard can use it, also a video. What they ask for then follows the same rules as anything else you say, so paying and deleting still need the number on the screen.

**Stopping by voice.** When Whisper turns your speech into text locally, say “Stop” or “Stop listening” on its own. The word for it in more than 60 languages works too, such as “¡Para!” or “停止”. So do “Stop, please”, “Hey Opensky, stop”, “Stop, stop!” (CMD-2), “Wait, stop!” and “Never mind”. Opensky waits for the end of the sentence so you can still say “Stop the video”. You can also take a request back in the same breath: “Fill that in. Stop!” does nothing. It takes a short pause before “Stop”, so “Go to the bus stop” is a request. So is “If you find an error, stop”. Small often leaves out the comma for that pause, so it reads a request that ends with “stop”, “stop listening”, “never mind” or “forget it” once more, also with “please” at the end. During a spoken approval, “Stop” declines that action.

While Opensky works on something, “Stop” ends that work, and it keeps listening for what you want instead. So do “Cancel” and “Cancel that”. Without any work, those two go to your AI, because they can mean a button on the screen. Say “Stop” again to end listening. “Stop listening” does both at once. Press **Stop** to end the session immediately, including when the AI hears you directly or speech recognition misses a word.

### Rules

| Rule | What must stay true |
| --- | --- |
| **VOICE-1** | **Settings → Voice** always says who hears you. If it isn’t only your computer, Opensky names the company. If nobody can, because the ChatGPT model you chose doesn’t take sound, it says that and names a model that does. |
| **VOICE-2** | If speech is turned into text here and that fails, the request ends. Your sound is never sent to an AI instead. An expired local transcript or model reply can’t start an action, even if it arrives after the deadline. |
| **VOICE-3** | Opening the bar starts listening. Hiding it, opening Settings with the mouse or the keyboard, or opening setup stops listening and sharing the screen. You can turn the first part off. |
| **VOICE-4** | When an AI hears you directly, opening the bar doesn’t start listening, unless you turned that on yourself. |
| **VOICE-5** | Opening at login never turns on the microphone, unless you turned on “Hey Opensky”. |
| **VOICE-6** | Opensky never saves your voice. |
| **VOICE-7** | If it didn’t catch what you said, it lets you try again. It doesn’t guess. A short noise without words isn’t a request, so nothing is said about it. In Arabic, Chinese, Hindi, Japanese and Korean the speech model can hear words in a cough. So a sound without a voice is read twice there, and counts only if there are similar words both times, as in a whisper. An AI gets the words as they were recognized, and is told that one of them can be misheard. |
| **VOICE-8** | If the microphone delivers nothing for 5 seconds, for example because it was unplugged, listening ends. A quiet room is fine. |
| **VOICE-9** | Voice is never the only way. Anything you can say, you can type. |
| **VOICE-10** | While you pause in the middle of a request, the bar keeps listening and Stop stays in reach. Nothing goes to an AI until the pause is over. A live voice connection hears you the whole time, and decides by itself when you’re done. |
| **VOICE-11** | Releasing the screen after a request leaves the microphone alone, even if it’s still starting. If the cancelled request was still opening the screen, the next request can start immediately. A late screen belongs only to the cancelled request and is released. Stop releases both the screen and the microphone. |
| **VOICE-12** | A final local voice command to stop, alone or after a pause at the end of a request, ends the work under way without a new picture, model request or desktop action. That request isn’t carried out either. Without any work under way, “Stop” alone ends listening, and “Stop listening” always does. After “type” it’s text (CMD-4). A partial transcript, typed message or late result from an older turn cannot trigger it. |
| **VOICE-13** | When speech is turned into text on your computer, only recognized words interrupt a request that’s under way. No new step starts until it’s clear whether a sound was speech. A sound that’s only half read isn’t clear yet. If a noise goes on without words, the work goes on too. If that can’t be found out, the request stops and the bar says why. **Stop** and Esc never wait for that. |
| **VOICE-14** | On **Automatic**, you can change languages from one request to the next. The languages your computer is set to only decide when it isn’t clear which one you spoke. A language chosen in Settings is always the one that’s used. |
| **VOICE-15** | One spoken request can last up to 2 minutes. If you’re still talking then, Opensky sends what it has. The rest isn’t used until you pause, so it can’t cancel your request. **Stop** and Esc always work. |
| **VOICE-16** | If Opensky can’t use the microphone, because none is connected, the system blocks it or another app keeps it, the bar says so in your language and you can still type. Opening the bar says it once, not every time. Pressing the microphone always does. |
| **VOICE-17** | A second reading of the same clip can replace only words that Opensky wouldn’t carry out by itself. Stop, a built-in command and a numbered button are taken as first heard. A second reading can’t become text to type or a label and can’t empty a request. It’s never made for an answer to “Allow?” or for the words shown while you speak. If it takes more than 0.3 seconds or fails, the first words stay. |
| **VOICE-18** | Text to type never comes from a reading in doubt. If checking doubtful words fails, the request ends with that error and the clip isn’t read again, because another attempt could hear a different instruction. Words in doubt aren’t shown while you speak. |
| **VOICE-19** | Words that Small writes only after its plain list of terms aren’t a request. When Small finds it at least 5% likely that nobody spoke, the clip must have words after the punctuated list too, or nothing was said. This check can take words away. It never adds or changes any, never holds back Stop and is never made for an answer to “Allow?”. If the check can’t be made, the request fails like any reading that failed. |
| **VOICE-20** | A sound isn’t a request in another language. On **Automatic**, when a clip was read in English first and Whisper names another language for it, the words in that language count only if the English reading shows speech. With Small it has to have words that pass VOICE-19. With Base it mustn’t be a label that comes with at least 90% probability that nobody spoke. Stop in any language is taken at once, and an answer to “Allow?” keeps its own rules. |
| **VOICE-21** | You can go on without a hand. If a spoken request pauses, fails or isn’t allowed, the message stays open and Opensky listens again. Say the name of one of its buttons, such as “Carry on” or “Try again”, or something new. Only the whole sentence names a button, and it does the same as a click. The name of a button is recognized on your computer and never sent to an AI. Listening doesn’t start again after you pressed Stop, took over with the keyboard or the mouse or hid the bar, without a microphone, or if a connection fails before you said anything. An AI that hears you directly gets your voice again only after a pause or a question, never after a lost connection. There you say what you want next, because it can’t press the buttons. |
| **VOICE-22** | “Hey Opensky” is off until you turn it on. Until those words, only this computer hears you. It looks at the first 2.4 seconds after a pause, keeps nothing else and sends nothing. |
| **VOICE-23** | The microphone doesn’t wait for “Hey Opensky” while the computer is locked or asleep, during setup or with **One window only**. A computer that’s locked never starts listening because of it. |
| **VOICE-24** | What “Hey Opensky” started also ends by itself: after 10 seconds without a word, Opensky waits for it again. A question or a message with buttons stays open. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-voice.jpg" width="280" alt="Voice"><br>Voice<br><code>settings-voice</code></td>
<td align="center" width="33%"><img src="design/screens/settings-voice-chatgpt.jpg" width="280" alt="Voice heard by ChatGPT"><br>Voice heard by ChatGPT<br><code>settings-voice-chatgpt</code></td>
<td align="center" width="33%"><img src="design/screens/settings-voice-deaf.jpg" width="280" alt="Voice with a ChatGPT model that can’t hear"><br>Voice with a ChatGPT model that can’t hear<br><code>settings-voice-deaf</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-voice-google.jpg" width="280" alt="Voice with a live conversation"><br>Voice with a live conversation<br><code>settings-voice-google</code></td>
<td align="center" width="33%"><img src="design/screens/settings-language.jpg" width="280" alt="Language"><br>Language<br><code>settings-language</code></td>
<td align="center" width="33%"><img src="design/screens/off-mic-later.jpg" width="280" alt="Microphone turned off later"><br>Microphone turned off later<br><code>off-mic-later</code></td>
</tr>
</table>

**Code and tests.** [audio.js](app/audio.js) reads the microphone, [speech.js](app/speech.js) notices where a sentence starts and ends, and [whisper.js](app/whisper.js) runs the speech program. [local-services.js](app/local-services.js) talks to it. Tests: [whisper](test/whisper.test.js), [early transcription](test/early-transcription.test.js), [local services](test/local-services.test.js). [check-voice.js](scripts/check-voice.js) measures how well it hears spoken requests in a quiet and a noisy room.

## Built-in commands

Opensky understands many short requests by itself. They run at once, don’t need an AI and don’t send a picture of your screen. They work even if you haven’t chosen an AI.

| For | Try |
| --- | --- |
| Apps and folders | `open calculator`, `open browser`, `open downloads` |
| Moving around | `scroll down`, `a little more`, `scroll to the top`, `switch apps` |
| Keyboard shortcuts | `press Shift Left Arrow`, `press Ctrl+Right Arrow Key` |
| Browsers | `new tab`, `next tab`, `find on page`, `zoom in`, `go back` |
| Text | `select all`, `copy selection`, `bold the selection`, `type Hello` |
| Clicking | `click`, `double click`, `right click`, where your mouse is |
| The screen | `screenshot`, `record 3`, `label Look here` |
| Finding things | `point to the Search button`, `show numbers` |
| Workflows | `learn workflow …`, `review workflow`, `save workflow …`, `run workflow …` |
| [Separate browser window](#separate-browser-window) | `open browser https://example.org/`, `browser click Find`, `browser type Search = ferry tickets`, `close browser` |

[All the commands and exactly what they do](docs/commands.md)

### Rules

| Rule | What must stay true |
| --- | --- |
| **CMD-1** | The whole sentence has to match. “Scroll down and then send it” isn’t a built-in command, so it goes to your AI in one piece. When Gemini Live has heard exactly “open a new tab” before the first action, it can send only the open-tab shortcut, once. If Gemini Live starts “Press the Windows key” or “Press Ctrl C” with anything else, nothing runs and it hears once which key you asked for. “Press Home” can also be a button on the screen, so there it decides. The transcript alone sends no keys and the usual reviews still apply. |
| **CMD-2** | “Hey Opensky”, “can you” and “please” are fine, but not needed. The greeting can end with a comma, a period or an exclamation mark. “Hey Opensky” turns on the microphone only if you chose that (VOICE-22). On its own it isn’t a request, so Opensky goes on listening. |
| **CMD-3** | Built-in commands that you say or type run without a question, because you asked for exactly that. |
| **CMD-4** | What comes after `type` is typed as it is, even if it looks like a command. |
| **CMD-5** | “A little more” only works within 15 seconds of scrolling, and it scrolls the same way. If a typed follow-up pauses, **Carry on** and **Try again** keep that direction and run locally. |
| **CMD-6** | `open` only starts apps on a fixed list. Both “open my download folder” and “open my downloads folder” open Downloads. “Open download” alone has no shortcut. Opensky never searches for a program by a name it was given. For an unlisted app, the AI can use a clearly identified icon on the screen or explain the limit. On Windows, a calculation or “Open Calculator” brings back the Calculator window you used last, unless it’s minimized or Windows refuses. That also goes for a spoken request in a live conversation with Gemini. When that happens, any keys planned for an empty window are dropped. On Windows, `open chrome` checks Chrome’s standard system folders first, then the current user’s installation. On Linux it starts Google Chrome, or Chromium if Chrome isn’t installed. The calculator, calendar, text editor and camera there are those of the desktop in use, or another one from the list if that isn’t installed. `open settings` only opens those of the desktop in use. Apps from Flatpak count too. A local launch says **Done** only if Opensky can identify the requested app in front. Otherwise it asks **Did that work?** without taking a picture or trying again. |
| **CMD-7** | “Press Command A”, “Press Command+A” and “Press Command-A” mean the same local shortcut. Whisper can mix spaces and plus signs, as in “Press Command Shift + P”. An empty key between two plus signs still makes the shortcut invalid. “Press the W key” taps W once. On Windows, “Press the Windows key” opens Start with Ctrl+Esc. A shortcut must end with exactly one key, which can have a name like “Page Down”. “Press the Enter key” and “press the space bar” mean the key too. “Press the Enter button” and “press a key” go to your AI, and so does “Press Next”, which means a button on the screen. As a step in a saved workflow, `press next` is still Page Down. |
| **CMD-8** | Sentence endings such as 。, ！ and ？ work on complete commands, and so does the “¡” in front of a Spanish one. A period that names a key, as in `press primary+.`, stays part of the shortcut. In Chinese, “往上滑” and “往下滑” scroll up and down locally. Spanish “Desplázate hacia abajo” and “Desplázate hacia arriba” stay local when Whisper writes the verb as “desplazate” or “desplásate”. Only complete commands match. |
| **CMD-9** | “Scroll down” scrolls what’s under your mouse. If that’s the bar, the desktop, the taskbar, the Dock or the menu bar, the window you’re in scrolls instead, or the one on top if that’s minimized. So it also works right after pressing the microphone, or without a hand on the mouse. On a Mac and on Windows, the mouse goes back to where it was. On Wayland it always scrolls under the mouse. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-commands.jpg" width="280" alt="What you can say"><br>What you can say<br><code>settings-commands</code></td>
</tr>
</table>

**Code and tests.** [commands.js](app/commands.js), [shortcuts.js](app/shortcuts.js) for the phrases, [phrases.json](app/phrases.json) for other languages, and [windows-apps.js](app/windows-apps.js) for apps on Windows. Tests: [shortcuts](test/shortcuts.test.js), [core](test/core.test.js), [Windows apps](test/windows-apps.test.js).

## Separate browser window

Type `open browser https://example.org/` to open a site in its own window. Type `close browser` or close the window to clear its session. The shorter `open browser` still launches your usual browser, also in another language, such as “Browser öffnen”. A site can act on what you enter immediately. Keep private links, passwords and payment information out of these commands. [Examples and limitations](docs/browser.md)

The command `browser click Find` also recognizes a button drawn with `<input type="submit" value="Find">`. Submit, reset and ordinary input buttons can use their caption when they have no other label. If two visible buttons match, Opensky asks for a unique name.

| Rule | What must stay true |
| --- | --- |
| **WEB-1** | Only the bar accepts these typed commands. They end any live session and stay out of model requests and retries. The website receives the visit and any information you submit. |
| **WEB-2** | One HTTPS origin per temporary session. The window has no access to your regular profile, desktop input, app bridge, downloads or new windows. |
| **WEB-3** | Each click, field replacement or drop-down choice needs one visible, stable, enabled control and fresh approval. By voice, that takes the number of the question. Show the site, control, any named group and a preview or exact words. Recheck the same page, dialog, group, control and option before acting, and that the page around the control still looks the same. The control itself can look different, because the mouse leaves it for the question, and a cursor can blink nearby. Refusal, takeover or a changed target ends the attempt. |
| **WEB-4** | Stop cancels pending work. It leaves the page open. Neither the pointer nor the system keyboard is needed to perform the action. A site may ignore it or execute its own code. |
| **WEB-5** | Wait up to 1.5 seconds for readiness without acting. A named row or group must be unique. Stay inside the active modal dialog. Check selections, checkboxes, radio buttons and reported expansion changes locally. Tell the person if the result is unclear. Once the page got the action, it may change its address or open another page of the site. That’s no reason to ask for the action again. Never repeat an action automatically. |

An image’s alternative text can be part of a control’s name. For example, `browser click Checkout` finds a button containing an image with `alt="Checkout"`. If another button has the same name, Opensky asks for a unique match.

**Code and tests.** [Commands](app/browser-commands.js), [browser](app/browser/index.js), [page controls](app/browser/control.js), [approval tests](test/browser-commands.test.js), [browser tests](test/browser.test.js) and [Chromium smoke test](scripts/browser-smoke.js).

## Seeing the screen

Your AI needs to see the screen to help with it. Opensky takes a picture of the shared screen when you ask for something and another after each batch of steps. Pictures are reduced to at most 1,440 pixels on the longest side.

On Windows, a shared monitor can still show an earlier video frame just after a scroll. If Gemini Live saw rapid updates while listening, the first picture for a request can wait for two more video frames or 120 ms, whichever comes first. If the screen stays still, Opensky draws the current picture when the wait ends.

On GNOME with Wayland, the latest picture can still show Opensky’s bar just after it hides. Opensky waits until the bar has gone from that spot, for up to 0.4 seconds. Otherwise its own bar could look like a change on your screen and pause the request.

GNOME only sends a picture when something changes, and with several monitors it can hold one back for seconds. If nothing arrives when sharing starts, or only the pointer’s place keeps coming, Opensky asks GNOME to draw the screen again. If the connection to the program that shares the screen breaks, sharing ends and you can start it again.

On ChatGPT, OpenAI Responses, compatible gateways and local vision connections that use desktop tools, the model can request a close-up for a small target. Opensky crops the original pixels before reducing the size. A close-up can reveal finer text and cost another model request. Live video keeps its usual framing.

On compatible gateways and OpenAI Responses, Opensky offers a close-up only while showing the full screen and only if the request has close-ups left.

**A closer look before a click.** In a picture of the whole screen, the private AI, Ollama and MonstarX Studio find the right window but often press the button beside the one they want. A Calculator on a very wide screen is only as big as a stamp there. So before the first click of a request, Opensky asks the same question again about the part around it, enlarged. The click goes where the AI points in that part. If it doesn’t point at anything there, the first place counts. This takes about as long as one more picture. It’s left out if the computer is slow (AI-13) and with **One window only**.

**With several screens** on a Mac, Windows or X11, Opensky works where you do. Each request uses the screen with the window you’re in, or the one with your pointer if no window is open. It stays on that screen until the request ends, even if you click somewhere else meanwhile. If Opensky opens an app and that appears on another screen, it takes a new picture there before the next step. The bar and questions open on the same screen. If you drag the bar, it stays where you put it. A built-in command such as “scroll down” or “click” works at your pointer, whichever screen that’s on.

A live conversation can share another screen when you switch windows between requests, even while you’re quiet. Moving the pointer alone doesn’t switch it.

On Windows, when multiple capture sources omit display IDs, Opensky requires a different screen number for each active display. It checks the selected secondary screen against its Windows device name and pixel bounds. If the list is incomplete or ambiguous, it shares nothing. There’s one exception: with two graphics cards, as in many laptops, the list can leave out the screens of one of them. If every listed source names another screen, Opensky asks for yours by the number that Windows gives it.

To keep it on one screen, choose that under **Settings → More → Screen to share until you quit**. For example, put a video editor in the middle of the second screen, select that screen and ask Opensky to press Play while you type on the first. Changing the choice ends the current session. A chosen screen never changes by itself, wherever you click or point. If Opensky needs you to choose a window, the pause names the chosen screen and gives its size as shown in Settings. Click the window you want there and choose **Carry on**.

A window counts as being on a screen when more than half of it is there, and so is the box that gets the keys. If an app doesn’t say where that box is, its window decides. The same goes for a whole web page, which can be longer than the screen, and for a box that was scrolled out of view. If it’s split more evenly between two screens, Opensky pauses. If your computer can’t say where the window is, Opensky stays on the screen it had.

On Windows, the first command after choosing a screen or pressing **Carry on** can take a moment while Opensky checks which window has the keyboard. If it can’t confirm the target, it pauses. A command at your pointer must still be on the shared screen when it runs.

### Rules

| Rule | What must stay true |
| --- | --- |
| **SEE-1** | Opensky shares one screen at a time. Without a choice, that’s the one you use when a request starts, and it only changes during the request if Opensky itself opens a window elsewhere. A live conversation can change screens between requests, never during one. A choice in Settings lasts until you change it or quit. If the chosen screen goes away, sharing stops until you choose again. GNOME uses its own screen chooser. |
| **SEE-2** | Without a live conversation, a picture goes to the AI only when you ask for something and while that request runs. |
| **SEE-3** | A live conversation keeps sharing while it listens, even when you’re quiet. Opensky says so before it starts, and Stop ends it. |
| **SEE-4** | Pictures for the AI are never saved to disk by Opensky. |
| **SEE-5** | While a question is open, no new picture goes to the AI. |
| **SEE-6** | Opensky’s own pointer isn’t in the pictures. On Windows, Opensky checks that before each one. If Windows can’t leave the pointer out, as on Windows 10, it fades until the picture is taken. |
| **SEE-7** | Opensky can read the names of visible buttons in the target window on the shared screen. The names stay on your computer unless you turn on **Share button names**. Gemini Live from Google AI Studio never gets them, whatever you chose before, because it finds buttons better without them. Neither does MiniCPM Live, which can’t click. Settings doesn’t show the switch for these two. Which box has the keyboard, where it is and whether a control is checked, selected or expanded stay on your computer even with sharing on. On Windows, entries of a list count as buttons here. Their names never decide whether Opensky asks. Opensky never reads what’s inside text or password fields. |
| **SEE-8** | A close-up is a read-only step. Up to three per request, each between 1% and 50% of each display dimension. The closer look that Opensky takes before the first click with a local model doesn’t count. Only the crop goes to the same connection for that step. If that part of the screen has changed since the AI saw it, the crop is discarded and the AI gets the whole screen again instead. If the AI asks for several at once, it gets the first one. After two mistakes in a row with close-ups, there are no more in that request. No extra labels, files or clipboard writes. |
| **SEE-9** | The full image used for safety checks and the crop come from one capture. Map the next point back to the shared screen, check the target and ask as usual. No input if the display changes or the point falls outside the crop. |
| **SEE-10** | Windows can refuse live video of the screen even if its settings allow pictures. Then Opensky takes a single picture each time it needs one, of the same screen. It never does that if a Windows setting or whoever manages the computer turned pictures off. Recording and **One window only** still need live video. |

**Code and tests.** [share.js](app/share.js) picks the screen. The `capture` and `media` functions in [main.js](app/main.js) take the pictures. [map.js](app/controls/map.js) turns button names into a list and leaves out anything that looks private. [platform.js](app/controls/platform.js) reads them through [mac.js](app/controls/mac.js), [windows.js](app/controls/windows.js) or [linux.js](app/controls/linux.js), in a separate [worker](app/controls/worker.js). Tests: [share](test/share.test.js), [control guard](test/control-guard.test.js), [Mac](test/mac-controls.test.js), [Windows](test/windows-controls.test.js) and [Linux](test/linux-controls.test.js) controls.

## Clicking and typing

On a Mac and on Windows, Opensky has its own blue pointer, so you can see where it’s about to act and keep using your mouse. It appears near the first target, then moves between targets. If it knows the button, it can often press it without a mouse at all. Otherwise it borrows your mouse for a few hundredths of a second, clicks and puts it back. To scroll on Windows, it lets your mouse rest there for a tenth of a second first, because some apps would otherwise scroll twice as far.

On Mac and Windows, a built-in command such as “double click” uses the place you’re pointing at. If it has to wait for you to let go of a mouse button and your pointer ends up somewhere else, Opensky pauses without clicking either place. You can ask again at the new spot.

On X11 and Hyprland, pressing **Stop** during a double click lets the mouse button come back up and prevents a second click that hasn't started yet.

If Windows can’t tell Opensky where the mouse is before a click, Opensky stops. If Windows won’t let it read or move the mouse when putting it back, Opensky leaves the mouse where it is. It keeps the result of the click and never repeats it.

On Windows, the pointer tip, label and click use the same physical pixel, even at 150% scaling. If you’ve swapped the mouse buttons in Windows, a click is still an ordinary click. A change of display interrupts the action. Every key includes its scan code, so browser apps, games and remote desktops can tell which key it is on press and release. The code follows the keyboard language of the box that gets the key, which can differ from its window’s, as in Notepad. A sign pressed on its own, such as / to search a page, uses the keys that type it there, such as Shift + 7 on a German keyboard. If none do, it’s the usual key. Browsers and apps built like one drop a line break that’s sent as a character, so there Opensky presses Shift and Return for it. Return alone could send a message before the rest of it is typed.

On Windows, the input methods for Japanese and for Chinese in Taiwan take typed text for the start of a word. Return would then only confirm the word and not send the message. So if one of them is on, Opensky switches it off for as long as the text takes, then on again, also if you stop it halfway. The ones for Simplified Chinese, Hong Kong and Korean leave the text alone.

On Hyprland, niri and Sway, a scroll sends individual wheel steps. Stop or a change of focus interrupts the remaining steps.

On Linux there’s only one pointer, so Opensky moves yours. You can keep using the mouse while it thinks or types. Before a click or a scroll it waits until the pointer has rested for a quarter of a second, because you could be dragging something. If your hand moves the mouse during the click itself, it pauses. With **Slower mouse** on, it checks the target before the last move onto a button. That way the button can light up under the pointer without interrupting the click.

When you click **Allow**, you take that one pointer away from where Opensky left it, and something there can stop being lit up. If the button then looks different, Opensky puts the pointer back once and looks again before it clicks. If the button still looks different, it doesn’t click.

On a scaled GNOME screen, Opensky works out how far to move from a recent pointer position reported by GNOME. If that reading is missing or too old, Opensky asks for a new one first. A pointer on another monitor first moves onto the shared one. If GNOME has just confirmed the pointer is already on the target, Opensky skips the move.

On any GNOME screen, Opensky clicks only once GNOME has confirmed the pointer on the target. If GNOME says nothing after a move, Opensky asks again. Without an answer in about a third of a second, it pauses.

If GNOME can’t identify the current keyboard layout, Opensky pauses before typing, pasting or sending a shortcut that depends on the layout.

On a Mac, Opensky skips a button that one of its own windows or another app covers. It asks only the app in question what’s there, never about its own windows. Its pointer and markings stay in view meanwhile. If the app is busy, such as with a page that just loaded, Opensky asks up to three more times before it presses anything.

A button in a Mac app often answers only after it has shown the press, or once what it opened has closed. Opensky waits about a quarter of a second for that. Without an answer, it looks at the screen to see whether the press worked, and never presses twice. While a window asks something in a sheet, such as where to save, the sheet counts as the window with the keyboard. **One window only** can’t be started or go on until the sheet closes.

On X11, Opensky temporarily clears held modifiers when sending clicks, scrolling, typing or pressing a shortcut. That way, holding Ctrl and Shift for a moment after approving doesn’t turn a click into a Ctrl-click or typed text into another shortcut.

To type a character that isn’t on your keyboard on X11, such as “ or 😀, Opensky gives it one of the unused keys of your keyboard layout for as long as the text takes, and takes the key back a second later. The other keys stay as they are.

On X11 and Hyprland, an input method such as Pinyin also gets the letters Opensky types, and turned “hello world” into “合理咯我人类的”. So if one from IBus or Fcitx is on, Opensky switches it off for as long as the text takes, then on again, also if you stop it halfway. A new request that wants to type before it’s back pauses. Your keyboard layout stays the same. IBus starts its input method afresh then, so a Korean one is back to Latin letters, and Pinyin to Chinese.

On a Mac, a short text arrives one character at a time and a longer one in small pieces. A space comes together with the character before it. If two pieces in a row start with a space, macOS takes that for a double space. It can turn it into a full stop, and in Mail and Safari some of the words landed in the wrong place. A gap of more than 17 spaces doesn’t fit into one piece, so there Opensky waits a moment before it goes on.

A Mac presses a key by its place on the keyboard. Where a US keyboard has A, a French one has Q, so before each shortcut Opensky asks macOS which key has that letter now. “Select all” then never quits an app. On keyboards without a [ key, macOS puts “Back” on another one, such as Ö on a German keyboard, and Opensky follows it.

On X11, Opensky checks the window receiving your keys before each character and after the last one. If focus changes, the rest of the text stops. A following key such as Tab stays tied to the same window while Opensky waits for the text to appear. A character already on its way can still reach another window. Longer passages take more time.

On Hyprland, the bar comes back after a capture without taking the keyboard, moving the mouse or fading in and out. Passing over it with the mouse doesn’t select it, so click it to type there. While a question is open it stays away, or it would cover the question, which has its own **Stop**. If Hyprland gives it the keyboard anyway, Opensky returns it to the same window, waits until the bar has let go and checks that window before continuing. That isn’t a takeover, but a click on the bar is. With no window on the workspace there’s nobody to give the keyboard to, so the bar hides for a moment and comes back without it. Opensky never gives it to a window on another workspace, because Hyprland would take you there. A failed handoff pauses the affected request. Before typing each character, Opensky checks that the same native Wayland window still has focus. XWayland can turn words into unrelated characters, so Opensky pauses before typing in those windows. Opened on an empty workspace, the bar takes the keyboard itself, because Hyprland can say it has it without giving it the keys. Only a focused XWayland window can use the approval keyboard shortcut on Hyprland.

**Before every click**, Opensky checks that you haven’t taken over, that the window is still the same and that the spot still looks the way it did. **After every click**, it looks again. If nothing changed near the click, it skips the remaining steps that depended on it. As the last step, a click also counts if only the rest of the screen changed, such as the page below the arrow of a calendar or one digit in the display of a calculator. That needs the mouse to have been there for the click, or the app to have taken the press. Typing can still follow a click into a box that was already selected, as long as the mouse was there for the click. On Linux, it also has to stay there until Opensky has looked at the result, the same window has to be in front, and you can’t have pressed a key meanwhile. Hyprland doesn’t tell whether you did, so there the whole window has to look as it did before the click.

**After a shortcut or a key**, Opensky also looks whether anything changed before it goes on with the next step. An app can be slow to show it, especially right after it starts. On a Mac and on Windows, Opensky gives it up to about a second. If nothing changed by then, or if you clicked or pressed something meanwhile, it skips the remaining steps and the AI looks again. It never sends the shortcut a second time by itself. On Linux it waits only briefly, because there a late change could come from your own click.

On Windows, a button or link can briefly redraw during a typed or spoken request. Before a foreground click that didn’t need a question, Opensky can look once more after about 0.2 seconds. The original appearance must return, the system must confirm the same control in the same window, and no click or key press can intervene. It never repeats the input. If Windows can’t hold the pointer on the requested pixel or the virtual desktop can no longer represent that point, Opensky stops before clicking.

**Some places never stand still**, such as a game, an animated page or a button beside a video. Then nothing would ever look the same twice. If a place looks different before a click, Opensky watches it for up to about a second. If it keeps moving, only the button itself has to look the same, or what’s right at the pointer if the app doesn’t name a button there. If the click could cost you something, everything around it that stands still has to look the same as well. A button that glows or pulses never looks the same. Opensky clicks it only if the app confirms it’s the same button in the same place, and only if the click is an ordinary one. A text box works the same way if the app says which box has the keyboard and you haven’t clicked or pressed anything. If something else is there by now, the AI gets a new picture, as described below.

On a Mac, the first click in a window that isn’t in use often does nothing except bring it forward. The app never hears of it, so you’d click again. Opensky never clicks twice. It brings the window forward itself and then clicks once. More of the window can show after that, so for an ordinary click only what’s right at the pointer has to look the same. For a click that could cost you something, everything around it does. If it doesn’t look the same, the AI gets a new picture and decides again.

**A page can put its buttons and links there anew**, such as after a reload or when a list is brought up to date. Then the one Opensky saw is gone, even if nothing looks different. Nothing was sent at that point, so Opensky looks once more. If the same window has one in the same place with the same name, kind and state, and it looks the same, Opensky clicks that one. In a list, every row can have the same button, and a new message can move another row’s “Preview” there. So nothing else in the window may have that name, before or after, and everything beside the button has to look the same too. If not, the AI gets a new picture, as described below. If you allowed the click yourself, or chose the button by its number, Opensky stops instead.

Some Windows buttons can only be clicked with a mouse. When Windows identifies one of these buttons and no direct press was sent, Opensky can click once after checking the foreground window, button and picture again.

A Windows button that opens a dialog often answers only once that dialog has closed. After the app has been asked to press the button, Opensky waits less than half a second for the answer. Then it looks at the screen, as after a click with the pointer. It never presses twice.

With **Share button names** on, your AI can pick a control directly from the current picture’s list. If rounding the center would point outside the control or make the target ambiguous, Opensky sends the exact center instead. Opensky checks the same control in the same window and asks as usual. If a button chosen this way doesn’t support a direct press, Opensky pauses. On a Mac and on X11, it clicks such a button with the pointer instead, like a link, once the app confirms that it’s the same button.

On Windows, that list also has the entries of lists, such as the pages in Settings or the files in File Explorer. If an entry has a button of its own, the button comes first.

When checking whether a window fits on the shared screen, or when it uses one window only, Opensky can leave out an invisible resize border that Windows identifies. More than half of the visible window and the whole box receiving the keys must be on that screen.

If the app can say whether a checkbox is ticked, Opensky checks that too. A ring around the box can mean it has the keyboard even if the tick didn’t change. In that case Opensky stops and offers **Look again**. That only looks and takes no steps. What you say next is a new request. On Windows, Opensky can use the helper that’s already running to check the control again without waiting for another copy to start.

The Windows helper that checks where keys go stays ready between requests. It loads what it needs from Windows while it starts, so the first request doesn’t have to wait for that. **Stop** or quitting Opensky closes it and cancels any pending checks. It also closes after 10 minutes without work. With **One window only** on, opening the bar, choosing a window and sending a request wait for it to start again, up to 4.8 seconds. After three consecutive startup failures across the Windows UI Automation helpers, Opensky stops starting new ones until you reopen the app. Stop and timeouts don’t count as failed starts.

On a Mac, the part of Opensky that checks where keys go starts when the bar opens. Its first start after you turn on the Mac can be slow. If the first answer doesn’t come in time, Opensky asks once more, so the first request doesn’t pause for that reason.

**Before it types or presses a key**, Opensky checks where the keys would go: the same window, the same box in the same place, and nothing in that box has changed. A video or a clock elsewhere doesn’t matter. If it can’t tell which box has the keyboard, or that box fills most of the window, the whole window has to look the same. On Hyprland, that’s always the whole window. On X11 it is too, unless X11 says that nobody has touched the mouse or keyboard since. If it can’t tell that either, the whole screen does. If you clicked something yourself since Opensky last looked, such as another chat in the same app, the whole window has to look the same too. Keys that only move around, such as Tab and the arrows, skip this picture check.

**If something changed while the AI was thinking**, such as a page that finished loading or a notification over the button, Opensky doesn’t send that step or the ones after it. Once that part of the screen is calm, or if it’s one that never is, it shows the AI a new picture and lets it decide again. The new step goes through every check from the start. This happens at most twice before a step works, and then the request pauses. If it was text or a key that wasn’t sent, only text, or that same key, counts as that, not a click or another key that works in between. If the click before the text wasn’t sent, the AI has to click or open an app before it types. The request pauses right away if you allowed the step yourself, if you’re in another window now, or if the AI wants to type and you clicked or pressed something since the last picture. If you press a key right after Opensky’s own click into a text box, the AI looks again and may click that box once more. On X11, that’s also so for a key you press later, before the text. Hyprland doesn’t tell Opensky whether you did, so a change where the AI wants to type always pauses there. X11 only tells how long ago anyone used the mouse or keyboard, so moving the mouse counts there too. GNOME reports your keys and your mouse, but not which window has the keyboard. If neither moved, the AI has to click the box again before it types. That’s also so on a Mac and Windows if the app is too busy to say which window has the keyboard, as long as you haven’t clicked, pressed a key or gone to another app.

**If the page stays still**, Opensky suggests checking the end of the list or moving the pointer over it. For a field, check the text before typing again. A scroll also counts in a small list, such as a menu with many items, while the page around it stays still. The mouse pointer in the picture doesn’t count as something that stayed. If the scroll went further than the list is high, Opensky can’t tell. It also can’t tell if comparing takes longer than about a quarter of a second, because Stop has to wait meanwhile. On a web page, pictures and ads can load or change during the scroll. It counts if the rest clearly moved together, including something around the pointer. A page that scrolls beside a video doesn’t count as a scroll of the video. After a scroll of a whole page, there’s nothing left to compare. If much changed around the pointer, the AI can look at the new picture and go on, and its answer stays. Opensky pauses if that happens more than six times in a row, or as soon as the AI scrolls the same way again where nothing changed. A single typed character is enough to count as text, also in a large box. A blinking cursor isn’t, and neither is a line or ring that appears around the box. If an editor names only the spot at its cursor, Opensky looks for the text in its whole window. A moving picture is evidence of movement, not proof that a task succeeded. A direct local scroll reports “Scroll sent” without capturing your screen.

**After its own clicks, keys and opening an app**, it gives the screen up to about a second, or two for an app, to finish drawing. On Windows, pictures of the screen arrive about a tenth of a second late, so it waits a little longer there before it decides that nothing happened. For the same reason, it waits a moment after it hides its own bar, or it would take the bar for a change on the screen. macOS can even keep the bar in its pictures until something else is drawn, so on a Mac Opensky shows an empty, see-through window for a moment. A busy computer can need longer than that. So if the place where the bar was looks different, Opensky looks up to three more times, a tenth of a second apart, before it holds the step back. Everything else is checked again each time. If more steps follow an app that hasn’t shown its window yet, it waits up to about five seconds for it, and skips those steps if it doesn’t come. What it sees then is what the next step is compared with.

### Rules

| Rule | What must stay true |
| --- | --- |
| **ACT-1** | A click or key press is sent at most once. Opensky never repeats one by itself, even if it can’t tell whether it worked. |
| **ACT-2** | The target is checked again right before the click, and before Opensky’s own pointer gets there. If it moved or changed, Opensky doesn’t click. On Linux, a button that only changed because you took the pointer to **Allow** must look the same again with the pointer back. A button or link that its page put there anew counts as the same if its window, place, name, kind, state and look are the same, nothing else has its name, what’s beside it looks the same, and nobody chose or allowed exactly the old one. ACT-19 says what counts where nothing ever stands still. |
| **ACT-3** | Typing and keys only go to the window they were meant for, and to the box in it that had the keyboard. If another window is in front, or none for longer than a moment, or another box has the keyboard, or the words in the box were changed by someone else, Opensky stops. It can check this on a Mac, on Windows and on X11. On Wayland, the whole screen has to look the same. If an app doesn’t say which box has the keyboard, the check gets stricter, never weaker. If you click something or press a key right after Opensky’s own click or keys, or click while it types, the rest of the text doesn’t follow you there. On Linux, Opensky can’t count your clicks, so the whole window has to look the same. X11 can say that nobody has touched the mouse or keyboard since. Then the box counts, or in a window that never stands still, the place that Opensky itself just clicked. On Windows, each character for an ordinary text box waits until the one before has arrived. In a busy Notepad, such as one that has just opened, those that wait together would all turn into the last one. Opensky only asks where the text cursor is and never reads the text for that. |
| **ACT-4** | If nothing visibly changed, Opensky says that it isn’t sure. It never claims that something worked just because it clicked. After a final click, a window that appears on the next look counts as a result. A blinking caret alone doesn’t. |
| **ACT-5** | If you’re holding a mouse button, Opensky waits up to 5 seconds for you to let go, and then pauses. If a drag begins while it borrows your mouse, it gives it back without clicking. Ordinary mouse movement doesn’t interrupt a request. Linux doesn’t say whether a button is down, so there Opensky waits up to 5 seconds for the shared pointer to rest, and then pauses. |
| **ACT-6** | If Opensky uses the clipboard to type, it restores what you had there unless you copied something else. Until that’s done, also after Stop, a new paste pauses. If it can’t confirm the clipboard still holds its own text in time, it skips the paste and leaves any newer copy alone. |
| **ACT-7** | A change to the display layout stops work. A focus change cannot redirect pending input. If Opensky’s own step opens a window on another display in automatic mode, it skips the remaining actions and looks again. The Dock or taskbar making room doesn’t count as a layout change. A Mac can also signal a brightness change without naming a display setting. Opensky continues only if the same displays, main screen, positions, sizes, rotation and scale are confirmed. |
| **ACT-8** | Windows drops input for an app that may do more than Opensky, such as one running as administrator. While that app is in front, this goes for every other window too. Windows still reports the input as sent, so Opensky looks at the app’s rights before every click, scroll and key. If it may do more, Opensky sends nothing and asks you to do the step yourself. If Windows accepts a mouse press without its release, Opensky tries once to release that button without repeating the click. Whenever Windows accepts only part of a step, Opensky stops and asks you to check what happened. It can’t tell why then, so the message names an antivirus or other security program too. |
| **ACT-9** | While you type elsewhere, a voice task on Mac or Windows can still read, point and press a visible button directly. It rechecks the window and button before pressing. If it needs to borrow your pointer or use the keyboard, it pauses. |
| **ACT-10** | If a shortcut fails, Opensky tries to release every key it pressed, in reverse order. One failed release can’t skip the rest. A shortcut goes by the letter on the key, whichever keyboard is in use. It never presses another letter from A to Z instead. |
| **ACT-11** | When the app reports a clear state before a single click, the same checkbox or switch must toggle, tab or radio button must be selected, or submenu must open or close. If Opensky can’t confirm that, it skips the remaining steps. After clicking an unselected tab as the last step, Opensky waits briefly for the document to appear before showing the AI the new view. |
| **ACT-12** | When Opensky knows which Mac or Windows app a launch will bring forward, it waits for that app and checks again before the next input. A different app coming forward can’t release the input. Windows keeps a new app behind the window you’ve just used unless the app that opens it asks first, so Opensky does. The next one may come forward until you click or type again. With the Start menu open, it can still end up behind that. If an app isn’t in front in time, the AI hears that it may still be starting or be behind another window, and that it mustn’t open it again. |
| **ACT-13** | Each model response can use its screen once. A newer observation or Stop invalidates the previous one, even if the pixels match. A click after a click, typing, shortcut, scroll or app launch needs a new view, so a batch with one runs only up to it (RUN-2). Reject any other invalid batch as a whole before input. For the first spoken action in Gemini Live, compare the target with the picture available when the request began, even if newer video has arrived. If Google’s answer got lost and Opensky asked again, that’s the picture it asked with. |
| **ACT-14** | With **Share button names** on, a full view can include up to 48 one-use references. A click by reference must be the only step, with no coordinates. Recheck the original control after approval and just before input. A missing, ambiguous, changed or unsupported target stops the action. Never retry it as a click at a point. On a Mac and on X11, the list already says which buttons only react to the mouse. The pointer clicks those like a link, with the same last check. |
| **ACT-15** | After an AI scroll, look for movement in the requested direction near the pointer. Something around the pointer must take part in it. On Linux, check for Stop and a change of window before and after each result capture. Where the mouse goes after the scroll doesn’t matter. After typing, check the field when its location is known. An unrelated change elsewhere cannot confirm either action. Check late results without sending the input again. |
| **ACT-16** | Repeated or alternating ineffective actions pause the request. A scroll that changed much around the pointer, but that Opensky can’t measure, isn’t confirmed. The AI may still scroll on, up to six times in a row, or finish with its answer. A workflow and a lesson stop there. Give a specific next step. An app can react late. If its result shows in a later picture, it counts. If the AI finishes and nothing shows for its last step yet, Opensky looks again for up to a second before it asks **Did that work?**. That sends no input and no picture. After a scroll it doesn’t ask: a scroll changes nothing, so the AI’s answer stays, with a line below it that says that the scroll wasn’t confirmed. If the AI only says “Done”, Opensky does ask. Where Opensky can count your own clicks and keys, a change after one of them doesn’t count, because it can be yours. That’s also so for text in the same box and a page that moved. A click counts too if the rest of its window changed and came to rest, so the AI can click “next month” three times. For the same click again, you can’t have clicked or pressed a key meanwhile (on X11, moved the mouse either), and the AI must have said that the click has no lasting effect (RUN-2). Where nothing tells what you did, as on Hyprland, the same click pauses. If a checkbox, switch, tab or menu didn’t confirm its state, a changed picture isn’t enough. When the AI finishes, Opensky asks the app once more. It counts if the app no longer shows that control as it was, such as a tick that came late or a finished task that left the list. A workflow and a lesson keep their stricter check. **Look again** can inspect the result of a model request but cannot replay input. A local workflow or number stays local. |
| **ACT-17** | One window only checks the same window before and after capture and before input. Only native button presses, plain text, navigation keys, waits and marks are eligible. Keep live sharing, global shortcuts, pointer fallback, recording and copying out of this mode. |
| **ACT-18** | A step that wasn’t sent because its picture changed can be decided again by the AI, never sent again by Opensky itself. That needs a calm screen or one that never is, a new picture and the same checks, at most twice in a row. For text or a key, a click or another key that works in between doesn’t start the count again. A different window or box, your own click or key before typing, a step you allowed, a named reference, a workflow, **One window only** and Stop still end it, also while Opensky waits for calm. A key you press right after Opensky’s own click into a box doesn’t. The AI looks again and can choose that click once more, which counts as one of the two. This isn’t possible for a button that the app names. If nobody knows which window has the keyboard, or after a click that wasn’t sent, no text goes out before a new click or app launch, and no key such as Enter. Keys that only move around still work. If the AI ends without a word after that, or after Opensky held text back because you clicked something else, Opensky doesn’t call it done. |
| **ACT-19** | Where nothing ever stands still, the button or box itself must look the same, or what’s right at the pointer if the app names neither. The place has to be watched first, and a change that comes to rest is an ordinary change. Something can pass right over it, such as snow, so Opensky compares it up to four times. If a mistake would cost something, everything around it that stands still must look the same too. A button that moves by itself, such as one that glows, needs the app to confirm the same button in the same place, and only an ordinary single click may follow. A text box that does needs the same box, and no click or key from you. If Opensky can compare only a whole window or screen, nothing changes, and it pauses. On X11, text can still follow Opensky’s own click into the same window. The spot of that click must look the same, and nobody may have touched the mouse or keyboard since. |
| **ACT-20** | On a Mac, a click in an ordinary window that isn’t in use brings that window forward first and then clicks once. Something that comes up over it, a different window at that place, or Stop prevents the click. A menu, a palette and the Dock are clicked as they are. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/bar-pointer.jpg" width="280" alt="Its own pointer"><br>Its own pointer<br><code>bar-pointer</code></td>
<td align="center" width="33%"><img src="design/screens/off-unsure.jpg" width="280" alt="Couldn’t confirm a click"><br>Couldn’t confirm a click<br><code>off-unsure</code></td>
<td align="center" width="33%"><img src="design/screens/off-protected.jpg" width="280" alt="Protected window"><br>Protected window<br><code>off-protected</code></td>
</tr>
</table>

**Code and tests.** [guard.js](app/controls/guard.js) holds the checks around every step, and [pointer.js](app/pointer.js) borrows the mouse. [native.js](app/native.js) sends the input on a Mac and on Windows, with [mac-keys.js](app/mac-keys.js) to find the keys of a Mac, [linux.js](app/linux.js) and [gnome.js](app/gnome.js) on Linux. [paste.js](app/paste.js) types through the clipboard, [front.js](app/controls/front.js) knows which app is in front, and [forward-mac.js](app/controls/forward-mac.js) brings a Mac window forward. Tests: [control guard](test/control-guard.test.js), [control references](test/control-references.test.js), [pointer](test/pointer.test.js), [input guard](test/input-guard.test.js), [paste](test/paste.test.js), [windows coming forward](test/mac-forward.test.js), [keyboard approval](test/keyboard-approval.test.js), [target check](test/target-check.test.js), [apps with more rights](test/windows-rights.test.js).

## Asking first

This is how Opensky earns trust. It doesn’t ask about every click, because people stop reading questions they see all day. It asks when a mistake would cost you something.

| What it’s about to do | Does it ask? | What can you say? |
| --- | --- | --- |
| Open, scroll, read, point | No | |
| Click and type along the way | No | |
| Send, post or share | Yes | “Allow 47” or “Allow” |
| Move or rename | Yes | “Allow 47” or “Allow” |
| Record the screen | Yes | “Allow 47” or “Allow” |
| Install something or accept terms | Yes | “Allow 47” or “Allow” |
| **Pay, order or book** | Yes | “Allow 47”, only with the number |
| **Delete** | Yes | “Allow 47”, only with the number |
| **Run a command** | Yes | “Allow 47”, only with the number |
| **Click something it can’t read** | Yes, unless the AI says it’s harmless | “Allow 47”. “Allow” is enough unless it pays, deletes or runs something |

The number is on the screen, in the question. Each question has a new one. You never need a keyboard or a mouse to answer.

**How it decides.** Opensky looks at the name of the button, in 16 languages, at the app in front and at the key. It knows what buttons such as “Delete”, “Don’t Save”, “Send”, “Replace”, “Install”, “Accept” and “Place your order” are called in all of them, with the words that macOS, Windows and large shops use. Return runs a command in a terminal and sends a message in a chat, for example. An editor with a terminal, such as VS Code, Rider or Android Studio, counts as one, because Opensky can’t tell which part of it has the keys. The AI also has to say what each step causes. If Opensky can’t tell, it asks. Answering a cookie notice isn’t accepting terms, so it doesn’t ask about that. If a button says just “Accept” or “Agree”, a button near it such as “Cookie settings” or “Reject all” tells Opensky that it’s a cookie notice. In Spanish and Arabic, the usual word for “Accept” is also on every OK button. Alone it doesn’t count there. A headline or a search result that mentions deleting or paying isn’t a button, and an order history doesn’t order anything. If the AI calls opening them harmless, there’s no question.

**You can change it** under **Settings → Ask before**:

| Choice | What it means |
| --- | --- |
| **Only when it matters** | The table above. This is what everyone starts with |
| **Every click and keystroke** | Asks before nearly everything. Good for anything sensitive |
| **Never** | Doesn’t ask. Opensky explains the risk first |

### Rules

| Rule | What must stay true |
| --- | --- |
| **ASK-1** | Only a person can approve. Time running out, an AI’s answer or something on a page never can. |
| **ASK-2** | No answer within 24 seconds means no. In a long text, turning a page starts them again. The question comes up just as fast while another app keeps the computer busy. |
| **ASK-3** | “Allow” covers one action. The next one asks again. |
| **ASK-4** | The question names the button or key and the app, and shows the exact words with hidden characters made visible. Key names such as “Page Up” and “Page Down” keep both words, including after a modifier, and the Windows key is called “Super” on Linux. The question never shows the AI’s own description of its plan. |
| **ASK-5** | Every question can be answered by voice while voice is on. “Allow 47” counts only if it’s the whole sentence, has the number of this question and was said after the question appeared. If you pause before the number for up to 3 seconds, both halves count together. It’s always recognized on your computer, in the language of the question, and never sent to an AI. An unclear answer leaves the question open. |
| **ASK-5a** | The question’s voice indicator measures only the current microphone block. Only complete 20 ms blocks count toward the quiet period before a spoken answer. Quiet means no louder than the room, so a fan doesn’t get in the way. Closing the question discards late answers. |
| **ASK-5b** | Each question gets a new random number from 22 to 99, without tens. It’s never the one before. Whisper is told what an answer looks like, with 21 and 35 as examples, which are never the number of a question. It’s never told the number itself, because a noise can turn into the words it was told. For the same reason, “Allow” on its own never counts in that reading. Three wrong numbers mean no. |
| **ASK-6** | Paying, deleting, running a command, a shortcut Opensky doesn’t know and any change in [the separate browser](#separate-browser-window) need the number, a click or the keys. A video playing on your computer could say “Allow”, but it can’t know the number. For everything else, “Allow” is enough, if Whisper hears it without having been told what to expect. When Automatic reads it in two languages, both readings must allow, and a refusal in either one declines the action. If Opensky can’t read a button, the question shows a picture of it. |
| **ASK-7** | Saying no is easier than saying yes. “No”, “Stop”, “Cancel”, “Never mind” and the words on the other button all work, also with “please” or said more than once. So do “No, stop”, “Allow. Stop!” and “stop” in another language. |
| **ASK-8** | The effect the AI declares for a step can add a question. It can’t take away one that Opensky has its own reason for. Changing the order of modifier keys or repeating one can’t skip a question. |
| **ASK-9** | A click in the first 400 milliseconds is ignored, because it was probably meant for something else. Long text has to be scrolled to the end first. The keys that allow an action turn its pages, so this works without a mouse. Holding them down never allows anything. Saying “Scroll down” or “Scroll up” turns them too. |
| **ASK-10** | After “Allow”, Opensky checks the app and the target once more. For typing and keys, the target is the box that gets them. If they changed, it doesn’t act. Something moving elsewhere on the screen doesn’t count. On a Mac, a click on “Allow” brings Opensky forward, so it first gives the keyboard back to the app you were in. |
| **ASK-11** | Clicking a number always asks, and so do the sensitive steps of a workflow, even with **Never**. |
| **ASK-12** | If you say no or don’t answer, nothing is done, and you can ask for it again with one button. |

**It can still miss something.** A page can give a button a harmless name. [What it can miss](SECURITY.md#when-opensky-asks-first)

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/ask-send.jpg" width="280" alt="Send"><br>Send<br><code>ask-send</code></td>
<td align="center" width="33%"><img src="design/screens/ask-click.jpg" width="280" alt="Click"><br>Click<br><code>ask-click</code></td>
<td align="center" width="33%"><img src="design/screens/ask-type.jpg" width="280" alt="Type"><br>Type<br><code>ask-type</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/ask-pay.jpg" width="280" alt="Pay"><br>Pay<br><code>ask-pay</code></td>
<td align="center" width="33%"><img src="design/screens/ask-delete.jpg" width="280" alt="Delete"><br>Delete<br><code>ask-delete</code></td>
<td align="center" width="33%"><img src="design/screens/ask-record.jpg" width="280" alt="Record"><br>Record<br><code>ask-record</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/ask-cancelled.jpg" width="280" alt="Cancelled by accident"><br>Cancelled by accident<br><code>ask-cancelled</code></td>
<td align="center" width="33%"><img src="design/screens/ask-timeout.jpg" width="280" alt="No answer"><br>No answer<br><code>ask-timeout</code></td>
<td align="center" width="33%"><img src="design/screens/settings-ask.jpg" width="280" alt="Ask before"><br>Ask before<br><code>settings-ask</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-ask-never.jpg" width="280" alt="Ask before: never"><br>Ask before: never<br><code>settings-ask-never</code></td>
</tr>
</table>

**Code and tests.** [cost.js](app/controls/cost.js) decides whether a step matters, and [question.js](app/controls/question.js) writes the question. [review.js](app/controls/review.js) shows it in [its own window](app/controls/review.html), and [answer.js](app/controls/answer.js) listens for “Allow 47”, while [wave-view.js](app/controls/wave-view.js) shows that it hears you. Tests: [approval](test/approval.test.js), [control guard](test/control-guard.test.js), [keyboard approval](test/keyboard-approval.test.js).

## Stopping and taking over

You never have to fight Opensky for your computer.

| You do this | Opensky does this |
| --- | --- |
| Press **Stop**, or <kbd>Esc</kbd> | Stops everything: the task, the microphone and sharing |
| Say “Stop” while it works | Stops the task and keeps listening. Say it again, or “Stop listening”, to end that too |
| Press <kbd>Esc</kbd> again within a second | Hides the bar |
| Type in another app | Voice can keep working on Mac and Windows when Opensky can tell the windows apart. A conflicting step pauses |
| Open the bar while it works | Pauses. **Carry on** or <kbd>Enter</kbd> continues |
| Click the bar while it only listens, or while you speak | Nothing. It gives the keyboard back when you speak or when your request starts, unless you typed in it |
| Move your mouse | Nothing. On Linux it waits for the mouse to rest before a click or a scroll, and pauses if you move it during one |
| Choose **Stop** in the menu bar or tray | The same as Stop, even when the bar is hidden |
| Run `opensky --stop` | The same, for a shortcut on Linux |

### Rules

| Rule | What must stay true |
| --- | --- |
| **STOP-1** | After Stop, nothing more is clicked or typed. Work that was still waiting is thrown away. On X11 and Hyprland, a character that has already started is finished, so its key doesn’t stay down. |
| **STOP-2** | Pressing Stop also ends the microphone, screen sharing and the connection to the AI. Saying it during work ends the work first (VOICE-12). |
| **STOP-3** | A late answer from an AI can’t start anything again. A request that reaches a closed connection can’t take a new picture or replace the last reply. |
| **STOP-4** | Stop can’t undo a click that already reached an app, and Opensky doesn’t pretend that it can. |
| **STOP-5** | **Carry on** looks at the screen before resuming a request, because part of the work may be done already. If no words came through yet and the microphone is still on, the bar returns to **Listening** with the same microphone. A live conversation keeps none of your words, so the bar listens again there. With a Google key it still knows what you talked about, unless you choose **Stop** or ten minutes pass. It’s told that the last request was cut off, so it doesn’t call that done and doesn’t go on with it by itself. Google can forget the conversation after a few minutes. Then a new one starts. It never repeats something you typed earlier. |
| **STOP-6** | On Windows, every key with a character counts as typing, also one that only some keyboards have, such as the key beside the left Shift on a German keyboard. A key that doesn’t type anything and is already stuck down when you send a request or start listening doesn’t count as typing. That covers input method keys such as Hangul or Kanji, Caps Lock, F13 to F24, and media and volume keys. Pressing it again counts as keyboard use. Another key that stays down, such as Ctrl, still pauses, because it would change what Opensky types. The pause says so. |
| **STOP-7** | Opening the bar during work pauses it. A pending local search can’t go on to ask the AI, and a delayed app launch is cancelled. The next spoken request can give the keyboard back unless you typed in the bar. |

When the AI itself presses Escape, such as to close a search bar, that key goes to the app and never stops Opensky. For about 0.15 seconds, your own <kbd>Esc</kbd> goes there too. **Stop** always works.

On Linux, people can choose how much mouse movement counts, under **Settings → More**. Opensky can’t always tell there that you’ve started typing, so use Stop or click the bar. Where the system keeps <kbd>Esc</kbd> for itself, such as Hyprland, people use [their own stop shortcut](docs/linux.md).

On Windows, a remote desktop that fills the screen sends every key to the other computer, also <kbd>Esc</kbd> and Opensky’s shortcut. Windows tells Opensky nothing about those keys. The bar stays on top, and a click on it pauses. [The guide](docs/commands.md#your-mouse-and-opensky) names the setting that keeps the keys on this computer.

**Code and tests.** `stop`, `cancel` and `finish` in [main.js](app/main.js), and [input-guard.js](app/input-guard.js) to notice that you’ve taken over. Tests: [input guard](test/input-guard.test.js), [Windows handover](test/windows-handover.test.js), [window lifecycle](test/window-lifecycle.test.js), and the [smoke test](scripts/smoke.js) in a real window.

## Pointing things out

Sometimes you want to be shown, not helped. Ask “Where do I turn on captions?” or say “Point to the Search button”, and Opensky marks it on your screen. You do the clicking.

| Mark | For |
| --- | --- |
| Pointer with a label | One button or place |
| Box | An area, such as a few rows |
| Underline | A word or a number |

If you name a button exactly, Opensky looks for it on your computer first. It can look beyond the short list it uses for numbers. If the search can’t finish or there isn’t exactly one match, your AI can help locate it. If you ask for something else too, as in “point to the Save button and click it”, your AI gets the whole request.

### Rules

| Rule | What must stay true |
| --- | --- |
| **MARK-1** | A mark never clicks, and you can click straight through it. |
| **MARK-2** | Marks go away after 7 seconds, with your next request or with Stop. |
| **MARK-3** | The local search needs one match. It can’t choose between two controls with the same name or assume the first is unique if it runs out of time or reaches a search limit. |
| **MARK-4** | A mark doesn’t cover what it points at. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/mark-label.jpg" width="280" alt="Pointer"><br>Pointer<br><code>mark-label</code></td>
<td align="center" width="33%"><img src="design/screens/mark-box.jpg" width="280" alt="Box"><br>Box<br><code>mark-box</code></td>
<td align="center" width="33%"><img src="design/screens/mark-line.jpg" width="280" alt="Underline"><br>Underline<br><code>mark-line</code></td>
</tr>
</table>

**Code and tests.** [overlay.js](app/overlay.js), [label.js](app/label.js) and [label.css](app/label.css) draw the marks. [map.js](app/controls/map.js) finds a button by its name. [pointing.js](app/pointing.js) and its [worker](app/label-worker.js) read text in a picture, on your computer. Tests: [pointing pool](test/pointing-pool.test.js), [control guard](test/control-guard.test.js).

## Numbers

A way to click by voice without describing anything. Say “Show numbers” and the visible buttons Opensky recognizes in the target window get numbers. Say “Click 7”, check the picture and say “Allow” with the number in the question. It doesn’t need an AI.

On Windows, Opensky allows up to 0.6 seconds to find buttons after it identifies the window. The time limit for the whole request still applies.

### Rules

| Rule | What must stay true |
| --- | --- |
| **NUM-1** | Up to 48 numbers, for 20 seconds. |
| **NUM-2** | A number is used once. After that, or if the window changes, ask for new ones. Hiding the numbers or asking for a new list cancels any earlier lookup or pending preview. |
| **NUM-3** | Clicking a number always asks first and shows which button it is. Speech can mishear a number. |
| **NUM-4** | A number that isn’t there is never guessed, and never passed on to an AI. Unclear choices such as “Click two, twice” or “Click # 2” also stay local and click nothing. **Try again** and **Carry on** keep a numbered selection local even after the numbers disappear. Without numbers on the screen, a request that names something, such as “Click three dots”, “Click one of the results” or “Click 10:30”, is no selection and goes to the AI. |
| **NUM-5** | Buttons with an unclear position are left out instead of getting a wrong number. |
| **NUM-6** | A button that’s still there keeps its number the next time you ask, also after it moved. New buttons take the lowest free numbers. If most buttons are new, the count starts over from the top. |
| **NUM-7** | If numbers can’t be shown at all, Opensky says why. On X11 it names the packages to install. On a Wayland desktop it says that this doesn’t work there yet. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/mark-numbers.jpg" width="280" alt="Numbers"><br>Numbers<br><code>mark-numbers</code></td>
</tr>
</table>

**Code and tests.** [numbers.js](app/controls/numbers.js). Tests: [numbers](test/numbers.test.js).

## Workflows

For something you do every day. Save up to eight built-in commands under a name, then run them together. You can leave a gap for something that changes, such as what to search for.

```text
save workflow find-text ["find on page","type {{query}}"]
run workflow find-text with ferry tickets
```

Besides the built-in commands, a workflow can `wait`, `wait for` a button to appear, `expect` that it’s there, and `click` it by name. Control names can have up to 96 characters. Opensky checks fixed names when you save and values you fill in when you run the workflow.

Each run starts at the first step. If you’ve already advanced a page by hand, a check such as `expect Current page 1` can prevent a second click on **Next**. Choose a control unique to that page or check which tab is selected.

To start from a task, type `learn workflow find-text`, then ask Opensky to do the steps. The bar counts up to eight. Type `review workflow` to see and edit the proposed command. Enter saves the draft. **Stop**, Escape or `cancel workflow` discards it. If a step fails, can’t be verified or can’t be included, Opensky discards the whole draft. Learning ends after five idle minutes before review.

When all the page tabs stay visible, save `["expect selected Page 1","click Next","wait for selected Page 2"]`. Running this again from Page 2 stops before the click. Use `checked` or `unchecked` for a checkbox or switch, `selected` or `unselected` for a tab or radio button, and `expanded` or `collapsed` for a submenu. A missing state never means “off”. `expect named Selected photos` looks for the literal label.

### Rules

| Rule | What must stay true |
| --- | --- |
| **FLOW-1** | Workflows run on your computer and never go to an AI, not even a misspelled one. |
| **FLOW-2** | What you fill in is always treated as plain text. It can’t turn into a command. |
| **FLOW-3** | Clicks, typing and other sensitive steps ask every time, whatever you chose under **Ask before**. |
| **FLOW-4** | A step that names a control needs one match in a completed search. If a step fails, the rest is skipped. Steps that are done stay done. |
| **FLOW-5** | Saving and deleting only work by typing. Running and listing also work by voice. |
| **FLOW-6** | The steps are saved as plain text. What you fill in isn’t saved. |
| **FLOW-7** | Before input, including after approval, confirm that each required state still belongs to one matching control in the same window. On Windows a separate read-only helper repeats the named search during replay. A partial list cannot pass it. Preserve older saved labels literally. |
| **FLOW-8** | A sentence ending or “please” after a workflow name can be ignored. A saved name that ends with “please” comes first. To delete a workflow, “please” needs a comma in front, so `delete workflow say please` never deletes `say`. Preserve punctuation in typed values, and never turn a punctuation-only voice input after `with` into a different workflow name. |
| **FLOW-9** | Learning starts only from the bar. It keeps supported actions in memory as templates. Typed values and click targets become fresh inputs. It never records personal keystrokes, screen content, requests or replies. Editing is local, even when the command is incomplete. Only a separate, valid save can write a file. |

**Code and tests.** [Workflows](app/workflows.js) and [learning](app/workflow-learning.js) have [replay tests](test/workflows.test.js), [bar command tests](test/typed-command.test.js) and a [smoke test](scripts/smoke-workflows.js) in a real window. [How to write one](docs/commands.md#save-and-replay-a-workflow)

## Screenshots and recordings

`screenshot` copies the shared screen to the clipboard. With ChatGPT and local transcription, saying “Take a screenshot” keeps both the words and the image on your computer. `record 5` records the screen for 5 seconds and saves a video in Movies, or in Videos on Windows and Linux.

### Rules

| Rule | What must stay true |
| --- | --- |
| **REC-1** | A recording lasts 1 to 15 seconds and never has sound. |
| **REC-2** | The bar shows red while it records. Red is kept for recording and deleting, so it always means something. |
| **REC-3** | If an AI wants to record, Opensky asks you first, unless you chose **Never**. If you asked for it yourself with the built-in command, it starts. |
| **REC-4** | Both stay on your computer. Opensky doesn’t upload them. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/bar-recording.jpg" width="280" alt="Recording"><br>Recording<br><code>bar-recording</code></td>
</tr>
</table>

**Code and tests.** `copy_region` and `record` in [main.js](app/main.js), and the recorder in [bar.js](app/bar.js). Tests: [share](test/share.test.js), [smoke test](scripts/smoke.js).

## Command line

`opensky-cli` runs a request from a terminal or a script, without the bar. It’s for people who automate things. For now it runs from the source code.

```sh
npm run cli -- "open the downloads folder"
```

### Rules

| Rule | What must stay true |
| --- | --- |
| **CLI-1** | It uses the same commands and the same checks as the app. Built-in commands still run if automatic selection finds no provider or detects a custom gateway without a model. The CLI checks explicit `--provider` and `--model` options before running any command. Each needs a nonblank ID, and a model needs a configured provider. The CLI rejects workflows, numbered controls and commands for the app’s browser locally. You can still open your default browser. |
| **CLI-2** | It asks in your terminal, with a new four-digit code each time. No answer within 24 seconds means no. The question makes hidden characters visible, including line separators and Hangul fillers. A script can’t answer, so piping `yes` into it approves nothing. |
| **CLI-3** | Where it can’t ask or can’t tell which window is in front, it does nothing. It never types into the terminal that asks. On Linux you can answer over SSH from another computer. Then the window in front may get the text, unless it could show a terminal too. |
| **CLI-4** | Keys come from the environment. It never reads the ones saved in the app. |
| **CLI-5** | The built-in `type` command keeps spaces and tabs in the supplied text, including at the end. The videos folder is Movies on a Mac. On Windows the CLI asks the system where a folder is now, such as in OneDrive, and stops if it can’t tell. On Linux the CLI reads the desktop’s folder names from `user-dirs.dirs`. A missing entry uses the usual English name. A configured path must point to an existing folder. |
| **CLI-6** | With `--json`, a provider selection error produces one error event on stdout before any action. In plain text mode the same error goes to stderr. |
| **CLI-7** | If PowerShell explicitly reports a security block while capturing the screen, the CLI explains the block without printing helper output or retrying capture. |
| **CLI-8** | When asked to scroll at a specific point, the CLI can correct a small positioning error. It checks the exact point again before scrolling once. Stop or a changed target prevents the scroll. |
| **CLI-9** | If a single button changes under the pointer on Linux, the first approval no longer applies. The terminal can ask for a new code. The pointer, new picture, display and focused window must still match. |

On X11 it sends a picture of all your displays, not only the main one. There’s no voice, recording, numbers or workflows yet. Typing by an AI doesn’t work on a Mac or on Windows, and nothing that needs your approval works on Windows. [The full guide](docs/cli.md)

**Code and tests.** [opensky-cli.js](bin/opensky-cli.js) starts [cli.js](app/headless/cli.js), which uses [runner.js](app/headless/runner.js), [approve.js](app/headless/approve.js), [capture.js](app/headless/capture.js), [target.js](app/headless/target.js), [remote.js](app/headless/remote.js) and [open.js](app/headless/open.js). Tests: [CLI](test/headless-cli.test.js), [runner](test/headless-runner.test.js), [approve](test/headless-approve.test.js), [capture](test/headless-capture.test.js), [remote](test/headless-remote.test.js).

## Settings

Settings open inside the bar, one page at a time. If you move the bar to a shorter screen, open pages and replies adjust to fit. You can scroll to the last row and **Back** takes you to the row you left. If the screen size changes, only the list scrolls to keep that row in view. The command bar stays in reach. With Reduce Motion on, the new page appears in place immediately. There’s no Save button, except for your instructions. Changes count right away.

**By voice.** Say “Open your settings” or “Opensky settings”, then the name of what you see: “Voice”, “Language”, “Korean”, “Turn on Slower mouse”, “Back” or “Close”. “Scroll down” and “Scroll up” move a long page. On a page with a search field, any other words go into it, and under **Instructions** they become part of the text until you say “Save” or “Back”. This works when speech is turned into text on your computer. Setup, which you need to connect another AI, and a new shortcut still need the mouse or the keyboard.

| Page | What you can change | Starts as |
| --- | --- | --- |
| **Your AI** | The account or key, the model, the speed with ChatGPT, live conversation | What you chose in setup |
| **Voice** | On or off, the language, who hears you, listening when the bar opens, starting with “Hey Opensky” | On, automatic, on your computer, listening, without “Hey Opensky” |
| **Ask before** | [When Opensky asks](#asking-first) | Only when it matters |
| **Access** | [Each permission](#permissions), and one test for all of them | |
| **Shortcut** | The keys that open Opensky | Ctrl + Space |
| **Show Opensky in** | Menu bar or tray, Dock or taskbar, or both | Both |
| **Open at login** | Whether it starts with your computer | Off |
| **More → What you can say** | Nothing. It’s a list to try | |
| **More → Instructions** | Up to 3,000 characters that go with every request | Empty |
| **More → Screen to share until you quit** | Which display Opensky sees, marks and records on Mac, Windows or X11 with multiple displays | The screen I’m using |
| **More → One window only** | Limit typed requests to one window on Mac, Windows or X11. Open the bar with the shortcut from that window and type `use this window` | Off |
| **More → Slower mouse** | Moves slowly, so you can follow along | Off |
| **More → Share button names** | Helps your AI find things. Names can include private text. Not shown for Gemini Live from Google AI Studio, which [never gets them](#seeing-the-screen) | Off |
| **More → Pause when I move the mouse** | How much movement counts, during a click and before it. Linux only | Easily |
| **More → Updates** | Automatic updates, and **Check now** | On |
| **More → Set up again** | Opens setup | |

If you close Settings while Opensky checks a choice in **More models**, the command bar stays visible when the check finishes. If you move to another page, you stay there with any edits you’ve made.

### Rules

| Rule | What must stay true |
| --- | --- |
| **SET-1** | Every row shows its current value, so you don’t have to open it to find out. |
| **SET-2** | A good default is better than another setting. New settings need a reason. |
| **SET-3** | A setting that doesn’t do anything for you isn’t shown. |
| **SET-4** | Anything that changes who gets your voice, screen or words says so on the same page. |
| **SET-5** | An update never changes something you chose, unless it tells you. |
| **SET-6** | One window only remembers the restriction across restarts. Each new selection needs a typed command and a unique native window. Stop forgets the selection. A missing or ambiguous source, a move or a change of focus cannot authorize a display or another window. |
| **SET-7** | A name you say in Settings does the same as a click on it. Only the whole sentence counts, and only after you opened Settings by voice. If a word was misheard, the closest name on the page counts when no other is near. A language, an AI, **Never** and **Set up again** need their exact name, and turning voice off needs “Turn off”. Nothing you say there goes to an AI or does anything on the desktop. “Turn on” never turns something off. The wave and Stop stay in sight while Opensky listens. If a change ends listening, it goes on afterwards, but never with an AI that hears you directly. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/settings.jpg" width="280" alt="Settings"><br>Settings<br><code>settings</code></td>
<td align="center" width="33%"><img src="design/screens/settings-ai.jpg" width="280" alt="Your AI"><br>Your AI<br><code>settings-ai</code></td>
<td align="center" width="33%"><img src="design/screens/settings-ai-google.jpg" width="280" alt="Your AI with a Google key"><br>Your AI with a Google key<br><code>settings-ai-google</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-switch.jpg" width="280" alt="Switch AI"><br>Switch AI<br><code>settings-switch</code></td>
<td align="center" width="33%"><img src="design/screens/settings-more.jpg" width="280" alt="More"><br>More<br><code>settings-more</code></td>
<td align="center" width="33%"><img src="design/screens/settings-instructions.jpg" width="280" alt="Instructions"><br>Instructions<br><code>settings-instructions</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-shortcut.jpg" width="280" alt="Shortcut"><br>Shortcut<br><code>settings-shortcut</code></td>
<td align="center" width="33%"><img src="design/screens/settings-shortcut-record.jpg" width="280" alt="Shortcut: recording"><br>Shortcut: recording<br><code>settings-shortcut-record</code></td>
<td align="center" width="33%"><img src="design/screens/settings-shortcut-taken.jpg" width="280" alt="Shortcut: already used"><br>Shortcut: already used<br><code>settings-shortcut-taken</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/win-settings.jpg" width="280" alt="Settings"><br>Settings<br><code>win-settings</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/settings-window.jpg" width="280" alt="One window only"><br>One window only<br><code>settings-window</code></td>
<td align="center" width="33%"><img src="design/screens/settings-spoken.jpg" width="280" alt="Settings by voice"><br>Settings by voice<br><code>settings-spoken</code></td>
<td align="center" width="33%"><img src="design/screens/settings-wake.jpg" width="280" alt="Start with “Hey Opensky”"><br>Start with “Hey Opensky”<br><code>settings-wake</code></td>
</tr>
</table>

**Code and tests.** [Window selection](app/window-only.js) has [scope tests](test/window-only.test.js). [settings.js](app/settings.js) draws the pages. [bar.css](app/bar.css) shares the available height between the command bar and the open page. [options.js](app/options.js) checks each value before it’s saved. See the [setup](test/setup.test.js), [connections](test/connections.test.js), [language](test/i18n.test.js) and [display resize](scripts/smoke.js) tests.

## Menus, shortcut and login

Opensky lives where you’d look for it: in the menu bar and the Dock on a Mac, or in the tray and the taskbar on Windows. The menu says what’s going on and has the few things people open it for. If something needs you, that comes first.

The shortcut is Ctrl + Space. If that isn’t free, Opensky tries Alt + Space and then Ctrl + Alt + Space. On GNOME with Wayland, Hyprland, niri and Sway, people set the shortcut [in their desktop](docs/linux.md).

### Rules

| Rule | What must stay true |
| --- | --- |
| **HOME-1** | The menu only shows what works right now. While the microphone waits for “Hey Opensky”, the menu says so. While Opensky is busy, **Stop** is at the top. If the menu window closes or its contents crash, the next click recreates it with the current choices. A late error from the old menu can’t open another one. |
| **HOME-2** | If something is off, the way to fix it comes first. |
| **HOME-3** | Back, Escape, Cancel, Close and a failed save keep the previous shortcut working. If another app takes those keys while you’re recording, Settings shows **Not set**. A check that still runs from the start never replaces the shortcut you chose meanwhile. Opensky warns you about keys already in use. A shortcut uses the letter or digit on the key, on any keyboard. On a Mac whose keyboard needs Shift for digits, such as a French one, Opensky asks for another key instead of one that would never arrive. Shift as the only modifier works with F1 through F24, so typing a capital letter won’t open the bar. |
| **HOME-4** | Opening at login is your choice. Opensky then waits quietly: no bar, no sharing, and no microphone unless you turned on “Hey Opensky”. |
| **HOME-5** | **Quit Opensky** really quits, including its speech and AI programs. |
| **HOME-6** | There’s only ever one Opensky running. Opening it again brings back the bar. |
| **HOME-7** | On Mac, **Dock** and **Both** use the app’s own icon with the usual macOS margins in the download at launch and after opening a window. **Menu bar** hides it. If the Dock can’t appear, the menu stays available. |
| **HOME-8** | On Windows, Opensky’s button in the taskbar opens the bar, and you can type in it at once. Alt + Tab and the view of all windows leave Opensky out, so they go to the window you used before. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/menu-mac.jpg" width="280" alt="Menu bar menu"><br>Menu bar menu<br><code>menu-mac</code></td>
<td align="center" width="33%"><img src="design/screens/menu-dock.jpg" width="280" alt="Dock menu"><br>Dock menu<br><code>menu-dock</code></td>
<td align="center" width="33%"><img src="design/screens/menu-working.jpg" width="280" alt="Menu while working"><br>Menu while working<br><code>menu-working</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/menu-mic-off.jpg" width="280" alt="Menu with the microphone off"><br>Menu with the microphone off<br><code>menu-mic-off</code></td>
<td align="center" width="33%"><img src="design/screens/menu-tray.jpg" width="280" alt="Windows tray menu"><br>Windows tray menu<br><code>menu-tray</code></td>
<td align="center" width="33%"><img src="design/screens/menu-taskbar.jpg" width="280" alt="Windows taskbar menu"><br>Windows taskbar menu<br><code>menu-taskbar</code></td>
</tr>
</table>

**Code and tests.** [presence.js](app/presence.js) and [menu.js](app/menu.js) for the menus, [hotkey.js](app/hotkey.js) for the shortcut, [login.js](app/login.js) for opening at login. Tests: [presence](test/presence.test.js), [setup](test/setup.test.js), [login](test/login.test.js).

## When something is off

Things go wrong: the internet drops, a key expires, a plan runs out. Opensky says what happened, what still works and what to do next, in normal words. That includes a limit or an outage that a service reports in the middle of a reply or a live conversation. Its own words stay private.

| What happened | What Opensky offers |
| --- | --- |
| The microphone is off | Turn it on. Typing still works |
| The selected ChatGPT model can’t hear speech | Open Voice settings to choose another model or turn on local transcription, or type instead |
| There’s no internet | Try again. Built-in commands still work |
| The connection to ChatGPT breaks during an answer | Nothing to do. Opensky says that it’s connecting again and carries on without repeating a click. After about half a minute without a connection, it says that it can’t reach ChatGPT |
| The company or your own server didn’t accept your key | Paste a new one. For your server, that’s next to its address |
| Your own server stops answering while setup checks a model | **Try again** refreshes the list. The model you picked stays selected if it’s still available and you haven’t edited the address or key. Press **Continue** to try that model again. |
| You reached your plan’s limit or a budget you set for your key, or your ChatGPT workspace is out of credits, also if the service only says so in the middle of a reply | Use another AI |
| Vercel wants a payment card before it answers | Add one there, then try again |
| ChatGPT signed you out | Sign in |
| ChatGPT refuses a request, for example because of your location | Try again, or use another AI |
| Gemini or an OpenAI key can’t be used in your location | Use another AI |
| Your own Codex settings have something Codex can’t read | Correct the file it names, or use another AI |
| Your Codex is too old for the ChatGPT model | Let Opensky add its own copy |
| The AI’s service fails or never answers, or ChatGPT’s connector stops during a request | Try again, or use another AI. It isn’t shown as a problem with your internet, key or sign-in |
| Your server doesn’t answer, or answers with an error of its own | Try again, or use another AI |
| Voice stopped or couldn’t start | Try again, or type. If the speech program inside Opensky stopped answering, Opensky has replaced it by then. The same goes for the private AI |
| Speech took too long because memory is full, on Windows | Close some apps or browser tabs, then try again |
| The speech server you run yourself drops the connection before it answers | Restart it, then try again |
| The model on your computer stopped | Try again, or use another AI |
| The AI sent something Opensky can’t use | Try again, or use another AI |
| Your own server gives two steps the same ID | Check the server, or use another AI. Opensky stops so that nothing happens twice |
| A step isn’t possible, such as opening an app Opensky doesn’t know | Say it another way, or use another AI |
| Opensky couldn’t see your screen | Try again. It isn’t shown as a problem with your AI or the internet |
| A click changed nothing | Look again |
| Windows blocked part or all of a step | Check the result and finish the step before you choose **Carry on** |

### Rules

| Rule | What must stay true |
| --- | --- |
| **FIX-1** | Never a dead end. Every problem offers a next step. If Ollama’s model can’t see pictures, Opensky asks you to choose one that can. If Ollama or Studio takes more than two minutes, it suggests a smaller model or a shorter request. If a local server reports an error or refusal alongside a plan, Opensky skips all its steps. |
| **FIX-2** | No error codes. Name the company or the thing, then the way out. If the local model can’t start, the steps help you with that model. A failed download has its own recovery steps. If a reply contains an error instead of an answer, Opensky keeps the service’s raw reply private. The same goes for the web addresses and request numbers that Codex adds when ChatGPT refuses a request. If the AI sends steps that Opensky can’t run, people don’t get the technical reason either. |
| **FIX-3** | Messages and logs never contain a key. |
| **FIX-4** | Opensky offers another AI. It never switches for you. When Google or OpenAI explicitly declines because of your location, setup, live voice and every other request explain why, and never blame your key. You can choose another AI. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/off-offline.jpg" width="280" alt="Offline"><br>Offline<br><code>off-offline</code></td>
<td align="center" width="33%"><img src="design/screens/off-key.jpg" width="280" alt="Key not accepted"><br>Key not accepted<br><code>off-key</code></td>
<td align="center" width="33%"><img src="design/screens/off-limit.jpg" width="280" alt="Plan limit reached"><br>Plan limit reached<br><code>off-limit</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/off-signed-out.jpg" width="280" alt="Signed out"><br>Signed out<br><code>off-signed-out</code></td>
<td align="center" width="33%"><img src="design/screens/off-server.jpg" width="280" alt="Server not answering"><br>Server not answering<br><code>off-server</code></td>
<td align="center" width="33%"><img src="design/screens/off-signin.jpg" width="280" alt="Closed the sign-in"><br>Closed the sign-in<br><code>off-signin</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/off-old-connector.jpg" width="280" alt="ChatGPT connector too old"><br>ChatGPT connector too old<br><code>off-old-connector</code></td>
<td align="center" width="33%"><img src="design/screens/off-answer.jpg" width="280" alt="The AI’s answer can’t be used"><br>The AI’s answer can’t be used<br><code>off-answer</code></td>
</tr>
</table>

**Code and tests.** [trouble.js](app/trouble.js) has every message and its buttons. Tests: [setup](test/setup.test.js), [i18n](test/i18n.test.js).

## Updates

Opensky keeps itself up to date. Once a day it asks GitHub whether there’s a new version, downloads it in the background and installs it when you quit.

### Rules

| Rule | What must stay true |
| --- | --- |
| **UPD-1** | Before the very first check, Opensky tells you that it will contact GitHub, and lets you turn it off. |
| **UPD-2** | It never restarts by itself. |
| **UPD-3** | An update is checked before it’s installed. On a Mac and on Windows, it must also be signed by the same publisher. |
| **UPD-4** | The check contains nothing about you, your settings or what you do. GitHub sees your IP address, as any website does. |
| **UPD-5** | A copy that can’t replace itself, such as the Windows ZIP, offers a release link during both manual and daily checks. |
| **UPD-6** | If the daily check fails, Opensky doesn’t bother you. It tries again later. |
| **UPD-7** | Leaving an update notice for Settings or another request dismisses it. It never starts a download or restart, and the next manual or daily check can run. |

### Screens

<table>
<tr>
<td align="center" width="33%"><img src="design/screens/update-daily.jpg" width="280" alt="Automatic updates"><br>Automatic updates<br><code>update-daily</code></td>
<td align="center" width="33%"><img src="design/screens/update-getting.jpg" width="280" alt="Downloading"><br>Downloading<br><code>update-getting</code></td>
<td align="center" width="33%"><img src="design/screens/update-ready.jpg" width="280" alt="Ready to restart"><br>Ready to restart<br><code>update-ready</code></td>
</tr>
<tr>
<td align="center" width="33%"><img src="design/screens/update-manual.jpg" width="280" alt="Can’t update itself"><br>Can’t update itself<br><code>update-manual</code></td>
<td align="center" width="33%"><img src="design/screens/update-asks-less.jpg" width="280" alt="Fewer questions"><br>Fewer questions<br><code>update-asks-less</code></td>
<td align="center" width="33%"><img src="design/screens/settings-updates.jpg" width="280" alt="Updates"><br>Updates<br><code>settings-updates</code></td>
</tr>
</table>

**Code and tests.** [updates.js](app/updates.js). Tests: [updates](test/updates.test.js).

## Languages

There are four different things here, and it helps to keep them apart.

| What | Languages |
| --- | --- |
| The app itself: menus, setup, settings | English, Korean, Simplified Chinese and Traditional Chinese. It follows your system, and uses English for the rest |
| Built-in commands | Full in English, more in Chinese, and [the most common phrases](app/phrases.json) in many others |
| What you say and what the AI answers | **Settings → Voice → Language**, or automatic. It depends on the speech program and your AI |
| The guides | The README in [74 languages](docs/languages/README.md) |

### Rules

| Rule | What must stay true |
| --- | --- |
| **LANG-1** | All app text can be translated, including tooltips, screen reader labels and permission messages. Nothing is written straight into a screen. The Gemini Live description names who receives your voice and screen in each language. |
| **LANG-2** | There’s room for text that’s 40% longer than English, and for languages that read from right to left. |
| **LANG-3** | If the speech program doesn’t know your language, Opensky says so instead of writing nonsense. |

**Code and tests.** [i18n.js](app/i18n.js) has the translations, and [languages.js](app/languages.js) the list of languages. Tests: [i18n](test/i18n.test.js), [languages](test/languages.test.js).

## Privacy and data

[SECURITY.md](SECURITY.md) has every detail. This is the short version.

### What leaves your computer

| You use | Who gets something | What |
| --- | --- | --- |
| Built-in commands, numbers and workflows | Nobody | |
| Separate browser window | The site you opened | HTTPS requests and what you enter on that site. A later screen share can show this window. |
| The private AI on this computer | Nobody | |
| ChatGPT | OpenAI | Your words and pictures of your screen. Your voice only if local transcription is off and the model accepts audio |
| An API key | That company, and for OpenRouter, Vercel and TrustedRouter also the company behind the model | Your words, the recent conversation and pictures of your screen |
| A live conversation | That company, and for OpenRouter also Google | Your voice and your screen, until you stop |
| Your own server | That server | Your words, the recent conversation and pictures of your screen |
| Downloads and updates | Hugging Face, npm or GitHub | Your IP address |

### What stays on your computer

Opensky keeps these in its own folder.

| File | What’s in it |
| --- | --- |
| `preferences.json` | Your settings and instructions as plain text, and your keys, encrypted. Changes are written to a private temporary file in the same folder, and flushed to the disk, before replacing the saved copy. A failed write or a power cut leaves the previous or the new settings intact. |
| `workflows.json` | Your workflows, as plain text |
| `models/` | The private AI, if you downloaded it |
| `connector/` | Codex and its desktop tool host for ChatGPT. If an older copy lacks the host, choose ChatGPT in setup to add it from the verified package. |
| `gnome-session` | A token for the screen and remote control you let GNOME remember |

### Rules

| Rule | What must stay true |
| --- | --- |
| **DATA-1** | Opensky doesn’t collect anything about how you use it. |
| **DATA-2** | Saved keys stay in the main part of the app. Its windows can’t read them back, and apps that Opensky opens don’t get them. |
| **DATA-3** | A new place that data goes to, a new permission or a new saved value is explained in SECURITY.md in the same change. |
| **DATA-4** | The speech and AI programs inside the app only listen on your own computer, at a secret address. |
| **DATA-5** | Opensky’s windows can’t open other pages, and have no more access than they need. |

**Code and tests.** [providers.js](app/providers.js), [preload.js](app/preload.js), [setup-preload.js](app/setup-preload.js), [menu-preload.js](app/menu-preload.js) and [review-preload.js](app/controls/review-preload.js). Tests: [preload](test/preload.test.js), [provider environment](test/provider-environment.test.js), [Codex environment](test/codex-environment.test.js).

## Windows, Mac and Linux

| | Mac | Windows | Linux |
| --- | --- | --- | --- |
| Download | Apple Silicon | x64 | x64 |
| Comes as | Installer (DMG) or ZIP | Installer or ZIP | AppImage or archive |
| Signed | Yes, and checked by Apple | Yes | No, use the checksums |
| Sends clicks and keys with | macOS itself | Windows itself | `xdotool` on X11, `wlrctl` and `wtype` on Hyprland, the system’s portal on GNOME |
| Reads button names with | Accessibility | UI Automation | AT-SPI, on X11 |

On Windows, a small signed program inside Opensky reads and presses other apps’ buttons. It’s ready when the app is, so nothing has to be put together on the person’s computer first.

The published Windows download is x64, and Windows on ARM runs it too. Speech and the private AI would be several times slower that way, so the download carries both programs for ARM as well. If a processor can’t run them, Opensky uses the x64 ones. The x64 package also keeps its second speech program for older PCs.

The [Windows ARM check](.github/workflows/windows-arm.yml) builds a separate development package on Windows 11 ARM. It checks the processor type of the app, input library and both local servers before testing speech and a question about a sample picture. It does not publish an installer.

**Linux isn’t one system.** What works depends on the desktop:

| Desktop | What works |
| --- | --- |
| X11 | Everything that Linux has |
| Hyprland and Omarchy | Opensky starts its windows on X11, while native Wayland tools handle input and capture. They’re as big as the display’s own scale says, also if `GDK_SCALE` says something else, without a frame or blur from Hyprland. One display. No numbers, and people set their own shortcuts |
| GNOME with Wayland | Opensky starts its windows on X11 and uses the system portal for sharing. It reads the picture and the pointer’s place straight from PipeWire, which GNOME shares them with. The AppImage starts its replacement before exiting so the app can open after the first mount goes away. GNOME asks before sharing and shows an indicator. No numbers |
| niri and Sway | An experiment with four commands: `scroll`, `screenshot`, `open` and `label` |
| Others with Wayland, such as KDE Plasma and COSMIC | Not supported yet. A request that would pause there says so instead, because **Carry on** would only lead to the same pause again. If the login screen offers an X11 session, that works |

On X11, GNOME’s newer apps, such as Files, Text Editor and Calculator, only say where things are inside their own window. Opensky asks X11 where that window is, so it looks in the right place. The older Text Editor in Ubuntu 22.04 can’t say what’s at a point, so its buttons have no names, and Opensky clicks what it sees in the picture.

[How to set up each Linux desktop](docs/linux.md)

**Code and tests.** [native.js](app/native.js), [linux.js](app/linux.js) with [its connection to X11](app/x11.js), [the keys it borrows](app/x11-keys.js), [what the mouse is on](app/x11-pointer.js) and [the switch for input methods](app/input-method.js), [gnome.js](app/gnome.js) with [its helper](app/gnome-portal.py) and [the screen it reads](app/pipewire.py), and [wayland.js](app/wayland.js) for niri and Sway. Tests: [Linux](test/linux.test.js), [X11 keys](test/x11-keys.test.js), [input methods](test/input-method.test.js), [GNOME](test/gnome.test.js), [Wayland](test/wayland.test.js), [Windows keys](test/windows-extended-keys.test.js).

## How the app is put together

Opensky is an [Electron](https://www.electronjs.org) app in plain JavaScript. There’s no framework and no build step for the code. One main process decides and acts. The windows only show things and report what you pressed.

```mermaid
flowchart LR
  subgraph W["Windows. They show and report"]
    bar["Bar and settings"]
    review["Question"]
    overlay["Marks and pointer"]
    setup["Setup and practice"]
    menu["Menu"]
  end
  subgraph M["Main process. It decides and acts"]
    main["main.js"]
    commands["Commands"]
    guard["Checks and questions"]
    client["The AI you chose"]
  end
  subgraph C["Your computer"]
    driver["Mouse, keyboard, screen"]
    whisper["Speech program"]
    model["Private AI"]
  end
  bar <--> main
  setup <--> main
  menu <--> main
  main --> overlay
  main --> commands
  main --> guard
  guard <--> review
  guard --> driver
  main <--> client
  client <--> whisper
  client <--> model
  client <-->|"if you chose one online"| cloud["OpenAI, Google and others"]
```

**One idea to know: the epoch.** [main.js](app/main.js) has a number called `epoch`. Every Stop and every new request raises it. Work that takes time remembers the number it started with, and checks it again before doing anything. If it’s different, the work is out of date and ends there. That’s how Stop really stops things.

### The files

| Part | Files |
| --- | --- |
| Where everything comes together | [main.js](app/main.js) |
| Understanding a request | [commands.js](app/commands.js), [shortcuts.js](app/shortcuts.js), [phrases.json](app/phrases.json), [languages.js](app/languages.js), [conversation.js](app/conversation.js), [workflows.js](app/workflows.js) |
| Checks, questions and numbers | Everything in [app/controls](app/controls) |
| Mouse, keyboard and screen | [native.js](app/native.js), [pointer.js](app/pointer.js), [input-guard.js](app/input-guard.js), [paste.js](app/paste.js), [share.js](app/share.js), [linux.js](app/linux.js), [input-method.js](app/input-method.js), [gnome.js](app/gnome.js), [wayland.js](app/wayland.js), [windows-apps.js](app/windows-apps.js) |
| Voice | [audio.js](app/audio.js), [speech.js](app/speech.js), [whisper.js](app/whisper.js), [local-services.js](app/local-services.js) |
| Choosing an AI | [ai.js](app/ai.js), [providers.js](app/providers.js), [connections.js](app/connections.js), [connector.js](app/connector.js), [on-device.js](app/on-device.js), [download.js](app/download.js), [certificates.js](app/certificates.js), [proxy.js](app/proxy.js), [gateway-url.js](app/gateway-url.js) |
| ChatGPT | [codex.js](app/codex.js) |
| API keys and your own server | [chat-completions.js](app/chat-completions.js) and [chat-stream.js](app/chat-stream.js) are shared. Then [openai.js](app/openai.js), also for Google without live, [openrouter.js](app/openrouter.js), [vercel.js](app/vercel.js), also for your own server, [deepseek.js](app/deepseek.js), [trustedrouter.js](app/trustedrouter.js) |
| Live conversations | [gemini.js](app/gemini.js), [gemini-wire.js](app/gemini-wire.js), [realtime.js](app/realtime.js), [minicpm.js](app/minicpm.js) |
| Private AI, Ollama and Studio | [local-vision.js](app/local-vision.js) |
| Windows | [bar.js](app/bar.js), [settings.js](app/settings.js), [setup-window.js](app/setup-window.js), [setup.js](app/setup.js), [coach.js](app/coach.js), [helper.js](app/helper.js), [menu.js](app/menu.js), [overlay.js](app/overlay.js), [label.js](app/label.js) |
| The bridge between windows and main | [preload.js](app/preload.js), [setup-preload.js](app/setup-preload.js), [menu-preload.js](app/menu-preload.js), [review-preload.js](app/controls/review-preload.js) |
| Looks | [tokens.css](app/tokens.css), [ui.css](app/ui.css), [ui.js](app/ui.js), [wave.js](app/wave.js), [sky.js](app/sky.js), [examples.js](app/examples.js) |
| Living on your computer | [presence.js](app/presence.js), [hotkey.js](app/hotkey.js), [login.js](app/login.js), [permissions.js](app/permissions.js), [updates.js](app/updates.js), [visibility.js](app/visibility.js), [bar-bounds.js](app/bar-bounds.js), [options.js](app/options.js), [trouble.js](app/trouble.js), [i18n.js](app/i18n.js) |
| Saving files safely | [save-file.js](app/save-file.js) |
| Command line | Everything in [app/headless](app/headless) |

## Testing and releasing

| Check | What it does | When |
| --- | --- | --- |
| `npm run check` | Formatting and all automated tests, with pretend desktops and pretend AIs | Every code change |
| `npm run smoke` | Opens real Opensky windows with simulated displays. Checks screen selection, delayed capture and Stop with [two screens](scripts/screen-fixture.js). Doesn’t contact an AI | Anything people see, or that touches the desktop |
| `npm run smoke:browser` | Waits for the local page to render. Checks isolation, named controls, missing previews, refusal, page changes, Stop and cleanup | Each desktop CI run |
| `npm run bench:scroll` | [Scroll made-up pages](docs/desktop-benchmarks.md#scrolling) in a hidden window. Real scrolls must be noticed, and nothing else may count as one | Each desktop CI run |
| [X11 screen check](scripts/x11-capture.js) | Open and release a stream twice and verify that both colored panels swap sides on a fresh 1920 × 1200 virtual display | Trusted builds on GitHub-hosted Linux |
| [Windows input checks](scripts/windows-readback.js) | Verify one native click at the center of a local button, wheel movement, arrow events and typed text in temporary Chromium windows. A window change or cancellation must stop typing. | Trusted pull requests and pushes to main on GitHub-hosted Windows |
| [Spoken requests](scripts/spoken-window.js) | The real app with real clicks, keys and pictures of the screen, and a pretend microphone, speech server and AI. Someone speaks, clicks the bar at every moment, moves the mouse, or takes over in another window. The text must land in the right window, or nowhere. With a second display, also requests on that one | Trusted pull requests and pushes to main, on GitHub-hosted Mac, Windows and Linux, and with two pretend displays on Linux |
| `npm run bench:desktop` and `npm run bench:desktop:window` | [Verify task outcomes](docs/desktop-benchmarks.md) in memory and in a hidden Electron window, counting wrong actions and false pauses | Each desktop CI run |
| `npm run test:voice` | [How well it hears spoken requests](docs/fast-voice.md) in a quiet and a noisy room, and what interrupts it. Needs the built speech server and a Mac’s voices | Changes to voice |
| `npm run test:understanding` | [How well a real AI carries out everyday tasks](docs/desktop-benchmarks.md#everyday-tasks-with-a-real-ai) in stand-in apps. Uses your ChatGPT plan | Changes to what the AI is told, run by hand |
| `npm run audit:deps` | Checks the packages we depend on | Changes to packages |
| `npm run pack` | Builds the app on your computer, as **Opensky Dev** | Changes to packaging |

Every pull request runs these on Mac, Windows and Linux. The same job builds the app and tries the packaged speech program and, on Mac and Windows, the AI program. A build command that exits unsuccessfully or is killed must fail the build. The [daily report test](docs/desktop-benchmarks.md#daily-report) sends synthetic speech through Whisper and checks the resulting draft in a hidden editor.

What automated tests can’t tell us is how Opensky feels on a real computer: your microphone, your display, your apps. That’s why a report such as “I tried this on Windows 11 and it worked” is so useful.

For a release, the Mac and Windows downloads are signed, the Mac one is also checked by Apple, and [a separate job](.github/workflows/verify-downloads.yml) downloads what was published and checks it. On the official hosted desktops, the checks compare the downloaded app code and assets with the release source and verify startup. The [release task test](scripts/test-release.sh) runs the hidden editor scenario with the downloaded speech server. Only [the maintainer](GOVERNANCE.md) publishes releases. [Every step](CONTRIBUTING.md#package-a-build)

The [Windows launch check](scripts/test-windows-launch.ps1) uses a fresh temporary profile for each copy. If a helper still has a file open after the app exits, the check gives it up to five seconds to release the file. A profile that can’t be removed fails the check.

## What isn’t done yet

Things we know about. [The roadmap](ROADMAP.md) says what comes next, and [the open issues](https://github.com/saadkamal/opensky/issues) have the bugs.

| Gap | Where |
| --- | --- |
| The 0.9 look needs a try on real Windows and Linux desktops | [Setup](#setup) |
| We need a result from Windows 11 with Smart App Control on | [Windows](#windows-mac-and-linux) |
| On Windows, the private AI runs on the processor only. With two processor cores, an answer takes about 70 seconds, or 30 with a smaller picture | [Your AI](#your-ai) |
| On Windows and Linux, the ChatGPT connector arrives on a new computer and starts. Signing in with it needs a try there | [Your AI](#your-ai) |
| The tile you drag into System Settings stays at the bottom of the screen. It should follow the window | [Permissions](#permissions) |
| The cursor and highlight ring from the design aren’t built. The pointer mark does both jobs | [Pointing things out](#pointing-things-out) |
| Numbers, and finding a button by its name, don’t work on Wayland | [Numbers](#numbers) |
| Opensky sees just one display at a time, and needs a new picture for a window on another one. GNOME shares the display picked in its dialog. Hyprland needs a single one | [Seeing the screen](#seeing-the-screen) |

## Your first day

1. **Use it.** [Download Opensky](README.md#download), go through setup and do the three practice tasks. Then try “Show numbers”, and press Stop in the middle of something.
2. **Read [what happens when you ask for something](#what-happens-when-you-ask-for-something)** and [asking first](#asking-first). Those two explain most decisions in the code.
3. **Look through [every screen](design/SCREENS.md)**, or open [the prototype](design/prototype.html) in your browser and click around.
4. **Run it yourself.** You need Node.js 24. [CONTRIBUTING.md](CONTRIBUTING.md#run-a-local-copy) has the commands.
5. **Follow one request through the code.** Start at `run` in [main.js](app/main.js) with “scroll down”, then with something only an AI can do.
6. **Read [the security page](SECURITY.md)** before you change anything that clicks, types, asks or sends.
7. **Pick something small.** Until 31 December 2026 we’re [focusing on fixing bugs](ANNOUNCEMENT.md), so a bug you can reproduce is the best place to start.

## Words we use

| Word | What we mean |
| --- | --- |
| Bar | The small strip where you talk or type to Opensky |
| Built-in command | A request Opensky understands without an AI |
| Batch | The 1 to 8 steps an AI sends at once |
| Step or action | One thing Opensky does, such as a click |
| Question, review or approval | The window that asks before something that matters. The code says review |
| Mark | A label, box or line on your screen. It never clicks |
| Overlay | The see-through window that marks are drawn in |
| Control | A button, link, tab or similar that Opensky knows by name |
| Frame | One picture of the screen |
| Live conversation | An AI that hears you directly and follows along |
| Connection or provider | The AI you chose, and how Opensky reaches it. The code says both |
| Connector | OpenAI’s Codex program, which handles signing in with ChatGPT |
| Driver | The code that sends clicks and keys on one system |
| Takeover | You open the bar or use an input the task needs, so Opensky pauses |

## Keeping this guide true

A guide like this is only useful if you can trust it, so it changes together with the app.

- **You changed how something behaves?** Update its rule and table here in the same pull request.
- **You built something new?** Give it a section with the same parts, a row in [everything at a glance](#everything-at-a-glance) and its files in [the list](#the-files).
- **You fixed a gap?** Remove it from [what isn’t done yet](#what-isnt-done-yet).
- **You found something here that isn’t true?** That’s a bug, either in the guide or in the app. [Tell us](https://github.com/saadkamal/opensky/issues/new?template=bug.yml).

`npm run check` makes sure that every screen is in this guide, that every link to a file works and that no two rules share a name. It can’t tell whether a sentence is still right. That’s up to us.
