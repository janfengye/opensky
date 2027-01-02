# Linux and Omarchy

The 0.9.23 Linux x64 downloads support **X11**, and **Omarchy with Hyprland** on one active display. On X11 with several displays, Opensky works on the one you’re using. You can also use the [GNOME desktop portal on Wayland](#gnome-on-wayland) or try a limited local mode on [niri and Sway](#niri-and-sway). KDE Plasma and COSMIC on Wayland aren’t supported yet. If your login screen offers an X11 session, use that one. Run Opensky as your regular user.

## 1. Install the desktop tools

**On Omarchy**, check the [wlrctl AUR package](https://aur.archlinux.org/packages/wlrctl) before installing it. You may already have some of these tools.

```sh
sudo pacman -S --needed grim wtype xorg-xwayland
yay -S --needed wlrctl
```

**On X11**, install `xdotool` instead. For “show numbers”, button names and One window only, Opensky also needs these packages. Without them everything else works, and Opensky says what’s missing when you ask for numbers.

```sh
sudo apt install xdotool at-spi2-core python3-dbus python3-xlib
```

On Fedora the names are the same, with `dnf` instead of `apt`. On Arch, the last two are `python-dbus` and `python-xlib`. On openSUSE, they’re `python3-dbus-python` and `python3-python-xlib`.

The optional [One window only](commands.md#keep-other-windows-private) mode needs a 100% display scale and a window visible to the X11 and AT-SPI helpers. Wayland sessions use their existing sharing controls.

**On GNOME with Wayland**, Ubuntu usually has everything already. If yours lacks something, install the portal and its Python library, then log out and back in.

```sh
sudo apt install python3-gi xdg-desktop-portal-gnome
```

Speech recognition is included. It needs glibc 2.34 or newer, as in Ubuntu 22.04, Debian 12, Fedora 35 and anything newer. On an older system you can type, or [run your own speech server](local.md#add-voice-with-whisper).

For the tray icon, your desktop needs a status notifier host. To save an API key, unlock Secret Service or KWallet.

## 2. Install Opensky

Download the Linux x64 AppImage or tar.gz archive and `SHA256SUMS` from [Opensky 0.9.23](https://github.com/saadkamal/opensky/releases/tag/v0.9.23). From your downloads folder, verify the file you downloaded.

```sh
sha256sum --check --ignore-missing SHA256SUMS
```

Check that the exact filename you downloaded shows `OK`. Choose one installation method below.

### AppImage with in-app updates

Keep the AppImage in a writable directory. Run these commands from that directory.

```sh
chmod +x Opensky-0.9.23-linux-x64.AppImage
./Opensky-0.9.23-linux-x64.AppImage
```

The AppImage keeps itself up to date if it’s in a folder you can write to. Once a day, it gets new versions from GitHub and installs them when you quit. A message tells you before the first check. You can turn it off under **Settings → More → Updates**, or choose **Check for updates** there or in the tray. For the Omarchy bindings below, use the full path to the AppImage in place of `opensky`.

### tar.gz with manual updates

If your distribution can’t run AppImages, unpack the archive and link the executable. For each update, download the new archive and repeat the verification step. If `~/.local/bin/opensky` already exists, check where it points before updating it.

```sh
mkdir -p ~/.local/opt ~/.local/bin
tar -xzf Opensky-0.9.23-linux-x64.tar.gz -C ~/.local/opt
ln -s ~/.local/opt/Opensky-0.9.23-linux-x64/opensky ~/.local/bin/opensky
~/.local/bin/opensky
```

Keep the executable and its resources together. Add `~/.local/bin` to your desktop session’s `PATH` if needed. To build from source, run `npm ci && npm run dist:linux` in the repository.

## 3. Set up shortcuts on Omarchy

Hyprland can intercept Ctrl + Space and Esc. Run `omarchy menu keybindings --print` to check for conflicts, then copy the [Opensky shortcuts and window rules](../packaging/omarchy/opensky.lua) into `~/.config/hypr/bindings.lua`. These rules use Omarchy’s Lua configuration and keep the bar floating.

| Shortcut | Terminal command | What it does |
| --- | --- | --- |
| Super + Alt + O | `opensky` | Open Opensky or bring the bar back. |
| Super + Alt + Esc | `opensky --stop` | End the session and hide the bar. |

If Opensky is outside your `PATH`, use the absolute path in both bindings. Try the stop shortcut before asking a model to control your desktop.

**Check the screen on Hyprland or X11.** When setup offers **Check screen**, press it to test one picture locally. Opensky discards the picture. You can also use **Settings → Access → Check my computer**. On Hyprland, use one active display and make sure `hyprctl` and `grim` are available.

**Type in a native Wayland app on Hyprland.** In an app running through XWayland, `wtype` can enter different characters. Open the target app in Wayland mode or type that step yourself. Leave Opensky’s own bar on XWayland. While a native Wayland app has focus, click **Allow** to approve a step. The X11 approval shortcut won’t reach that window.

## GNOME on Wayland

Open the AppImage or run `opensky` from the extracted archive. Install the portal dependencies listed above first.

Opensky asks GNOME for permission through the desktop portal. It doesn’t need root, a shell extension or access to raw input devices.

1. When setup reaches **Let Opensky help on screen**, press **Choose a screen**. Later, use **Settings → Access → Check my computer** or run a command.
2. In GNOME’s dialog, choose a display and turn on **Allow Remote Interaction**. Keep **Remember This Selection** checked to skip the dialog next time.
3. Click **Share**. GNOME shows an orange indicator in the top bar while Opensky can see and control your desktop. Click it to stop sharing. Stop in Opensky ends sharing too, and so does finishing the permission check. Otherwise it ends after 90 seconds without a command. GNOME keeps the indicator up for at least 5 seconds, even if sharing ended sooner.

**Set a shortcut.** GNOME doesn’t let Opensky register Ctrl + Space. In GNOME **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts**, add one that runs `opensky`, and another that runs `opensky --stop`. Use the full path if it isn’t in your `PATH`.

**Take back control.** Click or press any key while Opensky works. Moving the mouse doesn’t interrupt it, except during a click.

Opensky waits for GNOME to confirm the pointer position before clicking. Questions, marks and recordings need exactly one Electron display that matches the one you chose in position and size. Opensky allows for larger text and scaled monitors, where the two count in different units. If the match is missing or ambiguous, it stops.

**Typing in other languages.** GNOME can only press keys on your active keyboard layout. For other characters, Opensky pastes the text and then puts your clipboard back. If you copy something in the meantime, it keeps your new copy. If it can’t save what’s on the clipboard first, it doesn’t paste.

**If typing pauses while something moves.** GNOME doesn’t say which window has the keyboard, so Opensky makes sure the whole shared screen still looks the same before it types. A video or animation anywhere on it can pause the request. Pause the video, then choose **Carry on**. A single change, such as a notification, doesn’t pause it if you left the mouse and keyboard alone. Opensky can look again, click the box and type.

**If Electron reports a sandbox error**, keep the sandbox enabled. Ask your system administrator to check the sandbox policy for your installation.

## niri and Sway

This experimental mode accepts `scroll`, `screenshot`, `open` and `label` in the bar on **one active display**. It skips connection setup, automatic listening and model requests. Quit any running copy of Opensky first.

Use the full path to the AppImage in place of `opensky` if you installed that version. Check that `XDG_CURRENT_DESKTOP` includes `niri` or `sway` and that `niri msg` or `swaymsg` works in the current session. Install `wlrctl` for scrolling and `grim` and `wl-clipboard` for screenshots.

```sh
OPENSKY_WAYLAND_LOCAL=1 opensky --ozone-platform=wayland
```

1. From the tray, choose **Ask Opensky**. Try `label Hello` or `open calculator`. Esc hides the focused bar. Use **Stop** in the tray or run `opensky --ozone-platform=wayland --stop`. Global Esc is unavailable.
2. Focus a scrollable page and summon the bar again from the tray or a compositor shortcut bound to the launch command. Type `scroll down` and place the pointer on the visible part of the page outside the bar before pressing Enter. Opensky waits for focus to return to the original window. **Scrolling goes to the pointer**, which can be over a different window.
3. Hide private content before trying `screenshot`. It copies the whole display to the clipboard without a portal prompt. Clipboard history may keep the image. At fractional scales, the image from `grim` can differ from the display mode by a pixel.

Opensky exits if you request this mode without an identifiable niri or Sway Wayland session. Check `WAYLAND_DISPLAY`, the compositor socket and any stale Hyprland environment variables. Quit and relaunch without `OPENSKY_WAYLAND_LOCAL` to return to normal setup.

Keyboard commands including `type` and `press` are disabled because a focus change could send a key to another window. The helpers cannot verify the global pointer position or detect all physical input. Clicks, pointer movement, recording and numbered controls are unavailable.

## 4. Open Opensky from a launcher

In a regular session, **Settings → Open at login** is optional. It writes `~/.config/autostart/opensky.desktop`, or uses `$XDG_CONFIG_HOME` if you set it. The entry runs the AppImage when Opensky is an AppImage, otherwise the installed executable, and adds `--login`. A login start waits in the tray without the bar, microphone or screen sharing. Press the shortcut or choose **Ask Opensky** to begin. Turning the setting off removes the file.

An update can save the AppImage under a new name and remove the old one. Opensky then points its own entry to the new file, or does so the next time it opens. It does that only if the old file is gone and you haven’t changed the `Exec` line.

Each entry Opensky writes carries `X-Opensky-Managed=true`. Opensky only changes or removes a regular file with that marker. Opensky leaves symlinks and files without that marker alone. If it finds one, it shows the setting as off and asks you to move the entry before it creates its own. An entry you disabled with `Hidden=true` or `X-GNOME-Autostart-enabled=false` counts as off, and turning the setting off removes it.

If the entry cannot be read, for example because something that is not a folder sits at `~/.config/autostart`, Settings still opens. The toggle is disabled and shows the path to fix, and turning the setting on or off never replaces what is in the way.

Choosing **Quit Opensky** in the tray stops the app and its shortcut. If you enabled **Open at login**, Opensky starts again the next time you sign in. On Omarchy, the [shortcut from step 3](#3-set-up-shortcuts-on-omarchy) can start it at any time.

For a desktop launcher that works while Opensky is closed, save `~/.local/share/applications/opensky.desktop` and point `Exec` at your AppImage or `opensky` binary. Rename the AppImage to `Opensky.AppImage` first, so an update keeps that name:

```ini
[Desktop Entry]
Type=Application
Name=Opensky
Comment=Control your desktop by voice or text
Exec=/home/you/Applications/Opensky.AppImage
Icon=opensky
Terminal=false
```

Most desktops then list **Opensky** in their launcher and let you pin it. With the Omarchy bindings from step 3, **Super + Alt + O** already runs `opensky`, which launches it when it isn’t running and shows the bar when it is.

The experimental niri and Sway mode skips login settings. If you use that mode, disable regular autostart first and bind the command [above](#niri-and-sway) in your compositor. A second launch in a different mode will leave the running session alone.

## 5. Check your setup

For niri or Sway, use the four commands [above](#niri-and-sway). On other supported desktops, close private windows and open a blank document. Try these commands in the Opensky bar.

| Type in the bar | What to check |
| --- | --- |
| `label Hello` | A temporary label appears on the desktop. |
| `screenshot` | Paste the captured image into a local image editor. |
| `type Hello` | The word “Hello” appears in the document when focus returns. |
| `scroll down` | Point at a scrollable page and check that it moves. |

If you use display scaling, check that the pointer lands where you expect. **Stop if a click is off target.** On Linux, Opensky can’t reliably detect when you start typing. Press **Stop** or click the bar first.

## If something doesn’t work

- **The AppImage prints `dlopen(): error loading libfuse.so.2`.** It couldn’t load the FUSE library. You can [verify the Linux archive](#2-install-opensky) and [run the tar.gz version](#targz-with-manual-updates) without mounting an AppImage.

- **The bar is too big or too small on Hyprland.** Opensky takes the scale of your display from Hyprland when it starts, whatever `GDK_SCALE` says. After you change the scale, quit Opensky and open it again. With several displays at different scales, `GDK_SCALE` still decides. To choose another size, start it with `opensky --force-device-scale-factor=1.25`.

- **Opensky starts but no window opens on Hyprland.** Try starting it with `opensky --ozone-platform=x11` (or pass the same flag to the AppImage). Opensky normally selects X11 before opening windows. This flag makes the choice at launch. Keep the Chromium sandbox enabled.

- **The bar or pointer is misplaced.** The bar uses XWayland for positioning. On Hyprland, Opensky reads the display size and cursor position with `hyprctl` and moves the pointer with the Lua dispatcher. See [Omarchy bindings](https://github.com/basecamp/omarchy/blob/master/config/hypr/bindings.lua) and [Hyprland dispatchers](https://wiki.hypr.land/configuring/core/dispatchers/).
- **Typing, clicking or capture fails.** On Hyprland, `wtype` sends keystrokes, `wlrctl` handles clicks and scrolling, and `grim` captures screenshots. Screen recording uses Electron and may require desktop portal support.
- **An app won’t open.** Check the [app mappings](../app/linux.js). For example, `open files` uses `xdg-open` and `open notes` needs Obsidian. `open chrome` tries Google Chrome, then Chromium. The calculator, calendar, text editor and camera are those of your desktop, such as KCalc and KWrite on KDE Plasma, or another one from the list if yours isn’t there. Apps from Flatpak work too. `open settings` opens the settings of GNOME, KDE Plasma, Cinnamon, Xfce or MATE, and the Omarchy menu on Hyprland.
