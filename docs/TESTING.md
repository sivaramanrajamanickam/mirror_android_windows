# Testing checklist

Automated (GitHub Actions): Kotlin unit tests (coordinate mapping, text editing, YouTube links), worker tests, JavaScript syntax checks.
The PC page was also checked in a browser against a simulated phone. Everything below needs your phone and a real PC.

## Phone (Oppo A71k, Android 13)
- [ ] App opens; Start session shows PIN, QR and address
- [ ] Hotspot on: address appears (tap Refresh addresses if not)
- [ ] USB tethering on: address appears
- [ ] Notification shows while a session runs; "End session" stops it

## Direct mode
- [ ] Laptop on phone hotspot: START_TEACHLINK finds the phone by itself
- [ ] Classroom PC via USB cable + tethering: found by itself
- [ ] PIN → phone asks Allow → connected; "Always allow" skips the PIN next time
- [ ] Share a YouTube link from the YouTube app → plays big on the PC; play/pause/±10s/volume from Remote tab
- [ ] Share a PDF → shows on PC; next/prev page from the phone
- [ ] Share photos → next/prev; share an MP4 → plays
- [ ] Word file: opens in PC's Word (if installed) / Google Docs (if not, needs Drive)
- [ ] Laser touchpad moves the red dot; "Hide the PC screen" blanks it
- [ ] Folder: PC lists, downloads, deletes; drag a file onto the page → appears on the phone

## Phone screen + control
- [ ] Start sharing → Android permission dialog → phone screen on PC
- [ ] Rotate the phone: picture follows, clicks still land correctly
- [ ] Click = tap, drag = swipe, wheel = scroll, right-click = back
- [ ] Type in YouTube search from the PC keyboard; Backspace and Enter work
- [ ] App not on the allowed list → PC shows "isn't on your list"
- [ ] "Allow PC control" off → PC input ignored
- [ ] Apps button opens YouTube on the phone
- [ ] Phone sound plays on PC (videos), microphone toggle works

## Firefox add-on
- [ ] Phone "Show on PC" opens a real tab; scroll/zoom/back/next tab work on it
- [ ] Type on the PC from the Remote tab into a Google search box
- [ ] Class camera: Record video → REC badge blinks on every tab; files appear in TeachLink\Downloads\TeachLink\Recordings
- [ ] Timed photos every 15 s; list and delete from the phone

## USB safety
- [ ] Pull the USB out while Firefox is open, reinsert, START_TEACHLINK: start page shows "checked your profile"; logins still there
- [ ] Deep Freeze PC: restart, run again: profile still on USB, nothing left on the PC

## Internet mode
- [ ] Phone on mobile data, PC on school Wi-Fi: Connect over the internet → PIN → works
- [ ] Turn phone data off and on: reconnects

## GeckoBrowser
- [ ] Key pasted; Show on PC opens the page; YouTube continues at the same time
- [ ] Follow me: scrolling and typing repeat on the PC; password boxes are not copied
