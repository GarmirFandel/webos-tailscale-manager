# Tailscale Manager for WebOS

An app for **rooted** LG webOS TVs to install and control
[Tailscale](https://tailscale.com) from the couch.

![Tailscale Manager: connection, this TV's addresses and the devices in the tailnet](screenshots/main.png)

## Features

- 📺 **All on TV:** install and control Tailscale from the couch, no terminal needed.
- 📱 **QR code login:** scan it with your phone to add the TV to your tailnet.
- 👥 **Multiple accounts:** manage all your accounts and switch between them as you wish.
- 🔄 **Easy updates:** update Tailscale with one button.
- 🔔 **TV notifications:** know when a new version of Tailscale is out.
- 🛡️ **Known vulnerabilities:** see which Tailscale versions have security issues.
- ⏪ **Version rollback:** go back to an older Tailscale version if necessary.
- 🗑️ **Clean uninstall:** remove Tailscale, its accounts and its data from the TV with one button.
- 🌍 **Exit nodes:** route the TV's internet traffic through another device.
- 🖥️ **Your devices at a glance:** see Tailnet's connected devices and their addresses.

> Unofficial project, not affiliated with or endorsed by Tailscale Inc. or LG.
> Tailscale is a registered trademark of Tailscale Inc.

## Requirements

- Rooted LG TV with [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel)
- WebOS 5 or later (see [Tested TVs](#tested-tvs))
> Currently webOS 3.x and 4.x are not supported, but don't give up yet, you can use the
> [install script](https://github.com/GarmirFandel/webos-tailscale) through SSH.

## Limitations

- A TV without `/dev/net/tun` runs Tailscale in userspace networking mode. It means that the
  TV joins the tailnet and can be reached, but its own installed apps do not
  reach other devices, and an exit node does not carry its traffic.
- MagicDNS is not supported yet. Working on it.
- The TV can use an exit node, but cannot be one for your other devices.
- An exit node carries only the TV's IPv4 traffic, not IPv6.
- With Tailscale's Mullvad add-on, its exit nodes are listed under their own
  "Mullvad" filter, by location.

## How to install

1. In Homebrew Channel open **Settings → Add repository** and enter
   `https://raw.githubusercontent.com/GarmirFandel/webos-tailscale-manager/hbchannel-repo/apps.json`.

   **Otherwise**

   From a PC connect to the TV via SSH and run the following command:

   ```sh
   luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"org.webosbrew.hbchannel","params":{"launchMode":"addRepository","url":"https://raw.githubusercontent.com/GarmirFandel/webos-tailscale-manager/hbchannel-repo/apps.json"}}'
   ```
   On the TV will appear the dialog box with the link already filled in.
   This avoids having to type the repository link with the onscreen keyboard.

2. Go back to the list of apps, **Tailscale Manager** should appear. Open it and press install.
3. The app asks Homebrew Channel for root access by itself (again after each
   update of the app). If that fails, choose **Grant root access**.
4. Open Tailscale Manager, choose **Install Tailscale**, and follow the steps to login into your Tailscale account and add the TV to your Tailnet.

> If you want to install the app manually, on the [releases page](https://github.com/GarmirFandel/webos-tailscale-manager/releases)
find the latest release and download and install the `.ipk` file.

## How to uninstall

To remove everything from the TV, follow this order:

1. In Tailscale Manager open **Settings → Uninstall Tailscale**. It logs out
   every account and deletes Tailscale with its data. Keep the TV connected to
   the internet, so that it can log out.
2. Uninstall **Tailscale Manager** from Homebrew Channel or from the TV's list of apps.

If you uninstall only the app, Tailscale keeps running until the TV restarts.
After that it no longer starts, but its files stay on the TV: to remove them,
install the app again and follow the steps above.

> The TV may stay in the list of the [Tailscale admin console](https://login.tailscale.com/admin/machines): you can remove it there.

## Security and privacy

- **Your password never reaches the TV.** You log in on your phone or computer,
  on Tailscale's own website: the app only shows the QR code.
- **What stays on the TV:** the keys that identify this TV in your tailnet, one
  set for each account. They give no access to your Google, Microsoft or other
  login account.
- **Where they are:** Tailscale keeps them in `/var/lib/tailscale`. Only root can
  read them, but they are not encrypted.
- **No data goes to the author.** The app contacts only Tailscale, GitHub and the
  Homebrew Channel repository, for updates and security news. Tailscale itself
  follows its own [privacy policy](https://tailscale.com/privacy-policy).

A rooted TV is less protected than a normal one: **any app installed on it can get
root access through Homebrew Channel**, and with it these keys. So:

- install only apps you trust;
- change the default root password (`alpine`), or use SSH keys only;
- limit what the TV can reach with Tailscale's
  [access controls](https://tailscale.com/kb/1018/acls);
- if the TV is sold, lost or you suspect something, remove it in the
  [admin console](https://login.tailscale.com/admin/machines): its keys stop
  working at once.

## Tested TVs

| TV | Model | webOS | Tested by |
|---|---|---|---|
| LG C1 | OLED55C15LA | webOS 6 (6.5.3) | Author |
| LG UP77 | 50UP77006LB | webOS 6 (6.5.3) | Author |
| LG B5 | OLED48B56LA | webOS 25 (10.3.1) | User report |
| LG LB65 (2026, Full HD) | 43LB6500PSB | webOS 26 (11.2.0) | User report |

Does it work on yours? Open an
[issue](https://github.com/GarmirFandel/webos-tailscale-manager/issues) with
the model and the webOS version, and it will be added here.

## Screenshots

| | |
|---|---|
| ![Login with a QR code](screenshots/login.png) Login with a QR code | ![Device details](screenshots/peer.png) Device details, exit node, ping |
| ![Ping test](screenshots/ping-test.png) Ping test, with chart and statistics | ![Tailscale version](screenshots/versions.png) Choosing a Tailscale version, with known vulnerabilities |
| ![Accounts](screenshots/accounts.png) Accounts | ![Settings](screenshots/settings.png) Settings |

## Languages

English, Italian, Spanish, French, German, Portuguese, Dutch and Polish.
The app follows the TV's menu language, you can change it in the settings.

## How it works

- `app/`: web UI (HTML/CSS/JS), navigable with the remote's arrow keys; texts in
  `app/js/lang/`, one file per language, keyed by the English text
- `service/`: Node.js Luna service `com.github.garmirfandel.tailscale.service`. It
  talks to `tailscaled` through its LocalAPI (unix socket
  `/var/run/tailscale/tailscaled.sock`). Homebrew Channel's `elevate-service`
  runs it as root, which is needed to change settings and to install
  Tailscale. Reading works without root.

Tailscale is installed in `/media/developer/bin`, and `tailscaled` starts at
boot from `/var/lib/webosbrew/init.d/tailscaled`: the same layout as the
older [install script](https://github.com/GarmirFandel/webos-tailscale), so
an existing installation is picked up as is. The boot script ships with the
app (`service/tailscaled-boot.sh`) and `init.d/tailscaled` is a symlink to
it; a plain script left there by the install script is kept and used as is. Installs and updates use the
official static builds from the stable track of `pkgs.tailscale.com`. Each
download is checked against its published SHA-256, the new binaries must run
before they replace the old ones, and if the new daemon does not start the
previous version is restored.

The service also links `/var/lib/webosbrew/init.d/tailscale-manager` to
`service/update-check.sh`, a small boot script that asks the service every
hour to check for updates. The
service contacts `pkgs.tailscale.com` at most once a day and notifies each
new version once, with a button that opens the app. Notifications wait for
the next time the TV is turned on (boot, or back from standby), so they do not
interrupt what you are watching; after three days they show anyway. It also checks this
app's Homebrew Channel repository and notifies a new Tailscale Manager once,
with a button that opens Homebrew Channel. Turn both off in the app's
settings ("Update notifications"). "Start with the TV" in the settings
adds or removes the `init.d/tailscaled` link (for a plain script from the
install script, it switches its executable bit, since Homebrew Channel runs
only executable scripts); the choice survives app updates. After the app is
uninstalled the loop stops and both links point nowhere, so Homebrew Channel
skips them: the Tailscale binaries stay, but no longer start with the TV
(run the install script again to bring that back). To remove Tailscale too, use
"Uninstall Tailscale" in the settings before uninstalling the app: it logs out
every account and deletes the binaries, `/var/lib/tailscale` and the boot link. To show the notification now
(for testing), run this on the TV:

```sh
luna-send -n 1 luna://com.github.garmirfandel.tailscale.service/backgroundCheck '{"test":true}'
```

(`'{"test":"app"}'` shows the one for Tailscale Manager, `'{"test":"security"}'`
the one for a vulnerable version.)

Known vulnerabilities come from Tailscale's [security
bulletins](https://tailscale.com/security-bulletins) feed, read at most twice a
day: a version is marked when a bulletin was fixed in a later one. Bulletins
that name no client version, or are about software that does not run on a TV
(Kubernetes operator, macOS, Windows...), are left out. For the installed
version the app also uses the "urgent security update" flag that Tailscale's
servers send. If the feed cannot be read, nothing is marked. A mark does not
mean that the TV is exposed: many bulletins are about features it may not use,
such as Tailscale SSH.

Subnet routes and Tailscale DNS are deliberately left out: webOS keeps
`/etc` read-only, so Tailscale cannot set the TV's DNS, and accepting a
subnet route that covers the TV's own home network cuts the TV off from it
until a reboot (the route cannot be removed without policy routing).

Exit nodes work even though the TV kernel (4.4) lacks policy routing:
`tailscaled` binds its own sockets to the physical interface. LAN access
is always kept on while an exit node is in use, so the TV stays reachable
from your home network. On webOS only IPv4 traffic goes through the exit node:
if your home network has IPv6, that traffic keeps using your own connection.

While an exit node is in use, the same boot script looks every 30 seconds
whether it is still online and answering. After a minute or two offline the TV shows a message
with a button that opens the app and turns the exit node off, or turns it off by
itself if you chose so in the settings. To see the message now:

```sh
luna-send -n 1 luna://com.github.garmirfandel.tailscale.service/exitNodeOffline '{"test":true}'
```

## Development

```sh
npm install                              # webOS CLI (ares-package)
npm run icons                            # regenerate app icons
npm run package                          # build dist/*.ipk
TV_HOST=root@<tv-ip> npm run deploy      # build, install over SSH, elevate
```

`deploy` needs passwordless SSH (key) access to the TV as root.

To release: set the same version in `app/appinfo.json`, `service/package.json`
and `package.json`, write its notes and date in `service/CHANGELOG.md`, commit,
then push a tag `v<version>`. The Release workflow builds the IPK, publishes the
GitHub release with those notes, and updates the Homebrew Channel
index on the `hbchannel-repo` branch (`tools/gen-repo.js`).

To work on the layout in a desktop browser, serve the `app/` folder (for example
`python -m http.server` inside `app/`). Without the webOS bridge, `js/mock.js`
provides fake data (add `?mock=missing` to the URL to simulate a TV without
Tailscale, `?mock=noroot` for a service without root access, `?mock=warn`
for warnings on the TV's card, `?mock=vuln` for a vulnerable version, `?mock=uptodate`, `?mock=offline`, `?mock=appupdate` for a newer app, or `?mock=news` for the message after an update).

To test the rollback of a failed Tailscale update on the TV, create
`/var/lib/tailscale-manager/simulate-start-failure` before starting an install
or update: the new `tailscaled` is replaced by a program that exits at once,
so the start fails and the previous version is restored.

The service runs on the TV's Node.js (v8.12 on webOS 6), so keep
`service/` free of newer syntax and APIs.

## License

MIT, see [LICENSE](LICENSE). The bundled QR code generator
(`app/js/vendor/qrcode.js`) is by Kazuhiko Arase, also under the MIT license.
