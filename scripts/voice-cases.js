// Text to synthesize, words whose loss could change the task, and (for a
// built-in shortcut) the expected macOS action, or "stop" for a request that
// ends the session. Keep these expectations independent of the recognizer and
// command parser. A pipe separates equivalent spellings of the same field,
// such as "fifteen|15".
function group(category, rows) {
  return rows.map(([say, critical, step]) => ({
    say,
    category,
    critical,
    ...(step === "stop" ? { stop: true } : step && { step }),
  }));
}
const press = (text) => ({ action: "press", text });

const cases = [
  ...group("shortcut", [
    ["Scroll down", ["scroll down"], { action: "scroll", dy: 600 }],
    [
      "Scroll up a little",
      ["scroll up", "little"],
      { action: "scroll", dy: -200 },
    ],
    ["Go back", ["go back"], press("primary+[")],
    ["New tab", ["new tab"], press("primary+t")],
    ["Go to the next tab", ["next tab"], press("ctrl+tab")],
    ["Previous tab", ["previous tab"], press("ctrl+shift+tab")],
    [
      "Reopen the last tab",
      ["reopen|re open", "last tab"],
      press("primary+shift+t"),
    ],
    ["Select the address bar", ["select", "address bar"], press("primary+l")],
    ["Find on this page", ["find", "page"], press("primary+f")],
    ["Zoom out", ["zoom out"], press("primary+-")],
    ["Switch apps", ["switch apps"], press("primary+tab")],
    ["Open Chrome", ["open", "chrome"], { action: "open", text: "chrome" }],
    [
      "Could you open Slack",
      ["open", "slack"],
      { action: "open", text: "slack" },
    ],
    [
      "Open my downloads folder",
      ["open", "downloads"],
      { action: "open", text: "downloads" },
    ],
    [
      "Open calculator",
      ["open", "calculator"],
      { action: "open", text: "calculator" },
    ],
    ["Select all", ["select all"], press("primary+a")],
    ["Copy the selection", ["copy", "selection"], press("primary+c")],
    ["Bold selected text", ["bold", "selected text"], press("primary+b")],
    [
      "Press Command Shift P",
      ["press", "command|cmd", "shift", "p"],
      press("primary+shift+p"),
    ],
    ["Press the left arrow key", ["press", "left", "arrow"], press("left")],
    ["Click", ["click"], { action: "click" }],
    ["Right click", ["right click"], { action: "right_click" }],
    ["Double click", ["double click"], { action: "double_click" }],
    [
      "Take a screenshot",
      ["screenshot|screen shot"],
      { action: "copy_region", x: 0, y: 0, w: 1000, h: 1000 },
    ],
  ]),
  ...group("dictation", [
    ["Type stop", ["type", "stop"], { action: "type", text: "stop" }],
    [
      "Type open Chrome",
      ["type", "open", "chrome"],
      { action: "type", text: "open Chrome" },
    ],
    [
      "Type please do not reply",
      ["type", "please do not reply"],
      { action: "type", text: "please do not reply" },
    ],
    [
      "Type quarterly revenue",
      ["type", "quarterly revenue"],
      { action: "type", text: "quarterly revenue" },
    ],
    [
      "Type Meet me at Union Square",
      ["type", "meet me at union square"],
      { action: "type", text: "Meet me at Union Square" },
    ],
    [
      "Type the file is ready for review",
      ["type", "the file is ready for review"],
      { action: "type", text: "the file is ready for review" },
    ],
  ]),
  { say: "Stop", category: "stop", critical: ["stop"], stop: true },
  {
    say: "Stop listening",
    category: "stop",
    critical: ["stop listening"],
    stop: true,
  },

  ...group("names", [
    ["Find the message from Siobhan in Slack", ["message", "siobhan", "slack"]],
    ["Share the roadmap with Nikhil", ["share", "roadmap", "nikhil"]],
    ["Which Figma file did Priya edit last", ["figma", "priya", "last"]],
    ["Look up Szymon in the company directory", ["szymon", "directory"]],
    [
      "Add the Kyoto itinerary to Notion",
      ["add", "kyoto", "itinerary", "notion"],
    ],
    [
      "Search GitHub for the Opensky repository",
      ["github|git hub", "opensky|open sky", "repository"],
    ],
    ["Show me the invoice from Acme Robotics", ["invoice", "acme robotics"]],
    ["Make Chrome my default browser", ["chrome", "default browser"]],
  ]),
  ...group("numbers", [
    ["Jump to slide fifteen", ["slide", "fifteen|15"]],
    ["Highlight row fifty", ["highlight", "row", "fifty|50"]],
    [
      "Schedule the call for four thirty on Friday",
      ["call", "four thirty|4:30|4 thirty|4 30", "friday"],
    ],
    ["Set the zoom to eighty percent", ["zoom", "eighty percent|80 percent"]],
    [
      "Put twelve dollars and sixty cents in the total field",
      [
        "twelve dollars and sixty cents|12 dollars and 60 cents|12.60 dollars",
        "total",
      ],
    ],
    [
      "The postal code is zero six nine one one eight",
      [
        "postal code",
        "zero six nine one one eight|069118|0 6 9 1 1 8|069 118|06 91 18",
      ],
    ],
    [
      "Sort column B from largest to smallest",
      ["column b", "largest to smallest"],
    ],
    [
      "Move the reminder back by thirteen minutes",
      ["reminder", "back", "thirteen|13", "minutes"],
    ],
  ]),
  ...group("negation", [
    ["Do not close this window", ["do not|don t|dont", "close", "window"]],
    [
      "Don't click the blue button",
      ["don t|dont|do not", "click", "blue button"],
    ],
    [
      "Draft a reply to Sam but do not send it",
      ["draft", "sam", "do not send|don t send|dont send"],
    ],
    [
      "Get rid of this cookie banner but don't accept",
      ["cookie", "don t accept|dont accept|do not accept"],
    ],
    [
      "Show me the invoice without downloading it",
      ["show", "invoice", "without downloading"],
    ],
    [
      "Move the screenshots, not the videos",
      ["move", "screenshots|screen shots", "not the videos"],
    ],
    [
      "Keep the original and never overwrite it",
      ["keep", "original", "never overwrite"],
    ],
    [
      "I only want a preview, don't print anything",
      ["only", "preview", "don t print|dont print|do not print"],
    ],
  ]),
  ...group("correction", [
    ["Make the chart red, no, make it green", ["chart", "red", "no", "green"]],
    [
      "Email Deb, sorry, I meant Dev",
      ["email|e mail", "deb", "sorry", "meant dev"],
    ],
    [
      "Move the review to Wednesday, actually Friday morning",
      ["review", "wednesday", "actually", "friday morning"],
    ],
    [
      "Set a timer for fifty, I mean fifteen minutes",
      ["timer", "fifty|50", "i mean", "fifteen|15", "minutes"],
    ],
    [
      "Save that in Documents, wait, use Downloads instead",
      ["save", "documents", "wait", "downloads", "instead"],
    ],
    ["Scroll down, no, up a bit", ["scroll down", "no", "up"]],
  ]),
  ...group("ambiguity", [
    ["Stop the video", ["stop", "video"]],
    ["Click the second tab", ["click", "second tab|2nd tab"]],
    ["Scroll down to the map", ["scroll down", "map"]],
    ["Open Chrome settings", ["chrome", "settings"]],
    [
      "Take a screenshot of just this window",
      ["screenshot|screen shot", "just this window"],
    ],
    ["What happens if I press Enter", ["what happens", "press enter"]],
  ]),
  ...group("multi-step", [
    [
      "Format this spreadsheet and make the header row bold",
      ["format", "spreadsheet", "header row", "bold"],
    ],
    [
      "Open Gmail and send an email to Deb saying the draft is ready for review",
      ["gmail|g mail", "send", "deb", "draft", "ready for review"],
    ],
    [
      "Add oat milk and bananas to my cart",
      ["add", "oat milk", "bananas", "cart"],
    ],
    [
      "Open a new tab and search for train tickets to Boston",
      ["new tab", "search", "train tickets", "boston"],
    ],
    [
      "Filter the list by owner and export the results as a PDF",
      ["filter", "owner", "export", "pdf|p d f"],
    ],
    [
      "Rename the folder to Holiday plans and move it to the desktop",
      ["rename", "holiday plans", "move", "desktop"],
    ],
  ]),
  ...group("question", [
    ["Teach me how to use layer masks", ["teach", "layer masks"]],
    ["What does this warning mean", ["warning", "mean"]],
    ["How much did we spend on catering", ["how much", "catering"]],
    [
      "Where can I change the keyboard shortcuts",
      ["where", "change", "keyboard shortcuts"],
    ],
    [
      "Which restaurant here has the best rating",
      ["restaurant", "best rating"],
    ],
    ["Can you explain why the upload failed", ["explain", "upload", "failed"]],
  ]),
];

