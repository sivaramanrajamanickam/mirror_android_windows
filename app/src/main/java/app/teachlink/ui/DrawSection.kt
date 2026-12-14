package app.teachlink.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.Canvas
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import app.teachlink.session.Commands

private val tools = listOf("pen" to "✏️ Pen", "marker" to "🖍️ Marker", "box" to "▭ Box", "circle" to "◯ Circle",
    "arrow" to "➜ Arrow", "line" to "╱ Line", "eraser" to "⌫ Eraser")
private val boards = listOf("" to "On screen", "#ffffff" to "White", "#fdf6e3" to "Cream", "#e8f5e9" to "Mint",
    "#e3f2fd" to "Sky", "#fce4ec" to "Rose", "#f1f5f9" to "Grey")
private val colors = listOf("#ef4444", "#f59e0b", "#facc15", "#22c55e", "#3b82f6", "#a855f7", "#111827", "#ffffff")

private data class Mark(val tool: String, val color: Color, val width: Float, val pts: MutableList<Offset>)

/**
 * Draw on the PC from the phone: the pad has the shape of a projector screen (16:9), so a box
 * drawn in the top-left corner of the pad lands in the top-left corner of the PC screen.
 * The phone also shows the drawing, so you can see what the class sees.
 */
@Composable
fun DrawSection() {
    var tool by remember { mutableStateOf("pen") }
    var color by remember { mutableStateOf("#ef4444") }
    var width by remember { mutableStateOf(5) }
    val marks = remember { mutableStateListOf<Mark>() }
    var live by remember { mutableStateOf<Mark?>(null) }
    var tick by remember { mutableStateOf(0) } // forces a redraw while a stroke grows
    var board by remember { mutableStateOf("") }

    Section("Draw on the PC", "Pen, marker, box, circle, arrow and line on whatever the PC shows. Works on the TeachLink page and other tabs.") {
        Text("Background", style = MaterialTheme.typography.labelMedium)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            boards.forEach { (hex, label) ->
                FilterChip(board == hex, { board = hex; sendCmd(Commands.drawBoard(hex)) }, label = { Text(label) },
                    leadingIcon = { if (hex.isNotEmpty()) Box(Modifier.size(14.dp).clip(CircleShape).background(parse(hex)).border(1.dp, Color(0x33000000), CircleShape)) })
            }
        }
        Text("Tool and colour", style = MaterialTheme.typography.labelMedium)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            tools.forEach { (id, label) -> FilterChip(tool == id, { tool = id }, label = { Text(label) }) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            colors.forEach { hex ->
                val c = parse(hex)
                Box(
                    Modifier.size(if (color == hex) 34.dp else 28.dp).clip(CircleShape).background(c)
                        .border(if (color == hex) 3.dp else 1.dp, if (color == hex) Color(0xFF38BDF8) else Color(0x55000000), CircleShape)
                        .clickable { color = hex },
                )
            }
        }
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(14.dp)).background(if (board.isEmpty()) Color(0xFFE2E8F0) else parse(board))
                .border(1.dp, Color(0xFFCBD5E1), RoundedCornerShape(14.dp))
                .pointerInput(tool, color, width) {
                    awaitEachGesture {
                        val down = awaitFirstDown()
                        val w = size.width.toFloat(); val h = size.height.toFloat()
                        fun fx(o: Offset) = (o.x / w).coerceIn(0f, 1f)
                        fun fy(o: Offset) = (o.y / h).coerceIn(0f, 1f)
                        val m = Mark(tool, parse(color), width.toFloat(), mutableListOf(down.position))
                        live = m
                        sendCmd(Commands.drawStart(fx(down.position), fy(down.position), tool, color, width))
                        if (tool == "eraser") eraseNear(marks, down.position, w)
                        down.consume()
                        val batch = mutableListOf<Pair<Float, Float>>()
                        var lastSend = down.uptimeMillis
                        while (true) {
                            val ev = awaitPointerEvent()
                            val c = ev.changes.firstOrNull { it.id == down.id } ?: break
                            if (!c.pressed) break
                            val p = c.position
                            if (tool == "pen" || tool == "marker") m.pts.add(p) else if (m.pts.size == 1) m.pts.add(p) else m.pts[1] = p
                            if (tool == "eraser") eraseNear(marks, p, w)
                            batch.add(fx(p) to fy(p)); tick++
                            c.consume()
                            if (c.uptimeMillis - lastSend >= 30) { sendCmd(Commands.drawMove(batch)); batch.clear(); lastSend = c.uptimeMillis }
                        }
                        if (batch.isNotEmpty()) sendCmd(Commands.drawMove(batch))
                        sendCmd(Commands.draw("end"))
                        if (tool != "eraser") marks.add(m)
                        live = null
                    }
                },
        ) {
            Canvas(Modifier.matchParentSize()) {
                if (tick < 0) return@Canvas // read tick so the pad redraws while a stroke grows
                (marks + listOfNotNull(live)).forEach { m -> if (m.tool != "eraser") paint(m, size) }
            }
            if (marks.isEmpty() && live == null) Text(if (board.isEmpty()) "Draw here (over the PC screen)" else "Draw here (blank board)", Modifier.align(Alignment.Center), color = Color(0xFF94A3B8), style = MaterialTheme.typography.bodySmall)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PadButton("Thin", null, Modifier.weight(1f)) { width = 2 }
            PadButton("Medium", null, Modifier.weight(1f)) { width = 5 }
            PadButton("Thick", null, Modifier.weight(1f)) { width = 12 }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PadButton("↶ Undo", null, Modifier.weight(1f)) { if (marks.isNotEmpty()) marks.removeAt(marks.lastIndex); sendCmd(Commands.draw("undo")) }
            PadButton("Clear", null, Modifier.weight(1f)) { marks.clear(); sendCmd(Commands.draw("clear")) }
            PadButton("Hide", null, Modifier.weight(1f)) { marks.clear(); board = ""; sendCmd(Commands.draw("hide")) }
        }
    }
}

