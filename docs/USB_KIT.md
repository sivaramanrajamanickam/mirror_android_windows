TEACHLINK USB KIT
=================

1. Install from portableapps.com onto this USB, next to START_TEACHLINK.bat:
   - "Firefox Portable ESR" for Windows 10 and 11 (folder FirefoxPortableESR), and
   - "Firefox Portable Legacy" for Windows 7 and 8 (folder FirefoxPortableLegacy115), only if you meet old PCs.
   Each one contains both 32-bit and 64-bit Firefox and picks the right one. The launcher picks the
   right Firefox for the PC's Windows. Each keeps its own profile (logins/history) on the USB.
   Both ESR builds run the TeachLink add-on without Mozilla signing; normal Firefox Portable needs a signed add-on.
2. Double-click START_TEACHLINK.bat.
3. On the phone: TeachLink > Connect > Start session. Link the PC with the phone's hotspot,
   or plug the phone in by USB and turn on USB tethering.

WHAT THE LAUNCHER DOES
- Installs nothing, changes nothing on the PC, needs no administrator rights.
- Keeps your Firefox profile (logins, history, bookmarks) on this USB.
- If the USB was pulled out while Firefox was open, the next start checks the profile and
  restores any damaged file from the last good backup (TeachLink\state\backup).
- Saves files from the phone and class-camera recordings in TeachLink\Downloads.
- Checks (read-only) whether the PC has Microsoft Office, to open Office files there.

TIPS
- Format the USB as NTFS: it survives sudden removal far better than FAT32/exFAT.
- Close Firefox before removing the USB when you can.
- Internet mode: put your worker address in TeachLink\config.js.
- Class-camera files: TeachLink\Downloads\TeachLink\Recordings. Delete them any time
  (from the phone, from the camera page, or in File Explorer).

## Class lock (other browsers)

While TeachLink's Firefox is open, the launcher closes any other web browser (Chrome, Edge, Brave, Opera, another Firefox, and so on) that is opened on the PC, within about 2 seconds. It starts **on** every time you run `START_TEACHLINK.bat`, and Private Browsing is turned off in TeachLink's Firefox. You can switch it off from the phone (Remote → Classroom → "Class lock: close other browsers"). "Class lock: only tabs I open" additionally closes new tabs that you didn't open from the phone.

Limits: it works for the Windows account you are signed in with and needs no admin rights, so a student who opens Task Manager and ends the TeachLink PowerShell window can stop it. It doesn't block non-browser programs. If the PC blocks PowerShell, the lock is not available (the phone tells you).

## Removing the USB safely

When you close TeachLink's Firefox, TeachLink saves a backup of your Firefox data (a few seconds), then asks **"Eject the USB now?"**. Click **Yes** and wait for "safe to remove".

If Windows says the USB is still in use, or something hangs, double-click **EJECT_TEACHLINK.bat** on the USB. It closes TeachLink's Firefox normally (it only force-stops it after 20 seconds), waits for the backup to finish, then ejects. A File Explorer window showing the USB also keeps it "in use": close it first.

If you ever pull the USB out too early, TeachLink checks Firefox's data next time and restores the last good backup by itself.

## Files from the phone

With the TeachLink add-on, every file in the phone's TeachLink folder (the one synced with Google Drive) is copied to the USB by itself, into **Downloads/TeachLink/Shared**. New Drive files arrive within about a minute while TeachLink is connected.

When you tap **Show on PC** for a file, it opens in its **own new tab**. If the USB already has it, it opens straight from there (nothing is sent again); if not, it is copied to the USB first and then opened. Pictures, PDFs, videos, text and CSV open in TeachLink's file tab, which the phone's Scroll and zoom buttons control (up, down, left, right, page, zoom, next/previous page). Word, Excel and PowerPoint open as their Google Docs, Sheets or Slides version in a new tab (or in the PC's Office, if you chose that on the phone).

## Add-on (testing stage)

The USB kit currently uses the **unsigned** add-on (`teachlink.xpi`). The USB's Firefox is set to allow it. To go back to Mozilla-signed builds, set the repository variable `SIGN_XPI` to `true`.
