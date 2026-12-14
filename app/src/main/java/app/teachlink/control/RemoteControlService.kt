package app.teachlink.control

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.KeyEvent
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.EditorInfo
import app.teachlink.data.Prefs
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * Carries out taps, swipes, typing and navigation sent by an approved PC.
 *
 * You switch it on yourself in Settings > Accessibility. Even then it does nothing unless
 * "PC control" is on in TeachLink, and (by default) only while one of your allowed apps is in front.
 * It never reads text out of the phone or sends it anywhere.
 */
class RemoteControlService : AccessibilityService() {

    private var foregroundPkg: String? = null
    private val homePkg by lazy {
        packageManager.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY)
            ?.activityInfo?.packageName
    }

    override fun onServiceConnected() {
        instance = this
        _running.value = true
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        _running.value = false
        super.onDestroy()
    }

    override fun onUnbind(intent: Intent?): Boolean {
        if (instance === this) instance = null
        _running.value = false
        return super.onUnbind(intent)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            val p = event.packageName?.toString() ?: return
            // Keyboards and system overlays pop up over apps; they don't change the app in front.
            if (p != "com.android.systemui" && !p.contains("inputmethod") && !p.contains("keyboard")) {
                foregroundPkg = p
                _currentApp.value = p
            }
        }
    }

    override fun onInterrupt() {}

    // ---------------------------------------------------------------- permission gate

    /** Returns null when allowed, or a human-readable reason why not. */
    fun checkAllowed(): String? {
        if (!Prefs.controlEnabled.value) return "PC control is switched off on the phone"
        val pkg = rootInActiveWindow?.packageName?.toString() ?: foregroundPkg
        if (pkg == packageName) return "TeachLink's own settings can't be changed from the PC"
        if (!Prefs.onlyAllowedApps.value) return null
        if (pkg == null || pkg == homePkg || pkg == "com.android.systemui") return null
        if (pkg in Prefs.allowedApps.value) return null
        val label = runCatching { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)) }.getOrNull() ?: pkg
        return "\"$label\" isn't on your list of apps the PC may control"
    }

    // ---------------------------------------------------------------- screen

    fun screenSize(): Pair<Int, Int> {
        val wm = getSystemService(WindowManager::class.java)
        return if (Build.VERSION.SDK_INT >= 30) {
            val b = wm.currentWindowMetrics.bounds
            b.width() to b.height()
        } else {
            val m = DisplayMetrics()
            @Suppress("DEPRECATION") wm.defaultDisplay.getRealMetrics(m)
            m.widthPixels to m.heightPixels
        }
    }

    // ---------------------------------------------------------------- gestures

    fun tap(nx: Double, ny: Double, holdMs: Long = 40): Boolean {
        val (w, h) = screenSize()
        val (x, y) = InputMapper.toScreen(nx, ny, w, h)
        val p = Path().apply { moveTo(x, y) }
        return dispatch(GestureDescription.StrokeDescription(p, 0, holdMs))
    }

    fun doubleTap(nx: Double, ny: Double): Boolean {
        val (w, h) = screenSize()
        val (x, y) = InputMapper.toScreen(nx, ny, w, h)
        val g = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(Path().apply { moveTo(x, y) }, 0, 40))
            .addStroke(GestureDescription.StrokeDescription(Path().apply { moveTo(x, y) }, 120, 40))
            .build()
        return dispatchGesture(g, null, null)
    }

    fun longPress(nx: Double, ny: Double) = tap(nx, ny, 700)

    /** A drag/swipe along points (fractions) taking [durationMs]. Used for drags, swipes and scrolling. */
    fun swipe(points: List<Pair<Double, Double>>, durationMs: Long): Boolean {
        if (points.isEmpty()) return false
        if (points.size == 1) return tap(points[0].first, points[0].second)
        val (w, h) = screenSize()
        val path = Path()
        points.forEachIndexed { i, (nx, ny) ->
            val (x, y) = InputMapper.toScreen(nx, ny, w, h)
            if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        return dispatch(GestureDescription.StrokeDescription(path, 0, durationMs.coerceIn(30, 10_000)))
    }

    fun wheel(nx: Double, ny: Double, dy: Double): Boolean {
        val (w, h) = screenSize()
        val (x, y) = InputMapper.toScreen(nx, ny, w, h)
        val (ex, ey) = InputMapper.wheelSwipe(x, y, dy, h)
        val p = Path().apply { moveTo(x, y); lineTo(ex, ey) }
        return dispatch(GestureDescription.StrokeDescription(p, 0, 180))
    }

    private fun dispatch(s: GestureDescription.StrokeDescription): Boolean =
        dispatchGesture(GestureDescription.Builder().addStroke(s).build(), null, null)

    fun global(action: String): Boolean = when (action) {
        "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
        "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
        "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
        "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
        "quick" -> performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
        "lock" -> performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
        "screenshot" -> performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT)
        else -> false
    }

    // ---------------------------------------------------------------- typing

    /**
     * Types text into the field that has focus. Tries, in order:
     *  1. Android 13+ accessibility input connection (works like a real keyboard, most apps),
     *  2. setting the field's text through accessibility (works in plain text fields),
     *  3. the TeachLink keyboard, if you picked it as your keyboard.
     * Returns how it was typed, or null when nothing could accept the text.
     */
    fun typeText(text: String): String? {
        if (Build.VERSION.SDK_INT >= 33) {
            val ic = inputMethod?.currentInputConnection
            if (ic != null && inputMethod?.currentInputStarted == true) {
                ic.commitText(text, 1, null)
                return "keyboard"
            }
        }
        val node = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (node != null && node.isEditable && !node.isPassword) {
            val cur = if (Build.VERSION.SDK_INT >= 26 && node.isShowingHintText) "" else node.text?.toString().orEmpty()
            val e = InputMapper.insert(cur, node.textSelectionStart, node.textSelectionEnd, text)
            if (setNodeText(node, e)) return "field"
        }
        TeachKeyboard.instance?.let { if (it.commit(text)) return "teachlink-keyboard" }
        return null
    }

    /** Special keys: Backspace, Enter, Tab, Delete, arrows, Home/End, Escape. */
    fun key(name: String, ctrl: Boolean = false, shift: Boolean = false): Boolean {
        val code = when (name) {
            "Backspace" -> KeyEvent.KEYCODE_DEL
            "Delete" -> KeyEvent.KEYCODE_FORWARD_DEL
            "Enter" -> KeyEvent.KEYCODE_ENTER
            "Tab" -> KeyEvent.KEYCODE_TAB
            "Escape" -> KeyEvent.KEYCODE_ESCAPE
            "ArrowLeft" -> KeyEvent.KEYCODE_DPAD_LEFT
            "ArrowRight" -> KeyEvent.KEYCODE_DPAD_RIGHT
            "ArrowUp" -> KeyEvent.KEYCODE_DPAD_UP
            "ArrowDown" -> KeyEvent.KEYCODE_DPAD_DOWN
            "Home" -> KeyEvent.KEYCODE_MOVE_HOME
            "End" -> KeyEvent.KEYCODE_MOVE_END
            "a", "A" -> KeyEvent.KEYCODE_A
            "c", "C" -> KeyEvent.KEYCODE_C
            "v", "V" -> KeyEvent.KEYCODE_V
            "x", "X" -> KeyEvent.KEYCODE_X
            "z", "Z" -> KeyEvent.KEYCODE_Z
            else -> return false
        }
        var meta = 0
        if (ctrl) meta = meta or KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        if (shift) meta = meta or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON

        if (Build.VERSION.SDK_INT >= 33) {
            val ic = inputMethod?.currentInputConnection
            if (ic != null && inputMethod?.currentInputStarted == true) {
                if (code == KeyEvent.KEYCODE_ENTER && !ctrl && !shift) {
                    val action = (inputMethod?.currentInputEditorInfo?.imeOptions ?: 0) and EditorInfo.IME_MASK_ACTION
                    if (action != EditorInfo.IME_ACTION_NONE && action != EditorInfo.IME_ACTION_UNSPECIFIED) {
                        ic.performEditorAction(action); return true
                    }
                }
                val t = SystemClock.uptimeMillis()
                ic.sendKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0, meta))
                ic.sendKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0, meta))
                return true
            }
        }
        TeachKeyboard.instance?.let { if (it.key(code, meta)) return true }

        // Accessibility-only fallbacks for the most common keys.
        val node = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        if (!node.isEditable || node.isPassword) return false
        return when (code) {
            KeyEvent.KEYCODE_DEL -> {
                val cur = if (Build.VERSION.SDK_INT >= 26 && node.isShowingHintText) "" else node.text?.toString().orEmpty()
                setNodeText(node, InputMapper.backspace(cur, node.textSelectionStart, node.textSelectionEnd))
            }
            KeyEvent.KEYCODE_ENTER -> if (Build.VERSION.SDK_INT >= 30)
                node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) else false
            KeyEvent.KEYCODE_V -> if (ctrl) node.performAction(AccessibilityNodeInfo.ACTION_PASTE) else false
            KeyEvent.KEYCODE_C -> if (ctrl) node.performAction(AccessibilityNodeInfo.ACTION_COPY) else false
            KeyEvent.KEYCODE_X -> if (ctrl) node.performAction(AccessibilityNodeInfo.ACTION_CUT) else false
            else -> false
        }
    }

    private fun setNodeText(node: AccessibilityNodeInfo, e: InputMapper.Edit): Boolean {
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, e.text)
        }
        if (!node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return false
        val sel = Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, e.cursor)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, e.cursor)
        }
        node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, sel)
        return true
    }

    // ---------------------------------------------------------------- apps

    /** Opens an app. Allowed apps only; an accessibility service may start activities from the background. */
    fun launch(pkg: String): String? {
        if (!Prefs.controlEnabled.value) return "PC control is switched off on the phone"
        if (pkg !in Prefs.allowedApps.value) return "That app isn't on your allowed list"
        val i = packageManager.getLaunchIntentForPackage(pkg) ?: return "App not installed"
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
        return runCatching { startActivity(i); null }.getOrElse { "Android blocked opening the app: ${it.message}" }
    }

    companion object {
        @Volatile var instance: RemoteControlService? = null
            private set
        private val _running = MutableStateFlow(false)
        /** True while you have the service switched on in Accessibility settings. */
        val running: StateFlow<Boolean> = _running
        private val _currentApp = MutableStateFlow<String?>(null)
        val currentApp: StateFlow<String?> = _currentApp
    }
}