private fun parse(hex: String) = Color(android.graphics.Color.parseColor(hex))

private fun eraseNear(marks: MutableList<Mark>, p: Offset, w: Float) {
    val near = w * 0.03f
    marks.removeAll { m ->
        val pts = if (m.tool == "pen" || m.tool == "marker" || m.pts.size < 2) m.pts else {
            val a = m.pts[0]; val b = m.pts[1]
            (0..20).flatMap { i -> val t = i / 20f; listOf(Offset(a.x + (b.x - a.x) * t, a.y), Offset(b.x, a.y + (b.y - a.y) * t), Offset(a.x + (b.x - a.x) * t, b.y), Offset(a.x, a.y + (b.y - a.y) * t)) }
        }
        pts.any { (it - p).getDistance() < near + m.width }
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.paint(m: Mark, s: Size) {
    val scale = (s.width / 1280f).coerceAtLeast(0.35f)
    val lw = m.width * scale * (if (m.tool == "marker") 4f else 1f) * 2f
    val color = if (m.tool == "marker") m.color.copy(alpha = 0.35f) else m.color
    val st = Stroke(width = lw, cap = StrokeCap.Round, join = StrokeJoin.Round)
    val a = m.pts.first(); val b = m.pts.last()
    when (m.tool) {
        "pen", "marker" -> {
            if (m.pts.size == 1) { drawCircle(color, lw / 2, a); return }
            val path = Path().apply { moveTo(a.x, a.y); m.pts.drop(1).forEach { lineTo(it.x, it.y) } }
            drawPath(path, color, style = st)
        }
        "line" -> drawLine(color, a, b, lw, StrokeCap.Round)
        "arrow" -> {
            drawLine(color, a, b, lw, StrokeCap.Round)
            val ang = kotlin.math.atan2(b.y - a.y, b.x - a.x); val hd = maxOf(14f, lw * 4)
            drawLine(color, b, Offset(b.x - hd * kotlin.math.cos(ang - 0.45f), b.y - hd * kotlin.math.sin(ang - 0.45f)), lw, StrokeCap.Round)
            drawLine(color, b, Offset(b.x - hd * kotlin.math.cos(ang + 0.45f), b.y - hd * kotlin.math.sin(ang + 0.45f)), lw, StrokeCap.Round)
        }
        "box" -> drawRect(color, Offset(minOf(a.x, b.x), minOf(a.y, b.y)), Size(kotlin.math.abs(b.x - a.x), kotlin.math.abs(b.y - a.y)), style = st)
        "circle" -> drawOval(color, Offset(minOf(a.x, b.x), minOf(a.y, b.y)), Size(kotlin.math.abs(b.x - a.x), kotlin.math.abs(b.y - a.y)), style = st)
    }
}
