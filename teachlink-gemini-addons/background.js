// TeachLink Firefox add-on: carries out phone commands in real tabs,
// controls presentations across all frames (prioritizing /localpresent & /present),
// routes PDFs to Google Drive /preview for full remote control,
// and auto-converts Office files to Google Docs/Sheets/Slides
// with persistent deduplication ledger stored in profile + synced to USB Downloads folder.
'use strict';
const VERSION = browser.runtime.getManifest().version;
let viewerTab = null;   // the TeachLink page
let followTab = null;   // tab that copies what you do in GeckoBrowser ("Follow me")
let cameraTab = null;

// Class lock: tabs the teacher opened (from the phone) stay; any other new tab or window is closed.
const lock = { browsers: true, tabs: false };
const allowedTabs = new Set();
function allowed(id) { return id === viewerTab || id === cameraTab || id === followTab || allowedTabs.has(id); }

browser.tabs.onCreated.addListener((t) => {
  if (!lock.tabs || allowed(t.id)) return;
  setTimeout(() => {
    if (!allowed(t.id)) {
      browser.tabs.remove(t.id).then(() => toast('Class lock: a new tab was closed.', 'bad')).catch(() => {});
    }
  }, 300);
});

async function setLock(c) {
  if (typeof c.tabs === 'boolean') {
    lock.tabs = c.tabs;
    if (c.tabs) for (const t of await browser.tabs.query({})) allowedTabs.add(t.id);
  }
  if (typeof c.browsers === 'boolean') {
    try {
      const r = await fetch(`http://127.0.0.1:8770/lock?browsers=${c.browsers ? 1 : 0}`, {
        method: 'POST',
        headers: { 'X-TeachLink': '1' }
      });
      const j = await r.json();
      lock.browsers = !!j.browsers;
      if (c.browsers) {
        toast(j.closed ? `Class lock on: closed ${j.closed} other browser window(s).` : 'Class lock on: other browsers will be closed.', 'ok');
      }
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

async function getPreferredWindowId() {
  if (viewerTab != null) {
    const vt = await browser.tabs.get(viewerTab).catch(() => null);
    if (vt && vt.windowId != null) return vt.windowId;
  }
  const [cur] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  return cur ? cur.windowId : undefined;
}

async function activeTab() {
  const win = await getPreferredWindowId();
  const [t] = await browser.tabs.query(win != null ? { active: true, windowId: win } : { active: true, currentWindow: true });
  return t;
}

async function openFastTab(url, windowId) {
  const win = windowId != null ? windowId : await getPreferredWindowId();
  const nt = await browser.tabs.create({ url, active: true, ...(win != null ? { windowId: win } : {}) });
  allowedTabs.add(nt.id);
  return nt;
}

// ------------------------------------------------------------------ Google Counterpart Auto-Conversion & USB Ledger
const EXT_TO_GOOGLE = {
  '.doc':  { targetMime: 'application/vnd.google-apps.document',     sourceMime: 'application/msword', label: 'Google Docs' },
  '.docx': { targetMime: 'application/vnd.google-apps.document',     sourceMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Google Docs' },
  '.odt':  { targetMime: 'application/vnd.google-apps.document',     sourceMime: 'application/vnd.oasis.opendocument.text', label: 'Google Docs' },
  '.rtf':  { targetMime: 'application/vnd.google-apps.document',     sourceMime: 'application/rtf', label: 'Google Docs' },
  '.txt':  { targetMime: 'application/vnd.google-apps.document',     sourceMime: 'text/plain', label: 'Google Docs' },
  '.xls':  { targetMime: 'application/vnd.google-apps.spreadsheet',  sourceMime: 'application/vnd.ms-excel', label: 'Google Sheets' },
  '.xlsx': { targetMime: 'application/vnd.google-apps.spreadsheet',  sourceMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Google Sheets' },
  '.csv':  { targetMime: 'application/vnd.google-apps.spreadsheet',  sourceMime: 'text/csv', label: 'Google Sheets' },
  '.ods':  { targetMime: 'application/vnd.google-apps.spreadsheet',  sourceMime: 'application/vnd.oasis.opendocument.spreadsheet', label: 'Google Sheets' },
  '.ppt':  { targetMime: 'application/vnd.google-apps.presentation', sourceMime: 'application/vnd.ms-powerpoint', label: 'Google Slides' },
  '.pptx': { targetMime: 'application/vnd.google-apps.presentation', sourceMime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'Google Slides' },
  '.odp':  { targetMime: 'application/vnd.google-apps.presentation', sourceMime: 'application/vnd.oasis.opendocument.presentation', label: 'Google Slides' },
  '.pdf':  { targetMime: 'application/pdf',                          sourceMime: 'application/pdf', label: 'Google Drive PDF' }
};

const LEDGER_STORAGE_KEY = 'tlConversionLedger';
const DRIVE_CFG_KEY = 'tlDriveConfig';
let ledgerSyncDownloadId = null;
let ledgerSyncTimer = 0;

function buildControllableGoogleUrl(created, targetMime) {
  const id = created && created.id;
  if (!id) return (created && created.webViewLink) || '';
  if (targetMime === 'application/vnd.google-apps.presentation') {
    return `https://docs.google.com/presentation/d/${id}/present`;
  }
  if (targetMime === 'application/pdf') {
    return `https://drive.google.com/file/d/${id}/preview`;
  }
  return created.webViewLink || `https://docs.google.com/open?id=${id}`;
}

async function getDriveConfig() {
  const { [DRIVE_CFG_KEY]: cfg = {} } = await browser.storage.local.get(DRIVE_CFG_KEY);
  return {
    autoConvert: cfg.autoConvert !== false,
    clientId: cfg.clientId || '',
    accessToken: cfg.accessToken || '',
    tokenExpiresAt: cfg.tokenExpiresAt || 0,
    folderId: cfg.folderId || '',
    openAfterConvert: cfg.openAfterConvert !== false
  };
}

async function setDriveConfig(patch) {
  const cur = await getDriveConfig();
  const next = { ...cur, ...patch };
  await browser.storage.local.set({ [DRIVE_CFG_KEY]: next });
  return next;
}

async function getLedger() {
  const { [LEDGER_STORAGE_KEY]: ledger = { byHash: {}, byFingerprint: {} } } = await browser.storage.local.get(LEDGER_STORAGE_KEY);
  ledger.byHash = ledger.byHash || {};
  ledger.byFingerprint = ledger.byFingerprint || {};
  return ledger;
}

async function saveLedger(ledger, syncToDisk = true) {
  await browser.storage.local.set({ [LEDGER_STORAGE_KEY]: ledger });
  if (!syncToDisk) return;

  clearTimeout(ledgerSyncTimer);
  ledgerSyncTimer = setTimeout(async () => {
    try {
      const latest = await getLedger();
      const jsonText = JSON.stringify(latest, null, 2);
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const id = await browser.downloads.download({
        url,
        filename: 'TeachLink/converted-ledger.json',
        conflictAction: 'overwrite',
        saveAs: false
      });
      ledgerSyncDownloadId = id;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch { /* ignore if download folder unavailable */ }
  }, 600);
}

async function sha256Buffer(arrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fileExtension(name) {
  const m = /\.([a-z0-9]+)$/i.exec((name || '').trim());
  return m ? '.' + m[1].toLowerCase() : '';
}

function baseNameNoExt(name) {
  return (name || 'Untitled').replace(/\.[^.]+$/, '');
}

async function getGoogleAccessToken(interactive = false) {
  const cfg = await getDriveConfig();
  if (cfg.accessToken && Date.now() < cfg.tokenExpiresAt - 60000) {
    return cfg.accessToken;
  }
  if (!cfg.clientId) {
    throw new Error('Set your Google OAuth Client ID in TeachLink camera/converter panel first.');
  }
  const redirectUri = browser.identity.getRedirectURL();
  const scopes = ['https://www.googleapis.com/auth/drive.file'];
  const authUrl =
    'https://accounts.google.com/o/oauth2/v2/auth' +
    `?client_id=${encodeURIComponent(cfg.clientId)}` +
    `&response_type=token` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent(scopes.join(' '))}` +
    `&include_granted_scopes=true` +
    (interactive ? '&prompt=consent' : '');

  const redirected = await browser.identity.launchWebAuthFlow({ interactive, url: authUrl });
  const hash = new URL(redirected).hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  const token = params.get('access_token');
  const expiresIn = Number(params.get('expires_in') || 3600);
  if (!token) throw new Error('Google sign-in did not return an access token.');
  await setDriveConfig({ accessToken: token, tokenExpiresAt: Date.now() + expiresIn * 1000 });
  return token;
}

async function uploadAndConvertToGoogle({ fileName, arrayBuffer, fingerprint, interactiveAuth = false, openTabAfter = null }) {
  const ext = fileExtension(fileName);
  const spec = EXT_TO_GOOGLE[ext];
  if (!spec) {
    return { skipped: true, reason: 'unsupported_extension', fileName };
  }

  const cfg = await getDriveConfig();
  const shouldOpen = openTabAfter !== null ? openTabAfter : cfg.openAfterConvert;

  const ledger = await getLedger();
  if (fingerprint && ledger.byFingerprint[fingerprint]) {
    const prev = ledger.byFingerprint[fingerprint];
    const openUrl = buildControllableGoogleUrl({ id: prev.id, webViewLink: prev.webViewLink }, prev.targetMime);
    if (shouldOpen && openUrl) await openFastTab(openUrl);
    toast(`Opened existing ${prev.label}: “${fileName}”.`, 'ok');
    return { skipped: true, reason: 'already_converted_fingerprint', record: prev };
  }

  const hash = await sha256Buffer(arrayBuffer);
  if (ledger.byHash[hash]) {
    const prev = ledger.byHash[hash];
    if (fingerprint) {
      ledger.byFingerprint[fingerprint] = prev;
      await saveLedger(ledger, false);
    }
    const openUrl = buildControllableGoogleUrl({ id: prev.id, webViewLink: prev.webViewLink }, prev.targetMime);
    if (shouldOpen && openUrl) await openFastTab(openUrl);
    toast(`Opened existing ${prev.label}: “${fileName}”.`, 'ok');
    return { skipped: true, reason: 'already_converted_hash', record: prev };
  }

  const token = await getGoogleAccessToken(interactiveAuth);

  const metadata = {
    name: ext === '.pdf' ? fileName : baseNameNoExt(fileName),
    mimeType: spec.targetMime
  };
  if (cfg.folderId) metadata.parents = [cfg.folderId];

  const boundary = '-------TeachLinkBoundary' + Math.random().toString(36).slice(2);
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${spec.sourceMime}\r\n\r\n`;
  const endPart = `\r\n--${boundary}--`;

  const encoder = new TextEncoder();
  const bodyBlob = new Blob([encoder.encode(metaPart), arrayBuffer, encoder.encode(endPart)], {
    type: `multipart/related; boundary=${boundary}`
  });

  const resp = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body: bodyBlob
  });

  if (!resp.ok) {
    if (resp.status === 401) await setDriveConfig({ accessToken: '', tokenExpiresAt: 0 });
    const errText = await resp.text();
    throw new Error(`Drive API (${resp.status}): ${errText.slice(0, 180)}`);
  }

  const created = await resp.json();
  const effectiveMime = created.mimeType || spec.targetMime;
  const controllableUrl = buildControllableGoogleUrl(created, effectiveMime);

  if (shouldOpen && controllableUrl) {
    await openFastTab(controllableUrl);
  }

  const record = {
    id: created.id,
    name: created.name,
    originalName: fileName,
    ext,
    targetMime: effectiveMime,
    label: spec.label,
    webViewLink: controllableUrl,
    sha256: hash,
    fingerprint: fingerprint || null,
    convertedAt: new Date().toISOString()
  };

  ledger.byHash[hash] = record;
  if (fingerprint) ledger.byFingerprint[fingerprint] = record;
  await saveLedger(ledger, true);

  toast(`Opened “${fileName}” → ${spec.label}`, 'ok');
  pcEvent({ kind: 'drive-converted', record });

  return { converted: true, record };
}

browser.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state || delta.state.current !== 'complete') return;
  if (delta.id === ledgerSyncDownloadId) { ledgerSyncDownloadId = null; return; }

  const cfg = await getDriveConfig();
  if (!cfg.autoConvert) return;

  const [item] = await browser.downloads.search({ id: delta.id });
  if (!item || !item.filename) return;
  // Files synced from the phone's shared folder are already in Google Drive: don't upload them again.
  if (/TeachLink[\\/](Recordings|Shared|converted-ledger\.json)/i.test(item.filename)) return;

  const cleanName = item.filename.split(/[\\/]/).pop();
  const ext = fileExtension(cleanName);
  if (!EXT_TO_GOOGLE[ext]) return;

  const fingerprint = `${cleanName}::${item.fileSize || 0}`;
  const ledger = await getLedger();
  if (ledger.byFingerprint[fingerprint]) {
    const prev = ledger.byFingerprint[fingerprint];
    const openUrl = buildControllableGoogleUrl({ id: prev.id, webViewLink: prev.webViewLink }, prev.targetMime);
    if (cfg.openAfterConvert && openUrl) await openFastTab(openUrl);
    toast(`Opened existing ${prev.label}: “${cleanName}”.`, 'ok');
    return;
  }

  try {
    const fileUrl = 'file:///' + item.filename.replace(/\\/g, '/');
    const res = await fetch(fileUrl);
    if (!res.ok) throw new Error('Cannot read local file directly');
    const buf = await res.arrayBuffer();
    await uploadAndConvertToGoogle({ fileName: cleanName, arrayBuffer: buf, fingerprint, interactiveAuth: false });
  } catch (e) {
    pcEvent({ kind: 'drive-convert-pending', fileName: cleanName, reason: e.message });
  }
});

// ------------------------------------------------------------------ Strict Single-Step Slide & Frame Dispatch
let lastSlideDispatchTs = 0;
let slideDispatchInFlight = false;

async function dispatchToAllFrames(tabId, payload) {
  let frames = [];
  try {
    frames = await browser.webNavigation.getAllFrames({ tabId });
  } catch {
    frames = [];
  }

  if (!frames || !frames.length) {
    try {
      return await browser.tabs.sendMessage(tabId, payload);
    } catch {
      return null;
    }
  }

  const score = (u = '') => {
    if (/\/localpresent\b/i.test(u)) return 0;
    if (/\/present\b/i.test(u)) return 1;
    if (/\/preview\b|drive\.google\.com\/file/i.test(u)) return 2;
    if (/docs\.google\.com\/presentation|docs\.google\.com\/spreadsheets/i.test(u)) return 3;
    return 4;
  };

  const hasLocalPresent = frames.some((f) => /\/localpresent\b/i.test(f.url || ''));
  const sorted = [...frames].sort((a, b) => score(a.url) - score(b.url));

  for (const fr of sorted) {
    if (fr.frameId === 0 && /\/edit\b/i.test(fr.url || '') && hasLocalPresent) {
      continue;
    }
    try {
      const res = await browser.tabs.sendMessage(tabId, payload, { frameId: fr.frameId });
      if (res && res.handled) {
        return res;
      }
    } catch { /* frame has no listener or restricted URL */ }
  }
  return null;
}

async function dispatchSlideToAllFrames(tabId, op) {
  const now = Date.now();
  // Single-flight + 450ms lock guarantees a single click/tap can never jump 2 slides
  if (slideDispatchInFlight || now - lastSlideDispatchTs < 450) return;
  slideDispatchInFlight = true;
  lastSlideDispatchTs = now;
  try {
    await dispatchToAllFrames(tabId, { cmd: { c: 'slide', op } });
  } finally {
    setTimeout(() => { slideDispatchInFlight = false; }, 100);
  }
}

// ------------------------------------------------------------------ Runtime Messaging
browser.runtime.onMessage.addListener((m, sender) => {
  if (m.t === 'viewer-hello') { viewerTab = sender.tab.id; return Promise.resolve({ version: VERSION, files: true }); }
  if (m.t === 'from-viewer') { if (sender.tab) viewerTab = sender.tab.id; handle(m.msg); return; }
  if (m.t === 'open-tab' && /^https?:/i.test(m.url || '')) {
    openFastTab(m.url, sender.tab ? sender.tab.windowId : undefined);
    return;
  }
  if (m.t === 'nav' && sender.tab && ['back', 'forward', 'reload'].includes(m.op)) { tabOp(m.op); return; }
  if (m.t === 'go' && sender.tab && m.text) { browser.tabs.update(sender.tab.id, { url: toUrl(m.text) }); return; }
  if (m.t === 'camera-state') { pcEvent({ kind: 'camera', ...m.state }); return; }
  if (m.t === 'camera-front' && sender.tab) { return browser.tabs.update(sender.tab.id, { active: true }).then(() => true); }
  if (m.t === 'camera-ready-return') { if (m.returnTo != null) browser.tabs.update(m.returnTo, { active: true }).catch(() => {}); return; }

  if (m.t === 'drive-get-state') {
    return Promise.all([getDriveConfig(), getLedger()]).then(([cfg, ledger]) => ({
      cfg: { ...cfg, accessToken: cfg.accessToken ? '***' : '' },
      redirectUri: browser.identity.getRedirectURL(),
      records: Object.values(ledger.byHash).sort((a, b) => (b.convertedAt || '').localeCompare(a.convertedAt || ''))
    }));
  }
  if (m.t === 'drive-save-config') {
    return setDriveConfig(m.cfg || {}).then((cfg) => ({ ok: true, cfg }));
  }
  if (m.t === 'drive-auth') {
    return getGoogleAccessToken(true).then(() => ({ ok: true })).catch((e) => ({ ok: false, error: e.message }));
  }
  if (m.t === 'drive-convert-blob') {
    const buf = m.buffer instanceof ArrayBuffer ? m.buffer : new Uint8Array(m.bytes || []).buffer;
    const fp = m.fingerprint || `${m.fileName}::${buf.byteLength}`;
    return uploadAndConvertToGoogle({
      fileName: m.fileName,
      arrayBuffer: buf,
      fingerprint: fp,
      interactiveAuth: !!m.interactiveAuth,
      openTabAfter: m.openTabAfter
    }).catch((e) => ({ ok: false, error: e.message }));
  }
  if (m.t === 'drive-import-ledger') {
    return (async () => {
      const incoming = typeof m.json === 'string' ? JSON.parse(m.json) : m.json;
      const cur = await getLedger();
      Object.assign(cur.byHash, incoming.byHash || {});
      Object.assign(cur.byFingerprint, incoming.byFingerprint || {});
      await saveLedger(cur, false);
      return { ok: true, count: Object.keys(cur.byHash).length };
    })();
  }
  if (m.t === 'drive-clear-ledger') {
    return saveLedger({ byHash: {}, byFingerprint: {} }, false).then(() => ({ ok: true }));
  }
});

browser.tabs.onRemoved.addListener((id) => {
  allowedTabs.delete(id);
  if (id === viewerTab) viewerTab = null;
  if (id === followTab) followTab = null;
  if (id === cameraTab) { cameraTab = null; browser.storage.local.set({ rec: { video: false, photos: false } }); }
});

async function handle(msg) {
  if (msg.t === 'file-store') return storeFile(msg).catch((e) => toast('Couldn’t keep “' + msg.name + '”: ' + e.message, 'bad'));
  if (msg.t === 'cache-has') return cacheHas(msg).catch(() => toViewer({ t: 'cache-has-reply', req: msg.req, have: [] }));
  if (msg.t === 'open-cached') return openCached(msg).catch((e) => toast('Couldn’t open “' + msg.name + '”: ' + e.message, 'bad'));
  if (msg.t !== 'cmd') return;
  const c = msg.cmd;
  // A file tab from the phone (picture, PDF...) is an add-on page: it gets its commands directly.
  if (FILE_CMDS.has(c.c)) {
    const t = await activeTab().catch(() => null);
    if (t && t.url && t.url.startsWith(FILE_PAGE)) { browser.runtime.sendMessage({ to: 'file', tabId: t.id, cmd: c }).catch(() => {}); return; }
  }
  try {
    switch (c.c) {
      case 'open': {
        await openFastTab(c.url);
        break;
      }
      case 'tab': await tabOp(c.op); break;
      case 'go': {
        const t = await activeTab();
        if (!t || t.id === viewerTab) {
          await openFastTab(toUrl(c.text));
        } else {
          await browser.tabs.update(t.id, { url: toUrl(c.text) });
        }
        break;
      }
      case 'slide': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        await dispatchSlideToAllFrames(t.id, c.op);
        break;
      }
      case 'zoom': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        const res = await dispatchToAllFrames(t.id, { cmd: c });
        if (!res || !res.handled) {
          const z = await browser.tabs.getZoom(t.id);
          await browser.tabs.setZoom(t.id, c.op === 'reset' ? 1 : c.op === 'set' ? Math.min(3, Math.max(0.3, c.v)) : Math.min(3, Math.max(0.3, z + (c.op === 'out' ? -0.1 : 0.1))));
        }
        break;
      }
      case 'media': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        if (c.op === 'next' || c.op === 'prev') {
          await dispatchSlideToAllFrames(t.id, c.op);
        } else {
          await browser.tabs.sendMessage(t.id, { cmd: c }).catch(() => toast('This page doesn’t allow remote control.', 'bad'));
        }
        break;
      }
      case 'key': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        if (['ArrowRight', 'PageDown', 'Space', ' '].includes(c.key)) {
          await dispatchSlideToAllFrames(t.id, 'next');
        } else if (['ArrowLeft', 'PageUp'].includes(c.key)) {
          await dispatchSlideToAllFrames(t.id, 'prev');
        } else {
          await browser.tabs.sendMessage(t.id, { cmd: c }).catch(() => toast('This page doesn’t allow remote control (browser or store pages).', 'bad'));
        }
        break;
      }
      case 'scroll': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        await dispatchToAllFrames(t.id, { cmd: c });
        break;
      }
      case 'laser': case 'mouse': case 'draw': {
        // The pointer, laser and drawing live in the top frame only: send there straight away.
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        await browser.tabs.sendMessage(t.id, { cmd: c }, { frameId: 0 }).catch(() => toast('This page doesn’t allow remote control (browser or store pages).', 'bad'));
        break;
      }
      case 'type': case 'click': case 'find': {
        const t = await activeTab(); if (!t) break;
        if (t.id === viewerTab) { toViewer({ t: 'local', cmd: c }); break; }
        await dispatchToAllFrames(t.id, { cmd: c });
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

async function follow(c) {
  if (c.op === 'url') {
    if (followTab != null) await browser.tabs.update(followTab, { url: c.url, active: true }).catch(async () => { followTab = null; });
    if (followTab == null) {
      const nt = await openFastTab(c.url);
      followTab = nt.id;
    }
    return;
  }
  if (followTab == null) return;
  if (c.op === 'zoom') { await browser.tabs.setZoom(followTab, Math.min(3, Math.max(0.3, c.v || 1))); return; }
  await browser.tabs.sendMessage(followTab, { cmd: c }).catch(() => {});
}

// ------------------------------------------------------------------ files from the phone
// Every file the phone sends is kept (files-db.js) and saved to the USB's Downloads/TeachLink/Shared.
// "Show on PC" opens it in its own new tab (file.html); if it is already here, the phone doesn't
// send it again. Files in the phone's shared folder (synced with Google Drive) are copied over
// in the background, so they are ready on the USB before you need them.
const FILE_PAGE = browser.runtime.getURL('file.html');
const FILE_CMDS = new Set(['scroll', 'zoom', 'media', 'slide', 'key', 'mouse', 'draw']);
const safeName = (n) => String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 180);

