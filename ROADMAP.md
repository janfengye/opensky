# Opensky roadmap

**First, make everyday commands dependable.** You should be able to install Opensky, open an app, scroll a page, type in the intended window and stop the moment you take over. A missed command is frustrating. A command that reaches the wrong window can do harm. We fix that risk first.

Until 31 December 2026, we’re focusing on fixing bugs instead of adding new features. [Here’s why, and how you can help](ANNOUNCEMENT.md).

The [latest release](https://github.com/saadkamal/opensky/releases/latest) tells you what you can download. A change merged into `main` can still be waiting for a release. [Join the discussion about priorities](https://github.com/saadkamal/opensky/discussions/296) or read the [original roadmap conversation](https://github.com/saadkamal/opensky/issues/144).

## Now · 0.9.23 and reliability

[Opensky 0.9.23](https://github.com/saadkamal/opensky/releases/tag/v0.9.23) lets you take a request back in the same breath: “Fill that in. Stop!”. Requests also end with music or a TV in the background. A private AI finds the right button on big screens, and Calculator on Windows comes back instead of opening again.

[Opensky 0.9.22](https://github.com/saadkamal/opensky/releases/tag/v0.9.22) keeps short answers on the screen until you’ve read them. On Windows, the keyboard goes to the window you’d expect after you switch, click Opensky in the taskbar or put the bar away. Gemini Live remembers what you talked about after a pause. Ten rarer problems are fixed too, all found by [MoncefAfif](https://github.com/MoncefAfif).

[Opensky 0.9.21](https://github.com/saadkamal/opensky/releases/tag/v0.9.21) needs your hands less. You can answer every question by voice, press the buttons in its messages and change its settings. If you turn it on, “Hey Opensky” opens the bar. The Linux download includes the speech program. “Scroll down” works wherever your mouse is, a button keeps its number, and requests start on an empty workspace in Hyprland. An `AGENTS.md` of your own no longer changes what Opensky does. More than 30 rarer problems are fixed, most of them found by [MoncefAfif](https://github.com/MoncefAfif).

[Opensky 0.9.20](https://github.com/saadkamal/opensky/releases/tag/v0.9.20) carries on when you answer a question with the mouse on Linux, and with Safari on a Mac with two screens. If a list moves just before a click, it looks again instead of pressing the same button in another row. It asks before a button that says just “Accept” or “Agree”. An AI that makes mistakes with close-ups goes on with the whole screen, and its answer stays if a scroll couldn’t be confirmed.

[Opensky 0.9.19](https://github.com/saadkamal/opensky/releases/tag/v0.9.19) presses the right keys on French, German and other keyboards, and types what you asked for with Chinese, Japanese and Korean input methods. It knows what “Delete”, “Send” and “Install” are called in all 16 languages, and no longer asks because a page only mentions them. Macs with an Apple chip understand speech better with a larger speech model. A cough or a door no longer becomes a request, “Stop, please” stops Opensky, and voice comes back by itself if the speech program hangs. When an AI service refuses a request, Opensky names the real cause, such as a limit that was reached or a key that’s no longer valid.

[Opensky 0.9.18](https://github.com/saadkamal/opensky/releases/tag/v0.9.18) pauses far less when nothing has gone wrong. It notices more scrolls on web pages, and it can tell that a click worked even if the result shows elsewhere in the window. An AI that makes a mistake can correct itself, also in a live conversation. Opensky rarely asks before it accepts cookies, and its messages name the real cause, such as a used-up quota, instead of your internet connection. Steps on Windows 11 are faster, a crash on Macs is fixed, and typing and buttons work in GNOME’s newer apps and in apps built with Qt on X11.

[Opensky 0.9.17](https://github.com/saadkamal/opensky/releases/tag/v0.9.17) finishes more of what you ask for. A long request pauses so you can carry on, instead of ending as a failure, and an AI that asks for an impossible close-up can correct itself. A small AI on your own computer makes Opensky ask far less often before harmless clicks. “Stop” ends listening in more than 60 languages. On Macs, the first click in another window counts. On Windows 11 26H2, Opensky can see the screen again. On Linux, it finds the right screen on more computers with two monitors, and `opensky-cli` can type when you answer over SSH.

[Opensky 0.9.16](https://github.com/saadkamal/opensky/releases/tag/v0.9.16) shows Gemini Live a clear picture after every step, so it hits small buttons on the second and third click too. When Google loses an answer, Opensky asks again instead of saying “Done”. On Macs, a space you ask for no longer turns into a full stop.

[Opensky 0.9.15](https://github.com/saadkamal/opensky/releases/tag/v0.9.15) types every character on Linux, also those that aren’t on your keyboard, and ChatGPT works even if the Codex on your computer is too old for it. On Windows, you can now keep Opensky to one window, and your AI can pick entries in Settings by name. A key you enter is used even if another one is set on the computer.

[Opensky 0.9.14](https://github.com/saadkamal/opensky/releases/tag/v0.9.14) sends Google a sharper picture while you talk to Gemini Live, so a spoken request hits a small button more often.

[Opensky 0.9.13](https://github.com/saadkamal/opensky/releases/tag/v0.9.13) finishes more requests. ChatGPT and other AIs can plan several steps at once, correct a wrong app name, and no longer repeat the same step over and over. If you use Codex yourself, your own Codex tools and speed setting stay out of Opensky. Clicks arrive on GNOME, short requests are understood in the right language, and Opensky connects on networks that need a proxy. On Windows PCs with an ARM processor, speech and the private AI are two to three times faster.

[Opensky 0.9.12](https://github.com/saadkamal/opensky/releases/tag/v0.9.12) scrolls again on Macs with Apple silicon, and asks “Did that work?” far less often after a scroll, a click or typing. On Windows, one scroll no longer goes twice as far, line breaks arrive in browsers, and apps recognize shortcuts and Return. Downloads and connections work on slow or dropping internet connections and behind antivirus programs that check secure connections.

[Opensky 0.9.11](https://github.com/saadkamal/opensky/releases/tag/v0.9.11) keeps going when something on the screen changes while the AI is thinking, and clicks and types on pages that never stand still, such as a browser game or a page with a video. On Linux it types into a box that was already selected. A click on the microphone no longer gets lost, and “click three dots” does what it says.

[Opensky 0.9.10](https://github.com/saadkamal/opensky/releases/tag/v0.9.10) works on the screen you’re using when you have several (Mac, Windows and X11), and a fan or a hum no longer keeps a spoken request from ending. Moving the mouse on Linux doesn’t stop your request any more. On Windows, Opensky reads buttons with its own signed program instead of PowerShell, which some antivirus programs stop. Hyprland and GNOME pause far less often by mistake.

[Opensky 0.9.9](https://github.com/saadkamal/opensky/releases/tag/v0.9.9) checks whether a page scrolled in the requested direction and, when it can identify the field, whether typing changed it. You can limit typed requests to [one window](docs/commands.md#keep-other-windows-private), [learn a workflow](docs/commands.md#learn-a-workflow) and edit it before saving, or run **Check my computer** to see which controls are ready.

This release also fixes a repeated pause when you use two screens on Windows. On a local server, you can browse the model list before Opensky tests the one you choose. The Linux CLI now opens folders using the names and locations set by your desktop.

[Opensky 0.9.8](https://github.com/saadkamal/opensky/releases/tag/v0.9.8) understands “Stop” and “Stop listening” as standalone requests when Whisper transcribes your voice locally. It waits briefly for a newly selected tab to display its document. This release also fixes missed arrow keys and focus changes on Windows, a GNOME AppImage startup failure and Mac setup instructions when every shortcut is taken.

[Opensky 0.9.7](https://github.com/saadkamal/opensky/releases/tag/v0.9.7) can check which tab is selected before a saved workflow clicks **Next**. A model needs a fresh screen before a second click and can request a close-up of small controls on supported connections. You can also [work in a separate browser window](docs/browser.md). Our [desktop checks](docs/desktop-benchmarks.md) now score what the test app received and where it finished.

[Opensky 0.9.6](https://github.com/saadkamal/opensky/releases/tag/v0.9.6) checks for duplicate control names beyond the first group of buttons. Where an app reports a checkbox or tab’s state, Opensky checks the result of a click before continuing. It also checks which app came forward after a supported Mac or Windows launch.

[Opensky 0.9.5](https://github.com/saadkamal/opensky/releases/tag/v0.9.5) gives you more time to finish speaking and keeps Stop within reach while Opensky turns speech into text. You can skip practice with the keyboard and cancel or resume a local model download.

[Opensky 0.9.4](https://github.com/saadkamal/opensky/releases/tag/v0.9.4) restores the Mac Dock icon and lets you choose a display on Mac and Windows. You can keep typing in one app while Opensky checks a visible button in another. This release also fixes interruptions, setup and update checks.

[Opensky 0.9.3](https://github.com/saadkamal/opensky/releases/tag/v0.9.3) repairs ChatGPT setup, catches refused keys, and fixes missed shortcuts and stuck update checks. It also addresses false pauses on Windows and the sharing check on GNOME.

[Opensky 0.9.2](https://github.com/saadkamal/opensky/releases/tag/v0.9.2) pauses by mistake far less often, mostly on Windows, and keeps typing out of the wrong window.

[Opensky 0.9.1](https://github.com/saadkamal/opensky/releases/tag/v0.9.1) has its own pointer on Mac and Windows, so you can keep using your mouse. It asks less often and keeps itself up to date.

[Opensky 0.9.0](https://github.com/saadkamal/opensky/releases/tag/v0.9.0) has a new look and a new setup on macOS, Windows and Linux. On Mac and Windows you can speak right after installing it, and you can keep the AI on your own computer. Opensky walks you through each permission and asks for approval when a mistake would cost something. See [every screen](design/SCREENS.md), [each step](design/FLOWS.md) and [the rules behind them](DESIGN.md).

We still need a Windows 11 result with Smart App Control enabled. The issues below track what we’re checking next.

| Priority | What a good result looks like |
| --- | --- |
| Windows launch [#110](https://github.com/saadkamal/opensky/issues/110) · [#157](https://github.com/saadkamal/opensky/issues/157) | Both Setup and the ZIP launch on Windows 11 with Smart App Control on. Keep protection enabled. Report the build and which package you tried. |
| Input and interruption [#79](https://github.com/saadkamal/opensky/issues/79) · [#106](https://github.com/saadkamal/opensky/issues/106) · [#175](https://github.com/saadkamal/opensky/issues/175) | Compare approving by mouse with the keyboard shortcut. Each should allow just one action. A change of target or user takeover cancels input. Try a blank document with sample text and tell us your display scale and input method. |
| Capture and Stop [#134](https://github.com/saadkamal/opensky/issues/134) | A failed capture releases its stream. A fresh request can recover, and Stop ends sharing even if a request is still opening. A simulated failure test is particularly useful. |
| Local voice [#161](https://github.com/saadkamal/opensky/issues/161) | On a sample page, compare typed and spoken `scroll down`. Tell us whether Whisper was ready, the last status shown and whether Stop ended listening. |

## Next · Close the gaps

- **App launching.** Confirm that [opening Chrome](https://github.com/saadkamal/opensky/issues/28) works on both system and per-user Windows installs with Chrome off PATH. Check the missing-app message too.
- **Linux.** Verify that sharing ends on Stop on [GNOME Wayland](https://github.com/saadkamal/opensky/issues/55). Check the [four experimental commands](docs/linux.md#niri-and-sway) on one display on [niri or Sway](https://github.com/saadkamal/opensky/issues/85).
- **Regression tests.** In [#149](https://github.com/saadkamal/opensky/issues/149), show that replaying a workflow after a manual page change cannot click Next twice. In [#45](https://github.com/saadkamal/opensky/issues/45), start with a simulated desktop that changes focus during approval.

## In progress · A simpler Opensky

- **What’s left of the new design.** [What’s built so far](DESIGN.md#whats-built) lists the parts still to come.

## Later · Larger changes

We’ll revisit new providers, wider platform support and longer automation plans once the affected commands have repeatable tests and someone can maintain them. Proposals that expand access need a clear consent model, a way to stop safely and a failure test. A timer expiring is never consent.

## How to help this week

Native speakers can [review a translated guide](https://github.com/saadkamal/opensky/discussions/176). Even one clearer sentence about permissions or how to stop sharing helps.

Pick one case above. A single result, including a success, helps. Reply on the linked issue with the download version or source commit, OS, steps and outcome. Use sample data. [Report vulnerabilities privately](SECURITY.md). If you want to write a fix, [check for work in progress](CONTRIBUTING.md) first.

The [maintainer](GOVERNANCE.md) updates this page when priorities change. Each issue or pull request records what was tested, who contributed and what still needs testing. Check the [release notes](https://github.com/saadkamal/opensky/releases) to see when a merged fix reaches the app. Release dates depend on verification.
