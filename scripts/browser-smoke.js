// Real, isolated Chromium. The HTTPS handler only serves this synthetic
// fixture. It never reaches a site, desktop input driver or model.
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { app, BrowserWindow, session } = require("electron");
const { createBrowser } = require("../app/browser");
const { waitForFixturePaint } = require("./browser-fixture");
app.setPath("userData", process.argv[2]);
app.on("window-all-closed", () => {});
app.commandLine.appendSwitch("disable-background-networking");
const page = `<!doctype html><title>Untrusted page title</title>
<button id="go">Next</button><button>Same</button><button>Same</button>
<button disabled>Blocked</button><button hidden>Hidden</button>
<button onclick="window.open('https://other.invalid')">New tab</button>
<a href="https://other.invalid/">Other site</a>
<label>Query <input id="field" type="search"></label>
<textarea aria-label="Details"></textarea>
<input type="password" aria-label="Locked">
<button id="away" onclick="location.href='/next'">Continue</button>
<script>
 window.clicks=0;
 window.inputs=0;
 document.addEventListener("click",()=>window.clicks++);
 document.addEventListener("input",()=>window.inputs++);
</script>`;
const origin = "https://sample.invalid";
let isolated;
const browser = createBrowser({
  BrowserWindow,
  session: {
    fromPartition(...args) {
      isolated = session.fromPartition(...args);
      isolated.protocol.handle("https", (request) => {
        if (new URL(request.url).origin !== origin)
          return new Response(null, { status: 403 });
        return new Response(page, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      });
      return isolated;
    },
  },
});
const click = (name) => ({ action: "click", name });
const type = (name, text) => ({ action: "type", name, text });
const select = (name, text) => ({ action: "select", name, text });
const run = (step, approve, options) =>
  browser.perform(step, { check: () => {}, approve, ...options });
async function until(read, value) {
  for (let i = 0; i < 100; i++) {
    if ((await read()) === value) return;
    await wait(20);
  }
  assert.fail("The page didn't get there");
}
const timer = setTimeout(() => {
  console.error("Browser smoke timeout");
  app.exit(1);
}, 50000);
async function test() {
  await browser.open(origin);
  assert.equal(browser.isOpen(), true);
  await assert.rejects(browser.open(origin), { code: "refused" });
  const [win] = BrowserWindow.getAllWindows();
  const wc = win.webContents;
  const evalFixture = (src) => wc.executeJavaScript(src);
  await waitForFixturePaint(wc);
  assert.equal(win.getTitle(), origin);
  assert.notEqual(isolated, session.defaultSession);
  assert.equal(isolated.isPersistent(), false);
  assert.equal(
    await evalFixture(
      "typeof require + ':' + typeof process + ':' + typeof sky",
    ),
    "undefined:undefined:undefined",
  );
  assert.equal(await evalFixture("Notification.permission"), "denied");
  let calls = 0;
  const approve = async ({ name, frame, origin: site, role, x, y }) => {
    calls++;
    assert.equal(site, origin);
    if (role === "field") assert.equal(frame, undefined);
    else {
      assert.match(frame, /^data:image\/png;base64,/);
      assert(x > 0 && x < 1000 && y > 0 && y < 1000);
    }
    return true;
  };
  for (const step of [
    click("Missing"),
    click("Same"),
    click("Hidden"),
    click("Blocked"),
    click("Other site"),
    type("Locked", "sample"),
  ])
    await assert.rejects(run(step, approve), { code: "ambiguous" });
  assert.equal(calls, 0);
  console.log(
    "Isolated origin, denied permissions, ambiguous and unsafe targets",
  );
  // A missing preview must stop before review, with no retry or input.
  const capture = wc.capturePage;
  let captures = 0;
  try {
    wc.capturePage = async () => {
      captures++;
      throw Error("UnknownVizError");
    };
    await assert.rejects(run(click("Next"), approve), { code: "changed" });
  } finally {
    wc.capturePage = capture;
  }
  assert.equal(captures, 1);
  assert.equal(calls, 0);
  assert.equal(await evalFixture("clicks"), 0);
  assert(!wc.debugger.isAttached());
  let refusals = 0;
  await assert.rejects(
    run(click("Next"), ({ frame }) => {
      refusals++;
      assert.match(frame, /^data:image\/png;base64,/);
      return false;
    }),
    { code: "cancelled" },
  );
  assert.equal(refusals, 1);
  assert.equal(await evalFixture("clicks"), 0);
  const foreground = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await foreground.loadURL("about:blank");
  foreground.show();
  const hadFocus = win.isFocused();
  await run(click("Next"), approve);
  assert.equal(await evalFixture("clicks"), 1);
  const words = "only data \u2014 '); window.clicks++; (";
  await run(type("Query", words), approve);
  assert.deepEqual(await evalFixture("[field.value,inputs,clicks]"), [
    words,
    1,
    1,
  ]);
  await run(type("Details", "two\nlines"), approve);
  assert.deepEqual(
    await evalFixture("[document.querySelector('textarea').value,inputs]"),
    ["two\nlines", 2],
  );
  if (!hadFocus) assert(!win.isFocused());
  foreground.destroy();
  console.log("One dispatch per approval, exact text as data, no focus change");
  // The mouse goes from the button to the question, and a cursor blinks nearby.
  // Neither is another page. Something as small as a digit is.
  await evalFixture(`(() => {
    const box = go.getBoundingClientRect();
    window.shown = [1, 9].map((width) => {
      const mark = document.createElement("i");
      mark.style = "position:fixed;background:black;height:14px;width:" + width +
        "px;left:" + (box.right + 3) + "px;top:" + box.top + "px";
      document.body.append(mark);
      const change = mark.animate({ opacity: [0, 1] }, { duration: 9, fill: "both" });
      change.pause();
      return change;
    });
  })()`);
  const button = await evalFixture(
    "(({x, y, width, height}) => ({x: Math.round(x + width / 2), y: Math.round(y + height / 2)}))(go.getBoundingClientRect())",
  );
  const drawn = () =>
    evalFixture(
      "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))",
    );
  // A window that just appeared can miss the first move.
  const move = async (to, hovers) => {
    await until(() => {
      wc.sendInputEvent({ type: "mouseMove", ...to });
      return evalFixture("go.matches(':hover')");
    }, hovers);
    await drawn();
  };
  await move(button, true);
  await run(click("Next"), async () => {
    await move({ x: 2, y: 300 }, false);
    return true;
  });
  assert.equal(await evalFixture("clicks"), 2);
  await run(click("Next"), async () => {
    await evalFixture("shown[0].currentTime = 9");
    await drawn();
    return true;
  });
  assert.equal(await evalFixture("clicks"), 3);
  await assert.rejects(
    run(click("Next"), async () => {
      await evalFixture("shown[1].currentTime = 9");
      await drawn();
      return true;
    }),
    { code: "changed" },
  );
  assert.equal(await evalFixture("clicks"), 3);
  await evalFixture("shown.forEach((change) => change.effect.target.remove())");
  console.log("The mouse and a blinking cursor don't count as another page");
  for (const change of [
    "go.replaceWith(go.cloneNode(true))",
    "go.style.marginLeft='10px'",
    "go.style.color='blue'",
    "go.insertAdjacentHTML('afterend','<button id=copy>Next</button>')",
  ]) {
    await assert.rejects(
      run(click("Next"), async () => {
        await evalFixture(change);
        return true;
      }),
      { code: "changed" },
    );
  }
  await evalFixture("document.querySelector('#copy').remove()");
  await assert.rejects(
    run(click("Next"), async () => {
      await evalFixture("go.dispatchEvent(new Event('pointerdown'))");
      return true;
    }),
    { code: "changed" },
  );
  const moved = new Promise((resolve) =>
    wc.once("did-navigate-in-page", resolve),
  );
  await assert.rejects(
    run(click("Next"), async () => {
      await evalFixture("history.pushState({},'', '/changed')");
      return true;
    }),
    { code: "changed" },
  );
  await moved;
  await assert.rejects(
    run(click("Next"), async () => {
      browser.cancel();
      return true;
    }),
    { code: "cancelled" },
  );
  const signal = new AbortController();
  const review = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const blocked = run(
    click("Next"),
    () => {
      entered.resolve();
      return review.promise;
    },
    { signal: signal.signal },
  );
  await entered.promise;
  await assert.rejects(run(click("Next"), approve), { code: "refused" });
  signal.abort();
  await assert.rejects(blocked, { code: "cancelled" });
  review.resolve(true);
  assert.equal(await evalFixture("clicks"), 3);
  assert(!wc.debugger.isAttached());
  console.log(
    "Replacement, movement, redraw, duplication, takeover, navigation and Stop prevent dispatch",
  );
  await run(click("New tab"), approve);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  await evalFixture("location.href='https://other.invalid/'");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(new URL(wc.getURL()).origin, origin);
  const ready = new Promise((resolve) => wc.once("did-finish-load", resolve));
  await run(click("Continue"), approve);
  await ready;
  assert.equal(wc.getURL(), origin + "/next");
  await waitForFixturePaint(wc);
  await testControls(evalFixture, wc);
  await testMoves(evalFixture, wc);
  await evalFixture(
    "sessionStorage.setItem('sample','yes');localStorage.setItem('sample','yes')",
  );
  const closed = run(click("Next"), () => {
    browser.close();
    return true;
  });
  await assert.rejects(closed, { code: "cancelled" });
  assert(!browser.isOpen());
  await browser.open(origin);
  const [fresh] = BrowserWindow.getAllWindows();
  assert.equal(
    await fresh.webContents.executeJavaScript(
      "localStorage.getItem('sample') || sessionStorage.getItem('sample')",
    ),
    null,
  );
  browser.close();
  console.log(
    "Only same-origin navigation, no popups, close cancels and drops site data",
  );
}
// What the action does to the address is no reason to ask for it again. The
// site already got it.
async function testMoves(page, wc) {
  const to = (how) => `sessionStorage.acts = 1 + +sessionStorage.acts; ${how}`;
  const push = to("history.pushState({}, '', '/pushed')");
  const leave = to("location.href = '/left'");
  for (const [html, step, ends = ["done"]] of [
    [`<button onclick="${push}">Move</button>`, click("Move")],
    [
      `<button onclick="${to("history.replaceState({}, '', '/replaced')")}">Move</button>`,
      click("Move"),
    ],
    [`<a href="#part" onclick="${to("")}">Move</a>`, click("Move")],
    [`<input aria-label="City" oninput="${push}">`, type("City", "Seoul")],
    [
      `<select aria-label="City" onchange="${push}"><option>Lima</option><option>Seoul</option></select>`,
      select("City", "Seoul"),
    ],
    [
      `<label><input type="checkbox" onchange="${push}">Direct</label>`,
      click("Direct"),
    ],
    // Nobody can look at the control once its page is gone.
    [
      `<button aria-expanded="false" onclick="${leave}">Move</button>`,
      click("Move"),
      ["unconfirmed"],
    ],
    [
      `<select aria-label="City" onchange="${leave}"><option>Lima</option><option>Seoul</option></select>`,
      select("City", "Seoul"),
      ["done", "unconfirmed"],
    ],
    [
      `<form action="/sent"><label><input type="checkbox" onchange="${to("this.form.submit()")}">Direct</label></form>`,
      click("Direct"),
      ["done", "unconfirmed"],
    ],
  ]) {
    await page(`
      history.replaceState({}, "", "/start");
      sessionStorage.acts = 0;
      document.body.innerHTML = ${JSON.stringify(html)};
      undefined;
    `);
    const { href } = new URL("/start", origin);
    const end = await run(step, () => true).then(
      () => "done",
      ({ code }) => code,
    );
    assert(ends.includes(end), `${end}: ${html}`);
    await until(() => wc.getURL() !== href && !wc.isLoading(), true);
    assert.equal(await page("sessionStorage.acts"), "1", html);
    assert(!wc.debugger.isAttached());
  }
  console.log("A page that moves on by itself got the action once");
}
async function testControls(page, wc) {
  let reviews = 0;
  const allow = () => {
    reviews++;
    return true;
  };
  const refuse = async (step) => {
    const was = reviews;
    await assert.rejects(run(step, allow), { code: "ambiguous" });
    assert.equal(reviews, was);
  };
  // Load, enable and move a button in three different turns.
  await page(`
    window.targetClicks = [];
    const mark = (e) => targetClicks.push(e.target.id);
    document.addEventListener("click", mark);
    const area = document.createElement("section");
    document.body.append(area);
    setTimeout(() => {
      area.innerHTML = '<button id="late" disabled>View schedule</button>';
      requestAnimationFrame(() => {
        late.disabled = false;
        late.style.marginLeft = "18px";
      });
    }, 120);
    undefined;
  `);
  await run(click("View schedule"), allow);
  assert.equal(reviews, 1);
  assert.deepEqual(await page("targetClicks"), ["late"]);
  const stop = new AbortController();
  const waiting = run(click("Not ready"), allow, { signal: stop.signal });
  await new Promise((resolve) => setTimeout(resolve, 50));
  stop.abort();
  await assert.rejects(waiting, { code: "cancelled" });
  assert.equal(reviews, 1);
  assert(!wc.debugger.isAttached());
  await page(`
    area.innerHTML = '<table><tr><th scope="row">April</th><td><button id="apr">Edit</button></td></tr>' +
      '<tr><th scope="row">May</th><td><button id="may">Edit</button></td></tr></table>' +
      '<div role="dialog" aria-modal="true" id="modal" hidden><button id="edit">Edit</button></div>';
  `);
  const may = { ...click("Edit"), scope: "May" };
  await refuse(click("Edit"));
  await run(may, (proposal) => {
    assert.equal(proposal.scope, "May");
    return true;
  });
  await assert.rejects(
    run(may, async () => {
      await page("document.querySelectorAll('th')[1].textContent = 'June'");
      return true;
    }),
    { code: "changed" },
  );
  await page("document.querySelectorAll('th')[1].textContent = 'May'");
  await assert.rejects(
    run(may, async () => {
      await page("modal.hidden = false");
      return true;
    }),
    { code: "changed" },
  );
  await refuse(click("Next"));
  await run(click("Edit"), allow);
  assert.deepEqual(await page("targetClicks"), ["late", "may", "edit"]);
  await page(`
    modal.hidden = true;
    document.querySelectorAll("th")[0].textContent = "May";
    apr.remove();
  `);
  await refuse(may);
  await page(`
    area.innerHTML = '<dialog id="native"><button id="nativeEdit">Next</button></dialog>';
    native.showModal();
  `);
  await run(click("Next"), allow);
  assert.equal(await page("targetClicks.at(-1)"), "nativeEdit");
  await page("native.close(); targetClicks.length = 0");
  await page(`
    area.innerHTML = '<button id="cart"><img alt="Checkout"></button>' +
      '<button id="remove">Remove <img alt="Paris"></button>' +
      '<button id="save"><img alt=""><img hidden alt="Checkout"><img aria-hidden="true" alt="Star">' +
      '<img style="display:none" alt="Busy"><img role="presentation" alt="Icon">Save</button>' +
      '<button aria-label="Return"><img alt="Checkout"></button>';
  `);
  await run(click("Checkout"), allow);
  await run(click("Remove Paris"), allow);
  await run(click("Save"), allow);
  await page(
    "area.insertAdjacentHTML('beforeend', '<button>Checkout</button>')",
  );
  await refuse(click("Checkout"));
  assert.deepEqual(await page("targetClicks"), ["cart", "remove", "save"]);
  await page("targetClicks.length = 0");
  await page(`
    area.innerHTML = '<section><h2>Flights</h2><label>Search <input id="searchCity"></label>' +
      '<button id="searchButton">Search</button></section>' +
      '<div id="cover" style="position:fixed;inset:0;opacity:0" hidden></div>';
  `);
  const search = { ...type("Search", "Melbourne"), scope: "Flights" };
  await run(search, allow);
  await run({ ...click("Search"), scope: "Flights" }, allow);
  assert.deepEqual(await page("[searchCity.value, targetClicks]"), [
    "Melbourne",
    ["searchButton"],
  ]);
  await assert.rejects(
    run({ ...search, text: "Sydney" }, async () => {
      await page("cover.hidden = false");
      return true;
    }),
    { code: "changed" },
  );
  assert.equal(await page("searchCity.value"), "Melbourne");
  await page("targetClicks.length = 0");
  console.log(
    "Late controls settle before review, duplicate rows and background controls stop",
  );

  await page(`
    area.innerHTML = '<input type="submit" id="find" value="Find">' +
      '<input type="button" id="more" value="Show  more">' +
      '<input type="reset" id="clear" value="Clear filters">' +
      '<input type="button" aria-label="Back" value="Find">' +
      '<input type="checkbox" value="Find">';
  `);
  await run(click("Find"), allow);
  await run(click("show more"), allow);
  await run(click("Clear filters"), allow);
  await page("area.insertAdjacentHTML('beforeend', '<button>Find</button>')");
  await refuse(click("Find"));
  await page("area.lastElementChild.remove()");
  await assert.rejects(
    run(click("Find"), async () => {
      await page("document.getElementById('find').value = 'Continue'");
      return true;
    }),
    { code: "changed" },
  );
  assert.deepEqual(await page("targetClicks"), ["find", "more", "clear"]);
  await page("targetClicks.length = 0");

  await page(`
    area.innerHTML = '<fieldset><legend>Trip</legend><label>From <select id="fromCity">' +
      '<option>Berlin</option><option label="Seoul">SEL</option><optgroup label="Unavailable" disabled><option>Lima</option></optgroup>' +
      '<option>Nice</option><option>Nice</option><option style="display:none">Boston</option></select></label></fieldset>' +
      '<label>Month <select autocomplete="cc-exp-month"><option>June</option></select></label>' +
      '<label><input id="box" type="checkbox">Return trip</label>';
    window.changes = 0;
    fromCity.addEventListener("change", () => changes++);
    window.inputs = 0;
  `);
  const trip = { ...select("From", "Seoul"), scope: "Trip" };
  await refuse(select("Month", "June"));
  await refuse(select("From", "Nice"));
  await refuse(select("From", "Lima"));
  await refuse(select("From", "Boston"));
  await assert.rejects(
    run(trip, () => false),
    { code: "cancelled" },
  );
  await assert.rejects(
    run(trip, async () => {
      await page(
        "fromCity.options[1].replaceWith(fromCity.options[1].cloneNode(true))",
      );
      return true;
    }),
    { code: "changed" },
  );
  await assert.rejects(
    run(trip, async () => {
      await page("fromCity.selectedIndex = 3");
      return true;
    }),
    { code: "changed" },
  );
  assert.deepEqual(
    await page("[fromCity.selectedIndex, inputs, changes]"),
    [3, 0, 0],
  );
  await run(trip, ({ scope, text, frame }) => {
    assert.equal(scope, "Trip");
    assert.equal(text, "Seoul");
    assert.equal(frame, undefined);
    return true;
  });
  assert.deepEqual(
    await page("[fromCity.selectedIndex, inputs, changes]"),
    [1, 1, 1],
  );
  await run(trip, allow);
  assert.deepEqual(await page("[inputs, changes]"), [1, 1]);
  await page(
    "fromCity.onchange = () => requestAnimationFrame(() => { fromCity.selectedIndex = 1 }); undefined",
  );
  await assert.rejects(run(select("From", "Berlin"), allow), {
    code: "unconfirmed",
  });
  assert.deepEqual(
    await page("[fromCity.selectedIndex, inputs, changes]"),
    [1, 2, 2],
  );
  await page("box.onclick = event => event.preventDefault(); undefined");
  await assert.rejects(run(click("Return trip"), allow), {
    code: "unconfirmed",
  });
  assert.equal(await page("box.checked"), false);
  assert.deepEqual(await page("targetClicks"), ["box"]);
  await page(`
    area.innerHTML = '<button id="transport" aria-expanded="false">Transport</button>' +
      '<div role="menuitem" id="ferry" hidden>Ferry</div>';
    window.targetClicks = [];
    transport.onclick = () => requestAnimationFrame(() => {
      transport.setAttribute("aria-expanded", "true");
      ferry.hidden = false;
    });
    undefined;
  `);
  await run(click("Transport"), allow);
  await run(click("Ferry"), allow);
  await assert.rejects(run(click("Transport"), allow), { code: "unconfirmed" });
  assert.deepEqual(await page("targetClicks"), [
    "transport",
    "ferry",
    "transport",
  ]);
  console.log(
    "Selections require a unique option, unchanged target, manual review and a confirmed result",
  );
}
app
  .whenReady()
  .then(test)
  .then(
    () => finish(0),
    (error) => {
      console.error(error);
      finish(1);
    },
  );
function finish(code) {
  clearTimeout(timer);
  browser.close();
  app.exit(code);
}
