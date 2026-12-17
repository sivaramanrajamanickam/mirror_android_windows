// TeachLink file cache: every file the phone sends (or that is synced from the phone's shared
// folder) is kept here, inside the USB's Firefox profile, so it opens again instantly without
// sending it from the phone a second time. A copy is also saved to the USB's Downloads folder
// (Downloads/TeachLink/Shared). Used by background.js and file.js.
'use strict';
(function () {
  const DB = 'teachlink-files', STORE = 'files', LIMIT = 1.5 * 1024 * 1024 * 1024; // keep up to 1.5 GB
  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((ok, no) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { const s = r.result.createObjectStore(STORE, { keyPath: 'key' }); s.createIndex('used', 'used'); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then((d) => new Promise((ok, no) => {
      const t = d.transaction(STORE, mode); const s = t.objectStore(STORE);
      let out; Promise.resolve(fn(s)).then((v) => { out = v; });
      t.oncomplete = () => ok(out); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
    }));
  }
  const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const keyOf = (name, size) => `${name}|${size}`;

  globalThis.TLFiles = {
    keyOf,
    /** { key, name, size, mime, blob, saved, used, downloadId } or undefined */
    get: (key) => tx('readonly', (s) => req(s.get(key))),
    meta: (key) => tx('readonly', (s) => req(s.get(key))).then((r) => r && { key: r.key, name: r.name, size: r.size, mime: r.mime, downloadId: r.downloadId }),
    put: (rec) => tx('readwrite', (s) => req(s.put(rec))),
    touch: (key) => tx('readwrite', async (s) => { const r = await req(s.get(key)); if (r) { r.used = Date.now(); await req(s.put(r)); } }),
    /** Keeps the cache under its size limit by dropping the files opened longest ago. */
    prune: () => tx('readwrite', async (s) => {
      const all = await req(s.index('used').getAll());
      let total = all.reduce((n, r) => n + (r.size || 0), 0);
      for (const r of all) { if (total <= LIMIT) break; await req(s.delete(r.key)); total -= r.size || 0; }
    }),
  };
})();
