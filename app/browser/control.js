// Runs in a private Chromium world. Only names needed for the search enter
// before approval. Field contents, page data and DOM references stay here.
function locate(action, name, origin, scope, choice) {
  const normalize = (s) =>
    s.trim().replace(/\s+/gu, " ").normalize().toLowerCase();
  const wanted = normalize(name);
  const inside = scope && normalize(scope);
  const optionName = choice && normalize(choice);
  // A search field and its submit button often share the same label.
  // Require uniqueness among controls for the requested action.
  const buttonTypes = ["button", "submit", "reset"];
  const buttons =
    "[type=button], [type=submit], [type=reset], [type=checkbox], [type=radio]";
  const selector = {
    type: `input:not(${buttons}), textarea`,
    select: "select",
    click: `button, a[href], input:is(${buttons}), [role=button], [role=link], [role=menuitem]`,
  }[action];
  const visible = (el) =>
    el instanceof HTMLElement &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const unavailable = "[contenteditable],[inert],[aria-hidden=true i]";
  function kind(el) {
    if (el.closest(unavailable)) return;
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      const type = el.type;
      if (action === "click") {
        if (buttonTypes.includes(type)) return "button";
        if (["checkbox", "radio"].includes(type)) return type;
        return;
      }
      if (
        !["", "on", "off"].includes(el.autocomplete) ||
        /pass(word|code)?|pin\b|card|\bcc-|cvv|cvc|secret|token|one.time|\botp\b|verification/i.test(
          el.name + " " + el.id + " " + name,
        )
      )
        return;
      if (action === "select")
        return type === "select-one" && el.size <= 1 ? "select" : undefined;
      if (
        !["text", "search", "textarea"].includes(type) ||
        el.readOnly ||
        getComputedStyle(el).webkitTextSecurity !== "none"
      )
        return;
      return "field";
    }
    if (el instanceof HTMLAnchorElement) {
      if (
        el.origin !== origin ||
        el.hasAttribute("download") ||
        (el.target && el.target !== "_self")
      )
        return;
      return "link";
    }
    if (el instanceof HTMLButtonElement || el.getAttribute("role") === "button")
      return "button";
    if (el.getAttribute("role") === "link") return "link";
    if (el.getAttribute("role") === "menuitem") return "menuitem";
  }

  // A label can wrap an editable control. Do not read the field, even if it
  // sits inside an element that provides the label for another control.
  function labelText(el) {
    if (!el) return "";
    const walk = document.createTreeWalker(
      el,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    const parts = [];
    let n = 0;
    // An image can supply all or part of a name, even as the label itself.
    for (let node = el; node; node = walk.nextNode()) {
      const image = node instanceof HTMLImageElement;
      if (!image && node.nodeType !== Node.TEXT_NODE) continue;
      if (++n > 256) throw Error();
      if (
        (image ? node : node.parentElement).closest(
          "textarea,input,select,[contenteditable],script,style,[hidden],[aria-hidden=true i]",
        )
      )
        continue;
      if (
        image &&
        (!visible(node) || node.matches("[role=none i],[role=presentation i]"))
      )
        continue;
      parts.push(image ? node.alt : node.data);
    }
    return parts.join(" ");
  }
  function label(el, group = false) {
    const ref = el.getAttribute("aria-labelledby")?.trim();
    if (ref)
      return ref
        .split(/\s+/)
        .map((id) => labelText(document.getElementById(id)))
        .join(" ");
    const aria = el.getAttribute("aria-label");
    if (aria) return aria;
    if (group) {
      // Never search arbitrary row text. Only its own heading can name it.
      const headers = el.querySelectorAll(
        ":scope > :is(legend, h1, h2, h3, h4, h5, h6, [role=heading], th[scope=row], [role=rowheader])",
      );
      return headers.length === 1 && visible(headers[0])
        ? labelText(headers[0])
        : "";
    }
    if (el.labels?.length) return Array.from(el.labels, labelText).join(" ");
    // These inputs display their value as a caption. Never use a field's
    // contents or the value submitted by a checkbox or radio as its name.
    if (el instanceof HTMLInputElement && buttonTypes.includes(el.type))
      return el.getAttribute("value") ?? "";
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
      return el.placeholder;
    return labelText(el);
  }

  // Nested modal dialogs restrict interaction to the innermost one. A
  // second unrelated modal makes the current interaction scope ambiguous.
  function activeRoot() {
    let root = document;
    for (const el of document.querySelectorAll(
      "dialog:modal, [aria-modal=true i]:is(dialog, [role=dialog], [role=alertdialog])",
    )) {
      if (!visible(el)) continue;
      if (!root.contains(el)) return null;
      root = el;
    }
    return root;
  }
  const root = activeRoot();
  if (!root) return null;
  function container() {
    if (!scope) return root;
    const groups = root.querySelectorAll(
      "section, article, form, fieldset, tr, dialog, [role=region], [role=group], [role=row], [role=dialog], [role=alertdialog]",
    );
    if (groups.length > 500) return null;
    let match;
    for (const el of root === document ? groups : [root, ...groups]) {
      if (!visible(el) || el.closest(unavailable)) continue;
      if (normalize(label(el, true)) !== inside) continue;
      if (match) return null;
      match = el;
    }
    return match;
  }

  function optionFor(el) {
    if (el.options.length > 500) return null;
    let match;
    for (const option of el.options) {
      if (normalize(option.label) !== optionName) continue;
      if (
        match ||
        option.matches(":disabled") ||
        option.closest("[hidden],[aria-disabled=true i],[aria-hidden=true i]")
      )
        return null;
      // Native menu entries have no layout box while collapsed. Check the
      // style of both the entry and its optional group, not its rectangle.
      for (let node = option; node && node !== el; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (
          style.display === "none" ||
          style.visibility !== "visible" ||
          style.opacity === "0"
        )
          return null;
      }
      match = option;
    }
    return match;
  }

  function stateOf(el, role) {
    if (role === "select") return el.selectedIndex;
    if (role === "checkbox" || role === "radio") return el.checked;
    if (role === "button" || role === "menuitem") {
      const expanded = el.getAttribute("aria-expanded");
      if (expanded === "true" || expanded === "false")
        return expanded === "true";
    }
  }

  const focus = document.activeElement;
  const address = location.href;
  let stale = false;
  // undefined means nothing has appeared yet. null is an unsafe or ambiguous
  // match, which ends discovery even if one of the matches later disappears.
  function find() {
    if (
      stale ||
      location.origin !== origin ||
      location.href !== address ||
      document.activeElement !== focus ||
      window !== top ||
      document.visibilityState !== "visible" ||
      activeRoot() !== root
    )
      return null;
    const group = container();
    if (!group) return group;
    const nodes = group.querySelectorAll(selector);
    if (nodes.length > 2000) return null;
    let result;
    for (const el of nodes) {
      if (!visible(el) || normalize(label(el)) !== wanted) continue;
      const { x, y, width, height } = el.getBoundingClientRect();
      if (
        width < 3 ||
        height < 3 ||
        x + width <= 0 ||
        y + height <= 0 ||
        x >= innerWidth ||
        y >= innerHeight
      )
        continue;
      const role = kind(el);
      if (!role || result) return null;
      const option = action === "select" ? optionFor(el) : undefined;
      if (option === null) return null;
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      const ready =
        !el.matches(":disabled") &&
        !el.closest("[aria-disabled=true i], [aria-busy=true i]") &&
        x >= 0 &&
        y >= 0 &&
        x + width <= innerWidth &&
        y + height <= innerHeight &&
        !!hit &&
        el.contains(hit) &&
        hit.closest(selector) === el &&
        (action !== "select" || !!option);
      result = {
        el,
        group,
        option,
        ready,
        state: stateOf(el, role),
        info: {
          role,
          x,
          y,
          width,
          height,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
        },
      };
    }
    return result;
  }

  const invalidate = () => {
    stale = true;
  };
  const events = [
    "keydown",
    "pointerdown",
    "wheel",
    "input",
    "change",
    "scroll",
    "paste",
    "drop",
    "pagehide",
  ];
  for (const type of events) window.addEventListener(type, invalidate, true);
  const observer = new MutationObserver(invalidate);
  let target, cancelWait;
  const timer = setTimeout(release, 30000);
  function release() {
    clearTimeout(timer);
    stale = true;
    cancelWait?.();
    observer.disconnect();
    for (const type of events)
      window.removeEventListener(type, invalidate, true);
  }
  function same(a, b) {
    return (
      a?.ready &&
      b?.ready &&
      a.el === b.el &&
      a.group === b.group &&
      a.option === b.option &&
      a.state === b.state &&
      Object.keys(a.info).every((k) => a.info[k] === b.info[k])
    );
  }

  // Only read-only checks may wait. Returning undefined asks for another
  // frame. Stop, timeout and exceptions all end the wait without input.
  function waitFrames(ms, probe) {
    return new Promise((resolve) => {
      let frame;
      const timeout = setTimeout(() => finish(null), ms);
      function finish(result) {
        clearTimeout(timeout);
        cancelAnimationFrame(frame);
        cancelWait = undefined;
        resolve(result);
      }
      function inspect() {
        let result;
        try {
          result = probe();
        } catch {
          return finish(null);
        }
        if (result !== undefined) return finish(result);
        frame = requestAnimationFrame(inspect);
      }
      cancelWait = () => finish(null);
      frame = requestAnimationFrame(inspect);
    });
  }

  // Once seen, neither the control nor its group may be swapped out.
  // Two successive frames must agree before review.
  function ready() {
    let last;
    return waitFrames(1500, () => {
      const now = find();
      if (
        now === null ||
        (last &&
          (now?.el !== last.el ||
            now.group !== last.group ||
            (last.option && last.option !== now.option)))
      )
        return null;
      if (same(last, now)) {
        target = now;
        observer.observe(target.el, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true,
        });
        for (let a = target.el.parentElement; a; a = a.parentElement)
          observer.observe(a, { attributes: true, childList: true });
        return target.info;
      }
      last = now;
    });
  }

  // A page can accept the event and put the old selection back on the
  // next paint. Read the original node only. Never replay an input.
  async function confirm(check) {
    let matched = false;
    const confirmed = await waitFrames(450, () => {
      if (!target.el.isConnected) return false;
      const now = check();
      if (now && matched) return true;
      matched = now;
    });
    return confirmed === true ? true : "unconfirmed";
  }

  return {
    ready,
    release,
    current() {
      return !!target && same(target, find());
    },
    commit(text, until) {
      if (!this.current() || Date.now() > until) return false;
      release();
      const { el, option, state, info } = target;
      if (action === "click") {
        HTMLElement.prototype.click.call(el);
        if (typeof state === "boolean") {
          const expected = info.role === "radio" || !state;
          return confirm(() => stateOf(el, info.role) === expected);
        }
      } else if (action === "select") {
        if (!option || text !== choice) return false;
        const selected = () =>
          el.isConnected &&
          el.options[el.selectedIndex] === option &&
          normalize(option.label) === optionName;
        if (selected()) return confirm(selected);
        el.selectedIndex = option.index;
        el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        if (!selected()) return "unconfirmed";
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return confirm(selected);
      } else {
        if (el.maxLength >= 0 && text.length > el.maxLength) return false;
        if (el instanceof HTMLInputElement && /[\r\n]/.test(text)) return false;
        const proto =
          el instanceof HTMLInputElement
            ? HTMLInputElement.prototype
            : HTMLTextAreaElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertReplacementText",
          }),
        );
      }
      return true;
    },
  };
}
module.exports = { locate };
