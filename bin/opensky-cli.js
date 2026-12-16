#!/usr/bin/env node
const { main } = require("../app/headless/cli");

// Exit explicitly: a provider process or socket may outlive the last request.
main().then((code) => process.stdout.write("", () => process.exit(code)));
