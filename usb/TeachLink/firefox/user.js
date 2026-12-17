// TeachLink Firefox settings, written into the USB profile at every start.
// Nothing here changes the PC; it only affects this portable Firefox.

// Start clean: open the TeachLink start page, don't restore old tabs after a crash.
user_pref("browser.startup.page", 0);
user_pref("browser.sessionstore.resume_from_crash", false);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.aboutwelcome.enabled", false);
user_pref("browser.tabs.warnOnClose", false);
user_pref("trailhead.firstrun.didSeeAboutWelcome", true);

// Gentle on the USB stick: fewer writes, so less to lose if it's pulled out, and faster.
user_pref("browser.cache.disk.enable", false);
user_pref("browser.cache.memory.enable", true);
user_pref("browser.sessionstore.interval", 60000);

// Keep logins, history and cookies in this USB profile (as you asked).
user_pref("signon.rememberSignons", true);
user_pref("places.history.enabled", true);

// Downloads (files from the phone, class camera) go to the USB: TeachLink\Downloads.
user_pref("browser.download.folderList", 2);
user_pref("browser.download.useDownloadDir", true);
user_pref("browser.download.always_ask_before_handling_new_types", false);
user_pref("browser.download.manager.addToRecentDocs", false);
user_pref("browser.download.alwaysOpenPanel", false);   // files synced from the phone arrive quietly

// Classroom video: let YouTube and phone sound start without an extra click.
user_pref("media.autoplay.default", 0);
user_pref("media.autoplay.blocking_policy", 0);

// Lets the start page find the phone on the hotspot / USB tethering network.
user_pref("media.peerconnection.ice.obfuscate_host_addresses", false);

// The TeachLink add-on is placed in this profile by the launcher: enable it without a prompt.
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
// Only Firefox Developer Edition honours this; normal Firefox needs the signed add-on.
user_pref("xpinstall.signatures.required", false);

// No telemetry from the school PC.
user_pref("datareporting.healthreport.uploadEnabled", false);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("toolkit.telemetry.enabled", false);
user_pref("app.shield.optoutstudies.enabled", false);
