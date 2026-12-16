// Class camera & Google Drive Converter page (runs inside the add-on)
'use strict';
const $ = (s) => document.querySelector(s);
const SEGMENT_MS = 2 * 60 * 1000;
let stream = null, recorder = null, segTimer = 0, photoTimer = 0, busy = Promise.resolve();
const st = { video: false, photos: false, live: false, interval: 60 };
let returnTo = null;

const pad = (n) => String(n).padStart(2, '0');
function stamp() {
  const d = new Date();
  return {
    day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  };
}

async function toFront() {
  if (!document.hidden) return;
  await browser.runtime.sendMessage({ t: 'camera-front' });
  for (let i = 0; i < 20 && document.hidden; i++) await new Promise((r) => setTimeout(r, 100));
}

async function ensureStream(sound) {
  clearTimeout(idleTimer);
  if (stream && stream.active && (!sound || stream.getAudioTracks().length)) { returnTo = null; return stream; }
  stopStream();
  try {
    await toFront();
    const ask = navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: !!sound });
    const slow = new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('Firefox is asking for the camera on the PC: click Allow (tick "Remember").'), { name: 'Waiting' })), 25000));
    stream = await Promise.race([ask, slow]);
  } catch (e) {
    const msg = e.name === 'NotAllowedError'
      ? 'Camera blocked. Click the camera icon in the address bar and allow it (tick "Remember").'
      : e.name === 'NotFoundError'
      ? 'This PC has no webcam.'
      : e.name === 'NotReadableError'
      ? 'Another program is using the webcam. Close it and try again.'
      : e.message;
    $('#err').textContent = msg; report({ error: msg }); throw e;
  }
  $('#err').textContent = ''; $('#first').style.display = 'none';
  $('#preview').srcObject = stream;
  if (returnTo != null) { browser.runtime.sendMessage({ t: 'camera-ready-return', returnTo }); returnTo = null; }
  return stream;
}
function stopStream() {
  clearTimeout(idleTimer);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  $('#preview').srcObject = null;
}

let idleTimer = 0;
function idleStop() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (!st.video && !st.photos && !st.live) { stopStream(); update(); } }, 3 * 60 * 1000);
}

async function save(blob, name) {
  const { day } = stamp();
  const url = URL.createObjectURL(blob);
  await browser.downloads.download({ url, filename: `TeachLink/Recordings/${day}/${name}`, saveAs: false, conflictAction: 'uniquify' });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---------------------------------------------------------------- video
async function startVideo() {
  await ensureStream($('#withSound').checked);
  st.video = true; segment(); update();
}
function segment() {
  if (!st.video) return;
  const type = ['video/webm;codecs=vp8,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const chunks = [];
  recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1_200_000 });
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    const { time } = stamp();
    save(new Blob(chunks, { type: 'video/webm' }), `video-${time}.webm`).then(listFiles);
    if (st.video) segment();
  };
  recorder.start(5000);
  segTimer = setTimeout(() => recorder && recorder.state === 'recording' && recorder.stop(), SEGMENT_MS);
}
function stopVideo() {
  st.video = false; clearTimeout(segTimer);
  if (recorder && recorder.state === 'recording') recorder.stop();
  recorder = null; if (!st.photos && !st.live) stopStream(); update();
}

// ---------------------------------------------------------------- photos
async function snap() {
  await ensureStream(false);
  const v = $('#preview');
  if (!v.videoWidth) await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }));
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
  await save(blob, `photo-${stamp().time}.jpg`); listFiles();
  if (!st.video && !st.photos) idleStop();
}
async function startPhotos(sec) {
  st.interval = sec; st.photos = true; clearInterval(photoTimer);
  await snap(); photoTimer = setInterval(snap, sec * 1000); update();
}
function stopPhotos() { st.photos = false; clearInterval(photoTimer); if (!st.video && !st.live) stopStream(); update(); }

