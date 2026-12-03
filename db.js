// IndexedDB wrapper. All data stays on this device.
// v1: entries. v2: + foods (My foods), photos, plans, settings.
const DB = (() => {
  const NAME = 'meal-tracking';
  const VERSION = 2;
  const STORES = ['entries', 'foods', 'photos', 'plans', 'settings'];
  let dbPromise;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(NAME, VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('entries')) {
            db.createObjectStore('entries', { keyPath: 'id' }).createIndex('date', 'date');
          }
          if (!db.objectStoreNames.contains('foods')) {
            const s = db.createObjectStore('foods', { keyPath: 'id' });
            s.createIndex('nameLower', 'nameLower');
            s.createIndex('barcode', 'barcode');
          }
          if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('plans')) {
            db.createObjectStore('plans', { keyPath: 'id' }).createIndex('date', 'date');
          }
          if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
    });
  }

  return {
    STORES,
    all: (store) => tx(store, 'readonly', (s) => s.getAll()),
    get: (store, key) => tx(store, 'readonly', (s) => s.get(key)),
    byIndex: (store, index, value) => tx(store, 'readonly', (s) => s.index(index).getAll(value)),
    put: (store, value) => tx(store, 'readwrite', (s) => s.put(value)),
    remove: (store, key) => tx(store, 'readwrite', (s) => s.delete(key)),
    clear: (store) => tx(store, 'readwrite', (s) => s.clear()),
    async getSetting(key, fallback = null) {
      const row = await this.get('settings', key);
      return row ? row.value : fallback;
    },
    setSetting: (key, value) => tx('settings', 'readwrite', (s) => s.put({ key, value })),
  };
})();
