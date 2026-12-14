package app.teachlink

import app.teachlink.control.InputMapper
import org.junit.Assert.assertEquals
import org.junit.Test

class InputMapperTest {
    @Test fun mapsCornersAndCentre() {
        assertEquals(0f to 0f, InputMapper.toScreen(0.0, 0.0, 720, 1600))
        assertEquals(719f to 1599f, InputMapper.toScreen(1.0, 1.0, 720, 1600))
        assertEquals(359.5f to 799.5f, InputMapper.toScreen(0.5, 0.5, 720, 1600))
        assertEquals(0f to 1599f, InputMapper.toScreen(-3.0, 9.0, 720, 1600))
    }

    @Test fun insertsAtCursorOrAppends() {
        assertEquals(InputMapper.Edit("hello world", 11), InputMapper.insert("hello", -1, -1, " world"))
        assertEquals(InputMapper.Edit("heXllo", 3), InputMapper.insert("hello", 2, 2, "X"))
        assertEquals(InputMapper.Edit("hXo", 2), InputMapper.insert("hello", 1, 4, "X"))
        assertEquals(InputMapper.Edit("hXo", 2), InputMapper.insert("hello", 4, 1, "X"))
    }

    @Test fun backspaceHandlesSelectionAndEmoji() {
        assertEquals(InputMapper.Edit("hell", 4), InputMapper.backspace("hello", -1, -1))
        assertEquals(InputMapper.Edit("ho", 1), InputMapper.backspace("hello", 1, 4))
        assertEquals(InputMapper.Edit("", 0), InputMapper.backspace("", 0, 0))
        assertEquals(InputMapper.Edit("a", 1), InputMapper.backspace("a😀", -1, -1))
    }

    @Test fun wheelSwipeStaysOnScreen() {
        val (_, y) = InputMapper.wheelSwipe(100f, 1500f, -1.0, 1600)
        assertEquals(1598f, y)
    }
}