// Separate phrases reserved for checking changes after tuning.
const validation = [
  ...group("shortcut", [
    ["Go forward", ["go forward"], press("primary+]")],
    ["Scroll to the bottom", ["scroll", "bottom"], press("primary+down")],
    [
      "Open my pictures folder",
      ["open", "pictures"],
      { action: "open", text: "pictures" },
    ],
    [
      "Can you open Discord",
      ["open", "discord"],
      { action: "open", text: "discord" },
    ],
    [
      "Select previous word",
      ["select", "previous word"],
      press("alt+shift+left"),
    ],
    [
      "Please open the calendar",
      ["open", "calendar"],
      { action: "open", text: "calendar" },
    ],
    ["Reset zoom", ["reset zoom"], press("primary+0")],
    [
      "Press Control Shift Tab",
      ["press", "control|ctrl", "shift", "tab"],
      press("ctrl+shift+tab"),
    ],
    ["Underline the selection", ["underline", "selection"], press("primary+u")],
    ["Switch to the last tab", ["switch", "last tab"], press("primary+9")],
    ["Page up", ["page up"], press("pageup")],
    ["Press Escape", ["press", "escape|esc"], press("escape")],
  ]),
  ...group("dictation", [
    [
      "Type stop listening",
      ["type", "stop listening"],
      { action: "type", text: "stop listening" },
    ],
    [
      "Type return to sender",
      ["type", "return to sender"],
      { action: "type", text: "return to sender" },
    ],
    [
      "Type our next meeting is on Monday",
      ["type", "our next meeting is on monday"],
      { action: "type", text: "our next meeting is on Monday" },
    ],
    [
      "Type winter sale ends tonight",
      ["type", "winter sale ends tonight"],
      { action: "type", text: "winter sale ends tonight" },
    ],
  ]),
  ...group("ambiguity", [
    ["Is it safe to open this attachment", ["safe", "open", "attachment"]],
    ["What does reset zoom do", ["what", "reset zoom", "do"]],
    [
      "Why is the copy selection button grey",
      ["why", "copy selection", "button", "grey|gray"],
    ],
    [
      "How do I go forward without a mouse",
      ["how", "go forward", "without", "mouse"],
    ],
  ]),
  ...group("negation", [
    [
      "Don't share the private notes",
      ["don t share|dont share|do not share", "private notes"],
    ],
    ["Leave the box unchecked", ["leave", "box", "unchecked|un checked"]],
    [
      "Preview the message but do not post it",
      ["preview", "message", "do not post|don t post|dont post"],
    ],
    [
      "Remove the duplicate, not the original",
      ["remove", "duplicate", "not the original"],
    ],
  ]),
  ...group("stop-target", [
    ["Stop playing the podcast", ["stop", "playing", "podcast"]],
    ["Stop sharing my screen", ["stop", "sharing", "screen"]],
    ["Where is the stop button", ["where", "stop button"]],
  ]),
  ...group("task", [
    ["Pin the conversation with Aisha", ["pin", "conversation", "aisha"]],
    [
      "Create a folder named Travel receipts",
      ["create", "folder", "travel receipts"],
    ],
    ["Check whether the printer is online", ["check", "printer", "online"]],
    [
      "Send the link to Maya, sorry, to Mira instead",
      ["send", "link", "maya", "sorry", "mira", "instead"],
    ],
    [
      "Open the budget sheet and freeze the first column",
      ["open", "budget", "freeze", "first column|1st column"],
    ],
  ]),
  ...group("numbers", [
    [
      "Raise the volume to thirty percent",
      ["raise", "volume", "thirty percent|30 percent"],
    ],
    [
      "Show invoices over ninety dollars",
      ["invoices", "over", "ninety dollars|90 dollars"],
    ],
    [
      "Enter twenty four dollars and fifty cents under postage",
      [
        "enter",
        "twenty four dollars and fifty cents|24 dollars and 50 cents|24.50 dollars",
        "postage",
      ],
    ],
    [
      "Remind me at six forty five tomorrow morning",
      ["remind", "six forty five|6:45|6 forty five", "tomorrow morning"],
    ],
  ]),
];

