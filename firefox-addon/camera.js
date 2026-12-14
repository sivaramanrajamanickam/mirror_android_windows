// Class camera page (runs inside the add-on, which Firefox treats as a secure page, so the
// webcam works even when the TeachLink page itself is plain http on the hotspot).
'use strict';
const $ = (s) => document.querySelector(s);
const SEGMENT_MS = 2 * 60 * 1000; // short files: pulling the USB loses at most the current 2 minutes
let stream = null, recorder = null, segTimer = 0, photoTimer = 0, busy = Promise.resolve();
const st = { video: false, photos: false, live: false, interval: 60 };
let returnTo = null;

const pad = (n) => String(n).padStart(2, '0');
function stamp() { const d = new Date(); return { day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}` }; }

// Firefox only shows its "Allow camera?" question on the tab in front. If this page is in the
// background when the phone asks for a photo, come to the front first, then go back.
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
    const msg = e.name === 'NotAllowedError' ? 'Camera blocked. Click the camera icon in the address bar and allow it (tick "Remember").' : e.name === 'NotFoundError' ? 'This PC has no webcam.' : e.name === 'NotReadableError' ? 'Another program is using the webcam. Close it and try again.' : e.message;
    $('#err').textContent = msg; report({ error: msg }); throw e;
  }
  $('#err').textContent = ''; $('#first').style.display = 'none';
  $('#preview').srcObject = stream;
  if (returnTo != null) { browser.runtime.sendMessage({ t: 'camera-ready-return', returnTo }); returnTo = null; }
  return stream;
}
function stopStream() { clearTimeout(idleTimer); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; $('#preview').srcObject = null; }
// After a single photo, keep the camera ready for 3 minutes so the next "Photo now" is instant and
// needs no new permission question; then switch it off (the webcam light goes out).
let idleTimer = 0;
function idleStop() { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!st.video && !st.photos && !st.live) { stopStream(); update(); } }, 3 * 60 * 1000); }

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
  recorder.onstop = () => { const { time } = stamp(); save(new Blob(chunks, { type: 'video/webm' }), `video-${time}.webm`).then(listFiles); if (st.video) segment(); };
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

// ---------------------------------------------------------------- live view (show the camera big on the PC screen)
let liveBack = null;
async function liveOn() {
  liveBack = returnTo; returnTo = null; // stay in front while the class watches
  await ensureStream(false);
  st.live = true; document.body.classList.add('live'); update();
}
function liveOff() {
  st.live = false; document.body.classList.remove('live');
  if (!st.video && !st.photos) stopStream();
  if (liveBack != null) { browser.runtime.sendMessage({ t: 'camera-ready-return', returnTo: liveBack }); liveBack = null; }
  update();
}
// Everything off: stop video, photos and live view, and release the webcam (its light goes out).
function allOff() {
  if (st.video) stopVideo();
  if (st.photos) stopPhotos();
  if (st.live) liveOff();
  stopStream(); update();
}

// ---------------------------------------------------------------- state + reporting
async function listFiles() {
  const items = (await browser.downloads.search({ filenameRegex: 'TeachLink.Recordings', exists: true, orderBy: ['-startTime'], limit: 500 })).filter((d) => d.state === 'complete');
  $('#count').textContent = `(${items.length})`;
  $('#list').innerHTML = '';
  for (const d of items.slice(0, 100)) { const li = document.createElement('li'); li.textContent = d.filename.split(/[\\/]/).slice(-2).join('/') + ` · ${Math.round(d.fileSize / 1024)} KB`; $('#list').append(li); }
  report({ files: items.map((d) => ({ id: String(d.id), name: d.filename.split(/[\\/]/).slice(-2).join('/'), size: d.fileSize })) });
}
function report(extra = {}) { browser.runtime.sendMessage({ t: 'camera-state', state: { recording: st.video, photos: st.photos, live: st.live, on: !!(stream && stream.active), interval: st.interval, ...extra } }); }
function update() {
  browser.storage.local.set({ rec: { ...st } });
  $('#dot').classList.toggle('on', st.video || st.photos);
  $('#bLive').textContent = st.live ? 'Hide live view' : '🎥 Show camera live on screen';
  $('#stateText').textContent = st.live && !st.video && !st.photos ? 'Live view' : st.video ? 'Recording video' + (st.photos ? ' + timed photos' : '') : st.photos ? `Photo every ${$('#interval').selectedOptions[0].text.replace('Every ', '')}` : 'Camera off';
  $('#bVideo').textContent = st.video ? '■ Stop video' : '● Record video';
  $('#bPhotos').textContent = st.photos ? 'Stop timed photos' : 'Start timed photos';
  document.title = (st.video || st.photos ? '● ' : '') + 'TeachLink class camera';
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

// Commands from the phone (through the add-on).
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

addEventListener('beforeunload', () => { st.video = st.photos = false; browser.storage.local.set({ rec: { video: false, photos: false } }); if (recorder && recorder.state === 'recording') recorder.stop(); });
browser.storage.local.set({ rec: { video: false, photos: false } });
listFiles(); update();
