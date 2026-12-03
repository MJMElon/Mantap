import { createClient } from '@supabase/supabase-js'
import { CMMS_SUPABASE_ANON_KEY, CMMS_SUPABASE_URL } from '../lib/config'
import { adminSupabase, supabase } from '../lib/supabase'
import { getWorker } from '../lib/auth'

// Everything the CMMS screens read or save goes through ONE door: the
// mantap-worker Edge Function of CMMS 2 (MJM-Machinery-Portal). MANTAP has no
// table of its own for these records. Each call carries the person's MANTAP
// sign-in token; CMMS 2 asks MANTAP who that is and what they may do, then
// reads or writes its own database. Photos go up through one-time links that
// function hands out.

// No sign-in is kept for CMMS 2: this client only calls the function and uploads.
const cmms = createClient(CMMS_SUPABASE_URL, CMMS_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'mantap-cmms-none' }
})

/** The MANTAP sign-in of whoever is using the mobile app (a worker, or an office person looking at it). */
async function mantapToken() {
  const order = getWorker()?.preview ? [adminSupabase, supabase] : [supabase, adminSupabase]
  for (const client of order) {
    const { data } = await client.auth.getSession()
    if (data?.session?.access_token) return data.session.access_token
  }
  throw new Error('Your sign-in has ended. Please sign in again.')
}

async function call(action, body = {}) {
  const token = await mantapToken()
  const { data, error } = await cmms.functions.invoke('mantap-worker', { body: { action, token, ...body } })
  if (error) {
    let message = ''
    try {
      message = (await error.context.json()).message || ''
    } catch {
      // no answer from the function (offline, or it is not deployed yet)
    }
    throw new Error(message || 'Could not connect. Please check your connection and try again.')
  }
  return data
}

/** Who is using the app, their CMMS 2 companies (with locations) and which of the two modules they may use. */
export const home = () => call('home')

// ---- Diesel Usage Record -----------------------------------------------------------
/** { machines, today } — today = what this person sent today. */
export const fuelOpen = (companyId) => call('fuel_open', { company_id: companyId })
export const saveFuelRecord = (companyId, record) => call('fuel_save', { company_id: companyId, record })

// ---- Machine Service & Maintenance -------------------------------------------------
/** { machines, suppliers, cases } — cases = this person's own requests, newest first. */
export const serviceOpen = (companyId) => call('service_open', { company_id: companyId })
/** The newest meter reading recorded on a machine's cases: { smu, date } or null. */
export const lastSmu = (companyId, machineId) =>
  call('last_smu', { company_id: companyId, machine_id: machineId })
    .then((r) => r.last)
    .catch(() => null)
/** type: repair_request | repair_done | service_request. Returns the new case. */
export const submitCase = (companyId, type, data) => call('case_submit', { company_id: companyId, type, data }).then((r) => r.case)

// ---- photos and videos ---------------------------------------------------------------

/** Phone photos are shrunk to 1600 px JPEG before upload. */
async function shrinkImage(file, quality = 0.85) {
  if (!file.type.startsWith('image/')) return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality))
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file
  } catch {
    return file
  }
}

async function upload(companyId, kind, file, failed) {
  const link = await call('upload', { company_id: companyId, kind, content_type: file.type })
  const { error } = await cmms.storage.from(link.bucket).uploadToSignedUrl(link.path, link.token, file, { contentType: file.type })
  if (error) throw new Error(failed)
  return link.path
}

/** A photo of a diesel record; returns its storage path. */
export async function uploadRecordPhoto(companyId, file) {
  const shrunk = await shrinkImage(file, 0.82)
  if (!shrunk.type.startsWith('image/')) throw new Error('Please take a photo.')
  if (shrunk.size > 10 * 1024 * 1024) throw new Error('The photo is too big (max 10 MB).')
  return upload(companyId, 'fuel', shrunk, 'Could not upload the photo. Please try again.')
}

/** Photo (shrunk to 1600 px) or video (as it is, max 50 MB) for a case; returns its storage path. */
export async function uploadCaseFile(companyId, file) {
  const video = file.type.startsWith('video/')
  if (!video && !file.type.startsWith('image/')) throw new Error('Please choose a photo or a video.')
  const shrunk = video ? file : await shrinkImage(file)
  if (shrunk.size > 50 * 1024 * 1024) throw new Error('The file is too big (max 50 MB). Take a shorter video.')
  return upload(companyId, 'case', shrunk, 'Could not upload the file. Please try again.')
}

/** Files of a record that was not sent after all (kind: 'fuel' | 'case'). Best effort. */
export function discardFiles(companyId, kind, paths) {
  const list = (paths || []).filter(Boolean)
  if (list.length) call('discard', { company_id: companyId, kind, paths: list }).catch(() => {})
}

// ---- machines ------------------------------------------------------------------------
export const vehicleLabel = (v) =>
  v ? v.name + (v.reg_no && v.reg_no.trim().toUpperCase() !== String(v.name).trim().toUpperCase() ? ' · ' + v.reg_no : '') : '—'
export const machineStatus = (m) => m?.status || (m?.is_active === false ? 'inactive' : 'active')
