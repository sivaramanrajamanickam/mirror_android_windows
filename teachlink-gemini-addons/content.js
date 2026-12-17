// TeachLink content script: bridges the TeachLink page, and acts on ordinary pages
// (controlled 2D scroll/pan, reliable all-frame slide control across /present,
// /localpresent & embedded presentation iframes via DOM click/pointer dispatch,
// optional transparent D-pad, laser, Follow me). Shows the REC badge in the top frame.
'use strict';
(() => {
  if (window.__teachLinkContentLoaded) return;
  window.__teachLinkContentLoaded = true;

  const isTop = (window.top === window);
  const hrefLower = (location.href || '').toLowerCase();
  const isPresentFrame = /\/(localpresent|present|preview)\b/i.test(hrefLower);
  const isLocalPresentFrame = /\/localpresent\b/i.test(hrefLower);

  // ---------------------------------------------------------------- TeachLink page bridge (top frame only)
  const isPrivateHost = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname) && location.port === '8765';
  const isCloud = location.protocol === 'https:' && /\.workers\.dev$/.test(location.hostname);
  const isViewer = isTop && (isPrivateHost || isCloud) && !!document.querySelector('meta[name="teachlink-viewer"]');
  if (isViewer) {
    window.addEventListener('message', (e) => {
      if (e.source !== window || !e.data || e.data.tl !== 'to-ext') return;
      browser.runtime.sendMessage({ t: 'from-viewer', msg: e.data.msg });
    });
    browser.runtime.sendMessage({ t: 'viewer-hello' }).then((r) => {
      if (r && r.version !== undefined) {
        window.postMessage({ tl: 'from-ext', msg: { t: 'ext-hello', version: r.version } }, '*');
      }
    }).catch(() => {});
  }

  browser.runtime.onMessage.addListener((m) => {
    if (!m) return;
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
    const el = target || document.activeElement || document.body || document.documentElement;
    if (!el) return;
    for (const type of ['keydown', 'keyup']) {
      const ev = new KeyboardEvent(type, {
        key: k, code: codeVal, keyCode: kc, which: kc,
        bubbles: true, cancelable: true, composed: true, view: window
      });
      try { Object.defineProperty(ev, 'keyCode', { get: () => kc }); } catch {}
      try { Object.defineProperty(ev, 'which', { get: () => kc }); } catch {}
      try { el.dispatchEvent(ev); } catch {}
    }
  }

  // ---------------------------------------------------------------- Cross-Iframe Slide-by-Slide Control
  function isVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0;
  }

  function dispatchRealDomClick(el, customX, customY) {
    if (!el) return false;
    try {
      window.focus();
    } catch {}
    if (typeof el.focus === 'function') {
      try { el.focus({ preventScroll: true }); } catch {}
    }
    const r = el.getBoundingClientRect();
    const x = typeof customX === 'number' ? customX : (r.left + r.width / 2);
    const y = typeof customY === 'number' ? customY : (r.top + r.height / 2);
    const screenX = x + (window.screenX || 0);
    const screenY = y + (window.screenY || 0);

    const downInit = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, screenX, screenY, button: 0, buttons: 1, detail: 1
    };
    const upInit = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, screenX, screenY, button: 0, buttons: 0, detail: 1
    };

    if (window.PointerEvent) {
      try {
        el.dispatchEvent(new PointerEvent('pointerdown', { ...downInit, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      } catch {}
    }
    try { el.dispatchEvent(new MouseEvent('mousedown', downInit)); } catch {}

    if (window.PointerEvent) {
      try {
        el.dispatchEvent(new PointerEvent('pointerup', { ...upInit, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      } catch {}
    }
    try { el.dispatchEvent(new MouseEvent('mouseup', upInit)); } catch {}
    try { el.dispatchEvent(new MouseEvent('click', upInit)); } catch {}

    if (typeof el.click === 'function') {
      try { el.click(); } catch {}
    }
    return true;
  }

  function findGoogleSlidesNavButton(isNext) {
    const exactSelectors = isNext
      ? [
          '.punch-viewer-nav-next',
          '.punch-viewer-navbar-next',
          '[aria-label="Next slide"]',
          '[aria-label="Next (→)"]',
          '[data-tooltip="Next slide"]'
        ]
      : [
          '.punch-viewer-nav-prev',
          '.punch-viewer-navbar-prev',
          '[aria-label="Previous slide"]',
          '[aria-label="Previous (←)"]',
          '[data-tooltip="Previous slide"]'
        ];

    for (const sel of exactSelectors) {
      for (const node of document.querySelectorAll(sel)) {
        if (node.closest('#tl-dpad-host') || !isVisible(node)) continue;
        return node;
      }
    }

    for (const node of document.querySelectorAll('button, [role="button"]')) {
      if (node.closest('#tl-dpad-host') || !isVisible(node)) continue;
      const meta = (
        (node.getAttribute('aria-label') || '') + ' ' +
        (node.getAttribute('title') || '') + ' ' +
        (node.getAttribute('data-tooltip') || '')
      ).toLowerCase();
      if (meta.includes('edit')) continue;
      const matched = isNext
        ? (meta.includes('next') || meta.includes('→'))
        : (meta.includes('previous') || meta.includes('prev') || meta.includes('←'));
      if (matched) return node;
    }

    return null;
  }

  function findPresentationStage() {
    const stageSelectors = [
      '.punch-viewer-content',
      '.punch-viewer-container',
      '.punch-viewer-page-wrapper',
      '.punch-viewer-svgpage',
      '.punch-present-iframe',
      '[role="presentation"]',
      'canvas'
    ];
    let best = null;
    let bestArea = 0;
    for (const sel of stageSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (el.closest('#tl-dpad-host') || !isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        const area = r.width * r.height;
        if (area > bestArea && r.width >= 80 && r.height >= 60) {
          bestArea = area;
          best = el;
        }
      }
    }
    return best || document.body || document.documentElement;
  }

  function clickStageForSlide(isNext) {
    const stage = findPresentationStage();
    if (!stage) return false;
    const r = stage.getBoundingClientRect();
    const hasRect = r.width >= 20 && r.height >= 20;
    const clickX = hasRect ? r.left + (isNext ? r.width * 0.72 : r.width * 0.28) : (innerWidth * (isNext ? 0.72 : 0.28));
    const clickY = hasRect ? r.top + r.height * 0.5 : (innerHeight * 0.5);
    const hitEl = (typeof document.elementFromPoint === 'function' && !stage.closest?.('#tl-dpad-host'))
      ? (document.elementFromPoint(clickX, clickY) || stage)
      : stage;
    const target = hitEl && !hitEl.closest?.('#tl-dpad-host') ? hitEl : stage;
    return dispatchRealDomClick(target, clickX, clickY);
  }

  function isSlidesContext() {
    return (
      isPresentFrame ||
      isLocalPresentFrame ||
      /docs\.google\.com\/presentation|slides|embed/i.test(hrefLower) ||
      !!document.querySelector('iframe[src*="localpresent"], iframe[src*="present"], .punch-viewer-content, .punch-viewer-svgpage')
    );
  }

  let lastFrameStepTs = 0;

  function stepPresentFrame(dir) {
    if (dir !== 'next' && dir !== 'prev') return { handled: false, frameUrl: location.href };
    const now = Date.now();
    if (now - lastFrameStepTs < 200) {
      return { handled: true, mode: 'debounced', frameUrl: location.href };
    }
    lastFrameStepTs = now;

    const isNext = dir === 'next';
    const navBtn = findGoogleSlidesNavButton(isNext);
    if (navBtn) {
      dispatchRealDomClick(navBtn);
      return { handled: true, mode: 'present-nav-button', frameUrl: location.href };
    }

    if (clickStageForSlide(isNext)) {
      key(isNext ? 'ArrowRight' : 'ArrowLeft', document.activeElement || findPresentationStage());
      return { handled: true, mode: 'present-stage-click', frameUrl: location.href };
    }

    key(isNext ? 'ArrowRight' : 'ArrowLeft', findPresentationStage());
    return { handled: true, mode: 'present-key-fallback', frameUrl: location.href };
  }

  function clickOrStepInThisFrame(dir) {
    if (dir !== 'next' && dir !== 'prev') return false;
    const res = stepPresentFrame(dir);
    return !!(res && res.handled);
  }

  function stepSlideInCurrentFrame(dir) {
    if (dir !== 'next' && dir !== 'prev') return { handled: false, frameUrl: location.href };

    const now = Date.now();
    if (now - lastFrameStepTs < 200) {
      return { handled: true, mode: 'debounced', frameUrl: location.href };
    }

    // In the top /edit shell, defer to any /present or /localpresent iframe first
    if (isTop && /docs\.google\.com\/presentation\/.*\/edit/i.test(hrefLower) &&
        document.querySelector('iframe[src*="localpresent"], iframe[src*="present"]')) {
      try {
        window.postMessage({ source: 'teachlink', tlStep: dir }, '*');
      } catch {}
      for (const frame of document.querySelectorAll('iframe')) {
        try {
          frame.contentWindow?.postMessage({ source: 'teachlink', tlStep: dir }, '*');
        } catch {}
      }
      return { handled: true, mode: 'routed-to-present-iframe', frameUrl: location.href };
    }

    if (isPresentFrame || isLocalPresentFrame) {
      return stepPresentFrame(dir);
    }

    const isSlidesFrame =
      /docs\.google\.com\/presentation|slides|embed/i.test(hrefLower) ||
      !!document.querySelector('.punch-viewer-content, .punch-viewer-nav-next, .punch-viewer-nav-prev, .punch-viewer-svgpage');

    if (!isSlidesFrame && isTop) {
      return { handled: false, frameUrl: location.href };
    }

    return stepPresentFrame(dir);
  }

  window.addEventListener('message', (event) => {
    const data = event?.data;
    if (!data || data.source !== 'teachlink') return;
    if (data.tlStep === 'next' || data.tlStep === 'prev') {
      clickOrStepInThisFrame(data.tlStep);
    }
  });

  // ---------------------------------------------------------------- Controlled 2D Scroll & Sideways Pan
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
      if (el.closest('#tl-dpad-host')) continue;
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

  function pan2D(dx = 0, dy = 0) {
    const numDx = Number(dx) || 0;
    const numDy = Number(dy) || 0;
    if (!numDx && !numDy) return;

    const target = bestScrollContainer(Math.abs(numDx) > Math.abs(numDy));
    if (!target) return;

    const stepX = Math.abs(numDx) <= 5 ? numDx * Math.max(90, innerWidth * 0.25) : numDx;
    const stepY = Math.abs(numDy) <= 5 ? numDy * Math.max(90, innerHeight * 0.22) : numDy;

    if (target === document.scrollingElement || target === document.documentElement || target === document.body) {
      window.scrollBy({ left: stepX, top: stepY, behavior: 'auto' });
    } else {
      if (stepX) target.scrollLeft += stepX;
      if (stepY) target.scrollTop += stepY;
    }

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

  // ---------------------------------------------------------------- Optional Transparent On-Screen Console D-Pad
  let dpadHost = null;
  let dpadVisible = false;
  let dpadHoldTimer = 0;

  function stopDpadHold() {
    if (dpadHoldTimer) {
      clearInterval(dpadHoldTimer);
      dpadHoldTimer = 0;
    }
  }

  function triggerDpadButton(dir) {
    if (dir === 'up') {
      pan2D(0, -1);
    } else if (dir === 'down') {
      pan2D(0, 1);
    } else if (dir === 'left') {
      if (isSlidesContext()) {
        stepSlideInCurrentFrame('prev');
        browser.runtime.sendMessage({ t: 'from-viewer', msg: { t: 'cmd', cmd: { c: 'slide', op: 'prev' } } }).catch?.(() => {});
      } else {
        pan2D(-1, 0);
      }
    } else if (dir === 'right') {
      if (isSlidesContext()) {
        stepSlideInCurrentFrame('next');
        browser.runtime.sendMessage({ t: 'from-viewer', msg: { t: 'cmd', cmd: { c: 'slide', op: 'next' } } }).catch?.(() => {});
      } else {
        pan2D(1, 0);
      }
    } else if (dir === 'hide') {
      setDpadVisible(false);
    }
  }

  function setDpadVisible(force) {
    if (!isTop) return;
    dpadVisible = typeof force === 'boolean' ? force : !dpadVisible;
    stopDpadHold();
    window.removeEventListener('mouseup', stopDpadHold, true);
    window.removeEventListener('blur', stopDpadHold, true);

    if (!dpadVisible) {
      if (dpadHost) dpadHost.remove();
      dpadHost = null;
      return;
    }
    if (dpadHost) {
      dpadHost.remove();
      dpadHost = null;
    }

    dpadHost = document.createElement('div');
    dpadHost.id = 'tl-dpad-host';
    dpadHost.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const sh = dpadHost.attachShadow({ mode: 'open' });
    sh.innerHTML = `
      <style>
        .pad {
          position: fixed;
          right: 22px;
          bottom: 22px;
          display: grid;
          grid-template-columns: 44px 44px 44px;
          grid-template-rows: 44px 44px 44px;
          gap: 6px;
          pointer-events: none;
        }
        button {
          pointer-events: auto;
          border: 1px solid rgba(255,255,255,0.28);
          background: rgba(15, 23, 42, 0.42);
          color: rgba(255,255,255,0.92);
          backdrop-filter: blur(4px);
          border-radius: 12px;
          font: 700 18px/1 system-ui, sans-serif;
          cursor: pointer;
          user-select: none;
          touch-action: manipulation;
        }
        button:hover { background: rgba(30, 41, 59, 0.68); }
        button:active { background: rgba(99, 102, 241, 0.78); }
        .empty { pointer-events: none; }
        .close {
          position: fixed;
          right: 22px;
          bottom: 166px;
          width: 44px;
          height: 28px;
          font-size: 12px;
          border-radius: 8px;
        }
      </style>
      <button type="button" class="close" title="Hide D-Pad">✕</button>
      <div class="pad">
        <span class="empty"></span>
        <button type="button" data-dir="up" title="Scroll Up">▲</button>
        <span class="empty"></span>
        <button type="button" data-dir="left" title="Left / Prev">◀</button>
        <button type="button" data-dir="hide" title="Toggle D-Pad">●</button>
        <button type="button" data-dir="right" title="Right / Next">▶</button>
        <span class="empty"></span>
        <button type="button" data-dir="down" title="Scroll Down">▼</button>
        <span class="empty"></span>
      </div>
    `;

    sh.querySelector('.close').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setDpadVisible(false);
    }, true);

    sh.querySelectorAll('button[data-dir]').forEach((btn) => {
      const dir = btn.dataset.dir;
      let firedOnDown = false;

      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        firedOnDown = true;
        triggerDpadButton(dir);

        if (dir === 'up' || dir === 'down' || dir === 'left' || dir === 'right') {
          stopDpadHold();
          const repeatMs = isSlidesContext() && (dir === 'left' || dir === 'right') ? 650 : 140;
          dpadHoldTimer = setInterval(() => triggerDpadButton(dir), repeatMs);
        }
      }, true);

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (firedOnDown) {
          firedOnDown = false;
          return;
        }
        triggerDpadButton(dir);
      }, true);
    });

    window.addEventListener('mouseup', stopDpadHold, true);
    window.addEventListener('blur', stopDpadHold, true);

    document.documentElement.append(dpadHost);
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
      case 'dpad':
        if (isTop) setDpadVisible(typeof c.on === 'boolean' ? c.on : undefined);
        break;
      case 'zoom':
        if (isTop && applyViewerZoom(c)) return { handled: true, mode: 'pdf-zoom' };
        break;
      case 'draw':
        if (drawLayer) drawLayer.handle(c);
        break;
      case 'mouse':
        if (vmouse) vmouse.handle(c);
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

  if (isTop) {
    browser.storage.local.get('rec').then(({ rec }) => badge(rec)).catch(() => {});
    browser.storage.onChanged.addListener((ch) => { if (ch.rec) badge(ch.rec.newValue); });
  }
})();
