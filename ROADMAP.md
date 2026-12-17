# Opensky roadmap

**First, make everyday commands dependable.** You should be able to install Opensky, open an app, scroll a page, type in the intended window and stop the moment you take over. A missed command is frustrating. A command that reaches the wrong window can do harm. We fix that risk first.

The [latest release](https://github.com/saadkamal/opensky/releases/latest) tells you what you can download. A change merged into `main` can still be waiting for a release. Follow [#144](https://github.com/saadkamal/opensky/issues/144) for progress and to discuss priorities.

## Now · 0.8.0 and reliability

[Opensky 0.8.0](https://github.com/saadkamal/opensky/releases/tag/v0.8.0) is available for macOS, Windows and Linux. It includes the [Windows signing changes](https://github.com/saadkamal/opensky/pull/123). Both signed packages launched on Windows Server. We still need a Windows 11 result with Smart App Control enabled. The issues below track what we’re checking next.

| Priority | What a good result looks like |
| --- | --- |
| Windows launch [#110](https://github.com/saadkamal/opensky/issues/110) · [#157](https://github.com/saadkamal/opensky/issues/157) | Both Setup and the ZIP launch on Windows 11 with Smart App Control on. Keep protection enabled. Report the build and which package you tried. |
| Input and interruption [#79](https://github.com/saadkamal/opensky/issues/79) · [#106](https://github.com/saadkamal/opensky/issues/106) · [#175](https://github.com/saadkamal/opensky/issues/175) | Compare approving by mouse with the keyboard shortcut. Each should allow just one action. A change of target or user takeover cancels input. Try a blank document with sample text and tell us your display scale and input method. |
| Capture and Stop [#134](https://github.com/saadkamal/opensky/issues/134) | A failed capture releases its stream. A fresh request can recover, and Stop ends sharing even if a request is still opening. A simulated failure test is particularly useful. |
| Local voice [#161](https://github.com/saadkamal/opensky/issues/161) | On a sample page, compare typed and spoken `scroll down`. Tell us whether Whisper was ready, the last status shown and whether Stop ended listening. |

## Next · Close the gaps

- **App launching.** Check Chrome on both system and per-user Windows installs, including the missing-app case in [#28](https://github.com/saadkamal/opensky/issues/28). Coordinate with the existing contributor before writing code.
- **Linux.** Verify that sharing ends on Stop on [GNOME Wayland](https://github.com/saadkamal/opensky/issues/55). Check the [four experimental commands](docs/linux.md#niri-and-sway) on one display on [niri or Sway](https://github.com/saadkamal/opensky/issues/85).
- **Regression tests.** In [#149](https://github.com/saadkamal/opensky/issues/149), show that replaying a workflow after a manual page change cannot click Next twice. In [#45](https://github.com/saadkamal/opensky/issues/45), start with a simulated desktop that changes focus during approval.

## In progress · A simpler Opensky

We’re rebuilding how Opensky looks and how you set it up, on macOS and Windows first and then Linux. You’ll be able to speak right after installing it, with no separate voice setup. Opensky will suggest an AI, walk you through each permission and ask for approval only when a mistake would cost something.

<a href="design/SCREENS.md"><img src="design/screens/ai.jpg" width="400" alt="Design for choosing an AI, with ChatGPT suggested and three alternatives"></a> <a href="design/SCREENS.md"><img src="design/screens/bar-reply.jpg" width="400" alt="Design for the new bar, answering a question about a budget spreadsheet"></a>

These are designs. They aren’t in a release yet. See [every screen](design/SCREENS.md), [each step](design/FLOWS.md) and [the rules behind them](DESIGN.md), including [what’s built so far](DESIGN.md#whats-built).

## Later · Larger changes

We’ll revisit new providers, wider platform support and longer automation plans once the affected commands have repeatable tests and someone can maintain them. Proposals that expand access need a clear consent model, a way to stop safely and a failure test. A timer expiring is never consent.

## How to help this week

Native speakers can [review a translated guide](https://github.com/saadkamal/opensky/discussions/176). Even one clearer sentence about permissions or how to stop sharing helps.

Pick one case above. A single result, including a success, helps. Reply on the linked issue with the download version or source commit, OS, steps and outcome. Use sample data. [Report vulnerabilities privately](SECURITY.md). If you want to write a fix, [check for work in progress](CONTRIBUTING.md) first.

The [maintainer](GOVERNANCE.md) updates this page when priorities change. In [#144](https://github.com/saadkamal/opensky/issues/144) we’ll distinguish **released**, **merged on main** and **needs testing**, credit contributors and name the next test. Release dates depend on verification.
