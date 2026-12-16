// TeachLink content script: bridges the TeachLink page, and acts on ordinary pages
// (scroll, type, slides across ALL iframes including /localpresent, Google Drive PDFs, laser, Follow me) when the phone asks.
// Shows the REC badge in the top frame.
'use strict';
(() => {
  const isTop = (window.top === window);

  // ---------------------------------------------------------------- TeachLink page bridge (top frame only)
  const isPrivateHost = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname) && location.port === '8765';
  const isCloud = location.protocol === 'https:' && /\.workers\.dev$/.test(location.hostname);
  const isViewer = isTop && (isPrivateHost || isCloud) && !!document.querySelector('meta[name="teachlink-viewer"]');
  if (isViewer) {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.tl !== 'to-ext') return;
      browser.runtime.sendMessage({ t: 'from-viewer', msg: e.data.msg });
    });
    browser.runtime.sendMessage({ t: 'viewer-hello' }).then((r) =>
      window.postMessage({ tl: 'from-ext', msg: { t: 'ext-hello', version: r.version } }, '*'));
  }

  browser.runtime.onMessage.addListener((m) => {
    if (m.to === 'viewer') {
      if (isViewer) window.postMessage({ tl: 'from-ext', msg: m.msg }, '*');
      return;
    }
    if (m.cmd && !isViewer) {
      return Promise.resolve(act(m.cmd));
    }
  });

  // ---------------------------------------------------------------- Key Injection with Legacy KeyCodes
  const KEY_CODES = {
    ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
    PageUp: 33, PageDown: 34, ' ': 32, Space: 32, Enter: 13, Escape: 27, Backspace: 8
  };

  function key(k, target) {
    const codeVal = k === ' ' ? 'Space' : k;
    const kc = KEY_CODES[k] || (k && k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
    const targets = [...new Set([target, document.activeElement, document.body, document, window].filter(Boolean))];
    for (const type of ['keydown', 'keypress', 'keyup']) {
      const ev = new KeyboardEvent(type, {
        key: k, code: codeVal, keyCode: kc, which: kc,
        bubbles: true, cancelable: true, composed: true, view: window
      });
      try { Object.defineProperty(ev, 'keyCode', { get: () => kc }); } catch {}
      try { Object.defineProperty(ev, 'which', { get: () => kc }); } catch {}
      for (const t of targets) {
        try { t.dispatchEvent(ev); } catch {}
      }
    }
  }

  // ---------------------------------------------------------------- Cross-Iframe Slide & Drive PDF DOM Control
  function isVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0;
  }

  function dispatchRealDomClick(el, cx, cy) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {}
    if (typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }); } catch {}
    }
    const r = el.getBoundingClientRect();
    const x = typeof cx === 'number' ? cx : (r.left + r.width / 2);
    const y = typeof cy === 'number' ? cy : (r.top + r.height / 2);

    const common = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      button: 0,
      buttons: 1
    };

    if (window.PointerEvent) {
      el.dispatchEvent(new PointerEvent('pointerdown', { ...common, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new MouseEvent('mousedown', common));

    const upCommon = { ...common, buttons: 0 };
    if (window.PointerEvent) {
      el.dispatchEvent(new PointerEvent('pointerup', { ...upCommon, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new MouseEvent('mouseup', upCommon));
    el.dispatchEvent(new MouseEvent('click', { ...upCommon, detail: 1 }));

    if (typeof el.click === 'function') {
      try { el.click(); } catch {}
    }
    return true;
  }

  function findGoogleSlidesNavButton(isNext) {
    const specificSelectors = isNext
      ? [
          '.punch-viewer-nav-next',
          '[aria-label="Next slide"]',
          '[aria-label="Next"]',
          '[data-tooltip="Next slide"]',
          '[data-tooltip="Next"]',
          '[aria-label*="Next slide" i]',
          '[data-tooltip*="Next slide" i]',
          '[aria-label*="Next" i]',
          '[title*="Next" i]'
        ]
      : [
          '.punch-viewer-nav-prev',
          '[aria-label="Previous slide"]',
          '[aria-label="Previous"]',
          '[data-tooltip="Previous slide"]',
          '[data-tooltip="Previous"]',
          '[aria-label*="Previous slide" i]',
          '[data-tooltip*="Previous slide" i]',
          '[aria-label*="Previous" i]',
          '[aria-label*="Prev" i]',
          '[title*="Previous" i]',
          '[title*="Prev" i]'
        ];

    for (const sel of specificSelectors) {
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        if (isVisible(node)) return node;
      }
    }
    return null;
  }

  function findPresentationStage() {
    const stageSelectors = [
      '.punch-viewer-content',
      '.punch-viewer-page-wrapper',
      '.punch-viewer-svgpage',
      '.punch-present-iframe',
      '[role="presentation"]',
      'svg',
      'canvas'
    ];
    let best = null;
    let bestArea = 0;
    for (const sel of stageSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        const area = r.width * r.height;
        if (area > bestArea && r.width >= 160 && r.height >= 100) {
          bestArea = area;
          best = el;
        }
      }
    }
    return best;
  }

  function findDrivePdfScroller() {
    const known = document.querySelector('.ndfHFb-c4YZDc-cYSp0e-DARUcf, .ndfHFb-c4YZDc-s2gQvd');
    if (known && known.scrollHeight > known.clientHeight + 10) return known;
    return null;
  }

  function stepSlideInCurrentFrame(dir) {
    const isNext = (dir === 'next');

    // Never handle slide stepping in the outer Google Slides /edit shell if /localpresent iframe is present
    if (isTop && /docs\.google\.com\/presentation\/.*\/edit/i.test(location.href) &&
        document.querySelector('iframe[src*="localpresent"]')) {
      return { handled: false, reason: 'defer-to-localpresent', frameUrl: location.href };
    }

    const isLocalPresent = /\/localpresent|\/present|\/preview/i.test(location.href);
    const isDrivePdfFrame = /drive\.google\.com\/file\/.*\/preview/i.test(location.href) || !!findDrivePdfScroller();
    const isSlidesFrame = isLocalPresent ||
      /docs\.google\.com\/presentation|slides|embed/i.test(location.href) ||
      !!document.querySelector('.punch-viewer-content, .punch-viewer-nav-next, .punch-viewer-nav-prev, .punch-viewer-svgpage');

    // 1. Click explicit Google Slides viewer navigation button (.punch-viewer-nav-next / prev)
    const navBtn = findGoogleSlidesNavButton(isNext);
    if (navBtn && (isLocalPresent || !isTop || !/\/edit/i.test(location.href))) {
      dispatchRealDomClick(navBtn);
      return { handled: true, mode: 'dom-button', frameUrl: location.href };
    }

    // 2. Google Drive PDF /preview smooth page scroll
    if (isDrivePdfFrame) {
      const pdfBox = findDrivePdfScroller() || scroller();
      if (pdfBox && pdfBox.scrollHeight > pdfBox.clientHeight + 10) {
        pdfBox.scrollBy({
          top: (isNext ? 1 : -1) * Math.max(240, (pdfBox.clientHeight || innerHeight) * 0.85),
          behavior: 'smooth'
        });
        return { handled: true, mode: 'drive-pdf-scroll', frameUrl: location.href };
      }
    }

    // 3. Inside /localpresent or /present frame: focus stage + dispatch keyboard navigation + stage click
    const stage = findPresentationStage();
    if (stage && (isSlidesFrame || !isTop)) {
      const r = stage.getBoundingClientRect();
      dispatchRealDomClick(stage, r.left + 12, r.top + 12);
      key(isNext ? 'ArrowRight' : 'ArrowLeft', stage);
      key(isNext ? 'PageDown' : 'PageUp', stage);
      if (isNext) {
        const cx = r.left + r.width * 0.78;
        const cy = r.top + r.height * 0.5;
        dispatchRealDomClick(document.elementFromPoint(cx, cy) || stage, cx, cy);
      }
      return { handled: true, mode: 'localpresent-step', frameUrl: location.href };
    }

    if (isTop) {
      key(isNext ? 'ArrowRight' : 'ArrowLeft');
      key(isNext ? 'PageDown' : 'PageUp');
    }
    return { handled: false, frameUrl: location.href };
  }

  // ---------------------------------------------------------------- acting on a page
  function scroller() {
    const pdfBox = findDrivePdfScroller();
    if (pdfBox) return pdfBox;

    const se = document.scrollingElement || document.documentElement;
    if (se.scrollHeight > innerHeight + 10) return se;
    let best = se, area = 0;
    for (const el of document.querySelectorAll('div, main, section, article')) {
      const s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 10) {
        const a = el.clientWidth * el.clientHeight; if (a > area) { area = a; best = el; }
      }
    }
    return best;
  }
  function editable(el) {
    return el && (el.isContentEditable || (el.tagName === 'TEXTAREA') || (el.tagName === 'INPUT' && !/^(password|checkbox|radio|file|submit|button)$/i.test(el.type)));
  }
  function typeText(text) {
    const el = document.activeElement;
    if (!editable(el)) return false;
    if (!document.execCommand('insertText', false, text) && 'setRangeText' in el) {
      el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  }

  // Phone touchpad & draw layer run in top frame so coordinates map cleanly across the viewport
  const vmouse = isTop && window.TLMouse ? window.TLMouse({
    openTab: (url) => browser.runtime.sendMessage({ t: 'open-tab', url }),
    nav: (op) => browser.runtime.sendMessage({ t: 'nav', op }),
  }) : null;

  const drawLayer = isTop && window.TLDraw ? window.TLDraw({}) : null;

  function act(c) {
    switch (c.c) {
      case 'slide':
        return stepSlideInCurrentFrame(c.op);
      case 'draw':
        if (drawLayer) drawLayer.handle(c);
        break;
      case 'mouse':
        if (vmouse) vmouse.handle(c);
        break;
      case 'scroll':
        if (isTop) scroller().scrollBy({ top: (c.dy || 1) * innerHeight * 0.8, behavior: 'smooth' });
        break;
      case 'type':
        if (!typeText(c.text || '') && isTop) { addr += c.text || ''; addrNote(); }
        break;
      case 'key': {
        if (!isTop) break;
        const el = document.activeElement;
        if (!editable(el) && addr) {
          if (c.key === 'Enter') { browser.runtime.sendMessage({ t: 'go', text: addr }); addr = ''; addrNote(); break; }
          if (c.key === 'Backspace') { addr = addr.slice(0, -1); addrNote(); break; }
          if (c.key === 'Escape') { addr = ''; addrNote(); break; }
        }
        if (c.key === 'Backspace' && editable(el)) document.execCommand('delete');
        else if (c.key === 'Enter' && el && el.form && el.tagName === 'INPUT') {
          key('Enter', el);
          el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
        } else {
          key(c.key, el);
        }
        break;
      }
      case 'media': {
        const v = document.querySelector('video');
        if (c.op === 'play' && v) v.play();
        else if (c.op === 'pause' && v) v.pause();
        else if (c.op === 'next' || c.op === 'prev') return stepSlideInCurrentFrame(c.op);
        break;
      }
      case 'find':
        if (isTop && c.text) window.find(c.text);
        break;
      case 'laser':
        if (isTop) laser(c.x, c.y, c.on);
        break;
      case 'follow':
        if (isTop) follow(c);
        break;
    }
  }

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

  // ---------------------------------------------------------------- laser dot (top frame)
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

  // ---------------------------------------------------------------- REC badge (top frame)
  let badgeHost = null;
  function badge(rec) {
    if (!isTop) return;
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

  let addr = '', addrEl = null;
  function addrNote() {
    if (!isTop) return;
    if (!addr) { if (addrEl) addrEl.remove(); addrEl = null; return; }
    if (!addrEl) {
      addrEl = document.createElement('div');
      addrEl.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#1e1b4b;color:#fff;padding:12px 18px;border-radius:14px;font:18px system-ui;box-shadow:0 8px 30px #0008;max-width:80vw';
      document.documentElement.append(addrEl);
    }
    addrEl.textContent = '🔎 ' + addr + '   ·   press ⏎ on the phone to go';
  }

  if (isTop) {
    browser.storage.local.get('rec').then(({ rec }) => badge(rec));
    browser.storage.onChanged.addListener((ch) => { if (ch.rec) badge(ch.rec.newValue); });
  }
})();
