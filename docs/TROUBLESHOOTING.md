# Troubleshooting

| Problem | Fix |
|---|---|
| Start page can't find the phone | Is *Start session* on? Is the PC really on the phone's hotspot / USB tethering? Type the address shown in the app under *Phone not found?*. |
| USB tethering missing | Some phones show it only while the cable is plugged in and the PC side is on. Try another cable (some are charge-only). |
| "Wrong or expired PIN" | PINs last 30 minutes; tap the refresh icon on the phone for a new one. |
| PC clicks do nothing | Screen tab: Accessibility service on? *Allow PC control* on? Is the app on your allowed list? |
| Typing doesn't arrive | Tap the text box on the phone first; or switch to *TeachLink PC typing* keyboard. Some apps (banking, password boxes) refuse remote typing on purpose. |
| Phone screen is black | That app protects its screen (Android rule), e.g. banking or Netflix. |
| No phone sound on PC | Some apps block internal sound capture. Turn on *Phone sound* before starting to share. Click the PC page once if Firefox blocks autoplay. |
| YouTube says "video unavailable" | The owner blocks embedding; TeachLink then opens it on youtube.com in a tab. |
| Tab control / camera "needs the add-on" | Install the add-on: use Firefox Developer Edition Portable, or add the AMO signing keys (SETUP §2.4). |
| Camera blocked | Click the camera icon in Firefox's address bar → Allow, tick Remember. |
| Office file doesn't open in Word | The launcher looks for Word/Excel/PowerPoint each start; if this PC has none, the Google version is used (needs Drive connected). |
| Launcher blocked ("scripts disabled") | START_TEACHLINK falls back to starting Firefox directly (without the crash-safe backup that time). |
| Internet mode "Server not reachable" | Check More → Internet server address, and that the GitHub *worker* job deployed. |
| Drive sync "Sign in again" | Files tab → Sign in to Google again. If sign-in fails at once, check the Android OAuth client (SETUP §5). |