// ---------------------------------------------------------------- live view
let liveBack = null;
async function liveOn() {
  liveBack = returnTo; returnTo = null;
  await ensureStream(false);
  st.live = true; document.body.classList.add('live'); update();
}
function liveOff() {
  st.live = false; document.body.classList.remove('live');
  if (!st.video && !st.photos) stopStream();
  if (liveBack != null) { browser.runtime.sendMessage({ t: 'camera-ready-return', returnTo: liveBack }); liveBack = null; }
  update();
}
function allOff() {
  if (st.video) stopVideo();
  if (st.photos) stopPhotos();
  if (st.live) liveOff();
  stopStream(); update();
}

// ---------------------------------------------------------------- Google Drive Converter & USB Ledger UI
async function refreshDriveUi() {
  const res = await browser.runtime.sendMessage({ t: 'drive-get-state' });
  if (!res) return;
  $('#clientId').value = res.cfg.clientId || '';
  $('#folderId').value = res.cfg.folderId || '';
  $('#autoConvert').checked = !!res.cfg.autoConvert;
  $('#openAfterConvert').checked = !!res.cfg.openAfterConvert;
  $('#redirectUri').textContent = res.redirectUri || '';

  const recs = res.records || [];
  $('#convCount').textContent = `(${recs.length})`;
  const ul = $('#convList');
  ul.innerHTML = '';
  for (const r of recs.slice(0, 100)) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = r.webViewLink;
    a.target = '_blank';
    a.textContent = `${r.originalName} → ${r.label}`;
    li.append(a);
    ul.append(li);
  }
}

async function handleSelectedFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  let converted = 0, existing = 0;
  const errorMessages = [];

  for (const file of files) {
    $('#convStatus').textContent = `Processing ${file.name}…`;
    const buf = await file.arrayBuffer();
    const fingerprint = `${file.name}::${file.size}::${file.lastModified}`;
    const res = await browser.runtime.sendMessage({
      t: 'drive-convert-blob',
      fileName: file.name,
      buffer: buf,
      fingerprint,
      interactiveAuth: true,
      openTabAfter: files.length === 1
    });
    if (res && res.converted) converted++;
    else if (res && res.skipped) existing++;
    else {
      errorMessages.push(`${file.name}: ${res?.error || 'Unknown error'}`);
    }
  }

  const summary = `Done: ${converted} converted, ${existing} opened from USB ledger.`;
  $('#convStatus').textContent = errorMessages.length
    ? `${summary} Errors: ${errorMessages.join(' | ')}`
    : summary;
  await refreshDriveUi();
}

$('#dropZone').onclick = () => $('#filePicker').click();
$('#filePicker').onchange = (e) => { handleSelectedFiles(e.target.files); e.target.value = ''; };
$('#dropZone').ondragover = (e) => { e.preventDefault(); $('#dropZone').classList.add('over'); };
$('#dropZone').ondragleave = () => $('#dropZone').classList.remove('over');
$('#dropZone').ondrop = (e) => {
  e.preventDefault();
  $('#dropZone').classList.remove('over');
  if (e.dataTransfer && e.dataTransfer.files) handleSelectedFiles(e.dataTransfer.files);
};

async function saveDriveSettings() {
  await browser.runtime.sendMessage({
    t: 'drive-save-config',
    cfg: {
      clientId: $('#clientId').value.trim(),
      folderId: $('#folderId').value.trim(),
      autoConvert: $('#autoConvert').checked,
      openAfterConvert: $('#openAfterConvert').checked
    }
  });
  $('#convStatus').textContent = 'Google Drive settings saved.';
  await refreshDriveUi();
}

$('#bSaveDrive').onclick = () => { saveDriveSettings().catch(() => {}); };

$('#bAuthDrive').onclick = async () => {
  await saveDriveSettings();
  const res = await browser.runtime.sendMessage({ t: 'drive-auth' });
  $('#convStatus').textContent = res.ok ? 'Signed in to Google Drive.' : ('Sign-in failed: ' + res.error);
};

