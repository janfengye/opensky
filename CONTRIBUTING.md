# Contributing to Opensky

If a click lands a few pixels off on your display or Opensky cuts you off mid-sentence, I’d like to hear about it. A [bug report](https://github.com/saadkamal/opensky/issues/new?template=bug.yml) with a command I can try is a good place to start.

## What helps most right now

Thank you for wanting to help. Until 31 December 2026 we’re focusing on fixing bugs, so that anyone can install Opensky and start using it. [My announcement](ANNOUNCEMENT.md) explains why.

- **Found a bug?** [Open an issue](https://github.com/saadkamal/opensky/issues/new?template=bug.yml) with your system, your version and what you did just before it happened. If you know the cause or the fix, explain that too.
- **Want a new feature?** [Open an issue](https://github.com/saadkamal/opensky/issues/new?template=proposal.yml) and tell me what you’re trying to do and why it’s hard today. I’ll build new features myself for now, so that everything fits together.
- **Want to send a bug fix as a PR?** Open or find the issue first and link it. I may write the fix myself based on your idea, and I’ll credit you when I do.

## Find work and coordinate

Check the [roadmap](ROADMAP.md), [issues](https://github.com/saadkamal/opensky/issues) and [open PRs](https://github.com/saadkamal/opensky/pulls) first. A reproduction, test or review on a second desktop is a contribution. If work is underway, offer a specific test on that thread. Small documentation and translation corrections can go straight to a PR.

Use [private reporting](SECURITY.md) for vulnerabilities. If a coding assistant helps, have it read [AGENTS.md](AGENTS.md). Review every line yourself and be ready to explain the change. The same safety and testing requirements apply to all contributions.

## Run a local copy

Fork the repository, clone your fork and run these commands with Node.js 24 and npm. For someone else’s PR, first review the diff, including scripts and workflow changes. Test untrusted code only in a disposable environment with no credentials or access to a personal desktop.

```sh
node scripts/check-lockfile.js
npm ci --ignore-scripts
npm run check
npm run smoke
npm start
```

The smoke test opens real windows in an isolated profile. It uses a simulated screen and makes no model calls. Run it in a graphical session or use `xvfb-run -a npm run smoke` on a Linux CI host.

On GNOME with Wayland, also run `npm run test:gnome` after changing screen sharing. It opens the real app, asks for GNOME’s permission once and checks that sharing ends on Stop, after the permission check and when you stop while GNOME is still opening. It only draws a label and makes no model calls.

Two optional tests contact providers. `npm run test:chatgpt` sends a fixed question and the bundled icon through your signed-in Codex account and uses some of your allowance. The [Gemini Live test](docs/latency.md#run-it-yourself) sends a changing test image, simulates desktop actions and may incur API charges.

## Find your way around

New here? Start with the [product guide](PRODUCT.md). It explains every feature, the rules it follows, what it looks like and which files are behind it. If you change how something behaves, update the guide in the same pull request.

| Area | Start here |
| --- | --- |
| Command recognition, tool contract and batch validation | [commands.js](app/commands.js) |
| Window lifecycle, interruption and action execution | [main.js](app/main.js) |
| Desktop drivers | [native.js](app/native.js) and [linux.js](app/linux.js) |
| Bar, settings and trusted bridge | [bar.js](app/bar.js), [settings.js](app/settings.js) and [preload.js](app/preload.js) |
| Tray, taskbar and Dock | [presence.js](app/presence.js) and [menu.js](app/menu.js) |
| Audio, speech boundaries and the packaged servers | [audio.js](app/audio.js), [speech.js](app/speech.js), [whisper.js](app/whisper.js) and [on-device.js](app/on-device.js) |
| Model sessions | [gemini.js](app/gemini.js), [gemini-wire.js](app/gemini-wire.js), [codex.js](app/codex.js), [realtime.js](app/realtime.js), [local-vision.js](app/local-vision.js), [minicpm.js](app/minicpm.js), [openai.js](app/openai.js) and [openrouter.js](app/openrouter.js) |
| Setup and provider selection | [setup-window.js](app/setup-window.js), [setup.js](app/setup.js), [ai.js](app/ai.js), [connections.js](app/connections.js), [providers.js](app/providers.js) and [permissions.js](app/permissions.js) |
| What went wrong, and the way back | [trouble.js](app/trouble.js) |
| How anything looks, reads or behaves | [DESIGN.md](DESIGN.md), then the [pictures](design/SCREENS.md) and [components](design/COMPONENTS.md) |
| Icons and banner | Edit the icon’s SVG or the [website](docs/index.html), then run `npm run assets` |

## Change how Opensky looks

Read [DESIGN.md](DESIGN.md) first. It applies to every window, menu, message and label, including ones written by a coding agent.

1. Draw the change in [the prototype](design/prototype.html), with the screens for “no” and “it failed”.
2. Add its name to [FLOWS.md](design/FLOWS.md), and update [COMPONENTS.md](design/COMPONENTS.md) if a part changed.
3. Run `npm run design`, then `npm run design:screens -- <name>` in a graphical session to photograph it.
4. Build it in the app with the names in `app/tokens.css`. `npm run check` fails on new raw colors, text sizes and corners.

If you’re changing a rule or a token, send that on its own and say what it fixes.

## Before opening a pull request

- Keep the PR focused. Link the issue if there is one. For fixes, add a regression test that fails on the old behavior and passes with the change. If you need real hardware, give exact manual steps and results.
- Describe what changed, which OS you tried it on and what you couldn’t test. Call out new dependencies, permissions and network destinations.
- Keep built-in commands independent of the model. If you measured a speedup, include the machine, sample count, timing boundaries and whether the app or model connection was already running.
- Validate the whole batch before acting on the desktop. Check for cancellation after asynchronous work. Never pass a model-generated command to a shell.
- Keep credentials in the main process. Use synthetic images, simulated connections and harmless sample text in tests.
- Format changed code with Prettier and run `npm run check`. Run `npm run smoke` for desktop changes. For dependency or packaging changes, also run `npm run audit:deps` and `npm run pack -- --publish never` without signing credentials and inspect the unpacked app.
- Check the [security review cases](SECURITY.md#reviewing-contributions) for your change. If a check is unavailable, explain what still needs testing. For docs-only changes, check links and examples.

## Update the screenshots and artwork

Run `npm run screenshots` in a graphical session to capture the README gallery. It uses sample data and captures only Opensky’s own windows. Run `npm run demo-previews` to rebuild both README play buttons from the clean video posters. Set the durations in [the preview script](scripts/demo-previews.js) when replacing a demo. Run `node scripts/shopping-gif.js` with FFmpeg and Arial installed to rebuild the README animation from the published shopping video. Run `npm run assets` in a graphical session after changing the icon or the website’s opening view. It redraws the app icons, the README banner and the [social card](docs/social.png). On your fork, upload the card under **Settings → General → Social preview**.

## Update the engineering post

Edit the [article](docs/inside-opensky/README.md) and run `npm run post` to rebuild its GitHub Pages copy and charts. The interactive figure reads the [recorded points](docs/benchmarks/README.md) at build time. Check the medians and targets offline with `npm run results`. For a new benchmark, save the original responses and record any scoring corrections separately.

## Package a build

The macOS and Windows packages include a speech server built from pinned [whisper.cpp](https://github.com/ggml-org/whisper.cpp) source and a 60 MB multilingual model. They also include the server from pinned [llama.cpp](https://github.com/ggml-org/llama.cpp) source, about 20 MB, for people who keep their AI on the computer. That model isn’t in the package. Opensky downloads it when someone chooses it. `npm run pack` and `npm run dist` prepare all of this. You’ll need Git, CMake and a C++ toolchain (Xcode Command Line Tools, or Visual Studio Build Tools with the C++ workload). The result is cached in `vendor/`. `npm run pack` uses its own app ID, so macOS keeps its permissions apart from the Opensky you installed. Only sign `npm run dist` builds with the release identity. To change the version, edit the commit in [scripts/whisper.js](scripts/whisper.js) or [scripts/llama.js](scripts/llama.js). [packaging/servers](packaging/servers) holds the small addition that stops a server when Opensky ends.

Build Windows packages on Windows. The script links the Visual C++ runtime into the server, because a clean PC doesn’t have it, and adds a second copy for processors without AVX. Run `npm run test:whisper -- <path to resources/whisper>` on the unpacked app to transcribe a public recording, restart a stopped server and check that a force quit leaves nothing running. `npm run test:llama -- <path to resources/llama>` starts the other server. Add `--model <folder>` with the two files named in [on-device.js](app/on-device.js) to test an answer too.

Run `npm run dist -- --publish never` on the OS and architecture you’re targeting. For Linux x64, you can use `npm run dist:linux`. Building on the target OS lets npm install the correct optional Koffi binary.

Each build compares the packaged app and assets with the files in the build directory, including the unpacked GNOME helper and Linux resources. It also checks for unexpected top-level files, common credential filenames and missing native binaries. Build from a clean checkout. A byte match can catch a packaging mistake, but the source and dependencies still need review.

For release checks, use `npm run verify:mac -- path/to/Opensky.zip` on a Mac. For Windows x64 releases, configure the signing identity and run `npm run dist -- --publish never --config.win.forceCodeSigning=true`. Build Setup and the ZIP together. Keep the Microsoft signature on `d3dcompiler_47.dll`. Review the DLL list in `build.win.signExts` on Electron updates.

Before publishing, run `./scripts/verify-windows.ps1 -Path <path>` in PowerShell on Setup, the extracted ZIP directory and the installed directory. Test startup from both packages as a standard user on a clean Windows 11 machine with [Smart App Control enabled](https://learn.microsoft.com/en-us/windows/apps/develop/smart-app-control/test-your-app-with-smart-app-control). Check that setup opens and that Windows records no Code Integrity blocks. Generate checksums and update metadata from the final signed files.

The [release workflow](.github/workflows/verify-downloads.yml) verifies the published checksums. It checks the Mac signatures and notarization tickets. On Windows, it checks signatures and timestamps, compares the installed files with the ZIP, starts both copies, verifies that each loads its own native module and uninstalls the app. Windows Server cannot confirm Windows 11 Smart App Control enforcement. When PowerShell reports a catalog signature for the Microsoft DLL, the verifier uses SignTool from the Windows SDK to check the embedded signature. Linux runs the extracted AppImage and tar.gz on separate virtual X11 displays.

For a pre-release check, run the workflow manually with the release tag, numeric draft ID and either **windows** or **linux**. Only do this for files ready to share. The staging job makes those two files available to repository readers as an Actions artifact for one day. Only that job gets the access GitHub requires to read drafts. It runs no code from the packages or checkout. The launch tests run separately with read-only permissions. Forks should set their publisher in [the verifier](scripts/verify-windows.ps1).

To publish updates, attach the final packages and the matching platform metadata (`latest-mac.yml`, `latest-linux.yml` or `latest.yml`) to the same stable `vX.Y.Z` release. Check filenames, sizes and SHA-512 digests against the final files after signing, notarization and stapling. Update the download links in the main and translated READMEs together.

Keep signing credentials out of the repository. For a fork, change the app ID, branding, publisher and update destinations in [package.json](package.json) and [app/updates.js](app/updates.js) before distributing builds.

Contributions are accepted under the [MIT license](LICENSE).
