// Machinery forms saved with no signal: kept on this phone and sent by themselves later
// (see src/lib/outbox.ts, shared with the Mantap app).
import { noSignal, onJob, queueJob, sendNow, startOutbox } from '../../../src/lib/outbox.ts'
import { SUPABASE_URL } from './supabase.js'
import { saveFuelRecord, uploadRecordPhoto } from './diesel.js'
import { submitCase, uploadCaseFile } from './cmms.js'

export const APP = 'machinery'
export { useOutbox, removeJob, sendWaiting, lastSync } from '../../../src/lib/outbox.ts'

/** Was this failure the signal? (the phone is offline, or the server cannot be reached) */
export const isNoSignal = (e) => noSignal(e, SUPABASE_URL)

// Every form is saved here first and sent from here (with signal or without): the same path always.
// Each carries a client_uid made on the phone; the database keeps one record per client_uid, so a send
// retried after a cut-off is the record already there, never a second one
// (docs/sql/20270101_cmms_offline_client_uid.sql, CMMS 2).
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2))

// Diesel Usage Record: payload { companyId, userId, record }, files { zero?, after? }
onJob(APP, 'fuel', async (job, step) => {
  const { companyId, userId, record } = job.payload
  const paths = {}
  for (const slot of ['zero', 'after']) {
    if (job.files[slot]) paths[slot] = await step('photo:' + slot, () => uploadRecordPhoto(companyId, userId, job.files[slot]))
    else if (job.done['photo:' + slot]) paths[slot] = job.done['photo:' + slot]
  }
  await saveFuelRecord(companyId, { ...record, photo_path: paths.after || null, zero_photo_path: paths.zero || null })
  return { photo_path: paths.after || null, zero_photo_path: paths.zero || null }
})

// Service / repair case: payload { companyId, userId, type, data, kinds: [kind per file] }, files { f0, f1, … }
onJob(APP, 'case', async (job, step) => {
  const { companyId, userId, type, data, kinds = [] } = job.payload
  const attachments = []
  for (let i = 0; i < kinds.length; i++) {
    const key = 'file:' + i
    const path = job.files['f' + i] ? await step(key, () => uploadCaseFile(companyId, userId, job.files['f' + i])) : job.done[key]
    if (path) attachments.push({ path, kind: kinds[i] })
  }
  return await step('case', () => submitCase(companyId, type, { ...data, attachments }))
})

/** Keep a fuel record to send later. done: photos already uploaded ({ 'photo:after': path }). */
export const queueFuel = (label, payload, files, done) => queueJob(APP, 'fuel', label, payload, files, done)
export const queueCase = (label, payload, files, done) => queueJob(APP, 'case', label, payload, files, done)

/** Save a diesel record: into the outbox, then sent at once when there is signal. → sendNow's answer */
export async function saveFuel(label, { companyId, userId, record }, files) {
  startMachineryOutbox()
  const job = await queueFuel(label, { companyId, userId, record: { ...record, client_uid: record.client_uid || uid() } }, files)
  return sendNow(APP, job.id)
}
/** Save a service / repair case the same way. sent → result is the case the server made. */
export async function saveCase(label, { companyId, userId, type, data, kinds }, files) {
  startMachineryOutbox()
  const job = await queueCase(label, { companyId, userId, type, data: { ...data, client_uid: data.client_uid || uid() }, kinds }, files)
  return sendNow(APP, job.id)
}

let started = false
export function startMachineryOutbox() {
  if (started) return
  started = true
  startOutbox(APP, SUPABASE_URL)
}
