// TeachLink file tab: shows one file from the phone (picture, PDF, video, text, CSV) in its own
// tab, and follows the phone's scroll (up/down/left/right), zoom, page, mouse and draw commands.
import * as pdfjs from './vendor/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = browser.runtime.getURL('vendor/pdf.worker.min.mjs');

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const key = new URLSearchParams(location.search).get('k') || '';
let kind = '', zoom = 1, pdf = null, pdfPages = [], rendering = 0;
let myTab = null;
browser.tabs.getCurrent().then((t) => { myTab = t && t.id; });

const vmouse = window.TLMouse({ openTab: (url) => browser.runtime.sendMessage({ t: 'open-tab', url }) });
const drawLayer = window.TLDraw({});

function ext(name) { return (String(name).split('.').pop() || '').toLowerCase(); }
function info(t) { $('#info').textContent = t; }

async function main() {
  const rec = await TLFiles.get(key);
  if (!rec) {
    $('#name').textContent = 'File not found';
    stage.innerHTML = '<div class="card"><h2>This file is no longer here</h2><p class="muted">Send it again from the phone.</p></div>';
    return;
  }
  TLFiles.touch(key).catch(() => {});
  const { name, mime = '', blob } = rec;
  document.title = name; $('#name').textContent = name;
  const e = ext(name);
  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'].includes(e)) return showImage(blob);
  if (mime === 'application/pdf' || e === 'pdf') return showPdf(blob);
  if (mime.startsWith('video/') || mime.startsWith('audio/')) return showMedia(blob, mime);
  if (e === 'csv' || mime === 'text/csv') return showCsv(await blob.text());
  if (mime.startsWith('text/') || ['txt', 'md', 'json', 'log', 'xml', 'html', 'js', 'css'].includes(e)) return showText(await blob.text());
  kind = 'other';
  stage.innerHTML = '<div class="card"><h2></h2><p class="muted">This kind of file can’t be shown in the browser. It is saved on the USB in <b>Downloads / TeachLink / Shared</b>.</p></div>';
  stage.querySelector('h2').textContent = name;
}

// ---------------------------------------------------------------- pictures
let img = null;
function showImage(blob) {
  kind = 'image';
  img = new Image(); img.className = 'pic'; img.src = URL.createObjectURL(blob);
  img.onload = () => fitImage();
  stage.append(img);
}
function fitImage() {
  if (!img || !img.naturalWidth) return;
  const fit = Math.min((stage.clientWidth - 32) / img.naturalWidth, (stage.clientHeight - 32) / img.naturalHeight, 1.5);
  img.style.width = Math.round(img.naturalWidth * fit * zoom) + 'px';
  info(Math.round(zoom * 100) + '%');
}

// ---------------------------------------------------------------- PDF (all pages, scrollable)
async function showPdf(blob) {
  kind = 'pdf';
  pdf = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
  renderPdf();
}
async function renderPdf() {
  const job = ++rendering;
  const keepFrac = stage.scrollHeight ? stage.scrollTop / stage.scrollHeight : 0;
  const box = document.createElement('div'); box.className = 'pages';
  pdfPages = [];
  const first = await pdf.getPage(1);
  const base = first.getViewport({ scale: 1 });
  const scale = Math.max(0.2, (stage.clientWidth - 48) / base.width) * zoom;
  for (let n = 1; n <= pdf.numPages; n++) {
    const c = document.createElement('canvas');
    const vp = (n === 1 ? first : await pdf.getPage(n)).getViewport({ scale });
    c.style.width = Math.round(vp.width) + 'px'; c.style.height = Math.round(vp.height) + 'px';
    c.dataset.page = n; box.append(c); pdfPages.push(c);
  }
  stage.innerHTML = ''; stage.append(box);
  stage.scrollTop = keepFrac * stage.scrollHeight;
  info(`${pdf.numPages} page${pdf.numPages > 1 ? 's' : ''} · ${Math.round(zoom * 100)}%`);
  // Draw pages near the screen first, then the rest.
  const order = [...pdfPages].sort((a, b) => Math.abs(a.offsetTop - stage.scrollTop) - Math.abs(b.offsetTop - stage.scrollTop));
  for (const c of order) {
    if (job !== rendering) return;
    const page = await pdf.getPage(+c.dataset.page);
    const vp = page.getViewport({ scale: scale * devicePixelRatio });
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  }
}
function pdfPageAt() {
  const y = stage.scrollTop + 60;
  let i = 0; pdfPages.forEach((c, n) => { if (c.offsetTop <= y) i = n; });
  return i;
}
function pdfGo(d) {
  if (!pdfPages.length) return;
  const i = Math.max(0, Math.min(pdfPages.length - 1, pdfPageAt() + d));
  stage.scrollTo({ top: pdfPages[i].offsetTop - 12, behavior: 'smooth' });
  info(`page ${i + 1} / ${pdfPages.length} · ${Math.round(zoom * 100)}%`);
}