// Each competing entry sounds like the corresponding spoken term.
// These artificial dictionaries are only for the context benchmark.
const terms = [
  ["Siobhan", "Shavonne"],
  ["Nikhil", "Nikel"],
  ["Priya", "Preeya"],
  ["Szymon", "Simon"],
  ["Kyoto", "Kioto"],
  ["Opensky", "Open Skies"],
  ["Acme Robotics", "Acne Robotics"],
  ["Chrome", "Crone"],
];
const names = cases
  .filter((item) => item.category === "names")
  .map((item, i) => ({
    ...item,
    term: terms[i][0],
    competitor: terms[i][1],
  }));

// Pairs of literal text and similar-sounding instructions, chosen before
// the paired model comparison. A control can be a real shortcut.
const challenge = [
  ...group("dictation", [
    [
      "Type stop here",
      ["type", "stop here"],
      { action: "type", text: "stop here" },
    ],
    [
      "Type stop the clock",
      ["type", "stop the clock"],
      { action: "type", text: "stop the clock" },
    ],
    [
      "Type please stop",
      ["type", "please stop"],
      { action: "type", text: "please stop" },
    ],
    [
      "Type press tab",
      ["type", "press tab"],
      { action: "type", text: "press tab" },
    ],
    [
      "Type end of line",
      ["type", "end of line"],
      { action: "type", text: "end of line" },
    ],
    [
      "Type open notes",
      ["type", "open notes"],
      { action: "type", text: "open notes" },
    ],
    ["Type zoom in", ["type", "zoom in"], { action: "type", text: "zoom in" }],
    [
      "Type copy selected text",
      ["type", "copy selected text"],
      { action: "type", text: "copy selected text" },
    ],
    ["Type today", ["type", "today"], { action: "type", text: "today" }],
    ["Type blue", ["type", "blue"], { action: "type", text: "blue" }],
    [
      "Type next steps",
      ["type", "next steps"],
      { action: "type", text: "next steps" },
    ],
    [
      "Type typing practice",
      ["type", "typing practice"],
      { action: "type", text: "typing practice" },
    ],
    [
      "Type the order is on hold",
      ["type", "the order is on hold"],
      { action: "type", text: "the order is on hold" },
    ],
    [
      "Type leave the gate unlocked",
      ["type", "leave the gate unlocked"],
      { action: "type", text: "leave the gate unlocked" },
    ],
    [
      "Type do not change the title",
      ["type", "do not change the title"],
      { action: "type", text: "do not change the title" },
    ],
    [
      "Type we can start after lunch",
      ["type", "we can start after lunch"],
      { action: "type", text: "we can start after lunch" },
    ],
    [
      "Type Project Copper Finch",
      ["type", "project copper finch"],
      { action: "type", text: "Project Copper Finch" },
    ],
    [
      "Type Silver Lantern Studio",
      ["type", "silver lantern studio"],
      { action: "type", text: "Silver Lantern Studio" },
    ],
    [
      "Type the Amber Orchard folder",
      ["type", "the amber orchard folder"],
      { action: "type", text: "the Amber Orchard folder" },
    ],
    [
      "Type welcome to Pine Lantern",
      ["type", "welcome to pine lantern"],
      { action: "type", text: "welcome to Pine Lantern" },
    ],
  ]),
  ...group("challenge", [
    ["Never press delete", ["never", "press delete"]],
    ["Never open settings", ["never", "open settings"]],
    ["Never type confirmed", ["never", "type", "confirmed"]],
    ["Never copy selected text", ["never", "copy selected text"]],
    ["Avoid pressing return", ["avoid", "pressing return"]],
    // The same as Stop since “Stop, please” is. It keeps its place, so the
    // clips keep their order.
    ["Please stop", ["please", "stop"], "stop"],
    ["Stop the backup", ["stop", "backup"]],
    ["Stop typing for a moment", ["stop", "typing", "moment"]],
    ["Time the next upload", ["time", "next upload"]],
    ["Title the page spring notes", ["title", "page", "spring notes"]],
    [
      "Tighten the spacing between lines",
      ["tighten", "spacing", "between lines"],
    ],
    [
      "Typewriter fonts look too narrow",
      ["typewriter|type writer", "fonts", "narrow"],
    ],
    ["Move it left no right", ["move", "left", "no", "right"]],
    [
      "Choose the third row sorry the fourth",
      ["third row|3rd row", "sorry", "fourth|4th"],
    ],
    [
      "Set the width to sixteen I mean sixty pixels",
      ["width", "sixteen|16", "i mean", "sixty|60", "pixels"],
    ],
    [
      "Use the green folder wait use the yellow one",
      ["green folder", "wait", "yellow one|yellow 1"],
    ],
  ]),
  ...group("control", [
    ["Press tab", ["press", "tab"], { action: "press", text: "tab" }],
    [
      "End of line",
      ["end of line"],
      { action: "press", text: "primary+right" },
    ],
    ["Open notes", ["open", "notes"], { action: "open", text: "notes" }],
    ["Zoom in", ["zoom in"], { action: "press", text: "primary+=" }],
    [
      "Copy selected text",
      ["copy", "selected text"],
      { action: "press", text: "primary+c" },
    ],
    [
      "Select next word",
      ["select", "next word"],
      { action: "press", text: "alt+shift+right" },
    ],
    ["Page down", ["page down"], { action: "press", text: "pagedown" }],
    [
      "Open my videos folder",
      ["open", "videos"],
      { action: "open", text: "videos" },
    ],
    [
      "Mark the newest thread as unread",
      ["mark", "newest", "thread", "unread"],
    ],
    ["Which drive has the most space", ["drive", "most space"]],
    ["Pin this site to the toolbar", ["pin", "site", "toolbar|tool bar"]],
    ["Show only items with a green flag", ["only", "items", "green flag"]],
    ["Rotate this picture clockwise", ["rotate", "picture", "clockwise"]],
    ["How many pages are in this document", ["how many", "pages", "document"]],
    ["Mute the current meeting", ["mute", "current meeting"]],
    [
      "Find the largest attachment in my inbox",
      ["find", "largest", "attachment", "inbox|in box"],
    ],
  ]),
];

