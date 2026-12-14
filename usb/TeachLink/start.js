// Finds the TeachLink phone on the local network (hotspot or USB tethering) and opens it.
'use strict';
const cfg = window.TEACHLINK_CONFIG || {};
const PORT = cfg.port || 8765;
const qs = new URLSearchParams(location.search);
const pass = new URLSearchParams();
for (const k of ['vid', 'pc', 'office']) if (qs.get(k) != null) pass.set(k, qs.get(k));
const $ = (s) => document.querySelector(s);
const seen = new Set();
let opened = false;

if (qs.get('recovered')) {
  const r = $('#recovered'); r.hidden = false;
  r.textContent = 'The USB was removed last time without closing Firefox. TeachLink checked your profile and repaired: ' + qs.get('recovered');
}

function open(base) {
  if (opened) return; opened = true;
  try { localStorage.setItem('teachlink.last', base); } catch {}
  location.href = `${base}/?${pass}`;
}

async function probe(ip) {
  if (seen.has(ip)) return; seen.add(ip);
  try {
    const r = await fetch(`http://${ip}:${PORT}/ping`, { cache: 'no-store', signal: AbortSignal.timeout(1800) });
    const j = await r.json();
    if (j.app !== 'teachlink') return;
    const a = document.createElement('a'); a.className = 'phone'; a.href = '#';
    a.innerHTML = `<span>📱 ${j.device.replace(/[<>&]/g, '')}</span><span>Connect →</span>`;
    a.onclick = (e) => { e.preventDefault(); open(`http://${ip}:${PORT}`); };
    $('#found').append(a);
    found.push(ip);
  } catch { /* not here */ }
}
const found = [];

/** This PC's own addresses (Firefox shows them because the USB profile allows it). */
function localIps() {
  return new Promise((resolve) => {
    const ips = new Set();
    let pc;
    try { pc = new RTCPeerConnection({ iceServers: [] }); } catch { resolve([]); return; }
    pc.createDataChannel('x');
    pc.onicecandidate = (e) => {
      if (!e.candidate) { pc.close(); resolve([...ips]); return; }
      const m = /(\d+\.\d+\.\d+\.\d+)/.exec(e.candidate.candidate); if (m) ips.add(m[1]);
    };
    pc.createOffer().then((o) => pc.setLocalDescription(o));
    setTimeout(() => { try { pc.close(); } catch {} resolve([...ips]); }, 2500);
  });
}

async function pool(list, n, fn) {
  const q = [...list];
  await Promise.all(Array.from({ length: n }, async () => { while (q.length && !opened) await fn(q.shift()); }));
}

async function search() {
  const last = (() => { try { return localStorage.getItem('teachlink.last'); } catch { return null; } })();
  const first = [];
  if (last) first.push(last.replace(/^http:\/\//, '').replace(/:\d+$/, ''));
  first.push('192.168.43.1', '192.168.42.129', '192.168.49.1', '172.20.10.1');
  $('#status').textContent = 'Checking the usual hotspot addresses';
  await pool(first, 6, probe);
  if (found.length === 1) return open(`http://${found[0]}:${PORT}`);

  const mine = (await localIps()).filter((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip));
  for (const ip of mine) {
    const base = ip.split('.').slice(0, 3).join('.');
    $('#status').textContent = `Searching ${base}.x`;
    const list = [base + '.1'];
    for (let i = 2; i < 255; i++) list.push(`${base}.${i}`);
    await pool(list.filter((x) => x !== ip), 48, probe);
    if (found.length) break;
  }
  if (found.length === 1) return open(`http://${found[0]}:${PORT}`);
  $('#spin').style.display = 'none';
  $('#status').textContent = found.length ? 'Pick your phone' : 'Phone not found on this network';
  if (!found.length) setTimeout(() => { if (!opened) { seen.clear(); $('#spin').style.display = ''; search(); } }, 8000);
}

if (cfg.cloudUrl) {
  $('#cloudBox').hidden = false;
  $('#cloudBtn').onclick = () => { opened = true; location.href = `${cfg.cloudUrl.replace(/\/$/, '')}/?${pass}`; };
}
$('#go').onclick = () => {
  let v = $('#addr').value.trim(); if (!v) return;
  if (!/^https?:\/\//.test(v)) v = 'http://' + v;
  if (!/:\d+$/.test(v.replace(/\/$/, ''))) v = v.replace(/\/$/, '') + ':' + PORT;
  open(v.replace(/\/$/, ''));
};
search();