$('#ledgerPicker').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const text = await f.text();
  const res = await browser.runtime.sendMessage({ t: 'drive-import-ledger', json: text });
  $('#convStatus').textContent = `Imported USB ledger (${res.count} entries).`;
  await refreshDriveUi();
};

$('#bClearLedger').onclick = async () => {
  await browser.runtime.sendMessage({ t: 'drive-clear-ledger' });
  $('#convStatus').textContent = 'Conversion ledger cleared.';
  await refreshDriveUi();
};

// ---------------------------------------------------------------- state + reporting
async function listFiles() {
  const items = (await browser.downloads.search({ filenameRegex: 'TeachLink.Recordings', exists: true, orderBy: ['-startTime'], limit: 500 })).filter((d) => d.state === 'complete');
  $('#count').textContent = `(${items.length})`;
  $('#list').innerHTML = '';
  for (const d of items.slice(0, 100)) {
    const li = document.createElement('li');
    li.textContent = d.filename.split(/[\\/]/).slice(-2).join('/') + ` · ${Math.round(d.fileSize / 1024)} KB`;
    $('#list').append(li);
  }
  report({ files: items.map((d) => ({ id: String(d.id), name: d.filename.split(/[\\/]/).slice(-2).join('/'), size: d.fileSize })) });
}
function report(extra = {}) {
  browser.runtime.sendMessage({ t: 'camera-state', state: { recording: st.video, photos: st.photos, live: st.live, on: !!(stream && stream.active), interval: st.interval, ...extra } });
}
function update() {
  browser.storage.local.set({ rec: { ...st } });
  $('#dot').classList.toggle('on', st.video || st.photos);
  $('#bLive').textContent = st.live ? 'Hide live view' : '🎥 Show camera live on screen';
  $('#stateText').textContent = st.live && !st.video && !st.photos
    ? 'Live view'
    : st.video
    ? 'Recording video' + (st.photos ? ' + timed photos' : '')
    : st.photos
    ? `Photo every ${$('#interval').selectedOptions[0].text.replace('Every ', '')}`
    : 'Camera off';
  $('#bVideo').textContent = st.video ? '■ Stop video' : '● Record video';
  $('#bPhotos').textContent = st.photos ? 'Stop timed photos' : 'Start timed photos';
  document.title = (st.video || st.photos ? '● ' : '') + 'TeachLink class camera & Drive converter';
  report();
}

$('#bVideo').onclick = () => (st.video ? stopVideo() : startVideo().catch(() => {}));
$('#bSnap').onclick = () => snap().catch(() => {});
$('#bPhotos').onclick = () => (st.photos ? stopPhotos() : startPhotos(+$('#interval').value).catch(() => {}));
$('#interval').onchange = () => { if (st.photos) startPhotos(+$('#interval').value); };
$('#bRefresh').onclick = listFiles;
$('#bLive').onclick = () => (st.live ? liveOff() : liveOn().catch(() => {}));
$('#bOff').onclick = allOff;
$('#liveClose').onclick = liveOff;

browser.runtime.onMessage.addListener((m) => {
  if (!m.camera) return;
  if (m.returnTo != null) returnTo = m.returnTo;
  const c = m.camera;
  const run = {
    'video-start': () => startVideo(), 'video-stop': () => stopVideo(), snap: () => snap(),
    'photos-start': () => { if (c.interval) $('#interval').value = String(c.interval); return startPhotos(+(c.interval || $('#interval').value)); },
    'photos-stop': () => stopPhotos(),
    'live-on': () => liveOn(), 'live-off': () => liveOff(), off: () => allOff(),
  }[c.op];
  if (run) busy = busy.then(run).catch(() => {});
});

addEventListener('beforeunload', () => {
  st.video = st.photos = false;
  browser.storage.local.set({ rec: { video: false, photos: false } });
  if (recorder && recorder.state === 'recording') recorder.stop();
});
browser.storage.local.set({ rec: { video: false, photos: false } });
listFiles();
refreshDriveUi();
update();
