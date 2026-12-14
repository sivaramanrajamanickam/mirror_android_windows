package app.teachlink.control

/** Pure helpers (unit-tested) for turning PC input into phone input. */
object InputMapper {
    /**
     * The viewer sends positions as fractions (0..1) of the video picture it shows, which has the
     * same aspect ratio and rotation as the phone screen at that moment. So a fraction maps
     * straight onto the current real screen size, whatever the PC window size or letterboxing.
     */
    fun toScreen(nx: Double, ny: Double, screenW: Int, screenH: Int): Pair<Float, Float> {
        val x = (nx.coerceIn(0.0, 1.0) * (screenW - 1)).toFloat()
        val y = (ny.coerceIn(0.0, 1.0) * (screenH - 1)).toFloat()
        return x to y
    }

    data class Edit(val text: String, val cursor: Int)

    /** Inserts [insert] over the selection. Negative selection means "no cursor known": append. */
    fun insert(current: String, selStart: Int, selEnd: Int, insert: String): Edit {
        val (a, b) = normSel(current, selStart, selEnd)
        val t = current.substring(0, a) + insert + current.substring(b)
        return Edit(t, a + insert.length)
    }

    /** Backspace: deletes the selection, or one character (a whole surrogate pair) before the cursor. */
    fun backspace(current: String, selStart: Int, selEnd: Int): Edit {
        val (a, b) = normSel(current, selStart, selEnd)
        if (a != b) return Edit(current.substring(0, a) + current.substring(b), a)
        if (a == 0) return Edit(current, 0)
        val start = if (a >= 2 && Character.isSurrogatePair(current[a - 2], current[a - 1])) a - 2 else a - 1
        return Edit(current.substring(0, start) + current.substring(a), start)
    }

    private fun normSel(current: String, s: Int, e: Int): Pair<Int, Int> {
        if (s < 0 || e < 0) return current.length to current.length
        val a = minOf(s, e).coerceIn(0, current.length)
        val b = maxOf(s, e).coerceIn(0, current.length)
        return a to b
    }

    /** Scroll wheel -> a swipe: returns end point for a swipe starting at (x,y). Positive dy scrolls content down. */
    fun wheelSwipe(x: Float, y: Float, dy: Double, screenH: Int): Pair<Float, Float> {
        val dist = (screenH * 0.25f) * (if (dy > 0) -1 else 1)
        val endY = (y + dist).coerceIn(1f, screenH - 2f)
        return x to endY
    }
}
