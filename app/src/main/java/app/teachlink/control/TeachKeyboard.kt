package app.teachlink.control

import android.inputmethodservice.InputMethodService
import android.os.SystemClock
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Optional fallback keyboard for phones older than Android 13, or apps that refuse other typing
 * methods. Pick "TeachLink PC typing" as your keyboard while teaching; text typed on the PC then
 * arrives exactly as if typed on a phone keyboard. A button switches back to your usual keyboard.
 */
class TeachKeyboard : InputMethodService() {

    override fun onCreate() { super.onCreate(); instance = this }
    override fun onDestroy() { if (instance === this) instance = null; super.onDestroy() }

    override fun onCreateInputView(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(32, 20, 32, 20)
            setBackgroundColor(0xFF1E1B4B.toInt())
        }
        bar.addView(TextView(this).apply {
            text = "⌨  Typing from the PC"
            setTextColor(0xFFFFFFFF.toInt())
            textSize = 16f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        })
        bar.addView(Button(this).apply {
            text = "Switch keyboard"
            setOnClickListener {
                getSystemService(InputMethodManager::class.java).showInputMethodPicker()
            }
        })
        return bar
    }

    fun commit(text: String): Boolean {
        val ic = currentInputConnection ?: return false
        return ic.commitText(text, 1)
    }

    fun key(code: Int, meta: Int): Boolean {
        val ic = currentInputConnection ?: return false
        val t = SystemClock.uptimeMillis()
        ic.sendKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0, meta))
        ic.sendKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0, meta))
        return true
    }

    companion object {
        @Volatile var instance: TeachKeyboard? = null
            private set
    }
}
