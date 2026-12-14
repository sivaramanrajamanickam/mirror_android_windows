package app.teachlink

import app.teachlink.session.Commands
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CommandsTest {
    @Test fun youtubeLinks() {
        assertEquals("dQw4w9WgXcQ" to 0, Commands.youtube("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))
        assertEquals("dQw4w9WgXcQ" to 42, Commands.youtube("https://youtu.be/dQw4w9WgXcQ?t=42"))
        assertEquals("dQw4w9WgXcQ" to 90, Commands.youtube("https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s"))
        assertEquals("abcdefghijk" to 0, Commands.youtube("https://youtube.com/shorts/abcdefghijk?feature=share"))
        assertNull(Commands.youtube("https://example.com/watch?v=dQw4w9WgXcQ"))
        assertNull(Commands.youtube("https://www.youtube.com/@channel"))
    }

    @Test fun findsUrlsInSharedText() {
        assertEquals("https://a.com/x", Commands.extractUrl("Look at this https://a.com/x."))
        assertEquals("https://example.org/page", Commands.extractUrl("example.org/page"))
        assertNull(Commands.extractUrl("photosynthesis for kids"))
    }

    @Test fun parsesTimes() {
        assertEquals(3723, Commands.parseTime("1h2m3s"))
        assertEquals(15, Commands.parseTime("15s"))
        assertEquals(0, Commands.parseTime(null))
    }
}
