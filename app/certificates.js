const tls = require("node:tls");

// Antivirus programs and company networks often open secure connections to
// check them, then sign them with a certificate they added to this computer.
// Browsers accept it. Node only knows its own list, so model downloads and
// every cloud connection would fail. Trust what this computer trusts as well.
// A connection that neither list vouches for still fails.
function trustSystem({
  read = tls.getCACertificates,
  use = tls.setDefaultCACertificates,
} = {}) {
  try {
    const own = read("default");
    const all = [...new Set([...own, ...read("system")])];
    if (all.length === new Set(own).size) return 0;
    use(all);
    return all.length - own.length;
  } catch {
    // Node's own list stays in place.
    console.warn("Could not read this computer's certificates.");
    return 0;
  }
}

module.exports = { trustSystem };
