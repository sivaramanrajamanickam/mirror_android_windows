# TeachLink

Teach from your Android phone on any classroom Windows PC, using **Firefox Portable on a USB stick**.
Nothing is installed on the PC and no administrator rights are needed.

| Part | Folder | What it does |
|---|---|---|
| Android app | `app/` | Pairing, phone web server, command remote, screen sharing, PC control (Accessibility), shared folder, Google Drive sync |
| PC page | `web/` | Opens in Firefox on the PC: YouTube player, file/PDF viewer, phone screen with mouse & keyboard control, drawing, laser, presentation mode |
| Firefox add-on | `teachlink-gemini-addons/` | Lets the phone control other tabs (open, scroll, type, zoom, next slide), Follow me, browser-data import, **class camera** with REC badge |
| USB kit | `usb/` | `START_TEACHLINK.bat` + launcher with crash-safe profile backup, Firefox settings, Office detection, start page that finds the phone |
| Internet server | `worker/` | Free Cloudflare Worker for when phone and PC are on different networks (setup messages; also relays commands and small files when a network blocks the direct link; video goes peer-to-peer or via optional Cloudflare TURN) |
| GeckoBrowser | `geckobrowser/` | Userscript: Show on PC, Follow me, class camera from your own browser |

## Two ways to work

* **Command mode (main):** the phone says *what* to do ("play this YouTube video", "show this PDF", "scroll", "next slide"), and the PC does it itself at full quality.
* **Phone screen (backup):** for phone-only apps, the PC shows the phone screen live and its mouse/keyboard control the phone.

Both work **directly** (laptop on the phone's hotspot, or phone plugged in by USB with *USB tethering* on; no internet needed) or **over the internet** (free Cloudflare).

## Get it

GitHub Actions builds everything on every push (Actions tab → latest run → Artifacts):

* `teachlink-apk`: install on the phone.
* `TeachLinkUSB`: unzip onto the USB stick, next to Firefox Portable.
* `geckobrowser-userscript`: the GeckoBrowser companion.

Step-by-step setup: **[docs/SETUP.md](docs/SETUP.md)**. Also: [testing](docs/TESTING.md), [security & privacy](docs/SECURITY.md),
[troubleshooting](docs/TROUBLESHOOTING.md), [costs](docs/COSTS.md), [USB kit](docs/USB_KIT.md).
