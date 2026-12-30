# Components

Build new screens from these. Each entry names its selector in [prototype.html](prototype.html), so you can open the real thing and read its styles. Sizes are in px at 100%. Names like `label` and `well` are tokens from [tokens.json](tokens.json), available in the app as `var(--size-label)` and `var(--color-well)`.

Every component needs a hover, pressed, focused and disabled state, and works with the keyboard, Reduce Motion and a longer language. Entries below only mention what’s special.

| In the bar | In setup | Shared | On the screen |
| --- | --- | --- | --- |
| [Bar](#bar) | [Setup window](#setup-window) | [Button](#button) | [Marks](#marks) |
| [Sheet](#sheet) | [Sky](#sky) | [Text link](#text-link) | [Cursor](#cursor) |
| [Voice shape](#voice-shape) | [Altimeter](#altimeter) | [Status circle](#status-circle) | [Highlight ring](#highlight-ring) |
| [Approval](#approval) | [AI choice](#ai-choice) | [Row](#row) | |
| [Notice](#notice) | [Microphone button](#microphone-button) | [Switch](#switch) | |
| [Reply](#reply) | [Card](#card) | [Segmented control](#segmented-control) | |
| [Settings page](#settings-page) | [Key or address field](#key-or-address-field) | [Choice list](#choice-list) | |
| [Menu](#menu) | [Key caps](#key-caps) | [Progress line](#progress-line) | |
| | [Permission helper](#permission-helper) | [Privacy line](#privacy-line) | |
| | [Practice coach](#practice-coach) | | |
| | [Summary chips](#summary-chips) | | |

## Bar

`.bar` · see `bar`, `bar-typing`, `bar-listening`, `bar-working`

Opensky’s home. Everything in daily use grows out of it and returns to it.

```
[ logo 28 ] 9 [ words or voice shape ] 9 [ state ] [ round button 30 ]
```

| Property | Value |
| --- | --- |
| Height | 42 |
| Width | 240 idle or pointed at, 320 typing, otherwise fitted to its words, 400 at most |
| Corner | `sheet` |
| Fill | `surface-top` to `surface-bottom`, edge `line` |
| Text | `label`, cut with … only as a last resort |
| Place | Centered at the top of the work area, 7 below the menu bar. People can drag it, and it returns there |

| State | Middle | Right side |
| --- | --- | --- |
| Idle | “Ask Opensky…” in `text-3` | Microphone |
| Pointed at or typing | Their words | Settings, microphone |
| Listening | Voice shape | Stop |
| Working | What it’s doing, such as “Reading your budget” | Spinner, stop |
| Waiting | “Waiting for you” | Small voice shape, stop |
| Recording | Red dot, “Recording, 0:04 of 0:10” | Stop |
| Paused | “Paused. You took over.” | **Carry on** |
| Done | What it did | Green tick, gone in 2 seconds |

**Behavior.** Width changes in `move` from the center, so the middle never jumps. The settings button has no size until it’s needed, but is always in the Tab order. When you point at the bar or tab to Settings, the button takes room from the field. The width stays the same and the microphone stays under the pointer. The stop button replaces the microphone in the same spot, so a second click there always stops.

**Accessibility.** The field is labelled “Ask Opensky”. State changes go to one polite live region.

**In the app.** `app/bar.html`, `app/bar.js`, `app/bar-bounds.js`. Resize the window before growing and after shrinking, so nothing is cut off during the animation. Transparent areas must let clicks through.

## Sheet

`.sheet` · see `bar-reply`, `settings`, `ask-send`

The bar, opened downward. The bar stays as its top row.

| Property | Value |
| --- | --- |
| Width | 352 |
| Corner | `sheet`, the same as the bar, so it looks like one object |
| Padding | 4 above, 16 at the sides and below |
| Height | Fits its content, up to the bottom of the screen less 24. Then the content scrolls and the bar stays |

Opens in `move`. Escape closes it. Only one is ever open. If it would leave the screen it shifts sideways, then returns.

## Voice shape

`canvas[data-wave]` · see `bar-listening`

A mountain ridge that rises with the voice. It proves the microphone works, so it must follow the real level. Never play a canned animation.

104 by 26 when listening, 56 wide while waiting for an answer. Three layers in white and `ice`. Quiet still shows a low ridge, so it’s never mistaken for broken. Reduce Motion: the ridge changes height in place. It’s decorative to a screen reader, which hears “Listening”.

## Approval

`.pic` is its picture · see `ask-send`, `ask-click`, `ask-pay`

A sheet that asks one question.

1. **The question**, `heading`. It names the action and what it touches: “Send this to Sam?”, “Pay $95.00?”
2. **Exactly what**, `label` in `text-2`. The real words, amount or place. Never a summary by the AI of its own plan.
3. **A picture**, 104 high, when Opensky will click something whose name might mislead. It’s a crop of the real screen with the target ringed.
4. **Two buttons**, equal width. The way out is on the left and says what it does: “Don’t send”. **Allow** is on the right.
5. **What to say**, when voice is on: “Say ‘Allow 47’ or ‘Don’t send’”. The number is new for each question. While a long text isn’t read to its end, “Say ‘Scroll down’ to read on”.

**Behavior.** Focus starts on the way out, so a stray Return can’t approve anything. The buttons ignore clicks for the first 400 ms. Escape and 24 seconds of silence mean no. If what’s on the screen changes while it’s open, the question closes and Opensky looks again.

**Security.** Text from a page or from the AI is shown as plain text, with line breaks and hidden characters made visible. It can’t change the question, the buttons or the size of the sheet. Long text scrolls, and Allow stays off until its end has been reached.

**Accessibility.** `alertdialog`, labelled by the question and described by the details.

**In the app.** `app/controls/review.html`, `review.js` and `question.js`. It’s a separate window that covers the bar, so nothing in the bar can answer. It never takes the keyboard from the app you’re using. Running a command and a shortcut Opensky doesn’t know need a hand too, like paying and deleting.

## Notice

`note()` in the script · see `off-offline`, `update-daily`, `update-ready`

The same sheet with a heading, one or two sentences and two buttons. For anything that went wrong or needs a decision that isn’t an approval. Left is the quiet choice, right is the way forward. No icon and no red.

## Reply

`.long` · see `bar-reply`, `bar-long`

`label` at 1.45 line height. Bold only for the answer itself. Lists and paragraphs are 10 apart. Grows to 262 high, then scrolls. If the answer is about something visible, ring it on the screen at the same time. Text can be selected and copied. Links open in the browser after showing where they go.

When the answer is complete and Opensky is idle, **Close** stays in the bar above the scrolling text. It clears the answer and hides the bar. While Opensky is listening, working or waiting, **Stop** stays available.

## Settings page

`.ph2` is its header · see `settings-ai`, `settings-voice`

A sheet whose first row is a 30 back button, a `heading` title and a 30 close button. The main page keeps the bar instead, and its settings button becomes the close button. A click anywhere else closes Settings too, in the bar or in another app. It stays open while that would lose something: unsaved instructions, a shortcut being recorded, or a permission someone is turning on in the system’s settings. Pages never nest more than three deep. Each is made of rows, choice lists and at most one pair of buttons.

## Menu

`#menu` · see `menu-mac`, `menu-tray`

| Property | Value |
| --- | --- |
| Width | 250 from the menu bar or tray, 216 from the Dock or taskbar |
| Item | 32 high, 10 padding, corner `control`, text `label` |
| Shortcut hint | `caption` in `text-3`, right aligned |
| Selected item | `accent` with white text |
| Top | Logo 32, “Opensky”, and its state with a colored dot |

Order: the fix if something is off, Stop if busy, then Ask Opensky, Start listening, a line, Settings, Check for updates, a line, Quit. Leave out what can’t be used now. Don’t gray it out.

**Behavior.** Opens next to its icon and stays 10 inside the screen. Closes on a click elsewhere, Escape or a choice. Up, Down, Home, End and the first letter move through it.

**In the app.** `app/presence.js` decides the items. `app/menu.html` and `menu.js` draw them in a small window that closes on blur. The system draws the Dock menu and the Linux tray menu from the same items.

## Setup window

`#win` · see `welcome`

| Property | Value |
| --- | --- |
| Size | 720 by 596, fixed. On a smaller screen, or with very large text, it scales down just enough to fit |
| Corner | `window` |
| Heading | 72 from the left, 92 from the bottom. Screens with a card put it at the top, 56 down |
| Buttons | Back at the bottom left. Quiet link, then the main button, at the bottom right |

One thing to read, one thing to do. Content arrives in `arrive`, heading first. The window steps aside for practice and for System Settings, then returns.

**In the app.** `app/setup.html`, `app/setup.js` and `app/setup.css` draw it. `app/setup-window.js` owns the windows and listens only to them.

## Sky

`#scene` · see `welcome`, `ready`

Drawn in code, with no image files. Four rows of peaks, stars, mist and clouds, all from one height between 0 and 1. At 0 it’s night at the foot of the mountains. At 1 it’s daylight above the clouds. Each setup step has a height, and the view climbs to it in `climb`.

A gradient behind the words keeps contrast at 4.5:1 or better at every height. Draw at 30 frames a second while moving and stop drawing when still or hidden. Reduce Motion: jump to the height. If drawing fails, a plain gradient takes its place.

## Altimeter

`#rail` · see `mic`

Shows progress without “Step 3 of 7”. Ticks down the left edge, one tall tick per step, and a needle that climbs with the sky. Passed ticks are solid white. Decorative: a screen reader hears “Step 3 of 7” from the heading’s description.

## AI choice

`.way` · see `ai`

One large card with the recommendation, 1.12 times as wide as the three beside it. The large card has the brand gradient, “Best for most people” and a `title` heading. Small ones have a 26 icon, a `heading` and one `caption`. Clicking goes straight there. There’s no “select, then Continue”.

## Microphone button

`.micbig` · see `mic`, `off-mic`

112 round, brand gradient, with a ring that spreads out every 2.2 seconds until it’s pressed. Does the same as the main button below it. Off: gray with a line through it and no ring. Reduce Motion: a still ring.

## Card

`.card` · see `access`, `local`

Holds rows in setup. Corner `sheet`, 24 padding at the sides, translucent night blue over the sky. Never put a card in a card.

## Key or address field

`.keyw` holds `.key` · see `key`, `server`

52 high, corner `tile`, fill `well`, monospace 15. Keys are always hidden, with no way to reveal them. The result appears at the right end of the field: a status circle and the name of the service.

Recognition happens on the computer, from the start of the key. Nothing is sent until **Continue**. Focus shows a 2 px `ice` edge. Paste trims spaces and line breaks. The field never lands in logs, the clipboard history or an error message.

## Key caps

`.kc` in setup, `.caps` in Settings · see `shortcut`, `settings-shortcut`

Light keys with a side you can see. Labels match the keyboard: “control” and “space” on a Mac, “Ctrl” and “Space” on Windows. They move down 11 when the real key is pressed. In setup they can also be clicked.

## Permission helper

`.helper` with `.tile` · see `access-drag`

Floats below System Settings. Left: a 74 tile to drag. Right: the instruction, what it turns on, **Not now** and two dots for the two permissions. A faint copy of the tile flies toward the list every 2.8 seconds until it’s dragged.

**Behavior.** Opensky checks the permission twice a second and moves on by itself. It should follow the System Settings window, and hide if that window closes. Return on the tile shows Opensky in Finder as another way to add it.

**In the app.** `app/helper.html` and `drag` in `app/setup-window.js`, with `webContents.startDrag`. It stays at the bottom of the screen for now. A development copy shows up in the list as Electron, so test this with a packaged app.

## Practice coach

`#coach` · see `practice-1`, `practice-3`

A panel at the bottom of the real desktop, 70 from each side. If that leaves less than 320, the panel gives up its sides, down to 8. Only then does everything in it get smaller. `title` heading with the words to say, one line of support, three dots, back and **Skip**. After a task, Skip becomes **Continue**. It never covers the bar or the window being used.

## Summary chips

`.sum` · see `ready`, `off-ready`

One chip for each thing that’s on. Something that’s off is an amber button with “Turn on” in it. At most four.

## Button

`.btn` · `.btn.pri` is the main one, `.btn.sec` the quiet one

| | Setup | Sheet | In a row or the bar |
| --- | --- | --- | --- |
| Height | 42 | 36 | 30 to 34 |
| Text | `body` 600 | `label` 600 | `label` or `caption` 600 |
| Padding | 22 | 12 | 13 to 16 |

Corner `pill`, which becomes 8 on Windows. The main button is white with `on-light` text. In daylight it’s `accent` with white text. Pressed: 97% size. Disabled: `fill` with half-strength text, and the reason is visible nearby. While working, it keeps its width and changes its words.

## Text link

`.link`

For the quiet way out in setup: “Continue without voice”. `label` in `text-2` with a thin underline. Never the only way forward, and never next to another link.

## Status circle

`.st` · `.st.ok`, `.st.no`, `.st.go`

24 in setup, 20 in the bar. Empty outline: not yet. Spinner: working. `ok` with a tick: on. `warn` with a dash: needs you. The shape carries the meaning, so it works without color. Always has words beside it.

## Row

`.ln` · see `access`, `settings`

A title, an optional second line in `caption`, and a value or control on the right. 15 above and below in setup, 9 in settings, with a `line` between rows. If it opens something, the whole row is a button with an arrow and shows its current value. If it has a switch, the whole row flips it.

## Switch

`.sw`

36 by 21. On is `accent`, off is gray. The knob’s position shows the state without color. Applies at once. If it can’t, it flips back and says why. `role="switch"` with the row’s title as its name.

## Segmented control

`.where` · see `settings`

Two or three short words, for choices that are easy to compare. 26 high, set into `well`. For anything longer, use a choice list. Arrow keys move between segments.

## Choice list

`.md` · see `key-google`, `settings-ask`

One of several, with a circle at the left. A name, then one sentence on why you’d pick it. The first is the recommendation, marked “Suggested”. If one can’t be used, it’s dimmed and the sentence says why. Use `radiogroup` with arrow keys.

## Progress line

`.prog` in setup, `.up1` in the bar · see `local-getting`, `update-getting`

Real progress only, with numbers beside it: “0.9 of 1.9 GB”. If there’s no number, use the spinner. Never moves backward.

## Privacy line

`.safe` · see `key`, `server-done`

A small lock and one sentence that says who receives what. Green when it stays private. Amber, `.safe.warn`, when others could see it. It sits right below the field it’s about, and its name changes as soon as Opensky knows the service.

## Marks

`.mk` · `.mk.pt` pointer, `.mk.bx` box, `.mk.li` underline, `.mk.nu` number · see `mark-label`, `mark-numbers`

Drawn over other apps, so they need to stand out on any background: `accent` with a white 2 px edge and a soft shadow.

| Mark | Size | Place |
| --- | --- | --- |
| Pointer | 40, with a `label` bubble | Outside the target, pointing in. Never covers it |
| Box | 3 px line, corner `control` | 10 outside the target. Label below, or above near the bottom of the screen |
| Underline | 4 px | Just under the words |
| Number | 27 square or wider | Beside the target when there’s room, otherwise on its edge |

They appear in 500 ms, take no clicks and are left out of Opensky’s own screenshots. Labels stay on one line up to 280 wide, then wrap.

**In the app.** `app/overlay.html`, `app/overlay.js`, `app/label.css`, `app/controls/numbers.js`.

## Cursor

`#cur` · see `practice-1`, `bar-pointer`

The logo’s peak as a pointer, 34 across. Blue and slightly see-through with a glow, so nobody mistakes it for their own. It fades in just below the first target, glides there before the click, and dips as it presses.

People keep their own pointer and can use it while Opensky works. Moving the mouse never stops anything. The pointer stays between steps and leaves just after the last one. It’s left out of screenshots. With Reduce Motion it appears in place.

A Mac and Windows have one real pointer. When a button can’t be pressed directly, Opensky borrows it for a moment, clicks, and puts it back. On Linux it still drives the real one, so there’s no second pointer. It waits until the mouse rests before it clicks.

**In the app.** `app/pointer.js`, `app/overlay.js`, `app/label.css`.

## Highlight ring

`.ring` · see `bar-reply`, `practice-2`

A 3 px `sky` outline with a soft glow, 9 outside the target. For “look here” while a reply is open. Shrinks onto the target once, then stays still.
