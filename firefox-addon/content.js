// TeachLink content script: bridges the TeachLink page, and acts on ordinary pages
// (scroll, type, slides, laser, Follow me) when the phone asks. Shows the REC badge.
'use strict';
(() => {
  if (window.top !== window) return;

  // ---------------------------------------------------------------- TeachLink page bridge
  const isPrivateHost = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname) && location.port === '8765';
  const isCloud = location.protocol === 'https:' && /\.workers\.dev$/.test(location.hostname);
  const isViewer = (isPrivateHost || isCloud) && !!document.querySelector('meta[name="teachlink-viewer"]');
  if (isViewer) {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.tl !== 'to-ext') return;
      browser.runtime.sendMessage({ t: 'from-viewer', msg: e.data.msg });
    });
    browser.runtime.sendMessage({ t: 'viewer-hello' }).then((r) =>
      window.postMessage({ tl: 'from-ext', msg: { t: 'ext-hello', version: r.version } }, '*'));
  }

  browser.runtime.onMessage.addListener((m) => {
    if (m.to === 'viewer') { if (isViewer) window.postMessage({ tl: 'from-ext', msg: m.msg }, '*'); return; }
    if (m.cmd && !isViewer) act(m.cmd);
  });

  // ---------------------------------------------------------------- acting on a page
  function scroller() {
    const se = document.scrollingElement || document.documentElement;
    if (se.scrollHeight > innerHeight + 10) return se;
    // Apps like Google Docs scroll an inner box: pick the biggest scrollable element.
    let best = se, area = 0;
    for (const el of document.querySelectorAll('div, main, section, article')) {
      const s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 10) {
        const a = el.clientWidth * el.clientHeight; if (a > area) { area = a; best = el; }
      }
    }
    return best;
  }
  function editable(el) { return el && (el.isContentEditable || (el.tagName === 'TEXTAREA') || (el.tagName === 'INPUT' && !/^(password|checkbox|radio|file|submit|button)$/i.test(el.type))); }
  function key(k, target) {
    const t = target || document.activeElement || document.body;
    const o = { key: k, code: k, bubbles: true, cancelable: true };
    t.dispatchEvent(new KeyboardEvent('keydown', o)); t.dispatchEvent(new KeyboardEvent('keyup', o));
  }
  function typeText(text) {
    const el = document.activeElement;
    if (!editable(el)) return false;
    if (!document.execCommand('insertText', false, text) && 'setRangeText' in el) {
      el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  }

  // Phone touchpad: a pointer on this page that clicks, double-clicks, right-clicks and scrolls.
  const vmouse = window.TLMouse({
    openTab: (url) => browser.runtime.sendMessage({ t: 'open-tab', url }),
    nav: (op) => browser.runtime.sendMessage({ t: 'nav', op }),
  });

  // Phone draw pad: pen, marker, shapes and eraser over this page.
  const drawLayer = window.TLDraw({});

  function act(c) {
    switch (c.c) {
      case 'draw': drawLayer.handle(c); break;
      case 'mouse': vmouse.handle(c); break;
      case 'scroll': scroller().scrollBy({ top: (c.dy || 1) * innerHeight * 0.8, behavior: 'smooth' }); break;
      case 'type':
        if (!typeText(c.text || '')) { addr += c.text || ''; addrNote(); }
        break;
      case 'key': {
        const el = document.activeElement;
        // No text box selected: the typed words work like the address bar (Enter = go / search).
        if (!editable(el) && addr) {
          if (c.key === 'Enter') { browser.runtime.sendMessage({ t: 'go', text: addr }); addr = ''; addrNote(); break; }
          if (c.key === 'Backspace') { addr = addr.slice(0, -1); addrNote(); break; }
          if (c.key === 'Escape') { addr = ''; addrNote(); break; }
        }
        if (c.key === 'Backspace' && editable(el)) document.execCommand('delete');
        else if (c.key === 'Enter' && el && el.form && el.tagName === 'INPUT') { key('Enter', el); el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit(); }
        else key(c.key, el);
        break;
      }
      case 'media': {
        const v = document.querySelector('video');
        if (c.op === 'play' && v) v.play(); else if (c.op === 'pause' && v) v.pause();
        else if (c.op === 'next') { key('ArrowRight'); key('PageDown'); }
        else if (c.op === 'prev') { key('ArrowLeft'); key('PageUp'); }
        break;
      }
      case 'find': if (c.text) window.find(c.text); break;
      case 'laser': laser(c.x, c.y, c.on); break;
      case 'follow': follow(c); break;
    }
  }

  // Follow me: copy scroll position and typing from GeckoBrowser.
  function follow(c) {
    if (c.op === 'scroll') {
      const s = scroller(); s.scrollTo({ top: (c.frac || 0) * (s.scrollHeight - s.clientHeight), behavior: 'smooth' });
    } else if (c.op === 'input') {
      let el = (c.id && document.getElementById(c.id)) || (c.name && document.getElementsByName(c.name)[0]);
      if (!el && c.idx != null) el = [...document.querySelectorAll('input, textarea, [contenteditable="true"]')].filter(editable)[c.idx];
      if (!el) el = document.activeElement;
      if (!editable(el)) return;
      el.focus();
      if (el.isContentEditable) el.textContent = c.value; else el.value = c.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (c.op === 'enter') {
      const el = document.activeElement;
      if (el && el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit(); else key('Enter', el);
    }
  }

  // ---------------------------------------------------------------- laser dot on any page
  let dot = null, dotTimer = 0;
  function laser(x, y, on) {
    if (!dot) {
      dot = document.createElement('div');
      dot.style.cssText = 'position:fixed;z-index:2147483647;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;pointer-events:none;' +
        'background:radial-gradient(circle,#ff3b3b 0 35%,#ff3b3b88 50%,transparent 70%);box-shadow:0 0 22px 8px #ff000066;transition:opacity .4s';
      document.documentElement.append(dot);
    }
    dot.style.opacity = on ? 1 : 0;
    if (on) { dot.style.left = x * innerWidth + 'px'; dot.style.top = y * innerHeight + 'px'; }
    clearTimeout(dotTimer); dotTimer = setTimeout(() => (dot.style.opacity = 0), 2000);
  }

  // ---------------------------------------------------------------- REC badge (class camera)
  let badgeHost = null;
  function badge(rec) {
    const on = rec && (rec.video || rec.photos);
    if (!on) { if (badgeHost) badgeHost.remove(); badgeHost = null; return; }
    if (!badgeHost) {
      badgeHost = document.createElement('div');
      badgeHost.style.cssText = 'position:fixed;top:14px;right:14px;z-index:2147483647;pointer-events:none';
      const sh = badgeHost.attachShadow({ mode: 'closed' });
      sh.innerHTML = `<style>
        .b{display:flex;align-items:center;gap:10px;background:#111827e6;color:#fff;font:700 20px/1 "Segoe UI",system-ui,sans-serif;
           padding:10px 16px;border-radius:999px;box-shadow:0 6px 24px #0008;letter-spacing:1px}
        .d{width:18px;height:18px;border-radius:50%;background:#ef4444;box-shadow:0 0 14px 4px #ef4444aa;animation:k 1s steps(1) infinite}
        .s{font:600 13px/1 "Segoe UI",system-ui,sans-serif;color:#fca5a5;letter-spacing:0}
        @keyframes k{50%{opacity:.15}}</style><div class="b"><span class="d"></span><span class="t">REC</span><span class="s"></span></div>`;
      badgeHost._sh = sh;
      document.documentElement.append(badgeHost);
    }
    const sh = badgeHost._sh;
    sh.querySelector('.t').textContent = rec.video ? 'REC' : 'CAMERA';
    sh.querySelector('.s').textContent = rec.video ? 'Class is being recorded' : `Photo every ${rec.interval >= 60 ? rec.interval / 60 + ' min' : rec.interval + 's'}`;
  }
  // Words typed from the phone while no text box is selected (Firefox's own address bar can't be
  // typed into by add-ons, so this little bar stands in for it).
  let addr = '', addrEl = null;
  function addrNote() {
    if (!addr) { if (addrEl) addrEl.remove(); addrEl = null; return; }
    if (!addrEl) {
      addrEl = document.createElement('div');
      addrEl.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#1e1b4b;color:#fff;padding:12px 18px;border-radius:14px;font:18px system-ui;box-shadow:0 8px 30px #0008;max-width:80vw';
      document.documentElement.append(addrEl);
    }
    addrEl.textContent = '🔎 ' + addr + '   ·   press ⏎ on the phone to go';
  }
  function badgeNote(text) {
    const n = document.createElement('div'); n.textContent = text;
    n.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#24213f;color:#fff;padding:10px 16px;border-radius:10px;font:15px system-ui';
    document.documentElement.append(n); setTimeout(() => n.remove(), 3000);
  }
  browser.storage.local.get('rec').then(({ rec }) => badge(rec));
  browser.storage.onChanged.addListener((ch) => { if (ch.rec) badge(ch.rec.newValue); });
})();
