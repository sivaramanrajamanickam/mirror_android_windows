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
