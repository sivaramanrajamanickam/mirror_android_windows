// TeachLink drawing layer: pen, marker (highlighter), line, arrow, box, circle and eraser on top
// of any page. Drawn from the PC mouse (TeachLink page) or from the phone's draw pad. Strokes are
// kept as fractions of the screen, so they stay in place when the window is resized, and can be undone.
//
// Used by the TeachLink viewer page (web/draw.js) and the Firefox add-on (firefox-addon/draw.js).
// Keep the two copies identical (CI checks this).
'use strict';
(function () {
  if (window.TLDraw) return;

  window.TLDraw = function TLDraw(opts) {
    opts = opts || {};
    const strokes = [];
    let cv = null, g = null, live = null, mouseOn = false, bg = '';
    const style = { tool: 'pen', color: '#ef4444', width: 5 };

    function ensure() {
      if (cv && cv.isConnected) return;
      cv = document.createElement('canvas');
      const parent = opts.parent || document.documentElement;
      cv.style.cssText = (opts.parent ? 'position:absolute;left:0;top:0;width:100%;height:100%;' : 'position:fixed;left:0;top:0;width:100vw;height:100vh;') +
        `z-index:${opts.z || 2147483646};pointer-events:none;touch-action:none;cursor:crosshair`;
      parent.append(cv);
      g = cv.getContext('2d');
      // Keep the drawing surface the size of its box (a canvas doesn't stretch by itself).
      if (window.ResizeObserver) new ResizeObserver(() => size()).observe(cv);
      size();
    }
    function box() { return cv.getBoundingClientRect(); }
    function size() {
      if (!cv) return;
      const r = box(), d = window.devicePixelRatio || 1;
      cv.width = Math.max(1, Math.round(r.width * d)); cv.height = Math.max(1, Math.round(r.height * d));
      g.setTransform(d, 0, 0, d, 0, 0);
      redraw();
    }
    addEventListener('resize', size);

    function paint(s) {
      const r = box(), W = r.width, H = r.height;
      const p = s.pts.map(([x, y]) => [x * W, y * H]);
      if (!p.length) return;
      const lw = s.width * Math.max(1, W / 1280);
      g.save();
      g.lineCap = g.lineJoin = 'round';
      g.strokeStyle = g.fillStyle = s.color;
      g.lineWidth = s.tool === 'marker' ? lw * 4 : lw;
      g.globalAlpha = s.tool === 'marker' ? 0.35 : 1;
      const [a, b] = [p[0], p[p.length - 1]];
      g.beginPath();
      switch (s.tool) {
        case 'pen': case 'marker':
          g.moveTo(a[0], a[1]);
          for (let i = 1; i < p.length; i++) {
            const m = [(p[i - 1][0] + p[i][0]) / 2, (p[i - 1][1] + p[i][1]) / 2];
            g.quadraticCurveTo(p[i - 1][0], p[i - 1][1], m[0], m[1]);
          }
          g.lineTo(b[0], b[1]);
          if (p.length === 1) { g.arc(a[0], a[1], g.lineWidth / 2, 0, 7); g.fill(); g.restore(); return; }
          break;
        case 'line': g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); break;
        case 'arrow': {
          g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]);
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), h = Math.max(14, lw * 4);
          g.moveTo(b[0], b[1]); g.lineTo(b[0] - h * Math.cos(ang - 0.45), b[1] - h * Math.sin(ang - 0.45));
          g.moveTo(b[0], b[1]); g.lineTo(b[0] - h * Math.cos(ang + 0.45), b[1] - h * Math.sin(ang + 0.45));
          break;
        }
        case 'box': g.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])); break;
        case 'circle':
          g.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, 7); break;
      }
      g.stroke();
      g.restore();
    }
    function redraw() {
      if (!g) return;
      const r = box(); g.clearRect(0, 0, r.width, r.height);
      // Whiteboard mode: a plain light background covers the page underneath.
      if (bg) { g.save(); g.fillStyle = bg; g.fillRect(0, 0, r.width, r.height); g.restore(); }
      strokes.forEach(paint); if (live && live.tool !== 'eraser') paint(live);
    }

    // Eraser: removes whole strokes that pass near the point.
    function eraseAt(x, y) {
      const r = box(), px = x * r.width, py = y * r.height, near = 18;
      for (let i = strokes.length - 1; i >= 0; i--) {
        const s = strokes[i];
        let pts = s.pts;
        if (['box', 'circle', 'line', 'arrow'].includes(s.tool) && pts.length > 1) {
          const [a, b] = [pts[0], pts[pts.length - 1]];
          pts = [];
          for (let t = 0; t <= 1; t += 0.05) pts.push([a[0] + (b[0] - a[0]) * t, a[1]], [b[0], a[1] + (b[1] - a[1]) * t], [a[0] + (b[0] - a[0]) * t, b[1]], [a[0], a[1] + (b[1] - a[1]) * t]);
        }
        if (pts.some(([sx, sy]) => Math.hypot(sx * r.width - px, sy * r.height - py) < near + s.width)) { strokes.splice(i, 1); }
      }
      redraw();
    }

    function start(x, y, st) {
      ensure(); show(true);
      live = { tool: st.tool || style.tool, color: st.color || style.color, width: +st.width || style.width, pts: [[x, y]] };
      if (live.tool === 'eraser') eraseAt(x, y); else redraw();
    }
    function move(pts) {
      if (!live) return;
      for (const [x, y] of pts) {
        if (live.tool === 'eraser') eraseAt(x, y);
        else if (live.tool === 'pen' || live.tool === 'marker') live.pts.push([x, y]);
        else live.pts[1] = [x, y];
      }
      redraw();
    }
    function end() {
      if (live && live.tool !== 'eraser' && (live.pts.length > 1 || live.tool === 'pen' || live.tool === 'marker')) strokes.push(live);
      live = null; redraw();
    }
    function show(on) { ensure(); cv.style.display = on ? 'block' : 'none'; }

    // PC mouse drawing (TeachLink page's Draw button).
    function onDown(e) { if (!mouseOn) return; e.preventDefault(); cv.setPointerCapture(e.pointerId); const r = box(); start((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, style); }
    function onMove(e) { if (!mouseOn || !live) return; const r = box(); move([[(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]]); }
    function onUp() { if (mouseOn) end(); }

    return {
      style,
      setMouse(on) {
        ensure(); mouseOn = on; cv.style.pointerEvents = on ? 'auto' : 'none';
        if (on) { show(true); cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove); cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp); }
        else { cv.removeEventListener('pointerdown', onDown); cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerup', onUp); cv.removeEventListener('pointercancel', onUp); }
      },
      undo() { strokes.pop(); redraw(); },
      clear() { strokes.length = 0; live = null; redraw(); },
      show,
      count: () => strokes.length,
      // '' draws over the screen; a colour (e.g. '#ffffff', '#fdf6e3') gives a blank board.
      setBoard(color) { ensure(); bg = /^#[0-9a-f]{3,8}$/i.test(color || '') ? color : ''; if (bg) show(true); redraw(); },
      board: () => bg,
      // Commands from the phone: op = start (x, y, tool, color, width), move (pts), end, undo, clear, hide.
      handle(c) {
        switch (c.op) {
          case 'start': start(+c.x, +c.y, c); break;
          case 'move': move(Array.isArray(c.pts) ? c.pts : [[+c.x, +c.y]]); break;
          case 'end': end(); break;
          case 'undo': this.undo(); break;
          case 'clear': this.clear(); break;
          case 'hide': this.clear(); this.setBoard(''); show(false); break;
          case 'board': this.setBoard(c.color); break;
        }
      },
    };
  };
})();
