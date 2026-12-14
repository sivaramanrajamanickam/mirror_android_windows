# Security and privacy

* **Approval:** a PC needs the phone's current PIN (valid 30 minutes; changes after 5 wrong tries) **and** your tap on *Allow*.
  "Always allow" remembers only that USB stick's random id; remove it any time (More → Trusted PCs).
* **Control is opt-in three times:** the Accessibility service (you enable it in Android settings), the *Allow PC control* switch,
  and the allowed-apps list. The notification shows *PC control ON* with a one-tap *Control off*. TeachLink's own screens can never be controlled from the PC.
* **Screen sharing** always goes through Android's own permission dialog, with a notification and a stop button while active.
  Protected content (banking apps, passwords, DRM video) stays black, as Android decides.
* **Encryption:** WebRTC encrypts all video, sound, commands and files (DTLS-SRTP). Internet mode uses HTTPS/WSS.
  In direct mode the page and setup messages travel over the phone's own hotspot/USB link only.
* **Internet server** stores only: your phone's random room id, a hash of its secret, the current PIN. It never sees video or files.
  TURN credentials are short-lived and created per session; the keys live only in GitHub/Cloudflare secrets, never in source code.
* **Typing:** TeachLink never reads text from the phone or the PC. GeckoBrowser Follow me never copies password or card-number fields.
* **Passwords import:** goes only to Firefox's own import screen; the temporary file is deleted when Firefox closes, and is never put
  in the shared (Drive-synced) folder.
* **Class camera:** only starts when you press record; a blinking REC badge shows on every Firefox tab while it's on; files stay on your USB.
  Check your school's rules on recording students.
* **Local bridge** (for GeckoBrowser) answers only apps on the same phone (127.0.0.1) that know the key; make a new key in More any time.
* **PC:** nothing is installed; the launcher only reads the registry (to see if Office exists) and writes inside the USB folder.
