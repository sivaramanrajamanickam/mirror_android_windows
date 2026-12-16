// TeachLink content script: bridges the TeachLink page, and acts on ordinary pages
// (continuous 2D scroll + sideways Excel/PDF pan, zoom without clipping, slide-by-slide control across /localpresent, laser, Follow me)
// when the phone asks. Shows the REC badge in the top frame.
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
    for (const type of ['keydown', 'keyup']) {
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

  // ---------------------------------------------------------------- Cross-Iframe Slide-by-Slide Control
  function isVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0;
  }

  function dispatchRealDomClick(el, cx, cy) {
    if (!el) return false;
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
    const selectors = isNext
      ? ['.punch-viewer-nav-next', '[aria-label="Next slide"]', '[data-tooltip="Next slide"]']
      : ['.punch-viewer-nav-prev', '[aria-label="Previous slide"]', '[data-tooltip="Previous slide"]'];

    for (const sel of selectors) {
      for (const node of document.querySelectorAll(sel)) {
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
      '[role="presentation"]'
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

  // Single-step slide navigation (never sends both ArrowRight and PageDown together)
  function stepSlideInCurrentFrame(dir) {
    const isNext = (dir === 'next');

    // Never handle slide stepping in the outer Google Slides /edit shell if /localpresent iframe is present
    if (isTop && /docs\.google\.com\/presentation\/.*\/edit/i.test(location.href) &&
        document.querySelector('iframe[src*="localpresent"]')) {
      return { handled: false, reason: 'defer-to-localpresent', frameUrl: location.href };
    }

    const isLocalPresent = /\/localpresent|\/present|\/preview/i.test(location.href);
    const isSlidesFrame = isLocalPresent ||
      /docs\.google\.com\/presentation|slides|embed/i.test(location.href) ||
      !!document.querySelector('.punch-viewer-content, .punch-viewer-nav-next, .punch-viewer-nav-prev, .punch-viewer-svgpage');

    if (!isSlidesFrame && isTop) {
      return { handled: false, frameUrl: location.href };
    }

    // 1. Prefer Google Slides' explicit Next/Previous slide button
    const navBtn = findGoogleSlidesNavButton(isNext);
    if (navBtn) {
      dispatchRealDomClick(navBtn);
      return { handled: true, mode: 'dom-button', frameUrl: location.href };
    }

    // 2. Otherwise focus stage and send ONE ArrowRight / ArrowLeft key step (avoids double/jump stepping)
    const stage = findPresentationStage();
    if (stage && typeof stage.focus === 'function') {
      try { stage.focus({ preventScroll: true }); } catch {}
    }
    key(isNext ? 'ArrowRight' : 'ArrowLeft', stage || document.body);
    return { handled: true, mode: 'single-arrow', frameUrl: location.href };
  }

  // ---------------------------------------------------------------- Continuous 2D Scroll & Sideways Pan (PDF + Excel/Sheets)
  function findDrivePdfScroller() {
    return document.querySelector('.ndfHFb-c4YZDc-cYSp0e-DARUcf, .ndfHFb-c4YZDc-s2gQvd') || null;
  }

  function findSheetHorizontalScroller() {
    const candidates = [
      '.grid-scrollable-wrapper',
      '.waffle-grid-container',
      '.native-scrollbar-x',
      '[class*="grid"][class*="scroll"]'
    ];
    for (const sel of candidates) {
      for (const el of document.querySelectorAll(sel)) {
        if (isVisible(el) && el.scrollWidth > el.clientWidth + 10) return el;
      }
    }
    return null;
  }

  function bestScrollContainer(wantHorizontal = false) {
    const pdfBox = findDrivePdfScroller();
    if (pdfBox && (pdfBox.scrollHeight > pdfBox.clientHeight + 4 || pdfBox.scrollWidth > pdfBox.clientWidth + 4)) {
      return pdfBox;
    }

    if (wantHorizontal) {
      const sheetH = findSheetHorizontalScroller();
      if (sheetH) return sheetH;
    }

    const se = document.scrollingElement || document.documentElement;
    let best = se;
    let bestScore = 0;

    for (const el of document.querySelectorAll('div, main, section, article')) {
      const s = getComputedStyle(el);
      const canY = /(auto|scroll|overlay)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 8;
      const canX = /(auto|scroll|overlay)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 8;
      if (!canY && !canX) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) continue;
      const score = r.width * r.height + (wantHorizontal && canX ? 1e9 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (bestScore > 0) return best;
    return se;
  }

  // Continuous smooth 2D scroll + sideways pan without eating top/bottom space
  function pan2D(dx = 0, dy = 0) {
    const numDx = Number(dx) || 0;
    const numDy = Number(dy) || 0;
    const target = bestScrollContainer(Math.abs(numDx) > Math.abs(numDy));
    if (!target) return;

    const stepX = Math.abs(numDx) <= 5 ? numDx * Math.max(120, innerWidth * 0.35) : numDx;
    const stepY = Math.abs(numDy) <= 5 ? numDy * Math.max(120, innerHeight * 0.28) : numDy;

    if (target === document.scrollingElement || target === document.documentElement || target === document.body) {
      window.scrollBy({ left: stepX, top: stepY, behavior: 'auto' });
    } else {
      if (stepX) target.scrollLeft += stepX;
      if (stepY) target.scrollTop += stepY;
    }

    // Dispatch synthetic wheel event for canvas/spreadsheet viewers (e.g., Google Sheets)
    const wheelTarget = document.elementFromPoint(innerWidth * 0.5, innerHeight * 0.5) || target;
    try {
      wheelTarget.dispatchEvent(new WheelEvent('wheel', {
        deltaX: stepX,
        deltaY: stepY,
        deltaMode: 0,
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window
      }));
    } catch {}
  }

  // Unclamped zoom inside PDF / document scroller without clipping fixed top/bottom bars
  function applyViewerZoom(cmd) {
    const pdfBox = findDrivePdfScroller();
    const pages = pdfBox ? pdfBox.querySelectorAll('.ndfHFb-c4YZDc-cYSp0e-tJHJj, .ndfHFb-c4YZDc-NziyQe-LgbsSe-OWXEXe-X9yZQ, img, canvas') : null;
    if (pdfBox && pages && pages.length) {
      const cur = Number(pdfBox.dataset.tlZoom || '1');
      const next = cmd.op === 'reset'
        ? 1
        : cmd.op === 'set'
        ? Math.min(3, Math.max(0.4, Number(cmd.v) || 1))
        : Math.min(3, Math.max(0.4, cur + (cmd.op === 'out' ? -0.15 : 0.15)));
      pdfBox.dataset.tlZoom = String(next);
      pages.forEach((p) => {
        p.style.transformOrigin = 'top center';
        p.style.zoom = String(next);
      });
      return true;
    }
    return false;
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
      case 'zoom':
        if (isTop) applyViewerZoom(c);
        break;
      case 'draw':
        if (drawLayer) drawLayer.handle(c);
        break;
      case 'mouse':
        if (vmouse) vmouse.handle(c);
        // Support 2-finger / drag-scroll if mouse message carries dx/dy or pan
        if (isTop && (c.dx != null || c.dy != null || c.op === 'scroll' || c.op === 'pan')) {
          pan2D(c.dx || 0, c.dy || 0);
        }
        break;
      case 'scroll':
        if (isTop) pan2D(c.dx || 0, c.dy != null ? c.dy : 1);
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
      const s = bestScrollContainer(false);
      s.scrollTo({ top: (c.frac || 0) * (s.scrollHeight - s.clientHeight), behavior: 'auto' });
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
