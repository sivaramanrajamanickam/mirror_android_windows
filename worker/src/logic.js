// Pure helpers (unit-tested with `node --test`).

export async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const validRoom = (r) => typeof r === 'string' && /^[a-z0-9]{12,40}$/.test(r);
export const validVid = (v) => typeof v === 'string' && /^[a-z0-9]{16,64}$/.test(v);
export const validPin = (p) => typeof p === 'string' && /^\d{6}$/.test(p);

/** Simple per-key rate limiter: at most `max` hits per `windowMs`. */
export class Limiter {
  constructor(max, windowMs) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  allow(key, now = Date.now()) {
    const arr = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.max) { this.hits.set(key, arr); return false; }
    arr.push(now); this.hits.set(key, arr);
    if (this.hits.size > 5000) this.hits.clear();
    return true;
  }
}

/** Normalises Cloudflare TURN API answers (old and new shapes) into an RTCIceServer list. */
export function normaliseIce(json) {
  const s = json && json.iceServers;
  if (!s) return [];
  const list = Array.isArray(s) ? s : [s];
  return list.filter((x) => x && x.urls).map((x) => ({
    urls: Array.isArray(x.urls) ? x.urls : [x.urls],
    ...(x.username ? { username: x.username, credential: x.credential } : {}),
  }));
}
