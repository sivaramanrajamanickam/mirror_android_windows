// TeachLink Firefox add-on: carries out phone commands in real tabs.
'use strict';
const VERSION = browser.runtime.getManifest().version;
let viewerTab = null;   // the TeachLink page
let followTab = null;   // tab that copies what you do in GeckoBrowser ("Follow me")
let cameraTab = null;
// Class lock: tabs the teacher opened (from the phone) stay; any other new tab or window is closed.
const lock = { browsers: true, tabs: false };  // the USB launcher starts with the browser lock on
const allowedTabs = new Set();
function allowed(id) { return id === viewerTab || id === cameraTab || id === followTab || allowedTabs.has(id); }
browser.tabs.onCreated.addListener((t) => {
  if (!lock.tabs || allowed(t.id)) return;
  setTimeout(() => { if (!allowed(t.id)) browser.tabs.remove(t.id).then(() => toast('Class lock: a new tab was closed.', 'bad')).catch(() => {}); }, 300);
});
async function setLock(c) {
  if (typeof c.tabs === 'boolean') {
    lock.tabs = c.tabs;
    if (c.tabs) for (const t of await browser.tabs.query({})) allowedTabs.add(t.id); // tabs already open stay
  }
  if (typeof c.browsers === 'boolean') {
    try {
      const r = await fetch(`http://127.0.0.1:8770/lock?browsers=${c.browsers ? 1 : 0}`, { method: 'POST', headers: { 'X-TeachLink': '1' } });
      const j = await r.json(); lock.browsers = !!j.browsers;
      if (c.browsers) toast(j.closed ? `Class lock on: closed ${j.closed} other browser window(s).` : 'Class lock on: other browsers will be closed.', 'ok');
    } catch {
      lock.browsers = false;
      toast('Class lock needs TeachLink started with START_TEACHLINK on this PC (PowerShell was blocked here).', 'bad');
    }
  }
  pcEvent({ kind: 'lock', browsers: lock.browsers, tabs: lock.tabs });
}

function toUrl(text) {
  const t = (text || '').trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t)) return 'https://' + t;
  return 'https://www.google.com/search?q=' + encodeURIComponent(t);
}
function toViewer(msg) { if (viewerTab != null) browser.tabs.sendMessage(viewerTab, { to: 'viewer', msg }).catch(() => {}); }
function toast(msg, kind) { toViewer({ t: 'toast', msg, kind }); }
function pcEvent(ev) { toViewer({ t: 'pc-event', ev }); }

async function activeTab() {
  const win = viewerTab != null ? (await browser.tabs.get(viewerTab).catch(() => null))?.windowId : undefined;
  const [t] = await browser.tabs.query(win != null ? { active: true, windowId: win } : { active: true, currentWindow: true });
  return t;
}

browser.runtime.onMessage.addListener((m, sender) => {
  if (m.t === 'viewer-hello') { viewerTab = sender.tab.id; return Promise.resolve({ version: VERSION }); }
  if (m.t === 'from-viewer') { if (sender.tab) viewerTab = sender.tab.id; handle(m.msg); return; }
  if (m.t === 'open-tab' && /^https?:/i.test(m.url || '')) { browser.tabs.create({ url: m.url, active: true, windowId: sender.tab ? sender.tab.windowId : undefined }).then((t) => allowedTabs.add(t.id)); return; }
  if (m.t === 'nav' && sender.tab && ['back', 'forward', 'reload'].includes(m.op)) { tabOp(m.op); return; }
  if (m.t === 'go' && sender.tab && m.text) { browser.tabs.update(sender.tab.id, { url: toUrl(m.text) }); return; }
  if (m.t === 'camera-state') { pcEvent({ kind: 'camera', ...m.state }); return; }
  if (m.t === 'camera-front' && sender.tab) { return browser.tabs.update(sender.tab.id, { active: true }).then(() => true); }
  if (m.t === 'camera-ready-return') { if (m.returnTo != null) browser.tabs.update(m.returnTo, { active: true }).catch(() => {}); return; }
});

browser.tabs.onRemoved.addListener((id) => {
  allowedTabs.delete(id);
  if (id === viewerTab) viewerTab = null;
  if (id === followTab) followTab = null;
  if (id === cameraTab) { cameraTab = null; browser.storage.local.set({ rec: { video: false, photos: false } }); }
});

