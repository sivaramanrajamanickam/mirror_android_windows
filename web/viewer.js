// TeachLink PC viewer. Runs in Firefox on the PC; served by the phone (direct mode)
// or by your Cloudflare worker (internet mode). No install needed on the PC.
'use strict';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const params = new URLSearchParams(location.search);
const store = {
  get: (k, d = null) => { try { return localStorage.getItem('tl.' + k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('tl.' + k, v); } catch {} },
  del: (k) => { try { localStorage.removeItem('tl.' + k); } catch {} },
};

// ------------------------------------------------------------------ identity & mode
function randomId(n) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}
// The USB launcher passes a fixed id for this USB stick, so the phone can trust it once.
const vid = params.get('vid') || store.get('vid') || randomId(24);
store.set('vid', vid);
const pcName = (params.get('pc') || store.get('pcname') || 'PC').slice(0, 40);
if (params.get('pc')) store.set('pcname', pcName);
// Which Office apps the launcher found on this PC: letters w (Word), x (Excel), p (PowerPoint).
const officeHere = params.get('office') ?? store.get('office') ?? '';
if (params.has('office')) store.set('office', officeHere);

const isDirect = location.protocol === 'http:';
let room = params.get('room') || (isDirect ? null : store.get('room'));
let key = params.get('k') || params.get('pin') || '';

// ------------------------------------------------------------------ UI helpers
function show(id) { for (const s of ['pair', 'wait', 'main']) $('#' + s).classList.toggle('hidden', s !== id); }
function toast(msg, kind = '', ms = 4000, action) {
  const t = document.createElement('div');
  t.className = 'toast ' + kind; t.textContent = msg;
  if (action) { const b = document.createElement('button'); b.className = 'btn'; b.textContent = action.label; b.onclick = () => { action.run(); t.remove(); }; t.append(b); }
  $('#toasts').append(t); setTimeout(() => t.remove(), ms);
}
function setStatus(text, kind) { const p = $('#statusPill'); p.textContent = text; p.className = 'pill ' + (kind || ''); }
function waitScreen(title, text) { $('#waitTitle').textContent = title; $('#waitText').textContent = text; show('wait'); }

// ------------------------------------------------------------------ signalling
let ws = null, wsBackoff = 1000, welcomed = false, iceServers = [];
let restarts = 0, relayTimer = 0; // no TURN: after a few failed direct tries we just stay on the server relay
let pc = null, ctl = null, bulk = null;

async function resolvePin(pin) {
  const r = await fetch(`/api/pin/${encodeURIComponent(pin)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'PIN not found');
  room = j.room; store.set('room', room);
}

async function connect() {
  if (!isDirect && !room) {
    if (!key) { show('pair'); return; }
    try { await resolvePin(key); } catch (e) { $('#pairError').textContent = e.message; show('pair'); return; }
  }
  if (!welcomed) waitScreen('Connecting…', 'Looking for your phone.');
  const url = isDirect ? `ws://${location.host}/ws`
    : `${location.origin.replace(/^http/, 'ws')}/ws/viewer?room=${encodeURIComponent(room)}&vid=${vid}`;
  ws = new WebSocket(url);
  ws.onopen = () => { wsBackoff = 1000; sig({ t: 'hello', vid, name: pcName, key }); };
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } onSignal(m); };
  ws.onclose = () => {
    ws = null;
    if (!welcomed) waitScreen('Phone not reachable', 'Is TeachLink running with a session started? Retrying…');
    else if (!ctlOpen()) setStatus('Reconnecting…', 'bad');
    setTimeout(connect, wsBackoff); wsBackoff = Math.min(wsBackoff * 2, 15000);
  };
}

function sig(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }

async function onSignal(m) {
  switch (m.t) {
    case 'waiting':
      waitScreen('Check your phone', `Tap “Allow” on ${m.device || 'the phone'} to connect this PC.`); break;
    case 'denied':
      $('#pairError').textContent = key ? (m.why || 'Not allowed') : '';
      welcomed = false; key = ''; store.del('room'); show('pair'); $('#pinInput').focus();
      if (ws) { ws.onclose = null; ws.close(); }
      break;
    case 'welcome':
      welcomed = true; iceServers = m.ice || [];
      $('#deviceName').textContent = m.device || 'Phone';
      history.replaceState(null, '', location.pathname + (room ? `?room=${room}` : ''));
      newPeer(); show('main'); setStatus('Connecting…'); restarts = 0;
      send({ t: 'status' }); send({ t: 'fs-list' });
      clearTimeout(relayTimer);
      relayTimer = setTimeout(() => { if (!ctlOpen() && welcomed) setStatus('Connected through server', 'ok'); }, 8000);
      break;
    case 'offer': await onOffer(m.sdp); break;
    case 'ice': if (pc && m.c) pc.addIceCandidate(m.c).catch(() => {}); break;
    case 'phone-online': sig({ t: 'hello', vid, name: pcName, key }); break;
    case 'phone-offline':
      if (!welcomed) waitScreen('Phone is offline', 'Open TeachLink on the phone and start a session with “Internet” ticked.');
      else setStatus('Phone offline', 'bad');
      break;
    case 'rfile-begin': incoming.set(m.xid, { ...m, parts: [], got: 0 }); $('#fileLabel').textContent = `${m.name} · receiving…`; break;
    case 'rfile-chunk': {
      const f = incoming.get(m.xid); if (!f) break;
      const bin = atob(m.d || ''); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      f.parts.push(u8.buffer); f.got += u8.length;
      if (f.size > 1e6) $('#fileLabel').textContent = `${f.name} · ${Math.round(100 * f.got / f.size)}%`;
      break;
    }
    case 'rfile-end': { const f = incoming.get(m.xid); incoming.delete(m.xid); if (f) fileDone(f); break; }
    case 'rfile-cancel': incoming.delete(m.xid); toast('File transfer stopped: ' + (m.why || ''), 'bad'); break;
    case 'bye': welcomed = false; waitScreen('Session ended', 'The phone ended the session. Start a new one on the phone to reconnect.'); break;
    default: onCtl(m); // commands can also arrive through signalling while the fast channel is starting
  }
}