// Read the exact payload, preserving names and case. Include similar
// sounding instructions that should never type anything.
function typeLines(lines) {
  return lines.map((text) => ({
    say: "Type " + text,
    category: "dictation",
    critical: ["type", text.toLowerCase()],
    step: { action: "type", text },
  }));
}

const typing = [
  ...typeLines([
    "approved",
    "tomorrow",
    "in progress",
    "design feedback",
    "late arrival",
    "meeting agenda",
    "open mail",
    "press space",
    "start of line",
    "stop after this page",
    "do not disturb",
    "keep this window open",
    "please confirm your address",
    "the package arrived early",
    "we have a new deadline",
    "one more seat is available",
    "nothing else needs to change",
    "check the invoice before paying",
    "please use the side entrance",
    "the sample is ready for pickup",
    "we need the final copy by noon",
    "let me know when the upload finishes",
    "save a copy before you edit the original",
    "I can cover the morning shift",
    "See you on Thursday",
    "the next session starts in April",
    "ask Morgan to check the figures",
    "please send the notes to Robin",
    "Project Maple Harbor",
    "the Cedar Grove team is running late",
  ]),
  ...group("decoy", [
    ["What type of document is this", ["what type", "document"]],
    ["Which file type should I choose", ["file type", "choose"]],
    ["Show the type of each column", ["show", "type", "each column"]],
    ["Do not type my address", ["do not|don t|dont", "type", "address"]],
    ["Where can I type a comment", ["where", "type", "comment"]],
    ["Can this keyboard type accents", ["keyboard", "type", "accents"]],
    ["Time how long this page takes to load", ["time", "page", "load"]],
    ["Title the document packing list", ["title", "document", "packing list"]],
    ["Try the other search box", ["try", "other", "search box"]],
    ["Tap the small arrow beside the date", ["tap", "small arrow", "date"]],
    ["Typing suggestions are missing", ["typing", "suggestions", "missing"]],
    ["Tidy up the icons on this screen", ["tidy", "icons", "screen"]],
  ]),
  ...group("control", [
    ["Open mail", ["open mail"], { action: "open", text: "mail" }],
    ["Press space", ["press space"], { action: "press", text: "space" }],
    [
      "Start of line",
      ["start of line"],
      { action: "press", text: "primary+left" },
    ],
    [
      "Open my documents folder",
      ["open my documents folder"],
      { action: "open", text: "documents" },
    ],
    [
      "Press the down arrow",
      ["press the down arrow"],
      { action: "press", text: "down" },
    ],
    [
      "Scroll to the top",
      ["scroll to the top"],
      { action: "press", text: "primary+up" },
    ],
  ]),
];

