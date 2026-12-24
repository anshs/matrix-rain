const DB_NAME = 'matrix-rain-depth-cache';
const DB_VERSION = 1;
const STORE_NAME = 'depths';

let dbPromise = null;

/**
 * Opens (or creates) the IndexedDB database for cached depth maps.
 * @returns {Promise<IDBDatabase>} Promise resolving to the open database handle.
 */
function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  return dbPromise;
}

/**
 * Stores a processed grayscale depth map in IndexedDB.
 * @param {string} key - Unique image cache key.
 * @param {number} width - Depth map width in pixels.
 * @param {number} height - Depth map height in pixels.
 * @param {Uint8Array} data - Row-major grayscale depth values (0 = far, 255 = near).
 * @returns {Promise<void>} Resolves once the entry is saved.
 */
export async function saveDepthEntry(key, width, height, data) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({
      key,
      width,
      height,
      data: data.slice(),
      updatedAt: Date.now()
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Loads a cached depth map from IndexedDB.
 * @param {string} key - Unique image cache key.
 * @returns {Promise<{key: string, width: number, height: number, data: Uint8Array}|null>} Cached entry or null.
 */
export async function loadDepthEntry(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => {
      const record = request.result;
      if (!record) {
        resolve(null);
        return;
      }
      const data = record.data instanceof Uint8Array
        ? record.data
        : new Uint8Array(record.data);
      resolve({ key: record.key, width: record.width, height: record.height, data });
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * Lists all cache keys currently stored in IndexedDB.
 * @returns {Promise<string[]>} Array of stored image keys.
 */
export async function listDepthKeys() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).getAllKeys();
    request.onsuccess = () => resolve(request.result.map(String));
    request.onerror = () => reject(request.error);
  });
}

/**
 * Deletes every cached depth map from IndexedDB.
 * @returns {Promise<void>} Resolves once the store is cleared.
 */
export async function clearDepthCache() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