// ------------------------------------------------------------------ WebRTC
function newPeer() {
  if (pc) { try { pc.close(); } catch {} }
  pc = new RTCPeerConnection({ iceServers });
  pc.onicecandidate = (e) => { if (e.candidate) sig({ t: 'ice', c: e.candidate.toJSON() }); };
  pc.ondatachannel = (e) => {
    const dc = e.channel;
    if (dc.label === 'ctl') {
      ctl = dc;
      dc.onopen = () => { setStatus('Connected', 'ok'); send({ t: 'status' }); send({ t: 'fs-list' }); };
      dc.onclose = () => setStatus(ws && ws.readyState === 1 ? 'Connected through server' : 'Reconnecting…', ws && ws.readyState === 1 ? 'ok' : 'bad');
      dc.onmessage = (ev) => { try { onCtl(JSON.parse(ev.data)); } catch (err) { console.warn(err); } };
    } else if (dc.label === 'bulk') {
      bulk = dc; dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = 1 << 20;
      dc.onmessage = (ev) => onBulk(ev.data);
    }
  };
  pc.ontrack = (e) => {
    const v = $('#mirrorVideo');
    if (!v.srcObject) v.srcObject = new MediaStream();
    v.srcObject.addTrack(e.track);
    e.track.onended = () => v.srcObject && v.srcObject.removeTrack(e.track);
    v.play().catch(() => toast('Click the page once to allow phone sound', '', 6000));
  };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === 'failed') {
      if (restarts++ < 3) { setStatus('Network changed, retrying…', 'bad'); sig({ t: 'restart' }); }
      else if (ws && ws.readyState === 1) setStatus('Connected through server', 'ok');
    }
    if (s === 'connected') setStatus('Connected', 'ok');
  };
}
setInterval(updateStats, 2000);

async function onOffer(sdp) {
  if (!pc) newPeer();
  await pc.setRemoteDescription({ type: 'offer', sdp });
  const ans = await pc.createAnswer();
  await pc.setLocalDescription(ans);
  sig({ t: 'answer', sdp: ans.sdp });
}

const ctlOpen = () => ctl && ctl.readyState === 'open';
function send(o) { if (ctlOpen()) ctl.send(JSON.stringify(o)); else sig(o); }

let lastBytes = 0, lastT = 0;
async function updateStats() {
  if (!pc || !mirroring) { $('#statsText').textContent = ''; return; }
  const r = await pc.getStats(); let fps = 0, bytes = 0, w = 0, h = 0, rtt = null, relay = false, pair = null;
  r.forEach((s) => {
    if (s.type === 'inbound-rtp' && s.kind === 'video') { fps = s.framesPerSecond || 0; bytes = s.bytesReceived; w = s.frameWidth; h = s.frameHeight; }
    if (s.type === 'candidate-pair' && (s.nominated || s.selected) && s.state === 'succeeded') pair = s;
  });
  if (pair) { rtt = pair.currentRoundTripTime; const lc = r.get(pair.localCandidateId); relay = lc && lc.candidateType === 'relay'; }
  const now = performance.now(); const kbps = lastT ? Math.round((bytes - lastBytes) * 8 / (now - lastT)) : 0;
  lastBytes = bytes; lastT = now;
  $('#statsText').textContent = w ? `${w}×${h} · ${Math.round(fps)} fps · ${kbps} kbps${rtt != null ? ' · ' + Math.round(rtt * 1000) + ' ms' : ''}${relay ? ' · relay' : ''}` : '';
}

// ------------------------------------------------------------------ messages from the phone
let phone = {};
function onCtl(m) {
  switch (m.t) {
    case 'cmd': runCmd(m.cmd || {}); break;
    case 'status': onStatus(m); break;
    case 'toast': toast(m.msg, m.ok ? 'ok' : 'bad'); break;
    case 'apps': renderApps(m.list || []); break;
    case 'fs-list': renderFolder(m.files || []); syncFolder(m.files || []); break;
    case 'file-offer': fileOffer(m); break;
    case 'gdoc': openUrl(m.url); toast(`Opened the Google version of “${m.name}”`, 'ok'); break;
  }
}

function onStatus(m) {
  phone = m;
  $('#deviceName').textContent = m.device || 'Phone';
  setMirroring(!!m.mirroring);
  const hint = $('#controlHint');
  if (mirroring && !m.control) {
    hint.textContent = m.controlService ? 'View only: switch on “Allow PC control” on the phone to use the mouse.' : 'View only: turn on “TeachLink PC control” in the phone’s Accessibility settings.';
    hint.classList.add('show');
  } else hint.classList.remove('show');
}

