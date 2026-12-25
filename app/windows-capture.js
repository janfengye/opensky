// Windows has its own settings for apps that take pictures of the screen: one
// for the computer, one for the person, and one for desktop apps like this one.
// Whoever manages the computer can also decide it.
const currentUser = 0x80000001 | 0,
  localMachine = 0x80000002 | 0;
const consent =
  "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager" +
  "\\ConsentStore\\graphicsCaptureProgrammatic";
const policies = "Software\\Policies\\Microsoft\\Windows\\AppPrivacy";

let get;
// The text or number that's stored there, or undefined if there is none.
function stored(root, key, name) {
  get ??= require("koffi")
    .load("advapi32.dll")
    .func(
      "int32_t RegGetValueW(intptr_t, const char16_t *, const char16_t *, uint32_t, void *, void *, void *)",
    );
  const type = Buffer.alloc(4),
    data = Buffer.alloc(128),
    size = Buffer.alloc(4);
  size.writeUInt32LE(data.length);
  // Text or a number, nothing else.
  const error = get(root, key, name, 0x2 | 0x10, type, data, size);
  if (error === 2) return; // ERROR_FILE_NOT_FOUND
  if (error) throw Error("Couldn’t read a Windows setting.");
  return type.readUInt32LE() === 4
    ? data.readUInt32LE()
    : data.toString("utf16le", 0, size.readUInt32LE()).split("\0")[0];
}

// Did somebody turn it off? Also true if Windows doesn't say.
function capturesOff(read = stored) {
  try {
    const rule = "LetAppsAccessGraphicsCaptureProgrammatic";
    return (
      read(localMachine, policies, rule) === 2 ||
      [localMachine, currentUser].some((root) =>
        [consent, consent + "\\NonPackaged"].some(
          (key) => read(root, key, "Value") === "Deny",
        ),
      )
    );
  } catch {
    return true;
  }
}

module.exports = { capturesOff, stored, consent, localMachine, currentUser };
