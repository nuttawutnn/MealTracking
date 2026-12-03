// Small IndexedDB wrapper. Data stays on this device only.
const DB = (() => {
  const NAME = 'meal-tracking';
  const VERSION = 1;
  let dbPromise;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(NAME, VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('entries')) {
            const store = db.createObjectStore('entries', { keyPath: 'id' });
            store.createIndex('date', 'date');
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('entries', mode);
      const result = fn(t.objectStore('entries'));
      t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
      t.onerror = () => reject(t.error);
    });
  }

  return {
    byDate: (date) => tx('readonly', (s) => s.index('date').getAll(date)),
    all: () => tx('readonly', (s) => s.getAll()),
    put: (entry) => tx('readwrite', (s) => s.put(entry)),
    remove: (id) => tx('readwrite', (s) => s.delete(id)),
  };
})();
