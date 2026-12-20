// Pass the exact Opensky.app checked by verify-mac.sh after signature and ticket validation.
import Foundation
import CoreGraphics

func trusted(_ env: [String: String]) -> Bool {
    env["GITHUB_ACTIONS"] == "true" && env["RUNNER_OS"] == "macOS" &&
    env["GITHUB_REPOSITORY"] == "saadkamal/opensky" && env["RUNNER_ENVIRONMENT"] == "github-hosted" &&
    ["release", "workflow_dispatch"].contains(env["GITHUB_EVENT_NAME"] ?? "")
}

// Only read bounds of this process's visible, normal-layer windows. Window titles
// can be withheld by macOS. No pixels, input, Accessibility or permission calls.
func setupID(_ windows: [NSDictionary], pid: pid_t) -> UInt32? {
    let own = windows.filter {
        ($0[kCGWindowOwnerPID] as? Int32) == pid && ($0[kCGWindowLayer] as? Int) == 0 &&
        ($0[kCGWindowAlpha] as? Double ?? 0) > 0
    }
    guard own.count == 1, let bounds = own[0][kCGWindowBounds] as? NSDictionary,
          let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return nil }
    // setup-window.js scales the frameless 720 x 596 window down to 80%.
    guard (576...720).contains(rect.width), (477...596).contains(rect.height),
          abs(rect.width * 596 / 720 - rect.height) <= 1 else { return nil }
    return own[0][kCGWindowNumber] as? UInt32
}

#if FIXTURE
var hosted = ["GITHUB_ACTIONS": "true", "RUNNER_OS": "macOS",
              "GITHUB_REPOSITORY": "saadkamal/opensky", "RUNNER_ENVIRONMENT": "github-hosted",
              "GITHUB_EVENT_NAME": "release"]
precondition(trusted(hosted))
hosted["GITHUB_EVENT_NAME"] = "workflow_dispatch"
precondition(trusted(hosted))
for key in hosted.keys {
    var bad = hosted
    bad[key] = "other"
    precondition(!trusted(bad))
}
let setup: NSDictionary = [kCGWindowOwnerPID: 12, kCGWindowLayer: 0, kCGWindowAlpha: 1.0,
    kCGWindowNumber: 99, kCGWindowBounds: CGRect(x: 0, y: 0, width: 720, height: 596).dictionaryRepresentation]
precondition(setupID([setup], pid: 12) == 99)
precondition(setupID([setup], pid: 13) == nil)
precondition(setupID([setup, setup], pid: 12) == nil)
let other = setup.mutableCopy() as! NSMutableDictionary
other[kCGWindowBounds] = CGRect(x: 0, y: 0, width: 576, height: 477).dictionaryRepresentation
precondition(setupID([other], pid: 12) == 99)
other[kCGWindowBounds] = CGRect(x: 0, y: 0, width: 720, height: 510).dictionaryRepresentation
precondition(setupID([other], pid: 12) == nil)
other[kCGWindowBounds] = setup[kCGWindowBounds]
other[kCGWindowAlpha] = 0
precondition(setupID([other], pid: 12) == nil)
other[kCGWindowAlpha] = 1
other[kCGWindowLayer] = 1
precondition(setupID([other], pid: 12) == nil)
#else
struct Failure: Error { let message: String }

func verify() throws {
    let env = ProcessInfo.processInfo.environment
    guard trusted(env), getuid() != 0, CommandLine.arguments.count == 2,
          let temp = env["RUNNER_TEMP"], temp.hasPrefix("/"), temp.count > 1,
          let tag = env["TAG"] else {
        throw Failure(message: "Use the official hosted macOS release job.")
    }
    let app = URL(fileURLWithPath: CommandLine.arguments[1]).standardizedFileURL.resolvingSymlinksInPath()
    let executable = app.appendingPathComponent("Contents/MacOS/Opensky")
    let roots = [temp, env["TMPDIR"]].compactMap { $0 }.filter { $0.count > 1 && $0.hasPrefix("/") }
    guard roots.contains(where: { app.path.hasPrefix(URL(fileURLWithPath: $0).resolvingSymlinksInPath().path + "/") }),
          app.lastPathComponent == "Opensky.app", let bundle = Bundle(url: app),
          bundle.bundleIdentifier == "app.opensky.desktop", bundle.executableURL?.path == executable.path,
          executable.resolvingSymlinksInPath().path == executable.path,
          let version = bundle.infoDictionary?["CFBundleShortVersionString"] as? String,
          tag == "v" + version else { throw Failure(message: "Expected the verified release bundle for this tag.") }

    let dir = URL(fileURLWithPath: temp).appendingPathComponent("Opensky launch " + UUID().uuidString)
    let files = FileManager.default
    try files.createDirectory(at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    let child = Process()
    child.executableURL = executable
    child.currentDirectoryURL = dir
    child.arguments = ["--user-data-dir=" + dir.appendingPathComponent("profile").path]
    child.environment = ["HOME": dir.path, "TMPDIR": dir.path, "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
    child.standardInput = FileHandle.nullDevice
    child.standardOutput = FileHandle.nullDevice
    child.standardError = FileHandle.nullDevice
    defer {
        if child.isRunning {
            child.terminate()
            for _ in 0..<30 where child.isRunning { Thread.sleep(forTimeInterval: 0.1) }
            if child.isRunning { kill(child.processIdentifier, SIGKILL) }
            child.waitUntilExit()
        }
        do { try files.removeItem(at: dir) }
        catch {
            print("Failed to remove the disposable release profile.")
            exit(1)
        }
    }
    try child.run()
    var previous: UInt32?
    for _ in 0..<10 {
        Thread.sleep(forTimeInterval: 2)
        guard child.isRunning else { throw Failure(message: "The release exited on startup.") }
        guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
              kCGNullWindowID) as? [NSDictionary] else { throw Failure(message: "No Quartz GUI session.") }
        let id = setupID(windows, pid: child.processIdentifier)
        if let id, id == previous && child.isRunning { return }
        previous = id
    }
    throw Failure(message: "No stable setup-sized window owned by the release process.")
}

do {
    try verify()
    print("The release opened a stable setup-sized window in a fresh profile.")
} catch {
    print((error as? Failure)?.message ?? "Could not prepare or launch the release.")
    exit(1)
}
#endif