// ------------------------------------------------------------------ views
let view = 'home';
function setView(v) {
  view = v;
  $('#viewHome').classList.toggle('hidden', v !== 'home');
  $('#viewPlayer').classList.toggle('hidden', v !== 'player');
  $('#viewFile').classList.toggle('hidden', v !== 'file');
  $('#viewMirror').classList.toggle('hidden', v !== 'mirror');
  $$('.tb[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  $('#btnMirror').classList.toggle('on', v === 'mirror');
  if (v === 'mirror') $('#mirrorOverlay').focus();
}
$$('.tb[data-view]').forEach((b) => b.onclick = () => setView(b.dataset.view));

// ------------------------------------------------------------------ the Firefox add-on (optional but recommended)
let ext = null;
window.addEventListener('message', (e) => {
  if (e.source !== window || !e.data || e.data.tl !== 'from-ext') return;
  const m = e.data.msg;
  if (m.t === 'ext-hello') { ext = m; $('#extNote').textContent = `Firefox add-on ${m.version} connected: the phone can also control other tabs.`; }
  else if (m.t === 'pc-event') send({ t: 'pc', ev: m.ev });
  else if (m.t === 'local') runLocal(m.cmd); // the add-on says the TeachLink tab is in front
  else if (m.t === 'toast') toast(m.msg, m.kind || '');
  else if (m.t === 'cache-has-reply') { const r = cacheWait.get(m.req); if (r) { cacheWait.delete(m.req); r(m.have || []); } }
  else if (m.t === 'file-stored') onStored(m);
});
function toExt(msg) { window.postMessage({ tl: 'to-ext', msg }, '*'); }
setTimeout(() => { if (!ext) $('#extNote').textContent = 'Tip: install the TeachLink Firefox add-on (USB kit) so the phone can scroll, type and use the camera in other tabs too.'; }, 2500);

// ------------------------------------------------------------------ commands from the phone
function runCmd(c) {
  switch (c.c) {
    case 'open': openUrl(c.url); break;
    case 'yt': ytCmd(c); break;
    case 'blank': $('#blank').classList.toggle('hidden', !c.on); break;
    case 'laser': laser(c.x, c.y, c.on); if (ext && document.hidden) toExt({ t: 'cmd', cmd: c }); break;
    case 'mouse': if (ext && document.hidden) toExt({ t: 'cmd', cmd: c }); else localMouse.handle(c); break;
    case 'draw': if (ext && document.hidden) toExt({ t: 'cmd', cmd: c }); else draw.handle(c); break;
    case 'view': setView(c.v === 'media' ? (yt ? 'player' : 'file') : c.v); break;
    case 'camera':
      if (ext) toExt({ t: 'cmd', cmd: c });
      else send({ t: 'pc', ev: { kind: 'camera', error: 'The class camera needs the TeachLink Firefox add-on from the USB kit.' } });
      break;
    case 'go':
      if (ext) toExt({ t: 'cmd', cmd: c }); else openUrl(toUrl(c.text));
      break;
    case 'lock':
      if (ext) toExt({ t: 'cmd', cmd: c });
      else toast('Class lock needs the TeachLink Firefox add-on.', 'bad', 6000);
      break;
    case 'import':
    case 'follow': case 'tab': case 'scroll': case 'zoom': case 'type': case 'key': case 'click': case 'find': case 'media':
      // Other tabs are the add-on's job; the TeachLink tab handles its own content.
      if (ext && (document.hidden || c.c === 'follow' || (c.c === 'tab' && c.op !== 'fullscreen'))) toExt({ t: 'cmd', cmd: c });
      else runLocal(c);
      break;
  }
}

// Words typed from the phone while no box is selected act like the address bar.
let addr = '';
function toUrl(text) {
  const t = (text || '').trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t)) return 'https://' + t;
  return 'https://www.google.com/search?q=' + encodeURIComponent(t);
}

// Phone touchpad -> pointer on this page (other tabs: the add-on draws it there).
const localMouse = window.TLMouse({ openTab: (url) => openUrl(url), nav: () => setView('home') });

function runLocal(c) {
  switch (c.c) {
    case 'mouse': localMouse.handle(c); break;
    case 'draw': draw.handle(c); break;
    case 'scroll':
      if (view === 'file' && pdfDoc && +c.dy) { c.dy > 0 ? pdfGo(1) : pdfGo(-1); }
      else if (view === 'file') $('#fileBox').scrollBy({ top: (+c.dy || 0) * innerHeight * 0.15, left: (+c.dx || 0) * innerWidth * 0.15, behavior: 'smooth' });
      else if (view === 'player') ytCmd({ op: c.dy > 0 ? 'vol' : 'vol', v: c.dy > 0 ? -10 : 10 });
      break;
    case 'zoom': mediaCmd(c.op === 'out' ? 'zoomout' : c.op === 'reset' ? 'zoomreset' : 'zoomin'); break;
    case 'media': mediaCmd(c.op); break;
    case 'tab':
      if (c.op === 'fullscreen') togglePresent();
      else if (c.op === 'home') setView('home');
      else if (!ext) toast('Install the TeachLink Firefox add-on to control other tabs.', '', 5000);
      break;
    case 'type': {
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) { el.setRangeText(c.text, el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new Event('input', { bubbles: true })); }
      else { addr += c.text || ''; toast('🔎 ' + addr + ' · press ⏎ on the phone to go', 'ok', 8000); }
      break;
    }
    case 'key': {
      const el = document.activeElement, box = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
      if (!box && addr && c.key === 'Enter') { openUrl(toUrl(addr)); addr = ''; break; }
      if (!box && addr && c.key === 'Backspace') { addr = addr.slice(0, -1); if (addr) toast('🔎 ' + addr, 'ok', 8000); break; }
      if (box && c.key === 'Backspace') { document.execCommand('delete'); break; }
      if (box && c.key === 'Enter' && el.form) { el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit(); break; }
      if (c.key === 'Enter' && view === 'player') ytCmd({ op: 'toggle' });
      break;
    }
    case 'follow': if (c.op === 'url') openUrl(c.url); break;
  }
}

