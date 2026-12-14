# Setting up TeachLink

Everything below is free. Parts marked *optional* can be skipped and added later.

## 1. Phone app

1. Download `teachlink-apk` from the latest GitHub Actions run, unzip, and install **TeachLink.apk** (allow "install unknown apps" for your browser/files app).
   This standard edition has everything except "PC controls the phone". Google Play Protect blocks downloaded apps that can control the phone, so that part is only in **TeachLink Full**; see *1b* below.
2. Open TeachLink and allow notifications.
3. **PC control (for the Phone screen mode):** Screen tab → *Open Accessibility settings* → *Downloaded/Installed apps* → **TeachLink PC control** → On.
   Then switch **Allow PC control now** on in the Screen tab whenever you want the PC to control the phone.
4. **Apps the PC may control:** More tab → tick YouTube, Chrome, Classroom... With *Only in my allowed apps* on (default), the PC can only tap/type inside those apps.
5. *Optional:* Files tab → **All files access**, so the shared folder is a normal folder (`Internal storage/TeachLink`) you can see in any file manager.
6. *Optional:* if an app ignores typing from the PC, Screen tab → *Enable keyboard* → turn on **TeachLink PC typing**, then use *Switch keyboard* when needed.

## 1b. TeachLink Full (*optional*: PC mouse/keyboard controls the phone)

Play Protect's scam protection (Malaysia since April 2026) blocks internet-downloaded apps that use Accessibility.
Installing from a PC over USB ("adb") is allowed. It installs over the standard edition and keeps your settings.

1. Download `teachlink-full-apk` from the same GitHub Actions run, and Google's **SDK Platform-Tools for Windows** (a zip from developer.android.com; no install or admin needed). Unzip both, for example onto the USB stick.
2. Phone: Settings → About phone → Version → tap **Build number** 7 times (Developer options on). Then Settings → Additional settings → Developer options → turn on **USB debugging**.
   On Oppo/ColorOS also turn off **Disable permission monitoring** if the install fails.
3. Plug the phone into the PC and tap **Allow** on the "Allow USB debugging?" prompt.
4. In the platform-tools folder, click the address bar, type `cmd`, press Enter, then run:
   `adb install -r path\to\TeachLink-Full.apk`
   It says **Success** when done. You can turn USB debugging off again afterwards.
5. TeachLink → Screen → PC control → **Open Accessibility settings** → switch on *TeachLink PC control*.

## 2. USB stick

1. Format the USB as **NTFS** if you can (Windows: right-click the drive → Format → NTFS). It survives being pulled out much better than FAT32/exFAT.
2. Download **Firefox Portable** from portableapps.com and install it onto the USB. (Or **Firefox Developer Edition Portable**; see step 4.)
3. Download `TeachLinkUSB` from GitHub Actions and unzip it onto the USB so you have:
   ```
   USB:\
     FirefoxPortable\            (from portableapps.com)
     START_TEACHLINK.bat
     TeachLink\                  (launcher, start page, settings, add-on)
   ```
4. **The Firefox add-on** (needed for tab control, Follow me and the class camera). Normal Firefox only runs add-ons signed by Mozilla. Pick one:
   * **Easiest:** use *Firefox Developer Edition Portable* instead; it accepts the unsigned add-on and the launcher installs it automatically.
   * **Normal Firefox:** get free signing keys at <https://addons.mozilla.org/developers/addon/api/key/> and add them to this repo as GitHub secrets
     `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`. The next build puts a signed `teachlink-signed.xpi` in the USB kit.
5. Double-click **START_TEACHLINK.bat**. Firefox opens the start page, which finds the phone by itself.

## 3. Connecting in class (direct, no internet server)

1. On the phone: TeachLink → Connect → tick **Direct** → **Start session**.
2. Link the PC and phone, either way:
   * **Laptop with Wi-Fi:** turn on the phone's hotspot and join it from the laptop.
   * **Any PC:** plug the phone in by USB cable, then turn on **USB tethering** (Settings → Hotspot & tethering). Windows needs no driver install for this.
3. Run START_TEACHLINK. The page finds the phone; type the **PIN** shown on the phone (first time only if you choose *Always allow this PC*).
4. Tap **Allow** on the phone.

The PC uses the phone's mobile data for YouTube and websites while linked this way.

## 4. Internet mode (*optional*: phone and PC on different networks)

You need a free Cloudflare account (cloudflare.com, no card needed for the free plan).

1. **Workers subdomain:** Cloudflare dashboard → *Workers & Pages* → pick your free `something.workers.dev` subdomain.
2. **Deploy key:** My Profile → API Tokens → *Create Token* → template **Edit Cloudflare Workers** → create. Copy the token.
3. **Account ID:** Workers & Pages overview page, right side.
4. **TURN relay (optional, skip it if you like):** dashboard → *Realtime* → *TURN Server* → create a TURN key. Cloudflare asks for a payment method on file for this, even though the first 1,000 GB are free. Without TURN, when a network blocks the direct link, commands and files up to 25 MB still go through your free Worker; only screen mirroring needs the direct link.
5. In this GitHub repo → Settings → Secrets and variables → Actions:
   * Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (and, only if you made a TURN key, `TURN_KEY_ID`, `TURN_KEY_API_TOKEN`)
   * Variable: `TEACHLINK_CLOUD_URL` = `https://teachlink.<your-subdomain>.workers.dev`
6. Re-run the build (Actions → Build TeachLink → Run workflow). It deploys the server and bakes the address into the APK and USB kit.
   (Or type the address in the app: More → Internet server, and in `TeachLink\config.js` on the USB.)
7. In class: tick **Internet** before *Start session*; on the PC click **Connect over the internet** and type the PIN.

## 5. Google Drive sync (*optional*)

Android apps need a free "sign-in key" (OAuth client) from Google once:

1. <https://console.cloud.google.com> → create a project (e.g. "TeachLink").
2. *APIs & Services* → *Library* → enable **Google Drive API**.
3. *OAuth consent screen* → External → fill the app name and your email → add yourself under **Test users**.
4. *Credentials* → *Create credentials* → *OAuth client ID* → **Android**:
   * Package name: `app.teachlink`
   * SHA-1: `E3:32:1B:EE:C5:3F:ED:48:64:60:24:47:2D:F4:8E:40:30:A0:18:CD`
5. On the phone: Files tab → **Connect Google Drive**.

The phone folder and a **TeachLink** folder in your Drive then stay the same both ways. Word/Excel/PowerPoint files also get Google Docs/Sheets/Slides copies.

## 6. GeckoBrowser companion (*optional*)

1. In GeckoBrowser: Add-ons → Userscripts → install from URL:
   `https://raw.githubusercontent.com/sivaramanrajamanickam/mirror_android_windows/main/geckobrowser/teachlink.user.js`
   (or add the entry in `geckobrowser/market-entry.json` to your add-on market).
2. TeachLink → More → GeckoBrowser bridge → **Copy** the key. In GeckoBrowser: Menu → Scripts → *🔑 TeachLink key* → paste.
3. Use Menu → Scripts → *📺 Show on PC*, *👣 Follow me*, *🎥 Class camera*.

**Copying bookmarks, history and passwords to the PC's Firefox:** in GeckoBrowser export them (Menu → Import/export → Bookmarks HTML;
Passwords → Export passwords (CSV)), then share the file to **Show on PC**. Bookmarks and history are added automatically; for passwords
Firefox shows you its own *Import from a File* step (Firefox doesn't let add-ons save passwords). The temporary file is wiped when Firefox closes.
