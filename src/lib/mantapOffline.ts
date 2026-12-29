/** Daily Update (rainfall, Machinery Status) saved with no signal: kept on this phone, sent later. */
import { noSignal, onJob, queueJob, startOutbox } from './outbox';
import { SUPABASE_URL } from './config';
import { adminSupabase, supabase } from './supabase';
import { storeGet, storeSet } from './oppStore';

export const APP = 'mantap';
export const isNoSignal = (e: unknown) => noSignal(e, SUPABASE_URL);

const asError = (e: { message?: string } | null | undefined) => new Error(e?.message || 'Could not save');

export type RainJob = { preview: boolean; location: string; date: string; mm: number; companyId: string | null };

/** Saves one day's rainfall (one row per estate + day): the same row is updated if it is there. Returns the row. */
export async function sendRain(r: RainJob): Promise<Record<string, unknown>> {
  // An Intranet / PORT person (preview) is signed in on the admin client, as the Stock page reads
  const db = r.preview ? adminSupabase : supabase;
  const { data: ex, error: exErr } = await db.from('port_rainfall_txns').select('id').eq('estate', r.location).eq('date', r.date).limit(1);
  if (exErr) throw asError(exErr);
  const id = ex && ex[0] ? (ex[0] as { id: number }).id : Date.now();
  const row: Record<string, unknown> = { id, estate: r.location, date: r.date, mm: r.mm };
  if (r.companyId) row.company_id = r.companyId;
  if (!(ex && ex[0])) row.createdAt = new Date().toISOString().slice(0, 10);
  const { error } = await db.from('port_rainfall_txns').upsert(row, { onConflict: 'id' });
  if (error) throw asError(error);
  return row;
}

/** This device's copy of a rainfall day (with the photo), merged by the Stock page (its IndexedDB store). */
export async function keepRainLocally(location: string, row: Record<string, unknown>, picture?: string | null) {
  try {
    const k = 'port_rainfall_txns::' + location;
    const list = JSON.parse((await storeGet(k)) || '[]') as Record<string, unknown>[];
    const old = list.find((x) => x.date === row.date);
    const keep = list.filter((x) => String(x.id) !== String(row.id) && x.date !== row.date);
    keep.push({ ...row, picture: picture === undefined ? (old?.picture ?? null) : picture });
    await storeSet(k, JSON.stringify(keep));
  } catch { /* the record is saved on the server */ }
}

export const queueRain = (label: string, r: RainJob) => queueJob(APP, 'rain', label, r);

export type StatusJob = { preview: boolean; row: Record<string, unknown> };
export async function sendStatus(j: StatusJob) {
  const { error } = await (j.preview ? adminSupabase : supabase).from('mantap_machinery_status').upsert(j.row, { onConflict: 'estate,day,machine_id' });
  if (error) throw asError(error);
}
export const queueStatus = (label: string, j: StatusJob) => queueJob(APP, 'status', label, j);

onJob(APP, 'rain', async (job) => {
  const r = job.payload as unknown as RainJob;
  const row = await sendRain(r);
  keepRainLocally(r.location, row); // the server's id now; the photo stays
});
onJob(APP, 'status', async (job) => { await sendStatus(job.payload as unknown as StatusJob); });

let started = false;
export function startMantapOutbox() {
  if (started) return;
  started = true;
  startOutbox(APP, SUPABASE_URL);
}
