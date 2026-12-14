// TeachLink virtual mouse: the phone's touchpad moves a pointer drawn on the PC page and clicks,
// double-clicks, right-clicks and scrolls where it points. Clicking a text box focuses it, so
// "Type on the PC" goes there. Web pages can't move the real Windows mouse, so this pointer
// lives inside the page.
//
// The same file is used by the TeachLink viewer page (web/vmouse.js) and the Firefox add-on
// (firefox-addon/vmouse.js). Keep the two copies identical (CI checks this).
'use strict';
(function () {
  if (window.TLMouse) return;

  window.TLMouse = function TLMouse(opts) {
    opts = opts || {};
    const openTab = opts.openTab || ((url) => window.open(url, '_blank'));
    const nav = opts.nav || ((op) => { if (op === 'back') history.back(); else if (op === 'forward') history.forward(); else if (op === 'reload') location.reload(); });
    const KEY = 'tl-mouse-pos';
    let x = innerWidth / 2, y = innerHeight / 2;
    try { const p = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (p) { x = p[0] * innerWidth; y = p[1] * innerHeight; } } catch (e) { /* private mode */ }
    let host = null, sh = null, cur = null, menu = null, hideTimer = 0;

    function ensure() {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none';
      sh = host.attachShadow({ mode: 'closed' });
      sh.innerHTML = `<style>
        .c{position:fixed;left:0;top:0;width:34px;height:34px;pointer-events:none;transition:opacity .3s;filter:drop-shadow(0 2px 4px #0009)}
        .r{position:fixed;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:3px solid #38bdf8;opacity:0;pointer-events:none}
        .r.go{animation:p .35s ease-out}
        @keyframes p{from{opacity:.9;transform:scale(.4)}to{opacity:0;transform:scale(1.3)}}
        .m{position:fixed;min-width:220px;background:#1f2937;color:#f9fafb;border-radius:12px;padding:6px;box-shadow:0 12px 36px #000a;
           font:500 17px/1.2 "Segoe UI",system-ui,sans-serif;pointer-events:none}
        .i{padding:11px 14px;border-radius:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px}
        .i.h{background:#2563eb}
        .t{padding:6px 14px 4px;font-size:13px;color:#9ca3af}</style>
        <svg class="c" viewBox="0 0 24 24"><path d="M3 2l7.5 19 2.6-7.7L21 10.8z" fill="#fff" stroke="#111827" stroke-width="1.6" stroke-linejoin="round"/></svg>
        <div class="r"></div>`;
      cur = sh.querySelector('.c');
      document.documentElement.append(host);
    }

    function draw() {
      ensure();
      cur.style.transform = `translate(${x - 3}px,${y - 2}px)`;
      cur.style.opacity = 1;
      clearTimeout(hideTimer); hideTimer = setTimeout(() => { if (cur) cur.style.opacity = 0; }, 10000);
      try { sessionStorage.setItem(KEY, JSON.stringify([x / innerWidth, y / innerHeight])); } catch (e) { /* ignore */ }
      if (menu) highlight();
    }

    function ripple() {
      const r = sh.querySelector('.r');
      r.style.left = x + 'px'; r.style.top = y + 'px';
      r.classList.remove('go'); void r.offsetWidth; r.classList.add('go');
    }

    function at() { return document.elementFromPoint(x, y); }

    function fire(el, type, extra) {
      const o = Object.assign({ bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, view: window, button: 0, buttons: 1 }, extra || {});
      const E = type.startsWith('pointer') ? (window.PointerEvent || MouseEvent) : MouseEvent;
      if (E !== MouseEvent) Object.assign(o, { pointerId: 1, pointerType: 'mouse', isPrimary: true });
      return el.dispatchEvent(new E(type, o));
    }

    const FOCUSABLE = 'input,textarea,select,button,a[href],[contenteditable=""],[contenteditable="true"],[tabindex]';
    function focusAt(el) {
      const f = el.closest(FOCUSABLE);
      if (!f) { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); return null; }
      f.focus({ preventScroll: true });
      if ((f.tagName === 'INPUT' || f.tagName === 'TEXTAREA') && typeof f.setSelectionRange === 'function') {
        try { const n = f.value.length; f.setSelectionRange(n, n); } catch (e) { /* number/email inputs */ }
      } else if (f.isContentEditable) {
        const pos = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null;
        if (pos) { const s = getSelection(); s.removeAllRanges(); const r = document.createRange(); r.setStart(pos.offsetNode, pos.offset); s.addRange(r); }
      }
      return f;
    }

    function leftClick() {
      if (menu) { pickMenu(); return; }
      const el = at(); if (!el) return;
      ripple();
      fire(el, 'pointerdown'); fire(el, 'mousedown');
      const f = focusAt(el);
      fire(el, 'pointerup', { buttons: 0 }); fire(el, 'mouseup', { buttons: 0 });
      fire(el, 'click', { buttons: 0, detail: 1 });
      // A drop-down list can't be opened by a page, so show its choices in our own menu.
      if (f && f.tagName === 'SELECT' && !f.disabled) selectMenu(f);
    }

    function doubleClick() {
      if (menu) { pickMenu(); return; }
      const el = at(); if (!el) return;
      ripple();
      fire(el, 'mousedown', { detail: 2 }); fire(el, 'mouseup', { buttons: 0, detail: 2 });
      fire(el, 'click', { buttons: 0, detail: 2 });
      fire(el, 'dblclick', { buttons: 0, detail: 2 });
      // Select the word under the pointer, like a real double-click.
      const f = document.activeElement;
      if (f && (f.tagName === 'INPUT' || f.tagName === 'TEXTAREA')) { try { f.select(); } catch (e) { /* ignore */ } return; }
      const pos = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null;
      if (pos && pos.offsetNode && pos.offsetNode.nodeType === 3) {
        const s = getSelection(); s.removeAllRanges();
        const r = document.createRange(); r.setStart(pos.offsetNode, pos.offset); r.collapse(true); s.addRange(r);
        s.modify('move', 'backward', 'word'); s.modify('extend', 'forward', 'word');
      }
    }

    function rightClick() {
      if (menu) { closeMenu(); return; }
      const el = at(); if (!el) return;
      ripple();
      const ok = fire(el, 'contextmenu', { button: 2, buttons: 0 });
      if (!ok) return; // the page shows its own menu (e.g. Google Docs)
      const link = el.closest('a[href]');
      const items = [];
      if (link && /^https?:/i.test(link.href)) items.push({ label: 'Open link in new tab', run: () => openTab(link.href) });
      items.push({ label: '\u2190 Back', run: () => nav('back') }, { label: '\u2192 Forward', run: () => nav('forward') }, { label: '\u27f3 Reload', run: () => nav('reload') });
      const sel = String(getSelection() || '').trim();
      if (sel) items.push({ label: `Search Google for \u201c${sel.slice(0, 30)}\u201d`, run: () => openTab('https://www.google.com/search?q=' + encodeURIComponent(sel)) });
      items.push({ label: '\u2715 Close this menu', run: () => {} });
      showMenu(items, link ? link.textContent.trim().slice(0, 40) : '');
    }

    function selectMenu(sel) {
      const items = [...sel.options].filter((o) => !o.disabled).map((o) => ({
        label: (o.selected ? '\u2713 ' : '   ') + (o.label || o.text),
        run: () => { sel.value = o.value; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); },
      }));
      if (items.length) showMenu(items.slice(0, 30), 'Choose');
    }

    function showMenu(items, title) {
      closeMenu(); ensure();
      menu = document.createElement('div'); menu.className = 'm';
      if (title) { const t = document.createElement('div'); t.className = 't'; t.textContent = title; menu.append(t); }
      menu._items = items.map((it) => { const d = document.createElement('div'); d.className = 'i'; d.textContent = it.label; menu.append(d); return { el: d, run: it.run }; });
      sh.append(menu);
      const w = menu.offsetWidth, h = menu.offsetHeight;
      menu.style.left = Math.min(x + 8, innerWidth - w - 8) + 'px';
      menu.style.top = Math.max(8, Math.min(y + 8, innerHeight - h - 8)) + 'px';
      highlight();
    }
    function hit() {
      if (!menu) return null;
      return menu._items.find((it) => { const r = it.el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }) || null;
    }
    function highlight() { const h = hit(); menu._items.forEach((it) => it.el.classList.toggle('h', it === h)); }
    function pickMenu() { const h = hit(); closeMenu(); if (h) h.run(); }
    function closeMenu() { if (menu) { menu.remove(); menu = null; } }

    function scrollable(el) {
      for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (/(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4) return e;
      }
      return document.scrollingElement || document.documentElement;
    }

    function handle(c) {
      switch (c.op) {
        case 'move':
          x = Math.max(0, Math.min(innerWidth - 2, x + (+c.dx || 0) * innerWidth / 900));
          y = Math.max(0, Math.min(innerHeight - 2, y + (+c.dy || 0) * innerWidth / 900));
          draw(); break;
        case 'click': draw(); if (c.b === 'right') rightClick(); else if (c.b === 'double') doubleClick(); else leftClick(); break;
        case 'scroll': { draw(); const el = at(); scrollable(el).scrollBy({ top: (+c.dy || 0) * 3, left: (+c.dx || 0) * 3 }); break; }
        case 'center': x = innerWidth / 2; y = innerHeight / 2; draw(); break;
        case 'hide': clearTimeout(hideTimer); if (cur) cur.style.opacity = 0; closeMenu(); break;
      }
    }
    return { handle };
  };
})();