// ---------------------------------------------------------------- video, text, CSV
function showMedia(blob, mime) {
  kind = 'media';
  const v = document.createElement(mime.startsWith('audio/') ? 'audio' : 'video');
  v.src = URL.createObjectURL(blob); v.controls = true; v.autoplay = true;
  if (v.tagName === 'AUDIO') v.style.cssText = 'display:block;width:70%;margin:30vh auto';
  stage.append(v);
}
function showText(t) { kind = 'text'; stage.classList.remove('center'); const p = document.createElement('pre'); p.textContent = t; stage.append(p); }
function showCsv(t) {
  kind = 'text'; stage.classList.remove('center');
  const rows = t.split(/\r?\n/).filter((l) => l.length).slice(0, 5000).map((l) => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur); return out;
  });
  const tb = document.createElement('table');
  rows.forEach((r, i) => { const tr = tb.insertRow(); r.forEach((v) => { const td = document.createElement(i ? 'td' : 'th'); td.textContent = v; tr.append(td); }); });
  stage.append(tb);
}

function setZoom(op, v) {
  const z = op === 'reset' ? 1 : op === 'set' ? +v || 1 : zoom * (op === 'out' ? 1 / 1.2 : 1.2);
  zoom = Math.max(0.25, Math.min(6, z));
  if (kind === 'image') fitImage();
  else if (kind === 'pdf') renderPdf();
  else { stage.style.fontSize = Math.round(zoom * 100) + '%'; const t = stage.querySelector('pre,table'); if (t) t.style.zoom = zoom; info(Math.round(zoom * 100) + '%'); }
}

// Same feel as the add-on on web pages: ±1 is a short step, ±5 about a screen.
function step(d, axis) { const a = Math.abs(d); return a <= 1.5 ? d * Math.max(45, Math.min(120, axis * 0.1)) : a <= 5 ? d * Math.max(60, Math.min(160, axis * 0.14)) : d * 0.7; }

function run(c) {
  switch (c.c) {
    case 'scroll': stage.scrollBy({ left: step(+c.dx || 0, stage.clientWidth), top: step(c.dy != null ? +c.dy : 1, stage.clientHeight), behavior: 'smooth' }); break;
    case 'zoom': setZoom(c.op, c.v); break;
    case 'slide': case 'media':
      if (c.op === 'next' || c.op === 'prev') { if (kind === 'pdf') pdfGo(c.op === 'next' ? 1 : -1); else stage.scrollBy({ top: (c.op === 'next' ? 1 : -1) * stage.clientHeight * 0.9, behavior: 'smooth' }); }
      else { const v = stage.querySelector('video,audio'); if (v) c.op === 'pause' ? v.pause() : v.play(); }
      break;
    case 'key': {
      const k = c.key;
      if (k === 'ArrowDown' || k === 'ArrowUp') run({ c: 'scroll', dy: k === 'ArrowDown' ? 1 : -1 });
      else if (k === 'ArrowRight' || k === 'ArrowLeft') kind === 'pdf' ? pdfGo(k === 'ArrowRight' ? 1 : -1) : run({ c: 'scroll', dx: k === 'ArrowRight' ? 1 : -1, dy: 0 });
      else if (k === 'PageDown' || k === ' ' || k === 'Space') run({ c: 'scroll', dy: 5 });
      else if (k === 'PageUp') run({ c: 'scroll', dy: -5 });
      else if (k === 'Home') stage.scrollTo({ top: 0, behavior: 'smooth' });
      else if (k === 'End') stage.scrollTo({ top: stage.scrollHeight, behavior: 'smooth' });
      break;
    }
    case 'mouse': vmouse.handle(c); break;
    case 'draw': drawLayer.handle(c); break;
  }
}

browser.runtime.onMessage.addListener((m) => {
  if (m && m.to === 'file' && m.tabId === myTab && m.cmd) run(m.cmd);
});
addEventListener('resize', () => { if (kind === 'image') fitImage(); });
main().catch((e) => { stage.innerHTML = '<div class="card"><h2>Couldn’t open this file</h2><p class="muted"></p></div>'; stage.querySelector('p').textContent = e.message; });
