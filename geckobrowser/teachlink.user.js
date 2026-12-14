// ==UserScript==
// @name         TeachLink: Show on PC
// @namespace    https://github.com/sivaramanrajamanickam/mirror_android_windows
// @version      1.0.0
// @description  Send this page or video to the classroom PC, mirror your scrolling and typing there ("Follow me"), and run the class camera. Needs the TeachLink app.
// @author       TeachLink
// @match        *://*/*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_notification
// @downloadURL  https://raw.githubusercontent.com/sivaramanrajamanickam/mirror_android_windows/main/geckobrowser/teachlink.user.js
// @updateURL    https://raw.githubusercontent.com/sivaramanrajamanickam/mirror_android_windows/main/geckobrowser/teachlink.user.js
// ==/UserScript==

(function () {
  'use strict';
  const BASE = 'http://127.0.0.1:' + (GM_getValue('port', 8765));

  // ------------------------------------------------------------------ talking to the TeachLink app
  function call(path, body) {
    return new Promise((resolve) => {
      const key = GM_getValue('key', '');
      if (!key) { askKey(); resolve(null); return; }
      GM_xmlhttpRequest({
        method: body ? 'POST' : 'GET', url: BASE + path,
        headers: { 'Content-Type': 'application/json', 'X-TeachLink-Key': key },
        data: body ? JSON.stringify(body) : undefined, anonymous: true,
        onload: (r) => {
          let j = null; try { j = JSON.parse(r.responseText); } catch (e) { /* ignore */ }
          if (r.status === 401) { note('TeachLink key is wrong. Copy it again from TeachLink › More.'); askKey(); }
          else if (r.status >= 400) note((j && j.error) || 'TeachLink said no');
          resolve(j);
        },
        onerror: () => { note('TeachLink isn’t running. Open TeachLink and start a session.'); resolve(null); },
      });
    });
  }
  async function send(cmd, quiet) {
    const r = await call('/bridge/cmd', { cmd });
    if (r && r.sent === 0 && !quiet) note('No PC connected yet');
    else if (r && !quiet) note('Sent to the PC ✓');
    return r;
  }
  function askKey() {
    const k = prompt('TeachLink: paste the bridge key from the TeachLink app (More › GeckoBrowser bridge):', GM_getValue('key', ''));
    if (k != null) GM_setValue('key', k.trim());
  }

  // ------------------------------------------------------------------ small on-page UI
  let toastEl = null;
  function note(text) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:#1e1b4b;color:#fff;' +
        'font:15px/1.3 system-ui,sans-serif;padding:10px 16px;border-radius:12px;box-shadow:0 6px 24px #0007;max-width:86vw;transition:opacity .3s';
      document.documentElement.append(toastEl);
    }
    toastEl.textContent = text; toastEl.style.opacity = 1;
    clearTimeout(toastEl._t); toastEl._t = setTimeout(() => (toastEl.style.opacity = 0), 2600);
  }

  function ytInfo() {
    const u = new URL(location.href);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    let id = null;
    if (host === 'youtube.com' && u.pathname === '/watch') id = u.searchParams.get('v');
    else if (host === 'youtube.com' && /^\/(shorts|live)\//.test(u.pathname)) id = u.pathname.split('/')[2];
    else if (host === 'youtu.be') id = u.pathname.slice(1);
    if (!id) return null;
    const v = document.querySelector('video');
    return { id, t: v ? Math.floor(v.currentTime) : 0, video: v };
  }

  function showHere() {
    const yt = ytInfo();
    if (yt) {
      if (yt.video) yt.video.pause(); // the class watches on the PC; the phone stays quiet
      send({ c: 'yt', op: 'load', id: yt.id, start: yt.t });
    } else send({ c: 'open', url: location.href });
  }

  // ------------------------------------------------------------------ Follow me
  let following = GM_getValue('follow', false);
  let pill = null;
  function setFollow(on) {
    following = on; GM_setValue('follow', on);
    if (on) { send({ c: 'follow', op: 'url', url: location.href }, true); note('Follow me is ON: the PC copies this page'); }
    else note('Follow me is OFF');
    drawPill();
  }
  function drawPill() {
    if (!following) { if (pill) pill.remove(); pill = null; return; }
    if (pill) return;
    pill = document.createElement('div');
    pill.textContent = '👣 Following on PC · tap to stop';
    pill.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#4f46e5;color:#fff;' +
      'font:600 13px system-ui,sans-serif;padding:6px 12px;border-radius:99px;box-shadow:0 4px 16px #0006;opacity:.9';
    pill.onclick = () => setFollow(false);
    document.documentElement.append(pill);
  }
  function throttle(fn, ms) { let last = 0, timer = 0; return (...a) => { const now = Date.now(); clearTimeout(timer); if (now - last >= ms) { last = now; fn(...a); } else timer = setTimeout(() => { last = Date.now(); fn(...a); }, ms); }; }

  const se = () => document.scrollingElement || document.documentElement;
  addEventListener('scroll', throttle(() => {
    if (!following) return;
    const s = se(); const max = s.scrollHeight - innerHeight;
    send({ c: 'follow', op: 'scroll', frac: max > 0 ? s.scrollTop / max : 0 }, true);
  }, 300), { passive: true });
  if (window.visualViewport) visualViewport.addEventListener('resize', throttle(() => {
    if (following) send({ c: 'follow', op: 'zoom', v: Math.round(visualViewport.scale * 100) / 100 }, true);
  }, 400));
  function editableIndex(el) { return [...document.querySelectorAll('input, textarea, [contenteditable="true"]')].indexOf(el); }
  addEventListener('input', throttle((e) => {
    const el = e.target;
    if (!following || !el || el.type === 'password' || el.autocomplete === 'cc-number') return; // never passwords or card numbers
    const value = el.isContentEditable ? el.textContent : el.value;
    send({ c: 'follow', op: 'input', id: el.id || null, name: el.name || null, idx: editableIndex(el), value }, true);
  }, 250), true);
  addEventListener('keydown', (e) => { if (following && e.key === 'Enter' && e.target && e.target.type !== 'password') send({ c: 'follow', op: 'enter' }, true); }, true);
  document.addEventListener('visibilitychange', () => { if (following && !document.hidden) send({ c: 'follow', op: 'url', url: location.href }, true); });
  if (following) { drawPill(); send({ c: 'follow', op: 'url', url: location.href }, true); }

  // ------------------------------------------------------------------ class camera panel
  let panel = null, lastSeq = 0, poll = 0;
  function cameraPanel() {
    if (panel) { panel.remove(); panel = null; clearInterval(poll); return; }
    panel = document.createElement('div');
    const sh = panel.attachShadow({ mode: 'closed' });
    panel.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647';
    sh.innerHTML = `<style>
      .p{background:#1b1930;color:#eef0ff;font:15px/1.4 system-ui,sans-serif;padding:16px 16px 20px;border-radius:22px 22px 0 0;box-shadow:0 -8px 30px #0008}
      h3{margin:0 0 4px;font-size:18px;display:flex;justify-content:space-between} .m{color:#a5a8c8;font-size:13px;margin:0 0 10px}
      .r{display:flex;gap:8px;margin:6px 0} button{flex:1;border:0;border-radius:12px;padding:12px;font:600 15px system-ui;color:#fff;background:#2f2b55}
      .rec{background:#e11d48} .pri{background:#4f46e5} select{flex:1;border-radius:12px;padding:10px;background:#2f2b55;color:#fff;border:0;font:15px system-ui}
      .s{font-weight:700;margin:6px 0} .x{background:none;flex:none;padding:0 6px}
    </style>
    <div class="p"><h3>🎥 Class camera <button class="x" id="close">✕</button></h3>
      <p class="m">Uses the PC's webcam; the board shows a blinking ● REC. Files go to the USB.</p>
      <div class="s" id="state">…</div>
      <div class="r"><button class="rec" id="vstart">● Record video</button><button id="vstop">■ Stop video</button></div>
      <div class="r"><button id="snap">📷 Photo now</button></div>
      <div class="r"><select id="iv"><option value="15">Every 15 s</option><option value="30">Every 30 s</option><option value="60" selected>Every 1 min</option>
        <option value="120">Every 2 min</option><option value="300">Every 5 min</option><option value="600">Every 10 min</option></select>
        <button class="pri" id="pstart">Timed photos</button><button id="pstop">Stop</button></div>
      <div class="r"><button id="list">Show files</button><button id="delall">Delete all</button></div>
    </div>`;
    const q = (s) => sh.querySelector(s);
    q('#close').onclick = cameraPanel;
    q('#vstart').onclick = () => send({ c: 'camera', op: 'video-start' });
    q('#vstop').onclick = () => send({ c: 'camera', op: 'video-stop' });
    q('#snap').onclick = () => send({ c: 'camera', op: 'snap' });
    q('#iv').value = String(GM_getValue('interval', 60));
    q('#iv').onchange = () => GM_setValue('interval', +q('#iv').value);
    q('#pstart').onclick = () => send({ c: 'camera', op: 'photos-start', interval: +q('#iv').value });
    q('#pstop').onclick = () => send({ c: 'camera', op: 'photos-stop' });
    q('#list').onclick = () => send({ c: 'camera', op: 'list' }, true);
    q('#delall').onclick = () => { if (confirm('Delete every class-camera file on the USB?')) send({ c: 'camera', op: 'delete-all' }); };
    document.documentElement.append(panel);
    const refresh = async () => {
      const r = await call('/bridge/events?since=' + lastSeq);
      if (!r || !r.events) return;
      for (const ev of r.events) {
        lastSeq = Math.max(lastSeq, ev.seq || 0);
        if (ev.kind !== 'camera') continue;
        q('#state').textContent = ev.error ? '⚠ ' + ev.error
          : ev.recording ? '● Recording video' + (ev.photos ? ' + photos' : '')
          : ev.photos ? `● Photo every ${ev.interval >= 60 ? ev.interval / 60 + ' min' : ev.interval + ' s'}` : 'Camera off';
        if (ev.files) q('#state').textContent += ` · ${ev.files.length} file(s) on USB`;
      }
    };
    refresh(); poll = setInterval(refresh, 2000);
    send({ c: 'camera', op: 'list' }, true);
  }

  // ------------------------------------------------------------------ menu (Menu › Scripts)
  GM_registerMenuCommand('📺 Show on PC', showHere);
  GM_registerMenuCommand(following ? '👣 Follow me: turn OFF' : '👣 Follow me: turn ON', () => setFollow(!following));
  GM_registerMenuCommand('⬆ Scroll PC page up', () => send({ c: 'scroll', dy: -1 }, true));
  GM_registerMenuCommand('⬇ Scroll PC page down', () => send({ c: 'scroll', dy: 1 }, true));
  GM_registerMenuCommand('▶ Next slide / page on PC', () => send({ c: 'media', op: 'next' }, true));
  GM_registerMenuCommand('🎥 Class camera', cameraPanel);
  GM_registerMenuCommand('⬛ Hide / show PC screen', () => { const on = !GM_getValue('blank', false); GM_setValue('blank', on); send({ c: 'blank', on }); });
  GM_registerMenuCommand('🔑 TeachLink key', askKey);
})();
