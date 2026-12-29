/* Mantap: where the Stock page keeps its data on the phone.
 *
 * The records of each location (port_*::<location>), the deletions not sent yet, and the list of
 * changes waiting to be sent used to live in localStorage. That is about 5 MB for the whole site,
 * shared with everything else, and it already held photos as data URLs, so a full phone silently
 * stopped keeping work. They live in IndexedDB now (no such limit), behind the same small API
 * (getItem / setItem / removeItem with strings), so the page reads them the way it always did.
 *
 * - oppStoreReady: a promise, resolved once IndexedDB has been read into memory. The page waits for
 *   it before it starts (reads are from memory, so they stay synchronous).
 * - Moving over from localStorage happens once per phone: each key is written to IndexedDB, and only
 *   after every write is confirmed are the localStorage copies removed, so unsent work is never lost.
 * - No IndexedDB at all (very old browser, some private modes): localStorage as before.
 * - The Mantap app (src/lib/oppStore.ts) opens the same database for the rainfall it keeps here.
 */
(function () {
    var DB = 'opp-store', ST = 'kv';
    var DATA_KEY = /^(port_[a-z_]+::|opp_deleted_txn_ids::|opp_pend::|opp_base::|opp_sync_queue$)/;
    var mem = new Map();
    var db = null, useLS = false;
    var early = new Map(); // writes made before the database was open
    var writes = Promise.resolve();

    function openDb() {
        return new Promise(function (res, rej) {
            var r = indexedDB.open(DB, 1);
            r.onupgradeneeded = function () { r.result.createObjectStore(ST); };
            r.onsuccess = function () { res(r.result); };
            r.onerror = function () { rej(r.error); };
            r.onblocked = function () { rej(new Error('blocked')); };
        });
    }
    function put(k, v) {
        return new Promise(function (res, rej) {
            var t = db.transaction(ST, 'readwrite'), s = t.objectStore(ST);
            if (v === null) s.delete(k); else s.put(v, k);
            t.oncomplete = function () { res(); };
            t.onerror = function () { rej(t.error); };
            t.onabort = function () { rej(t.error); };
        });
    }
    function write(k, v) {
        if (useLS) {
            try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { console.warn('[store] phone storage full:', k); }
            return;
        }
        if (!db) { early.set(k, v); return; }
        writes = writes.then(function () { return put(k, v); }).catch(function (e) { console.warn('[store] could not keep', k, e); });
    }

    window.oppStore = {
        isData: function (k) { return DATA_KEY.test(String(k)); },
        getItem: function (k) { return mem.has(k) ? mem.get(k) : null; },
        setItem: function (k, v) { v = String(v); mem.set(k, v); write(k, v); },
        removeItem: function (k) { mem.delete(k); write(k, null); },
        keys: function () { return Array.from(mem.keys()); },
        /** resolves when everything written so far is on disk */
        flushed: function () { return writes; },
    };
    // The page uses this in place of localStorage: data keys go to the store, the rest to localStorage
    window.oppLS = {
        getItem: function (k) { return oppStore.isData(k) ? oppStore.getItem(k) : localStorage.getItem(k); },
        setItem: function (k, v) { if (oppStore.isData(k)) oppStore.setItem(k, v); else localStorage.setItem(k, v); },
        removeItem: function (k) { if (oppStore.isData(k)) oppStore.removeItem(k); else localStorage.removeItem(k); },
    };

    function fromLocalStorage() {
        useLS = true;
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && DATA_KEY.test(k) && !mem.has(k)) mem.set(k, localStorage.getItem(k));
        }
        early.forEach(function (v, k) { write(k, v); });
        early.clear();
    }

    window.oppStoreReady = (async function () {
        if (typeof indexedDB === 'undefined') return fromLocalStorage();
        try {
            db = await openDb();
            await new Promise(function (res, rej) {
                var t = db.transaction(ST, 'readonly'), s = t.objectStore(ST);
                var ks = s.getAllKeys(), vs = s.getAll();
                t.oncomplete = function () { ks.result.forEach(function (k, i) { if (!mem.has(k)) mem.set(k, vs.result[i]); }); res(); };
                t.onerror = function () { rej(t.error); };
            });
            // Once: move what is still in localStorage (an older version of this page kept it there)
            var move = [];
            for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && DATA_KEY.test(k)) move.push(k); }
            for (var j = 0; j < move.length; j++) {
                var key = move[j], v = localStorage.getItem(key);
                if (v == null) continue;
                if (key === 'opp_sync_queue' && mem.has(key)) { // both: keep every waiting entry of each
                    var a = [], b = [];
                    try { a = JSON.parse(mem.get(key)) || []; } catch (e) {}
                    try { b = JSON.parse(v) || []; } catch (e) {}
                    b.forEach(function (q) { if (!a.some(function (x) { return x.key === q.key && x.estate === q.estate; })) a.push(q); });
                    v = JSON.stringify(a);
                } else if (mem.has(key)) continue; // already here (newer): the localStorage copy just goes
                await put(key, v); // confirmed on disk before anything is removed below
                mem.set(key, v);
            }
            move.forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
            early.forEach(function (v, k) { if (v === null) mem.delete(k); else mem.set(k, v); write(k, v); });
            early.clear();
            try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
        } catch (e) {
            console.warn('[store] IndexedDB not usable, keeping data in localStorage', e);
            db = null;
            fromLocalStorage();
        }
    })();
})();
