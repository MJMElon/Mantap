// Which machine a photo shows, from the words read on it (see readPhotoWords):
// a vehicle by its number plate, a machine without a plate by its code label
// (e.g. FT15, GS09).
// Same as CMMS 2 (MJM-Machinery-Portal src/lib/machineMatch.js) without the
// label printing; keep the two in step.

// Letters and digits a reader easily mixes up are treated as the same.
const SAME = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6' }
const canon = (s) =>
  String(s || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/[OQDILZSBG]/g, (c) => SAME[c])
const plain = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '')

/** True when a and b differ by one character (changed, added or left out). */
function oneOff(a, b) {
  if (a === b) return false
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

/**
 * The plate / code a machine can be recognised by: its registration no., its
 * code, and each part of them ("QTW6924(FT15)" → QTW6924, FT15). Only parts
 * with at least 3 characters and a digit count (not brand words like HOLLAND).
 */
export function keysOf(m) {
  const keys = new Set()
  for (const v of [m.reg_no, m.name, m.short_code]) {
    if (!v) continue
    const whole = plain(v)
    const parts = String(v).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
    for (const k of [whole, ...parts]) if (k.length >= 3 && /\d/.test(k) && /[A-Z]/.test(k)) keys.add(k)
    // A plate's number with its last letter ("QM4601B" → 4601B): two-line plates put the
    // first letters on a line of their own, which is often not read. Only when it ends in a letter.
    for (const k of parts) {
      const tail = k.match(/^[A-Z]{1,3}(\d{2,4}[A-Z])$/)
      if (tail) keys.add(tail[1])
    }
  }
  return [...keys]
}

/**
 * Machines whose plate or code appears among the words read on a photo. A
 * plate is often read as two words ("QTW 6924"), so neighbouring words are
 * joined too. Returns { machines, read } — read = the words that looked like a
 * plate or code (to show the recorder when nothing matches).
 */
export function machinesOnPhoto(lines, machines) {
  const seen = new Set()
  const read = new Set()
  for (const line of lines) {
    const words = line.map(plain).filter(Boolean)
    for (let i = 0; i < words.length; i++) {
      for (let n = 1; n <= 3 && i + n <= words.length; n++) {
        const joined = words.slice(i, i + n).join('')
        if (joined.length < 3 || joined.length > 14) continue
        seen.add(canon(joined))
        if (n <= 2 && joined.length >= 4 && /\d/.test(joined) && /[A-Z]/.test(joined)) read.add(joined)
      }
    }
  }
  const hits = machines.filter((m) => keysOf(m).some((k) => seen.has(canon(k))))
  if (hits.length) return { machines: hits, read: [...read].slice(0, 4), close: false }
  // Nothing exact: one character read wrong (or one too many / too few) on a plate
  // or code of 5+ characters still points at it. The recorder confirms it.
  const near = machines.filter((m) => keysOf(m).some((k) => k.length >= 5 && [...seen].some((r) => r.length >= 5 && oneOff(canon(k), r))))
  return { machines: near, read: [...read].slice(0, 4), close: near.length > 0 }
}