function openUrl(url) {
  if (!/^https?:\/\//i.test(url || '')) return;
  if (ext) { toExt({ t: 'cmd', cmd: { c: 'open', url } }); return; }
  const w = window.open(url, '_blank');
  if (!w) toast('Firefox blocked the new tab.', 'bad', 15000, { label: 'Open it', run: () => window.open(url, '_blank') });
}

// ------------------------------------------------------------------ YouTube (big classroom player)
let yt = null, ytApi = null, ytVol = 80;
function loadYtApi() {
  if (ytApi) return ytApi;
  ytApi = new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytApi = null; toast('YouTube needs internet on this PC.', 'bad'); };
    document.head.append(s);
  });
  return ytApi;
}
async function ytCmd(c) {
  if (c.op === 'load') {
    setView('player');
    const YT = await loadYtApi();
    const start = Math.max(0, c.start | 0);
    if (yt && yt.loadVideoById) { yt.loadVideoById({ videoId: c.id, startSeconds: start }); return; }
    yt = new YT.Player('ytPlayer', {
      videoId: c.id,
      playerVars: { autoplay: 1, start, rel: 0, playsinline: 1, modestbranding: 1 },
      events: {
        onReady: (e) => { e.target.setVolume(ytVol); e.target.playVideo(); },
        onError: () => { toast('This video can’t play inside TeachLink; opening it on YouTube.', '', 5000); openUrl(`https://www.youtube.com/watch?v=${c.id}&t=${start}s`); },
      },
    });
    return;
  }
  if (!yt || !yt.getPlayerState) return;
  setView('player');
  switch (c.op) {
    case 'play': yt.playVideo(); break;
    case 'pause': yt.pauseVideo(); break;
    case 'toggle': yt.getPlayerState() === 1 ? yt.pauseVideo() : yt.playVideo(); break;
    case 'rel': yt.seekTo(Math.max(0, yt.getCurrentTime() + (c.v || 0)), true); break;
    case 'seek': yt.seekTo(c.v || 0, true); break;
    case 'vol': ytVol = Math.max(0, Math.min(100, ytVol + (c.v || 0))); yt.unMute(); yt.setVolume(ytVol); toast(`Volume ${ytVol}%`, '', 1200); break;
    case 'mute': yt.isMuted() ? yt.unMute() : yt.mute(); break;
    case 'cc': try { const on = yt.getOptions('captions').length; on ? yt.unloadModule('captions') : yt.loadModule('captions'); } catch { yt.loadModule('captions'); } break;
  }
}

// ------------------------------------------------------------------ files from the phone
const incoming = new Map();
function onBulk(data) {
  if (typeof data === 'string') {
    const m = JSON.parse(data);
    if (m.t === 'file-begin') incoming.set(m.xid, { ...m, parts: [], got: 0 });
    else if (m.t === 'file-end') { const f = incoming.get(m.xid); incoming.delete(m.xid); if (f) fileDone(f); }
    else if (m.t === 'file-cancel') { incoming.delete(m.xid); toast('File transfer stopped: ' + (m.why || ''), 'bad'); }
    return;
  }
  const dv = new DataView(data); const xid = dv.getInt32(0);
  const f = incoming.get(xid); if (!f) return;
  f.parts.push(data.slice(4)); f.got += data.byteLength - 4;
  if (f.size > 4e6 && f.parts.length % 64 === 0) $('#fileLabel').textContent = `${f.name} · ${Math.round(100 * f.got / f.size)}%`;
}

const OFFICE = { doc: 'w', docx: 'w', xls: 'x', xlsx: 'x', ppt: 'p', pptx: 'p' };
let lastFile = null; const gallery = []; let galleryIdx = -1;

function fileDone(f) {
  const blob = new Blob(f.parts, { type: f.mime || 'application/octet-stream' });
  // With the add-on: keep every file on the USB (Downloads/TeachLink/Shared) and open it in its own tab.
  if (ext && ext.files && ['show', 'sync', 'download'].includes(f.purpose)) { keepFile(blob, f); return; }
  if (f.purpose === 'download') { saveBlob(blob, f.name); toast(`Saved “${f.name}” to the USB Downloads folder`, 'ok'); return; }
  if (f.purpose && f.purpose.startsWith('import-')) { importData(f.purpose.slice(7), blob, f.name); return; }
  showFile(blob, f.name, f.mime);
}

// ------------------------------------------------------------------ files kept on the USB (add-on)
const cacheWait = new Map(); let cacheReq = 1;
function cacheHas(items) {
  return new Promise((ok) => {
    const req = cacheReq++; cacheWait.set(req, ok);
    toExt({ t: 'cache-has', req, items: items.map((f) => ({ name: f.name, size: f.size })) });
    setTimeout(() => { if (cacheWait.delete(req)) ok([]); }, 8000);
  });
}
async function keepFile(blob, f) {
  const office = OFFICE[ext_(f.name)];
  const open = f.purpose === 'show' && !office;
  toExt({ t: 'file-store', name: f.name, size: f.size, mime: f.mime || blob.type, purpose: f.purpose, open, buffer: await blob.arrayBuffer() });
  if (f.purpose === 'show' && office) officeFile(blob, f.name, office);  // Word/Excel/PowerPoint: Google version (or PC Office) in a new tab
  if (f.purpose === 'download') toast(`Saved “${f.name}” to the USB (Downloads/TeachLink/Shared)`, 'ok');
}
function onStored(m) {
  if (m.purpose === 'sync' && syncing && syncing.name === m.name) { clearTimeout(syncing.timer); syncing = null; nextSync(); }
}
// The phone asks first whether this PC already has the file; if so it opens from the USB copy.
async function fileOffer(m) {
  let have = false;
  if (ext && ext.files) have = !!(await cacheHas([m]))[0];
  send({ t: 'file-have', xid: m.xid, have });
  if (!have) return;
  const office = OFFICE[ext_(m.name)];
  if (office) officeFile(null, m.name, office);
  else { toExt({ t: 'open-cached', name: m.name, size: m.size }); toast(`Opened “${m.name}” from the USB`, 'ok', 2500); }
}
// Copy the phone's shared folder (the Google Drive "TeachLink" folder) to the USB, one file at a time.
const syncList = []; let syncing = null, syncAsked = 0;
async function syncFolder(files) {
  if (!ext || !ext.files || !files.length) return;
  const have = await cacheHas(files);
  const directLink = bulk && bulk.readyState === 'open';
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (have[i] || syncList.some((q) => q.name === f.name) || (syncing && syncing.name === f.name)) continue;
    if (!directLink && f.size > 25e6) continue;  // through the internet server only up to 25 MB
    syncList.push(f);
  }
  nextSync();
}
function nextSync() {
  if (syncing || !syncList.length) return;
  const f = syncList.shift();
  syncing = { name: f.name, timer: setTimeout(() => { syncing = null; nextSync(); }, 5 * 60 * 1000) };
  send({ t: 'fs-get', name: f.name, purpose: 'sync' });
}
// Check the phone folder again now and then, so new Drive files arrive on their own.
setInterval(() => { if (ext && ext.files && welcomed && !syncing && !syncList.length) send({ t: 'fs-list' }); }, 60000);

