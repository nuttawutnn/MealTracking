// Data layer (Release 2): the same functions as the Release 1 phone storage, but the data
// lives in the cloud (Backend.data). Each list is read once after login and kept in memory,
// so screens stay fast and can still be viewed when the internet drops. A change is saved to
// the cloud first; only when that works is the copy in memory updated.
const DB = (() => {
  const STORES = ['entries', 'foods', 'photos', 'plans', 'settings'];
  const KEY = { settings: 'key' }; // the id field of each list (default 'id')
  const INDEX = { date: (r) => r.date, nameLower: (r) => r.nameLower, barcode: (r) => r.barcode };
  const keyOf = (store, row) => row[KEY[store] || 'id'];
  let cache = {};   // store -> Promise<Map(id -> row)>
  let photos = new Map(); // id -> Promise<Blob|null>
  let pending = 0;

  function rows(store) {
    if (!cache[store]) {
      cache[store] = Backend.data.load(store)
        .then((list) => new Map(list.map((r) => [keyOf(store, r), r])))
        .catch((err) => { delete cache[store]; throw err; });
    }
    return cache[store];
  }
  const copy = (v) => (v == null ? v : structuredClone(v));

  // Every write goes through here: shows "saving…", and a clear message if it fails.
  async function write(fn) {
    pending++;
    const timer = setTimeout(() => pending && DB.onSaving(true), 400);
    try {
      return await fn();
    } catch (err) {
      DB.onSaveFailed(err);
      throw err;
    } finally {
      clearTimeout(timer);
      if (--pending === 0) DB.onSaving(false);
    }
  }

  // ---- photos: kept as files; the app still sees { id, data: ArrayBuffer, type } ----
  const photoBlob = (id) => {
    if (!photos.has(id)) photos.set(id, Backend.data.photoGet(id).catch((err) => { photos.delete(id); throw err; }));
    return photos.get(id);
  };
  async function photoRecord(id) {
    const blob = await photoBlob(id);
    return blob ? { id, data: await blob.arrayBuffer(), type: blob.type || 'image/jpeg' } : undefined;
  }
  const toBlob = (p) => (p.image instanceof Blob ? p.image : new Blob([p.data], { type: p.type || 'image/jpeg' }));

  const DB = {
    STORES,
    onSaving: () => {},       // set by the app (C2 messages)
    onSaveFailed: () => {},
    get pending() { return pending; },
    // Forget everything in memory (log out, or another person logs in).
    reset() { cache = {}; photos = new Map(); },
    async all(store) {
      if (store === 'photos') {
        const ids = await Backend.data.photoIds();
        return (await Promise.all(ids.map(photoRecord))).filter(Boolean);
      }
      return [...(await rows(store)).values()].map(copy);
    },
    async get(store, key) {
      if (store === 'photos') return photoRecord(key);
      return copy((await rows(store)).get(key));
    },
    async byIndex(store, index, value) {
      return [...(await rows(store)).values()].filter((r) => INDEX[index](r) === value).map(copy);
    },
    put: (store, value) => write(async () => {
      const id = keyOf(store, value);
      if (store === 'photos') {
        const blob = toBlob(value);
        await Backend.data.photoPut(id, blob);
        photos.set(id, Promise.resolve(blob));
        return id;
      }
      const map = await rows(store);
      const v = copy(value);
      await Backend.data.save(store, id, v);
      map.set(id, v);
      return id;
    }),
    // Many rows in a few requests (used by import).
    putMany: (store, values) => write(async () => {
      if (store === 'photos') { for (const p of values) await DB.put('photos', p); return; }
      const map = await rows(store);
      const items = values.map((v) => ({ id: keyOf(store, v), value: copy(v) }));
      await Backend.data.saveMany(store, items);
      for (const x of items) map.set(x.id, x.value);
    }),
    remove: (store, key) => write(async () => {
      if (store === 'photos') { await Backend.data.photoRemove(key); photos.delete(key); return; }
      const map = await rows(store);
      await Backend.data.remove(store, key);
      map.delete(key);
    }),
    clear: (store) => write(async () => {
      if (store === 'photos') {
        for (const id of await Backend.data.photoIds()) await Backend.data.photoRemove(id);
        photos = new Map();
        return;
      }
      const map = await rows(store);
      await Backend.data.clear(store);
      map.clear();
    }),
    async getSetting(key, fallback = null) {
      const row = await this.get('settings', key);
      return row ? row.value : fallback;
    },
    setSetting: (key, value) => DB.put('settings', { key, value }),
  };
  return DB;
})();
