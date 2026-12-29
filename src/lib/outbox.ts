/**
 * Offline support shared by the Mantap app and Machinery:
 * - registerOfflineWorker(): installs sw.js at the site's top folder so the pages open and show their last data with no signal.
 * - The outbox: a form saved with no signal is kept on this phone (IndexedDB, photos included)
 *   and sent by itself when the signal is back (on open, when back online, and every minute).
 */
import { useEffect, useState } from 'react';

export function registerOfflineWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // The site's top folder, from this built file (in assets/): the same for the app and Machinery
  // pages, at https://mantap.opispro.com/ or https://mjmelon.github.io/Mantap/
  const root = new URL('../', import.meta.url).href;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(root + 'sw.js', { scope: root }).catch((e) => console.warn('[offline] worker not installed', e));
  });
}

// ---- is it the signal? ----------------------------------------------------------------

const NET_WORDS = /failed to fetch|fetch failed|networkerror|network request failed|load failed|network|timed? ?out|aborted|err_internet|err_network/i;

/** True when the error looks like no signal (or the phone says it is offline). */
export function looksOffline(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e ?? '');
  return NET_WORDS.test(msg);
}

/** Can the phone reach this server now? (any answer = yes; a throw or 5 s with none = no) */
export async function reachable(baseUrl: string): Promise<boolean> {
  if (navigator.onLine === false) return false;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    await fetch(baseUrl.replace(/\/$/, '') + '/auth/v1/health', { cache: 'no-store', signal: ctl.signal });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

/** After a failed send: was it the signal? (the message says so, or the server cannot be reached) */
export async function noSignal(e: unknown, baseUrl: string): Promise<boolean> {
  return looksOffline(e) || !(await reachable(baseUrl));
}

// ---- the outbox ----------------------------------------------------------------------

export type Job = {
  id: string;
  app: string; // 'mantap' | 'machinery'
  kind: string;
  label: string; // shown in the waiting list, e.g. "Diesel · 40 L · JLB 1234"
  payload: Record<string, unknown>;
  files: Record<string, Blob>;
  done: Record<string, unknown>; // steps already done (e.g. photos uploaded), so a retry does not repeat them
  created: string;
  tries: number;
  error?: string; // the server refused it (not the signal): shown, kept until removed
};

/** step(key, fn): runs fn once; its result is kept on the job, so a later retry skips it. */
export type Step = <T>(key: string, fn: () => Promise<T>) => Promise<T>;
/** Sends one job. Whatever it returns is kept a moment for sendNow (e.g. the case the server made). */
export type Handler = (job: Job, step: Step) => Promise<unknown>;

const DB = 'mantap-outbox';
const STORE = 'jobs';
const handlers = new Map<string, Handler>();
const servers = new Map<string, string>(); // app → its Supabase URL (to check the signal)
const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mantap-outbox') : null;
channel?.addEventListener('message', () => listeners.forEach((f) => f()));
function changed() {
  listeners.forEach((f) => f());
  channel?.postMessage('changed');
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
    t.onabort = () => { db.close(); reject(t.error); };
  });
}

export async function listJobs(app: string): Promise<Job[]> {
  const all = ((await tx<Job[]>('readonly', (s) => s.getAll() as IDBRequest<Job[]>)) || []) as Job[];
  return all.filter((j) => j.app === app).sort((a, b) => a.created.localeCompare(b.created));
}
const putJob = (job: Job) => tx('readwrite', (s) => s.put(job));
export async function removeJob(id: string) {
  await tx('readwrite', (s) => s.delete(id));
  changed();
}

/** Keeps a form on this phone to send later. */
export async function queueJob(app: string, kind: string, label: string, payload: Record<string, unknown>, files: Record<string, Blob> = {}, done: Record<string, unknown> = {}): Promise<Job> {
  const job: Job = { id: crypto.randomUUID(), app, kind, label, payload, files, done, created: new Date().toISOString(), tries: 0 };
  await putJob(job);
  changed();
  return job;
}

export function onJob(app: string, kind: string, fn: Handler) {
  handlers.set(app + ':' + kind, fn);
}