function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function ext_(name) { return (name.split('.').pop() || '').toLowerCase(); }

function showFile(blob, name, mime) {
  lastFile = { blob, name, mime };
  pdfDoc = null; zoom = 1;
  const box = $('#fileBox'); box.innerHTML = ''; $('#fileLabel').textContent = name;
  const e = ext_(name);
  const off = OFFICE[e];
  setView('file');
  if (off) return officeFile(blob, name, off);
  if (mime.startsWith('image/')) {
    const url = URL.createObjectURL(blob); gallery.push({ url, name }); galleryIdx = gallery.length - 1; showImage();
  } else if (mime.startsWith('video/') || mime.startsWith('audio/')) {
    const v = document.createElement('video'); v.src = URL.createObjectURL(blob); v.controls = true; v.autoplay = true; box.append(v);
    if (mime.startsWith('audio/')) { v.style.width = '70%'; v.poster = 'icon.svg'; }
  } else if (mime === 'application/pdf' || e === 'pdf') {
    openPdf(blob);
  } else if (mime.startsWith('text/') || ['txt', 'md', 'csv', 'json'].includes(e)) {
    blob.text().then((t) => { const p = document.createElement('pre'); p.textContent = t; box.append(p); });
  } else {
    card(name, 'This file type can’t be shown in the browser.', [['💾 Save to USB', () => saveBlob(blob, name)]]);
  }
}

function card(title, text, buttons) {
  const box = $('#fileBox'); box.innerHTML = '';
  const c = document.createElement('div'); c.className = 'filecard';
  c.innerHTML = '<h2></h2><p class="muted"></p><div></div>';
  c.querySelector('h2').textContent = title; c.querySelector('p').textContent = text;
  for (const [label, fn] of buttons) { const b = document.createElement('button'); b.className = 'btn primary'; b.textContent = label; b.onclick = fn; c.lastChild.append(b); }
  box.append(c);
}

/** Word/Excel/PowerPoint: the PC's own Office if wanted and installed, else the Google version. */
function officeFile(blob, name, kind) {
  const appName = { w: 'Word', x: 'Excel', p: 'PowerPoint' }[kind];
  const gName = { w: 'Google Docs', x: 'Google Sheets', p: 'Google Slides' }[kind];
  const hasLocal = officeHere.includes(kind);
  const mode = phone.officeMode || 'auto';
  const useLocal = hasLocal && (mode === 'local' || (mode === 'auto' && kind !== 'p'));
  const local = () => { if (!blob) { toast(`“${name}” is in Downloads/TeachLink/Shared on the USB`, 'ok'); return; } saveBlob(blob, name); card(name, `Opening in ${appName} on this PC. (The phone can’t control ${appName}.)`, [[`Use ${gName} instead`, google]]); };
  const google = () => { send({ t: 'gdoc', name }); card(name, `Opening as ${gName}… (needs Google Drive connected in TeachLink)`, hasLocal ? [[`Open in ${appName} instead`, local]] : []); };
  useLocal ? local() : google();
}

function showImage() {
  const g = gallery[galleryIdx]; if (!g) return;
  const box = $('#fileBox'); box.innerHTML = '';
  const i = new Image(); i.src = g.url; i.style.transform = `scale(${zoom})`; box.append(i);
  $('#fileLabel').textContent = `${g.name} (${galleryIdx + 1}/${gallery.length})`;
}

