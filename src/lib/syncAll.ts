/**
 * The sync button on the Mantap home: sends everything kept on this phone with no signal.
 *   - Daily Update (rainfall, Machinery Status): the Mantap outbox
 *   - Machinery forms (Diesel record, repair / service request): the Machinery outbox
 *   - Stock (and rainfall) records: the Stock page's own queue (localStorage opp_sync_queue),
 *     which that page sends when it opens: it is opened out of sight until the queue is empty.
 */
import { listJobs, sendWaiting } from './outbox';
import { APP as MANTAP_APP, startMantapOutbox } from './mantapOffline';
import { cmmsSignedIn } from './cmms';
import { stockWaitingCount } from './oppStore';

const MACHINERY_APP = 'machinery';

const stockWaiting = () => stockWaitingCount();

export interface Waiting { mantap: number; machinery: number; stock: number; refused: number; total: number }

/** What is waiting on this phone to be sent. */
export async function countWaiting(): Promise<Waiting> {
  const [m, mach] = await Promise.all([listJobs(MANTAP_APP).catch(() => []), listJobs(MACHINERY_APP).catch(() => [])]);
  const stock = await stockWaiting();
  return {
    mantap: m.length, machinery: mach.length, stock,
    refused: [...m, ...mach].filter((j) => j.error).length,
    total: m.length + mach.length + stock,
  };
}

/** Opens the Stock page out of sight so it sends its queue; waits until the queue is empty (max 60 s). */
function drainStock(): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none';
    frame.src = `${import.meta.env.BASE_URL}stock/index.html?module=stock`;
    const started = Date.now();
    const done = () => { clearInterval(timer); frame.remove(); resolve(); };
    const timer = setInterval(async () => { if (!(await stockWaiting()) || Date.now() - started > 60_000) done(); }, 1000);
    document.body.appendChild(frame);
  });
}

/** Sends everything waiting (forms refused before are tried again too). Returns what is still waiting. */
export async function syncAll(): Promise<Waiting> {
  startMantapOutbox();
  await sendWaiting(MANTAP_APP, { retryRefused: true }).catch(() => 0);
  if ((await listJobs(MACHINERY_APP).catch(() => [])).length && (await cmmsSignedIn())) {
    // The Machinery senders (same outbox, Machinery's own database)
    // @ts-ignore: a JavaScript module of the Machinery screens
    const mach = await import('../../machinery/src/lib/offline.js');
    mach.startMachineryOutbox();
    await sendWaiting(MACHINERY_APP, { retryRefused: true }).catch(() => 0);
  }
  if (await stockWaiting()) await drainStock();
  return countWaiting();
}