// One send at a time per app: a second call waits for the one running, then runs itself (it then
// usually finds nothing left). Two at once would both read the same jobs and send them twice.
const chains = new Map<string, Promise<unknown>>();
const results = new Map<string, unknown>(); // job id → what its handler returned (read by sendNow)
// A send that never answers (one bar of signal) must not hold every later send for ever. The job's
// client_uid makes a retry of one that did land harmless.
const JOB_TIMEOUT_MS = 90_000;
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p.finally(() => clearTimeout(timer)), new Promise<T>((_, no) => { timer = setTimeout(() => no(new Error('timeout: no answer from the server')), ms); })]);
}
const lastSyncKey = (app: string) => 'mantap-last-sync:' + app;
/** When everything waiting for this app was last sent (ms), or 0. */
export const lastSync = (app: string) => Number(localStorage.getItem(lastSyncKey(app)) || 0);

/** Sends what is waiting, oldest first. Stops at the first "no signal". Returns how many were sent. */
export function sendWaiting(app: string, opts: { retryRefused?: boolean } = {}): Promise<number> {
  const run = () => drain(app, opts);
  const next = (chains.get(app) || Promise.resolve()).then(run, run);
  chains.set(app, next.catch(() => {}));
  return next;
}

async function drain(app: string, opts: { retryRefused?: boolean }): Promise<number> {
  if (navigator.onLine === false) return 0;
  let sent = 0, stopped = false;
  try {
    for (const job of await listJobs(app)) {
      if (job.error && !opts.retryRefused) continue;
      const fn = handlers.get(app + ':' + job.kind);
      if (!fn) continue;
      const step: Step = async (key, run) => {
        if (key in job.done) return job.done[key] as never;
        const out = await run();
        job.done[key] = out;
        await putJob(job);
        return out;
      };
      try {
        results.set(job.id, await withTimeout(fn(job, step), JOB_TIMEOUT_MS));
        await tx('readwrite', (s) => s.delete(job.id));
        sent++;
        changed();
      } catch (e) {
        job.tries++;
        const server = servers.get(app);
        if (server ? await noSignal(e, server) : looksOffline(e)) {
          await putJob(job);
          stopped = true;
          break; // still no signal: try again later
        }
        job.error = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
        await putJob(job);
        changed();
      }
    }
  } catch { stopped = true; }
  if (!stopped) {
    const left = (await listJobs(app).catch(() => [])).filter((j) => !j.error).length;
    if (!left) try { localStorage.setItem(lastSyncKey(app), String(Date.now())); } catch { /* full */ }
  }
  return sent;
}

/**
 * Save path for a form: the job is already in the outbox; try to send it now.
 * sent → the server has it (result: what the handler returned); queued → kept on this phone
 * (no signal), sent by itself later; refused → the server said no (the job is taken out again,
 * so the form can be corrected and saved again).
 */
export async function sendNow(app: string, id: string): Promise<{ state: 'sent' | 'queued' | 'refused'; result?: unknown; error?: string; job?: Job }> {
  await sendWaiting(app).catch(() => 0);
  const job = (await listJobs(app).catch(() => [])).find((j) => j.id === id);
  if (!job) { const result = results.get(id); results.delete(id); return { state: 'sent', result }; }
  if (job.error) { await removeJob(id); return { state: 'refused', error: job.error, job }; }
  return { state: 'queued', job };
}

/** Sends waiting forms now, when the signal comes back, and every minute. */
export function startOutbox(app: string, server: string) {
  servers.set(app, server);
  const go = () => { sendWaiting(app).catch(() => {}); };
  go();
  window.addEventListener('online', go);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && go());
  const timer = setInterval(go, 60_000);
  return () => { window.removeEventListener('online', go); clearInterval(timer); };
}

/** The forms waiting on this phone (updates as they are sent). */
export function useOutbox(app: string) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    let live = true;
    const load = () => { listJobs(app).then((j) => live && setJobs(j)).catch(() => {}); };
    load();
    listeners.add(load);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { live = false; listeners.delete(load); window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [app]);
  return { jobs, online, waiting: jobs.filter((j) => !j.error), refused: jobs.filter((j) => j.error) };
}