async function handle(msg) {
  if (msg.t !== 'cmd') return;
  const c = msg.cmd;
  try {
    switch (c.c) {
      case 'open': {
        const win = viewerTab != null ? (await browser.tabs.get(viewerTab)).windowId : undefined;
        const nt = await browser.tabs.create({ url: c.url, active: true, windowId: win }); allowedTabs.add(nt.id);
        break;
      }
      case 'tab': await tabOp(c.op); break;
      case 'go': {
        const t = await activeTab();
        if (!t || t.id === viewerTab) { const nt = await browser.tabs.create({ url: toUrl(c.text), active: true }); allowedTabs.add(nt.id); }
        else await browser.tabs.update(t.id, { url: toUrl(c.text) });
        break;
      }
      case 'zoom': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        const z = await browser.tabs.getZoom(t.id);
        await browser.tabs.setZoom(t.id, c.op === 'reset' ? 1 : c.op === 'set' ? Math.min(3, Math.max(0.3, c.v)) : Math.min(3, Math.max(0.3, z + (c.op === 'out' ? -0.1 : 0.1))));
        break;
      }
      case 'scroll': case 'type': case 'key': case 'click': case 'find': case 'media': case 'laser': case 'mouse': case 'draw': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        await browser.tabs.sendMessage(t.id, { cmd: c }).catch(() => toast('This page doesn’t allow remote control (browser or store pages).', 'bad'));
        break;
      }
      case 'follow': await follow(c); break;
      case 'import': await importData(c); break;
      case 'camera': await camera(c); break;
      case 'lock': await setLock(c); break;
    }
  } catch (e) { toast('Firefox: ' + e.message, 'bad'); }
}

async function tabOp(op) {
  const t = await activeTab(); if (!t) return;
  switch (op) {
    case 'back': if (t.id !== viewerTab) await browser.tabs.goBack(t.id); break;
    case 'forward': if (t.id !== viewerTab) await browser.tabs.goForward(t.id); break;
    case 'reload': if (t.id !== viewerTab) await browser.tabs.reload(t.id); break;
    case 'close': if (t.id !== viewerTab && t.id !== cameraTab) await browser.tabs.remove(t.id); break;
    case 'home': if (viewerTab != null) await browser.tabs.update(viewerTab, { active: true }); break;
    case 'next': case 'prev': {
      const tabs = (await browser.tabs.query({ windowId: t.windowId })).filter((x) => !x.pinned || x.id === viewerTab).sort((a, b) => a.index - b.index);
      const i = tabs.findIndex((x) => x.id === t.id);
      const n = tabs[(i + (op === 'next' ? 1 : -1) + tabs.length) % tabs.length];
      if (n) await browser.tabs.update(n.id, { active: true });
      break;
    }
    case 'fullscreen': {
      const w = await browser.windows.get(t.windowId);
      await browser.windows.update(w.id, { state: w.state === 'fullscreen' ? 'maximized' : 'fullscreen' });
      break;
    }
  }
}

// "Follow me": GeckoBrowser on the phone reports what you do; this tab does the same.
async function follow(c) {
  if (c.op === 'url') {
    if (followTab != null) await browser.tabs.update(followTab, { url: c.url, active: true }).catch(async () => { followTab = null; });
    if (followTab == null) {
      const win = viewerTab != null ? (await browser.tabs.get(viewerTab)).windowId : undefined;
      followTab = (await browser.tabs.create({ url: c.url, active: true, windowId: win })).id;
    }
    return;
  }
  if (followTab == null) return;
  if (c.op === 'zoom') { await browser.tabs.setZoom(followTab, Math.min(3, Math.max(0.3, c.v || 1))); return; }
  await browser.tabs.sendMessage(followTab, { cmd: c }).catch(() => {});
}

