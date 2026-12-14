/**
 * Client-side IndexedDB blob store for recent waveform capture bytes (issue #290).
 * Never uploads bytes; degrades silently when IndexedDB is unavailable, blocked,
 * or over browser storage quota.
 */

export const RECENT_CAPTURES_DB_NAME = "fvf-viewer-recent-captures";
export const RECENT_CAPTURES_STORE_NAME = "captures";
export const RECENT_CAPTURES_MAX_ITEMS = 8;
export const RECENT_CAPTURES_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
export const RECENT_CAPTURES_MAX_FILE_BYTES = 15 * 1024 * 1024;

export interface RecentCapturesBlobStore {
  get(key: string): Promise<ArrayBuffer | null>;
  put(key: string, bytes: ArrayBuffer): Promise<boolean>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

function openRecentDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(RECENT_CAPTURES_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RECENT_CAPTURES_STORE_NAME)) {
          db.createObjectStore(RECENT_CAPTURES_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function toArrayBuffer(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }
  if (ArrayBuffer.isView(value)) {
    const view = new Uint8Array(
      value.buffer,
      value.byteOffset,
      value.byteLength,
    );
    return view.slice().buffer;
  }
  return null;
}

export const browserIndexedDbBlobStore: RecentCapturesBlobStore = {
  async get(key) {
    const db = await openRecentDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(RECENT_CAPTURES_STORE_NAME, "readonly");
        const store = tx.objectStore(RECENT_CAPTURES_STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve(toArrayBuffer(req.result));
        req.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
        tx.oncomplete = () => db.close();
      } catch {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve(null);
      }
    });
  },

  async put(key, bytes) {
    const db = await openRecentDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const copy = bytes.slice(0);
        const tx = db.transaction(RECENT_CAPTURES_STORE_NAME, "readwrite");
        const store = tx.objectStore(RECENT_CAPTURES_STORE_NAME);
        store.put(copy, key);
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          resolve(false);
        };
        tx.onabort = () => {
          db.close();
          resolve(false);
        };
      } catch {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve(false);
      }
    });
  },

  async delete(key) {
    const db = await openRecentDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(RECENT_CAPTURES_STORE_NAME, "readwrite");
        tx.objectStore(RECENT_CAPTURES_STORE_NAME).delete(key);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      } catch {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      }
    });
  },

  async clear() {
    const db = await openRecentDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(RECENT_CAPTURES_STORE_NAME, "readwrite");
        tx.objectStore(RECENT_CAPTURES_STORE_NAME).clear();
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      } catch {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      }
    });
  },
};

export interface MemoryBlobStore extends RecentCapturesBlobStore {
  keys(): string[];
  totalBytes(): number;
}

export function createMemoryBlobStore(): MemoryBlobStore {
  const map = new Map<string, ArrayBuffer>();
  return {
    async get(key) {
      const entry = map.get(key);
      return entry ? entry.slice(0) : null;
    },
    async put(key, bytes) {
      map.set(key, bytes.slice(0));
      return true;
    },
    async delete(key) {
      map.delete(key);
    },
    async clear() {
      map.clear();
    },
    keys() {
      return [...map.keys()];
    },
    totalBytes() {
      let total = 0;
      for (const buf of map.values()) total += buf.byteLength;
      return total;
    },
  };
}

let activeBlobStore: RecentCapturesBlobStore = browserIndexedDbBlobStore;

export function getRecentCapturesBlobStore(): RecentCapturesBlobStore {
  return activeBlobStore;
}

export function setRecentCapturesBlobStore(
  store: RecentCapturesBlobStore,
): void {
  activeBlobStore = store;
}

export function resetRecentCapturesBlobStore(): void {
  activeBlobStore = browserIndexedDbBlobStore;
}
