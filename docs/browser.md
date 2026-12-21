[← Opensky](../README.md) · [Local commands](commands.md)

# Use a website in a separate window

Type `open browser https://example.org/` in the bar to open a fresh Chromium window. Check the address in its title before continuing. The window has its own temporary storage and starts signed out of your usual browser accounts. The shorter command `open browser` still launches your default browser.

Use the final HTTPS address of a site you trust. Only one Opensky browser window can be open. Type `close browser` or close the window before opening another site.

## Work with a control by name

On a page with a **Search** field, a **Find** button and a **Sort** menu, type one command at a time.

```text
browser type Search = ferry tickets
browser click Find
browser select Sort = Most recent
```

1. Bring the control fully into view. The window can be behind another app. Keep it open and unminimized.
2. Check the site, control name and proposed action in the review. A click includes a small picture around the target. Typing shows the replacement text and replaces the entire field without pressing Enter. A menu selection shows the option you requested. A site can use or send either change immediately.
3. Approve by hand only if the action looks right. Check the result on the page before continuing. A site can ignore a scripted action or run its own code in response.

The name must match one control. Capitalization and extra spaces don't matter. Try the accessible name, field label or placeholder. You can click buttons, same-site links, menu items, radio buttons and checkboxes. Typing works in ordinary text and search fields and text areas. Use `select` for a standard drop-down with a single choice. Give the option's displayed name. Hidden, disabled and duplicate options are refused. Choosing the current option leaves it unchanged.

Opensky skips password fields and other sensitive controls it recognizes. **Keep passwords, access codes, payment details and private links out of these commands.**

## When several controls have the same name

If two rows have an **Edit** button, name the row first. You can also name a section, form, group or dialog with its own label or heading.

```text
browser in May > click Edit
browser in Flights > type Search = Melbourne
browser in Films > select Sort = Newest
```

Check the group in the review. Both the group and the control inside it must be unique. A row needs a label or a marked row header. Words elsewhere in the row don't count. While a modal dialog is open, only controls inside it are available.

## If a page is still changing

Opensky waits up to 1.5 seconds for a control to appear, settle and accept input before asking. If the page changes, the target becomes covered or you interact with the page during review, the action can stop. Stop cancels pending work. It cannot undo an action the site has received.

Opensky checks the resulting selection, checkbox or radio state, and whether a menu opened or closed when the page reports that state. If it can't confirm the change, check the page before making a new request. A visible change doesn't guarantee the site saved it. Opensky never repeats an action on its own.

## Privacy and limits

These typed commands run locally. They don't send the review picture or command to a model. Screen sharing can still show the browser to anyone viewing your screen. Stop sharing first if the page is private.

The website receives the address you open and can see any information you enter. Closing the window discards its temporary session. It cannot remove information the website already received.

Opensky limits requests and navigation to the original HTTPS host and port. Cross-site redirects, resources from other hosts, embedded frames, workers, downloads, pop-ups and site permission requests are blocked. Pages that depend on them, require a sign-in or expect physical keyboard or mouse events may not work. Use your regular browser for those sites.

## Test without visiting a website

Run `node --test test/browser.test.js test/browser-commands.test.js` for the boundary and command tests. Run `npm run smoke:browser` for a Chromium test with a synthetic page served in memory. On headless Linux, use `xvfb-run -a npm run smoke:browser`. The smoke test exercises changing controls, rows, dialogs, approvals, selections, typing, cancellation, navigation and session cleanup without driving the desktop or contacting a model.
