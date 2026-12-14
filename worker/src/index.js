import { DurableObject } from 'cloudflare:workers';
import { Limiter, normaliseIce, sha256, validPin, validRoom, validVid } from './logic.js';

const STUN = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
const PIN_TTL = 30 * 60 * 1000;
const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) {
      // One lobby object is plenty for personal use.
      const lobby = env.LOBBY.get(env.LOBBY.idFromName('lobby'));
      return lobby.fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.pinLimit = new Limiter(10, 60_000);
  }

  async fetch(req) {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') || 'x';
    try {
      if (url.pathname === '/api/room' && req.method === 'POST') return await this.register(await req.json());
      if (url.pathname.startsWith('/api/pin/')) {
        if (!this.pinLimit.allow(ip)) return json({ error: 'Too many tries. Wait a minute.' }, 429);
        return await this.lookupPin(url.pathname.slice(9));
      }
      if (url.pathname === '/ws/phone') return await this.phoneSocket(req, url);
      if (url.pathname === '/ws/viewer') return await this.viewerSocket(req, url);
    } catch (e) {
      return json({ error: e.message || 'error' }, 400);
    }
    return json({ error: 'not found' }, 404);
  }

  /** The phone claims its room (first come keeps it) and publishes its current PIN. */
  async register(b) {
    if (!validRoom(b.room) || typeof b.secret !== 'string' || b.secret.length < 16) return json({ error: 'bad room' }, 400);
    const hash = await sha256(b.secret);
    const key = 'room:' + b.room;
    const old = await this.ctx.storage.get(key);
    if (old && old.hash !== hash) return json({ error: 'room belongs to another phone' }, 403);
    if (old && old.pin) await this.ctx.storage.delete('pin:' + old.pin);
    const rec = { hash, name: String(b.name || 'Phone').slice(0, 40), pin: validPin(b.pin) ? b.pin : null, pinAt: Date.now() };
    await this.ctx.storage.put(key, rec);
    if (rec.pin) await this.ctx.storage.put('pin:' + rec.pin, { room: b.room, at: rec.pinAt });
    return json({ ok: true, ice: await this.ice() });
  }

  async lookupPin(pin) {
    if (!validPin(pin)) return json({ error: 'The PIN has 6 digits' }, 400);
    const p = await this.ctx.storage.get('pin:' + pin);
    if (!p || Date.now() - p.at > PIN_TTL) return json({ error: 'PIN not found or expired. Check the phone.' }, 404);
    return json({ room: p.room });
  }

  async ice() {
    const id = this.env.TURN_KEY_ID, token = this.env.TURN_KEY_API_TOKEN;
    if (!id || !token) return STUN;
    for (const path of ['generate-ice-servers', 'generate']) {
      try {
        const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/${path}`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: 86400 }),
        });
        if (r.ok) { const list = normaliseIce(await r.json()); if (list.length) return [...STUN, ...list]; }
      } catch { /* try the other endpoint */ }
    }
    return STUN;
  }

  async phoneSocket(req, url) {
    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'websocket expected' }, 426);
    const room = url.searchParams.get('room'), secret = url.searchParams.get('secret') || '';
    const rec = validRoom(room) && await this.ctx.storage.get('room:' + room);
    if (!rec || rec.hash !== await sha256(secret)) return json({ error: 'not your room' }, 403);
    for (const old of this.ctx.getWebSockets('phone:' + room)) old.close(4000, 'replaced');
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, ['phone:' + room]);
    server.serializeAttachment({ role: 'phone', room });
    // PCs that were waiting say hello again.
    for (const v of this.ctx.getWebSockets('viewers:' + room)) v.send(JSON.stringify({ t: 'phone-online' }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async viewerSocket(req, url) {
    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'websocket expected' }, 426);
    const room = url.searchParams.get('room'), vid = url.searchParams.get('vid');
    if (!validRoom(room) || !validVid(vid)) return json({ error: 'bad request' }, 400);
    if (!await this.ctx.storage.get('room:' + room)) return json({ error: 'unknown room' }, 404);
    const tag = `viewer:${room}:${vid}`;
    for (const old of this.ctx.getWebSockets(tag)) old.close(4000, 'replaced');
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [tag, 'viewers:' + room]);
    server.serializeAttachment({ role: 'viewer', room, vid });
    if (this.ctx.getWebSockets('phone:' + room).length === 0) server.send(JSON.stringify({ t: 'phone-offline' }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 256 * 1024) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    const a = ws.deserializeAttachment() || {};
    if (a.role === 'phone') {
      if (m.t === 'msg' && validVid(m.to)) for (const v of this.ctx.getWebSockets(`viewer:${a.room}:${m.to}`)) v.send(JSON.stringify(m.m));
      else if (m.t === 'kick' && validVid(m.vid)) for (const v of this.ctx.getWebSockets(`viewer:${a.room}:${m.vid}`)) v.close(4001, 'kicked');
    } else if (a.role === 'viewer') {
      const phones = this.ctx.getWebSockets('phone:' + a.room);
      if (!phones.length) { ws.send(JSON.stringify({ t: 'phone-offline' })); return; }
      for (const p of phones) p.send(JSON.stringify({ t: 'msg', from: a.vid, m }));
    }
  }

  async webSocketClose(ws) {
    const a = ws.deserializeAttachment() || {};
    if (a.role === 'viewer') for (const p of this.ctx.getWebSockets('phone:' + a.room)) p.send(JSON.stringify({ t: 'leave', vid: a.vid }));
  }

  async webSocketError(ws) { await this.webSocketClose(ws); }
}