// PDF viewer (pdf.js, loaded only when needed)
let pdfjs = null, pdfDoc = null, pdfPage = 1, zoom = 1;
async function openPdf(blob) {
  if (!pdfjs) { pdfjs = await import('./vendor/pdf.min.mjs'); pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', location.href).href; }
  pdfDoc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  pdfPage = 1; renderPdf();
}
async function renderPdf() {
  if (!pdfDoc) return;
  const page = await pdfDoc.getPage(pdfPage);
  const box = $('#fileBox'); const base = page.getViewport({ scale: 1 });
  const fit = Math.min(box.clientWidth / base.width, box.clientHeight / base.height) * zoom;
  const vp = page.getViewport({ scale: fit * devicePixelRatio });
  const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
  c.style.width = vp.width / devicePixelRatio + 'px'; c.style.height = vp.height / devicePixelRatio + 'px';
  await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  box.innerHTML = ''; box.append(c);
  $('#fileLabel').textContent = `${lastFile.name} · page ${pdfPage}/${pdfDoc.numPages}`;
}
function pdfGo(d) { if (!pdfDoc) return; pdfPage = Math.max(1, Math.min(pdfDoc.numPages, pdfPage + d)); renderPdf(); }

function mediaCmd(op) {
  const v = $('#fileBox video');
  if (view === 'player') { if (op === 'next' || op === 'prev') ytCmd({ op: 'rel', v: op === 'next' ? 30 : -30 }); if (op === 'play' || op === 'pause') ytCmd({ op }); return; }
  switch (op) {
    case 'next': case 'prev': {
      const d = op === 'next' ? 1 : -1;
      if (pdfDoc) pdfGo(d);
      else if (gallery.length && $('#fileBox img')) { galleryIdx = (galleryIdx + d + gallery.length) % gallery.length; showImage(); }
      else if (v) v.currentTime += d * 10;
      break;
    }
    case 'play': v && v.play(); break;
    case 'pause': v && v.pause(); break;
    case 'zoomin': zoom = Math.min(4, zoom * 1.25); pdfDoc ? renderPdf() : showImageIfAny(); break;
    case 'zoomout': zoom = Math.max(0.3, zoom / 1.25); pdfDoc ? renderPdf() : showImageIfAny(); break;
    case 'zoomreset': zoom = 1; pdfDoc ? renderPdf() : showImageIfAny(); break;
  }
}
function showImageIfAny() { if ($('#fileBox img')) showImage(); }
$$('#fileBar [data-media]').forEach((b) => b.onclick = () => mediaCmd(b.dataset.media));
$('#fileSave').onclick = () => lastFile && saveBlob(lastFile.blob, lastFile.name);

// Browser data from GeckoBrowser (bookmarks, history, passwords) goes to the add-on.
async function importData(kind, blob, name) {
  const text = await blob.text();
  if (kind === 'logins') {
    saveBlob(new Blob([text], { type: 'text/csv' }), 'TeachLink-passwords-import.csv');
    card('Import your passwords', 'Firefox lets only you import passwords. Open Firefox menu ☰ → Passwords → ⋯ → Import from a File, and pick “TeachLink-passwords-import.csv” in the USB Downloads folder. The file is wiped when Firefox closes.', []);
    setView('file');
    return;
  }
  if (!ext) { toast('Importing bookmarks/history needs the TeachLink Firefox add-on.', 'bad', 8000); return; }
  toExt({ t: 'cmd', cmd: { c: 'import', kind, name, text } });
}

// ------------------------------------------------------------------ laser pointer + blank
let laserTimer = 0;
function laser(x, y, on) {
  const l = $('#laser');
  if (!on) { l.style.opacity = 0; return; }
  l.classList.remove('hidden'); l.style.opacity = 1;
  l.style.left = (x * innerWidth) + 'px'; l.style.top = (y * innerHeight) + 'px';
  clearTimeout(laserTimer); laserTimer = setTimeout(() => (l.style.opacity = 0), 2000);
}

// ------------------------------------------------------------------ phone screen (mirroring + control)
let mirroring = false, viewOnly = false, keyboardOn = true, rotation = 0, actualSize = false;
function setMirroring(on) {
  mirroring = on;
  $('#mirrorWaiting').classList.toggle('hidden', on);
  if (on && view !== 'mirror' && wantMirror) setView('mirror');
}
let wantMirror = false;
function mirrorHint() { if (!ctlOpen() && restarts > 3) toast('Screen mirroring needs a direct link: put the PC and phone on the same Wi-Fi or hotspot. Commands still work.', 'bad', 7000); }
$('#btnMirror').onclick = () => { mirrorHint(); wantMirror = true; setView('mirror'); if (!mirroring) send({ t: 'mirror', on: true }); };
$('#mStop').onclick = () => { wantMirror = false; send({ t: 'mirror', on: false }); setView('home'); };
$$('#mirrorBar [data-global]').forEach((b) => b.onclick = () => input({ k: 'global', a: b.dataset.global }));
$('#mKeyboard').onclick = (e) => { keyboardOn = !keyboardOn; e.currentTarget.classList.toggle('on', keyboardOn); toast(keyboardOn ? 'Typing goes to the phone' : 'Typing stays on the PC', '', 1500); };
$('#mKeyboard').classList.add('on');
$('#mSound').onclick = (e) => { const v = $('#mirrorVideo'); v.muted = !v.muted; e.currentTarget.textContent = v.muted ? '🔇' : '🔊'; };
$('#mRotate').onclick = () => { rotation = (rotation + 90) % 360; $('#mirrorVideo').style.transform = `rotate(${rotation}deg)`; };
$('#mZoom').onclick = () => { actualSize = !actualSize; $('#mirrorVideo').style.objectFit = actualSize ? 'none' : 'contain'; };
$('#mViewOnly').onclick = (e) => { viewOnly = !viewOnly; e.currentTarget.classList.toggle('on', viewOnly); $('#mirrorOverlay').classList.toggle('viewonly', viewOnly); };
$('#mShot').onclick = () => {
  const v = $('#mirrorVideo'); if (!v.videoWidth) return;
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  c.toBlob((b) => { saveBlob(b, `phone-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`); toast('Screenshot saved to the USB', 'ok'); });
};

function input(o) { if (!viewOnly) send({ t: 'in', ...o }); }

/** Where a mouse position lands on the phone picture (0..1), allowing for letterboxing and rotation. */
function toPhone(ev) {
  const v = $('#mirrorVideo'); const r = v.getBoundingClientRect();
  const vw = v.videoWidth, vh = v.videoHeight; if (!vw) return null;
  const rot = rotation % 180 !== 0;
  const cw = rot ? r.height : r.width, ch = rot ? r.width : r.height;
  const s = actualSize ? 1 : Math.min(cw / vw, ch / vh);
  let x = ev.clientX - (r.left + r.width / 2), y = ev.clientY - (r.top + r.height / 2);
  const a = -rotation * Math.PI / 180; [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const nx = x / (vw * s) + 0.5, ny = y / (vh * s) + 0.5;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  return [Math.round(nx * 10000) / 10000, Math.round(ny * 10000) / 10000];
}

const ov = $('#mirrorOverlay');
let down = null, longTimer = 0;
ov.addEventListener('pointerdown', (e) => {
  ov.focus();
  if (e.button === 2) { input({ k: 'global', a: 'back' }); return; }
  if (e.button === 1) { e.preventDefault(); input({ k: 'global', a: 'home' }); return; }
  const p = toPhone(e); if (!p) return;
  ov.setPointerCapture(e.pointerId);
  down = { p, t: performance.now(), pts: [p], x: e.clientX, y: e.clientY, long: false };
  longTimer = setTimeout(() => { if (down && down.pts.length < 3) { down.long = true; input({ k: 'long', x: p[0], y: p[1] }); } }, 550);
});
ov.addEventListener('pointermove', (e) => {
  if (!down) return; const p = toPhone(e); if (!p) return;
  if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) { clearTimeout(longTimer); }
  const last = down.pts[down.pts.length - 1];
  if (Math.abs(p[0] - last[0]) + Math.abs(p[1] - last[1]) > 0.004 && down.pts.length < 60) down.pts.push(p);
});
ov.addEventListener('pointerup', (e) => {
  clearTimeout(longTimer); if (!down) return;
  const d = down; down = null; if (d.long) return;
  const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6;
  if (!moved) input({ k: 'tap', x: d.p[0], y: d.p[1] });
  else input({ k: 'swipe', pts: d.pts, ms: Math.min(2000, Math.max(80, performance.now() - d.t)) });
});
ov.addEventListener('contextmenu', (e) => e.preventDefault());
let wheelAt = 0;
ov.addEventListener('wheel', (e) => {
  e.preventDefault(); const now = performance.now(); if (now - wheelAt < 220) return; wheelAt = now;
  const p = toPhone(e); if (p) input({ k: 'wheel', x: p[0], y: p[1], dy: Math.sign(e.deltaY) });
}, { passive: false });

// Keyboard: printable text is batched; special keys are sent as keys.
let textBuf = '', textTimer = 0;
const SPECIAL = new Set(['Backspace', 'Delete', 'Enter', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape']);
function flushText() { if (textBuf) { input({ k: 'text', s: textBuf }); textBuf = ''; } }
ov.addEventListener('keydown', (e) => {
  if (!keyboardOn || view !== 'mirror') return;
  if (e.key === 'F11' || (e.key === 'f' && e.ctrlKey)) return;
  if ((e.ctrlKey || e.metaKey) && 'acxz'.includes(e.key.toLowerCase())) { e.preventDefault(); flushText(); input({ k: 'key', key: e.key.toLowerCase(), ctrl: true }); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return; // handled by the paste event (sends the PC clipboard)
  if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault(); textBuf += e.key; clearTimeout(textTimer); textTimer = setTimeout(flushText, 60); return;
  }
  if (SPECIAL.has(e.key)) { e.preventDefault(); flushText(); input({ k: 'key', key: e.key, shift: e.shiftKey }); }
});
ov.addEventListener('paste', (e) => {
  const t = e.clipboardData && e.clipboardData.getData('text'); if (t) { e.preventDefault(); flushText(); input({ k: 'text', s: t }); }
});

// ------------------------------------------------------------------ apps launcher
$('#btnApps').onclick = () => { togglePanel('#appsPanel'); send({ t: 'apps' }); };
function renderApps(list) {
  const g = $('#appsGrid'); g.innerHTML = '';
  if (!list.length) g.innerHTML = '<p class="muted">No apps allowed yet. Tick apps in TeachLink → More.</p>';
  for (const a of list) {
    const b = document.createElement('button'); b.className = 'app';
    if (a.icon) { const i = new Image(); i.src = a.icon; b.append(i); }
    b.append(a.label);
    b.onclick = () => { send({ t: 'launch', pkg: a.pkg }); togglePanel(null); wantMirror = true; setView('mirror'); if (!mirroring) send({ t: 'mirror', on: true }); };
    g.append(b);
  }
}

// ------------------------------------------------------------------ phone folder
$('#btnFolder').onclick = () => { togglePanel('#folderPanel'); send({ t: 'fs-list' }); };
function renderFolder(files) {
  const ul = $('#folderList'); ul.innerHTML = '';
  if (!files.length) ul.innerHTML = '<li class="muted">The phone folder is empty.</li>';
  for (const f of files) {
    const li = document.createElement('li');
    const n = document.createElement('span'); n.className = 'name'; n.textContent = f.name; n.title = `${f.name} · ${size(f.size)}`;
    const dl = document.createElement('button'); dl.textContent = '⬇'; dl.title = 'Save to USB'; dl.onclick = () => send({ t: 'fs-get', name: f.name });
    const del = document.createElement('button'); del.textContent = '🗑'; del.title = 'Delete from phone';
    del.onclick = () => { if (confirm(`Delete “${f.name}” from the phone?`)) send({ t: 'fs-del', name: f.name }); };
    li.append(n, dl, del); ul.append(li);
  }
}
function size(b) { return b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; }
function togglePanel(sel) {
  for (const p of ['#appsPanel', '#folderPanel']) $(p).classList.toggle('hidden', p !== sel || !$(p).classList.contains('hidden'));
}
$$('[data-close]').forEach((b) => b.onclick = () => togglePanel(null));

// Upload: PC -> phone over the bulk channel, with back-pressure so memory stays low.
let upId = 1;
async function upload(files) {
  if (!bulk || bulk.readyState !== 'open') return uploadRelay(files);
  for (const file of files) {
    const xid = upId++;
    bulk.send(JSON.stringify({ t: 'up-begin', xid, name: file.name, size: file.size }));
    const CH = 16384; let off = 0;
    while (off < file.size) {
      if (bulk.bufferedAmount > 4 << 20) await new Promise((r) => { bulk.onbufferedamountlow = r; });
      const chunk = await file.slice(off, off + CH).arrayBuffer();
      const frame = new Uint8Array(4 + chunk.byteLength); new DataView(frame.buffer).setInt32(0, xid); frame.set(new Uint8Array(chunk), 4);
      bulk.send(frame.buffer); off += chunk.byteLength;
      if (off % (CH * 32) === 0) $('#upProgress').textContent = `Sending ${file.name}: ${Math.round(100 * off / file.size)}%`;
    }
    bulk.send(JSON.stringify({ t: 'up-end', xid }));
    $('#upProgress').textContent = `Sent ${file.name}`;
  }
}
// No direct link (internet mode without TURN): send through the server in base64 pieces, max 25 MB.
async function uploadRelay(files) {
  if (!ws || ws.readyState !== 1 || !welcomed) { toast('Not connected yet', 'bad'); return; }
  for (const file of files) {
    if (file.size > 25 * 1048576) { toast(`“${file.name}” is over 25 MB. Big files need a direct link (same Wi-Fi or hotspot).`, 'bad', 6000); continue; }
    const xid = upId++;
    sig({ t: 'up-begin', xid, name: file.name, size: file.size });
    const CH = 96 * 1024; let off = 0;
    while (off < file.size) {
      while (ws.bufferedAmount > 2 << 20) await new Promise((r) => setTimeout(r, 100));
      const u8 = new Uint8Array(await file.slice(off, off + CH).arrayBuffer());
      let bin = ''; for (let i = 0; i < u8.length; i += 8192) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
      sig({ t: 'up-chunk', xid, d: btoa(bin) }); off += u8.length;
      $('#upProgress').textContent = `Sending ${file.name}: ${Math.round(100 * off / file.size)}%`;
    }
    sig({ t: 'up-end', xid });
    $('#upProgress').textContent = `Sent ${file.name}`;
  }
}
$('#uploadInput').onchange = (e) => { upload([...e.target.files]); e.target.value = ''; };
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; $('#dropHint').classList.remove('hidden'); } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropHint').classList.add('hidden'); } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('#dropHint').classList.add('hidden'); if (e.dataTransfer.files.length) upload([...e.dataTransfer.files]); });

// ------------------------------------------------------------------ drawing on screen
// Drawing: PC mouse (Draw button) and the phone's draw pad share one layer with pen, marker,
// box, circle, arrow, line and eraser.
const draw = window.TLDraw({ parent: $('#stage'), z: 12 });
const pen = { on: false };
function setPen(on) {
  pen.on = on; draw.setMouse(on);
  $('#penBar').classList.toggle('hidden', !on); $('#btnPen').classList.toggle('on', on);
  if (!on) { draw.clear(); draw.setBoard(''); draw.show(false); }
}
$('#btnPen').onclick = () => setPen(!pen.on);
$('#penDone').onclick = () => setPen(false);
$('#penClear').onclick = () => draw.clear();
$('#penUndo').onclick = () => draw.undo();
const BOARDS = [['', 'Drawing over the screen'], ['#ffffff', 'White board'], ['#fdf6e3', 'Cream board'], ['#e8f5e9', 'Mint board'],
  ['#e3f2fd', 'Sky board'], ['#fce4ec', 'Rose board'], ['#f1f5f9', 'Grey board']];
$('#penBoard').onclick = () => {
  const i = (BOARDS.findIndex(([c]) => c === draw.board()) + 1) % BOARDS.length;
  draw.setBoard(BOARDS[i][0]); toast(BOARDS[i][1], '', 1200);
};
$('#penThick').onclick = () => { const st = draw.style; st.width = st.width === 5 ? 12 : st.width === 12 ? 2 : 5; toast(`Thickness ${st.width}`, '', 1000); };
$$('#penBar [data-color]').forEach((el) => el.onclick = () => (draw.style.color = el.dataset.color));
$$('#penBar [data-tool]').forEach((el) => el.onclick = () => {
  draw.style.tool = el.dataset.tool;
  $$('#penBar [data-tool]').forEach((x) => x.classList.toggle('on', x === el));
});
addEventListener('resize', () => { if (pdfDoc) renderPdf(); });

// ------------------------------------------------------------------ presentation mode
function togglePresent() {
  if (!document.fullscreenElement) { document.documentElement.requestFullscreen().catch(() => {}); document.body.classList.add('present'); }
  else { document.exitFullscreen(); }
}
document.addEventListener('fullscreenchange', () => document.body.classList.toggle('present', !!document.fullscreenElement));
$('#btnPresent').onclick = togglePresent;
let barTimer = 0;
addEventListener('mousemove', (e) => {
  if (!document.body.classList.contains('present')) return;
  if (e.clientY < 60) { document.body.classList.add('show-bar'); clearTimeout(barTimer); barTimer = setTimeout(() => document.body.classList.remove('show-bar'), 2500); }
});
addEventListener('keydown', (e) => {
  if (view === 'mirror' && keyboardOn && document.activeElement === ov) return;
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'f' || e.key === 'F') togglePresent();
  if (e.key === 'p' || e.key === 'P') setPen(!pen.on);
  if (e.key === 'b' || e.key === 'B') $('#blank').classList.toggle('hidden');
  if (view === 'file' && (e.key === 'ArrowRight' || e.key === 'PageDown')) mediaCmd('next');
  if (view === 'file' && (e.key === 'ArrowLeft' || e.key === 'PageUp')) mediaCmd('prev');
});
$('#blank').onclick = () => $('#blank').classList.add('hidden');

$('#btnDisconnect').onclick = () => {
  if (!confirm('Disconnect from the phone?')) return;
  welcomed = false; if (ws) { ws.onclose = null; ws.close(); } if (pc) pc.close();
  waitScreen('Disconnected', 'Reload the page to connect again.');
};

// ------------------------------------------------------------------ pairing form
$('#pinForm').onsubmit = (e) => {
  e.preventDefault();
  const pin = $('#pinInput').value.replace(/\D/g, '');
  if (pin.length !== 6) { $('#pairError').textContent = 'The PIN has 6 digits'; return; }
  key = pin; $('#pairError').textContent = ''; if (!isDirect) room = null;
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  connect();
};

setView('home');
connect();