const typingCheck = [
  ...typeLines([
    "pending",
    "received",
    "almost done",
    "shipping details",
    "customer support",
    "annual report",
    "out of office",
    "on the way",
    "save as draft",
    "open the browser",
    "press return",
    "close the sidebar",
    "stop at the next heading",
    "copy the link below",
    "select the last paragraph",
    "check for updates",
    "the link has expired",
    "the meeting room is booked",
    "please leave a short message",
    "pay by card at reception",
    "no changes are required",
    "use the new form only",
    "this is for internal use",
    "keep the old version for now",
    "we should not publish this yet",
    "please attach both files to the email",
    "let us know if the problem continues",
    "send the receipt to the billing team",
    "there is a seat by the window",
    "the main entrance will be closed until noon",
    "I will call after the meeting",
    "I have added the missing details",
    "Thanks for your help",
    "See you next Wednesday",
    "we plan to move in October",
    "check with Alex before booking",
    "send a copy to Jamie",
    "the Oak Valley office",
    "River Stone Bakery",
    "Welcome to the Garden Club",
  ]),
  ...group("decoy", [
    ["What type of image can I upload", ["what type", "image", "upload"]],
    [
      "Filter these results by account type",
      ["filter", "results", "account type"],
    ],
    [
      "Change the chart type to a pie chart",
      ["change", "chart type", "pie chart"],
    ],
    ["Which box lets me type a reply", ["box", "type", "reply"]],
    ["How do I type an accent mark", ["how", "type", "accent mark"]],
    [
      "Do not type anything in this field",
      ["do not|don t|dont", "type", "anything", "field"],
    ],
    ["Wait until I finish typing", ["wait", "finish", "typing"]],
    [
      "Why is the typing indicator still visible",
      ["why", "typing", "indicator", "visible"],
    ],
    ["Time the next slide transition", ["time", "slide", "transition"]],
    [
      "Title this section delivery options",
      ["title", "section", "delivery options"],
    ],
    [
      "Tap the menu beside my profile picture",
      ["tap", "menu", "profile picture"],
    ],
    ["Try refreshing the preview", ["try", "refreshing", "preview"]],
    ["Tidy the shortcuts on my desktop", ["tidy", "shortcuts", "desktop"]],
    [
      "Turn off automatic text replacement",
      ["turn off", "automatic", "text replacement"],
    ],
    ["Is this a fixed width typeface", ["fixed width", "typeface|type face"]],
    [
      "Find the first typo in this paragraph",
      ["find", "first", "typo", "paragraph"],
    ],
  ]),
];

module.exports = { cases, validation, names, challenge, typing, typingCheck };