async function onDisk(rec) {
  if (rec.downloadId == null) return false;
  const [d] = await browser.downloads.search({ id: rec.downloadId }).catch(() => []);
  return !!(d && d.exists !== false && d.state === 'complete');
}
async function saveToUsb(rec) {
  const url = URL.createObjectURL(rec.blob);
  try {
    rec.downloadId = await browser.downloads.download({ url, filename: 'TeachLink/Shared/' + safeName(rec.name), conflictAction: 'overwrite', saveAs: false });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 120000); }
  await TLFiles.put(rec);
}
async function storeFile(m) {
  const key = TLFiles.keyOf(m.name, m.size);
  const blob = new Blob([m.buffer], { type: m.mime || 'application/octet-stream' });
  const old = await TLFiles.get(key);
  const rec = { key, name: m.name, size: m.size, mime: m.mime || '', blob, saved: Date.now(), used: Date.now(), downloadId: old ? old.downloadId : null };
  await TLFiles.put(rec);
  if (!(await onDisk(rec))) await saveToUsb(rec);
  TLFiles.prune().catch(() => {});
  if (m.open) await openFileTab(key);
  toViewer({ t: 'file-stored', name: m.name, size: m.size, purpose: m.purpose || '' });
}
async function cacheHas(m) {
  const have = [];
  for (const it of m.items || []) {
    const rec = await TLFiles.get(TLFiles.keyOf(it.name, it.size));
    if (!rec) { have.push(false); continue; }
    if (!(await onDisk(rec))) await saveToUsb(rec).catch(() => {});  // deleted from the USB: put it back
    have.push(true);
  }
  toViewer({ t: 'cache-has-reply', req: m.req, have });
}
async function openFileTab(key) {
  await openFastTab(FILE_PAGE + '?k=' + encodeURIComponent(key));
}
async function openCached(m) {
  const key = TLFiles.keyOf(m.name, m.size);
  if (!(await TLFiles.get(key))) throw new Error('not on this PC yet');
  await openFileTab(key);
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
  if ((c.op === 'off' || c.op === 'live-off') && (cameraTab == null || !(await browser.tabs.get(cameraTab).catch(() => null)))) {
    pcEvent({ kind: 'camera', recording: false, photos: false, live: false, on: false }); return;
  }
  const prev = await activeTab();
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

// Toolbar button: open the class camera & Drive converter page.
browser.browserAction.onClicked.addListener(async () => {
  if (cameraTab != null) { await browser.tabs.update(cameraTab, { active: true }).catch(() => (cameraTab = null)); if (cameraTab != null) return; }
  cameraTab = (await browser.tabs.create({ url: browser.runtime.getURL('camera.html#tab'), pinned: true, active: true })).id;
});