// ------------------------------------------------------------------ browser data from GeckoBrowser
async function importData(c) {
  if (c.kind === 'bookmarks') {
    const doc = new DOMParser().parseFromString(c.text, 'text/html');
    const root = await browser.bookmarks.create({ title: `From GeckoBrowser (${new Date().toLocaleDateString()})` });
    let n = 0;
    async function walk(dl, parentId) {
      for (const dt of dl.children) {
        if (dt.tagName !== 'DT') continue;
        const a = dt.querySelector(':scope > a'); const h3 = dt.querySelector(':scope > h3');
        if (a && /^https?:/i.test(a.href)) { await browser.bookmarks.create({ parentId, title: a.textContent || a.href, url: a.href }); n++; }
        else if (h3) {
          const f = await browser.bookmarks.create({ parentId, title: h3.textContent || 'Folder' });
          const sub = dt.querySelector(':scope > dl') || dt.nextElementSibling;
          if (sub && sub.tagName === 'DL') await walk(sub, f.id);
        }
      }
    }
    const top = doc.querySelector('dl'); if (top) await walk(top, root.id);
    toast(`Added ${n} bookmarks to “${root.title}”`, 'ok');
    pcEvent({ kind: 'import', what: 'bookmarks', count: n });
  } else if (c.kind === 'history') {
    let data; try { data = JSON.parse(c.text); } catch { toast('That history file is damaged', 'bad'); return; }
    const items = [];
    (function find(o) {
      if (Array.isArray(o)) o.forEach(find);
      else if (o && typeof o === 'object') {
        if (typeof o.url === 'string' && /^https?:/i.test(o.url)) items.push(o);
        Object.values(o).forEach((v) => typeof v === 'object' && find(v));
      }
    })(data);
    let n = 0;
    for (const it of items.slice(0, 5000)) {
      const when = Number(it.visitedAt || it.lastVisit || it.time || it.addedAt) || Date.now();
      await browser.history.addUrl({ url: it.url, title: it.title || undefined, visitTime: when }).then(() => n++).catch(() => {});
    }
    toast(`Added ${n} pages to Firefox history`, 'ok');
    pcEvent({ kind: 'import', what: 'history', count: n });
  }
}

// ------------------------------------------------------------------ class camera
async function camera(c) {
  if (['list', 'delete', 'delete-all'].includes(c.op)) { await files(c); return; }
  if ((c.op === 'off' || c.op === 'live-off') && (cameraTab == null || !(await browser.tabs.get(cameraTab).catch(() => null)))) { pcEvent({ kind: 'camera', recording: false, photos: false, live: false, on: false }); return; }
  const prev = await activeTab();
  // (Re)open the camera page in front if it isn't there, so Firefox can ask for the camera (tick "Remember").
  if (cameraTab != null && !(await browser.tabs.get(cameraTab).catch(() => null))) cameraTab = null;
  if (cameraTab == null) {
    cameraTab = (await browser.tabs.create({ url: browser.runtime.getURL('camera.html#tab'), pinned: true, active: true })).id;
    await new Promise((r) => setTimeout(r, 800));
  }
  const msg = { camera: c, returnTo: prev && prev.id !== cameraTab ? prev.id : viewerTab };
  for (let i = 0; i < 8; i++) {
    try { await browser.tabs.sendMessage(cameraTab, msg); return; } catch { await new Promise((r) => setTimeout(r, 400)); }
  }
  toast('The camera page didn’t start. Click the TeachLink camera button in Firefox’s toolbar.', 'bad');
}

async function recordings() {
  const items = await browser.downloads.search({ filenameRegex: 'TeachLink.Recordings', exists: true, orderBy: ['-startTime'], limit: 500 });
  return items.filter((d) => d.state === 'complete').map((d) => ({ id: String(d.id), name: d.filename.split(/[\\/]/).slice(-2).join('/'), size: d.fileSize }));
}

async function files(c) {
  if (c.op === 'delete' && c.file) { await browser.downloads.removeFile(+c.file).catch(() => {}); await browser.downloads.erase({ id: +c.file }); }
  if (c.op === 'delete-all') for (const f of await recordings()) { await browser.downloads.removeFile(+f.id).catch(() => {}); await browser.downloads.erase({ id: +f.id }); }
  const { rec } = await browser.storage.local.get('rec');
  pcEvent({ kind: 'camera', recording: !!(rec && rec.video), photos: !!(rec && rec.photos), interval: rec && rec.interval, files: await recordings() });
}

// Toolbar button: open the class camera page.
browser.browserAction.onClicked.addListener(async () => {
  if (cameraTab != null) { await browser.tabs.update(cameraTab, { active: true }).catch(() => (cameraTab = null)); if (cameraTab != null) return; }
  cameraTab = (await browser.tabs.create({ url: browser.runtime.getURL('camera.html#tab'), pinned: true, active: true })).id;
});
