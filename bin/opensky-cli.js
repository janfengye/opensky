#!/usr/bin/env node
const { setDefaultAutoSelectFamilyAttemptTimeout } = require("node:net");
const { trustSystem } = require("../app/certificates");
const { main } = require("../app/headless/cli");

// Connect like the app does, also on a slow line and behind an antivirus or a
// company network that checks secure connections.
setDefaultAutoSelectFamilyAttemptTimeout(1000);
trustSystem();

// Exit explicitly: a provider process or socket may outlive the last request.
main().then((code) => process.stdout.write("", () => process.exit(code)));
