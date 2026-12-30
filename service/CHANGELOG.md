# Changelog

What's new in each version of Tailscale Manager. The app shows this copy when
GitHub cannot be reached, and the Release workflow publishes the section of the
version being released.

## 1.3.1 - 2026-12-30

### Fixed
- **First installation:** on some TVs (seen on webOS 6) the app stopped at "The app service does not answer" and never offered to install Tailscale. It now gets root access by itself there too.
- **Try again** asks for root access again when that is what is missing, and the app shows the actual error.
- The app no longer stays on "Loading" when its service or Homebrew Channel does not answer while it asks for root access.
- If a new version of Tailscale cannot be launched at all, the previous one is restored.

## 1.3.0 - 2026-12-30

### New
- **Exit node in the TV card:** pick it from a menu and turn it on or off with a switch. The last one is remembered.
- **Exit node offline:** the TV shows a message when the exit node in use stops working, with a button to turn it off. In the settings you can have it turned off automatically.
- **What's new:** the notes of the latest versions in the settings, and a message after each update of the app (you can turn it off).
- **Key expiry** of this TV in its card.

### Changed
- Click outside a panel to close it.
- New app icon.
- UI optimizations.

### Fixed
- **Install** and **Start** were missing when the TV had no network.
- The app no longer stays on "Loading" when the TV has no internet, and says so when its service does not answer.
- No more false connection warnings while disconnected.
- UI fixes.

## 1.2.2 - 2026-12-29

### Changed
- After installing Tailscale, **Log in** is selected by itself. The same goes for **Install Tailscale** when Tailscale is not on the TV yet.

### Fixed
- **Install Tailscale** could not be selected with the arrow keys of the remote (only with the pointer). It affected new installations with 1.2.1.
- The arrow keys no longer skip the **Update** button when moving down from the connection switch.

## 1.2.1 - 2026-12-29

### Changed
- The main screen now shows whether the app itself is up to date, with a button to check again or update it.
- When you add an account, the app suggests the name your TV already has.
- If an update check fails, the app says so and lets you try again.
- Tidier settings.

## 1.2.0 - 2026-12-29

### New
- **Ping test:** 10 pings to a device, with a chart, average, minimum, maximum, jitter and lost pings.
- **Known vulnerabilities:** Tailscale versions with known security issues are marked on the main screen, in the version list and before installing one. The data comes from Tailscale's own security bulletins.
- **Security notification:** the TV tells you when the installed Tailscale version has a known vulnerability.
- **Uninstall Tailscale:** removes Tailscale, its accounts and its data from the TV, from the app's settings.

### Changed
- Notifications now appear when you turn on the TV, not while you are watching.
- Small changes to the settings and the device panel.

## 1.1.1 - 2026-12-21

### Changed
- Shorter confirmation when installing an older Tailscale version.
- New screenshots.

## 1.1.0 - 2026-12-21

### New
- The app and its notifications are now also in Italian, Spanish, French, German, Portuguese, Dutch and Polish. They follow the TV's language, or the one you pick in the settings.

### Changed
- The main screen shows whether Tailscale is up to date, with a button to check again.
- Tidier settings and version list.

### Fixed
- On a busy TV, a good Tailscale update could be rolled back by mistake.
- Long panels now scroll.

## 1.0.1 - 2026-12-21

### New
- Mullvad exit nodes have their own filter, by location.
- Support for TVs without `/dev/net/tun`.

### Fixed
- Leaving the login of a second account no longer leaves the TV on an empty account.
- The app now says when the TV is waiting for approval in the tailnet.
- A Tailscale version that crashes right after starting is now rolled back.
- Clearer message when a download is interrupted.

## 1.0.0 - 2026-12-21

First stable release.

### Features
- Install, update and control Tailscale from the TV. Downloads are verified, and the previous version is restored if the new one does not start.
- Log in by scanning a QR code, and choose the TV's name in your tailnet.
- Several accounts on the same TV, with quick switching.
- Your devices at a glance: status, addresses, connection type, ping and QR code.
- Use another device as exit node.
- Go back to an older Tailscale version.
- TV notifications for new versions of Tailscale and of this app.
- Start Tailscale with the TV.

### Changed
- The app has a new ID. If you installed a version before 1.0.0, uninstall the old app: Tailscale and its accounts stay on the TV.

