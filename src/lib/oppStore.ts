/**
 * The Stock page's phone store (IndexedDB 'opp-store', see public/stock/opp-store.js), opened from
 * the Mantap app: the Daily Update keeps the rainfall it saved there, and the sync button counts
 * the Stock changes waiting to be sent. Keys and values are strings, as on the Stock page.
 */
const DB = 'opp-store';
const ST = 'kv';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(ST, mode);
    const req = fn(t.objectStore(ST));
    t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
    t.onabort = () => { db.close(); reject(t.error); };
  });
}

export async function storeGet(key: string): Promise<string | null> {
  // Not moved over yet (the Stock page moves localStorage once, when it opens): read it there
  const v = await run<string>('readonly', (s) => s.get(key) as IDBRequest<string>).catch(() => undefined);
  if (v != null) return v;
  try { return localStorage.getItem(key); } catch { return null; }
}

export async function storeSet(key: string, value: string): Promise<void> {
  try {
    await run('readwrite', (s) => s.put(value, key));
    try { localStorage.removeItem(key); } catch { /* */ }
  } catch {
    try { localStorage.setItem(key, value); } catch { /* full: the record is on the server or in the outbox */ }
  }
}

/** Stock records waiting on this phone (the page's per-record list, plus old-style queue entries). */
export async function stockWaitingCount(): Promise<number> {
  try {
    const keys = ((await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys())) || []).map(String);
    let n = 0;
    for (const k of keys.filter((x) => x.startsWith('opp_pend::'))) {
      try { n += Object.keys(JSON.parse((await storeGet(k)) || '{}')).length; } catch { /* */ }
    }
    if (n) return n;
    const q = JSON.parse((await storeGet('opp_sync_queue')) || '[]');
    return Array.isArray(q) ? q.length : 0;
  } catch {
    return 0;
  }
}
