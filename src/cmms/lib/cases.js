// What a maintenance case is called and how a service is checked against a
// machine's schedule. The same rules as CMMS 2 (MJM-Machinery-Portal
// src/lib/cases.js), which keeps the cases; keep the two in step.

export const caseNo = (c) => `#${c.case_no}`

// ---- case types (worker app + WhatsApp) -----------------------------------------
export const CASE_TYPES = {
  repair_request: { label: 'Repair request', color: 'red' },
  repair_done: { label: 'Repair done', color: 'amber' },
  service_request: { label: 'Service request', color: 'blue' }
}
export const caseType = (c) => (CASE_TYPES[c.case_type] ? c.case_type : 'repair_request')

// The choices on the worker's forms.
export const PROBLEMS = ["Won't start", 'Leaking', 'Noise', 'Overheat', 'Tyre / track', 'Electrical', 'Others']
export const PARTS = ['Tyre', 'Battery', 'Hydraulic hose', 'Engine', 'Brake', 'Electrical', 'Others']
export const ACTIONS_DONE = ['Changed', 'Repaired', 'Adjusted']

/** Meter unit of a machine (Machinery Profile → Service unit): 'hr' for Liter / Hour, else 'km'. */
export const smuUnit = (machine) => (/hour/i.test(machine?.service_unit || '') ? 'hr' : 'km')
/** A service may be asked this much before it is due, and is late this much after: 50 hr or 500 km. */
export const serviceWindow = (unit) => (unit === 'km' ? 500 : 50)

/**
 * Where a meter reading stands against a machine's next service.
 * Returns null when the machine has no service schedule, else
 * { due, from, to, unit, interval, state: 'early' | 'ok' | 'late', gap } — gap = units
 * before (negative) or after (positive) the due reading.
 */
export function serviceCheck(machine, smu) {
  const interval = Number(machine?.service_interval)
  const last = machine?.last_service_smu
  if (!interval || last == null || last === '') return null
  const unit = smuUnit(machine)
  const w = serviceWindow(unit)
  const due = Number(last) + interval
  const from = due - w
  const to = due + w
  if (smu == null || smu === '' || Number.isNaN(Number(smu))) return { due, from, to, unit, interval, state: null, gap: null }
  const gap = Number(smu) - due
  return { due, from, to, unit, interval, state: Number(smu) < from ? 'early' : Number(smu) > to ? 'late' : 'ok', gap }
}

/** How far a service request was from its due reading when sent: { gap, late, unit } or null. */
export function serviceGap(c, machine) {
  if (c.case_type !== 'service_request' || c.smu == null || c.service_due == null) return null
  const unit = smuUnit(machine)
  const gap = Number(c.smu) - Number(c.service_due)
  return { gap, unit, late: gap > serviceWindow(unit) }
}

const daysSince = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))

/**
 * What the office sees for a case: { label, color, action } where action is the
 * next step: 'approve' | 'send' | 'solve' | 'cost' | null.
 */
export function caseStage(c, machine) {
  if (c.status === 'solved') return { label: 'Done', color: 'slate', action: null }
  const t = caseType(c)
  if (t === 'service_request') {
    if (!c.approved_at) {
      return serviceGap(c, machine)?.late
        ? { label: 'Late · check', color: 'red', action: 'approve', waiting: true }
        : { label: 'Waiting approval', color: 'amber', action: 'approve', waiting: true }
    }
    return { label: c.sent_at ? 'Sent to supplier' : 'Approved', color: 'green', action: 'solve' }
  }
  if (t === 'repair_done') {
    return c.fixed_on || !c.machine_stopped
      ? { label: 'Needs cost', color: 'slate', action: 'cost', waiting: true }
      : { label: 'Open · not fixed', color: 'amber', action: 'cost' }
  }
  if (c.sent_at) return { label: 'At workshop', color: 'amber', action: 'solve' }
  const d = daysSince(c.opened_at)
  return { label: d ? `Pending · ${d} day${d === 1 ? '' : 's'}` : 'Pending', color: 'amber', action: 'send', waiting: true }
}

export function caseSummary(c, machine) {
  const t = caseType(c)
  const unit = smuUnit(machine)
  const n = (v) => Number(v).toLocaleString('en-MY', { maximumFractionDigits: 1 })
  if (t === 'service_request') {
    const bits = [c.service_interval ? `${n(c.service_interval)} ${unit} service` : 'Service']
    if (c.smu != null) bits.push(`SMU ${n(c.smu)}`)
    return bits.join(' · ')
  }
  if (t === 'repair_done') {
    const parts = (c.parts || []).filter((p) => p?.name).map((p) => `${p.name} ×${p.qty || 1}`)
    const bits = [[c.category, c.action_done?.toLowerCase()].filter(Boolean).join(' ') || null, c.problem, parts.join(', ') || null]
    if (c.smu != null) bits.push(`SMU ${n(c.smu)}`)
    return bits.filter(Boolean).join(' · ') || 'Repair'
  }
  return [c.category, c.problem].filter(Boolean).join(' · ')
}
