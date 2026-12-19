import { createClient } from '@supabase/supabase-js';
import { adminSupabase, supabase } from './supabase';

// Machinery data lives in the CMMS 2 (Machinery Portal) project, not Mantap's own.
// The person is signed in there through MJM Intranet; the sign-in is kept under the
// same storage key as the Machinery pages, so it is seen here too (read only here).
const CMMS_URL = 'https://qcvbzzdbbqmnrljfnxjp.supabase.co';
const CMMS_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFjdmJ6emRiYnFtbnJsamZueGpwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg1NDM0ODQsImV4cCI6MjA5NDExOTQ4NH0.PyNPxA_KR9LZ-QzYa5OuGTSYHTjvtG9Fm9ErxXtv-jM';
let client: ReturnType<typeof createClient> | null = null;
const cmms = () => (client ??= createClient(CMMS_URL, CMMS_ANON, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'mjm-portal-auth' } }));

export interface CmmsMachine { id: string; name: string; machine_type: string; location_id: string | null; reg_no?: string | null; is_active?: boolean | null; daily_status?: boolean | null }

const key = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** Is there a CMMS 2 sign-in on this device? */
export async function cmmsSignedIn(): Promise<boolean> {
  try { const { data } = await cmms().auth.getSession(); return !!data.session; } catch { return false; }
}

// ── Mantap worker logins (User ID + password) ────────────────────────
// CMMS 2's mantap-login checks the worker with Plantation Operation and, if a
// Machinery switch is on in MANTAP User Setting, signs them in to CMMS 2 with
// only those rights. Their CMMS 2 login has this e-mail:
const workerEmail = (workerId: number) => `mantap-${workerId}@workers.mantap.app`;

/** Why the last worker Machinery sign-in was refused ('no_company', 'no_switch', 'offline', …; '' = none). */
export let machineryRefusal = '';

/** Signs the worker in to / out of Machinery to match MANTAP User Setting. true = Machinery can be used. */
export async function syncWorkerMachinery(workerId: number): Promise<boolean> {
  machineryRefusal = '';
  const ok = await syncWorkerMachineryNow(workerId);
  if (!ok && !machineryRefusal) machineryRefusal = 'offline';
  return ok;
}
async function syncWorkerMachineryNow(workerId: number): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return false;
  const db = cmms();
  const { data: cur } = await db.auth.getSession();
  const mine = cur.session?.user?.email === workerEmail(workerId);
  try {
    const res = await fetch(`${CMMS_URL}/functions/v1/mantap-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: CMMS_ANON, authorization: `Bearer ${CMMS_ANON}` },
      body: JSON.stringify({ token, session: !mine }),
    });
    const r = (await res.json().catch(() => ({}))) as { access?: boolean; token_hash?: string; reason?: string };
    if (!res.ok) return mine; // not reachable now: keep what is there
    if (!r.access) { machineryRefusal = r.reason || 'no_access'; if (cur.session) await db.auth.signOut({ scope: 'local' }).catch(() => {}); return false; }
    if (r.token_hash) {
      const { error } = await db.auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' });
      if (error) return false;
    }
    return true;
  } catch {
    return mine;
  }
}

// ── A person who opens Mantap as themselves (Intranet / Plantation Operation / OPIS PRO) ──
// CMMS 2's mantap-login asks Plantation Operation who they are. Their own Machinery login
// (made by MJM Intranet) is used if they have one; otherwise a phone login kept to the
// company chosen here and the Machinery items ticked for them in User Access.
/** Signs this person in to Machinery for this company. true = Machinery can be used. */
export async function syncPersonMachinery(email: string, companyId: string | undefined): Promise<boolean> {
  machineryRefusal = '';
  const { data } = await adminSupabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return false;
  const db = cmms();
  const { data: cur } = await db.auth.getSession();
  const curEmail = cur.session?.user?.email?.toLowerCase() ?? '';
  if (curEmail && curEmail === email.toLowerCase()) return true; // already in their own Machinery login
  // Someone else's Machinery login on this phone (not this person's phone login): never used
  const phoneLogin = curEmail.endsWith('@workers.mantap.app');
  try {
    const res = await fetch(`${CMMS_URL}/functions/v1/mantap-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: CMMS_ANON, authorization: `Bearer ${CMMS_ANON}` },
      body: JSON.stringify({ token, company_id: companyId ?? '', session: true }),
    });
    const r = (await res.json().catch(() => ({}))) as { access?: boolean; token_hash?: string; reason?: string };
    if (!res.ok) return !!cur.session && phoneLogin; // not reachable now: keep what is there
    // 'no_worker_cmms': an OPIS PRO account not given Worker CMMS in CMMS 2 User Access
    if (!r.access) { machineryRefusal = r.reason || 'no_access'; if (cur.session) await db.auth.signOut({ scope: 'local' }).catch(() => {}); return false; }
    if (r.token_hash) {
      const { error } = await db.auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' });
      if (error) return false;
    }
    return true;
  } catch {
    return !!cur.session && phoneLogin;
  }
}

// ── CMMS 2 → Worker CMMS → System setting, the Mantap row ─────────────
// Which Worker CMMS modules CMMS 2 opens for Mantap (fuel / service / breakdown;
// none when the row is off). The Machinery card opens Worker CMMS's start screen,
// which shows Diesel (fuel) and Service only: with neither open for Mantap there
// is nothing behind the card, so Mantap does not show it. The last answer is
// kept on the phone (no signal: as it was). null: no answer yet, hides nothing.
const MODS_KEY = 'mantap.cmmsModules';
export function keptMantapModules(): string[] | null {
  try { const v = JSON.parse(localStorage.getItem(MODS_KEY) || 'null'); return Array.isArray(v) ? v : null; } catch { return null; }
}
/** Asks CMMS 2 (needs the CMMS 2 sign-in). Keeps and returns the answer; null when not answered. */
export async function loadMantapModules(): Promise<string[] | null> {
  try {
    if (!(await cmmsSignedIn())) return keptMantapModules();
    const { data, error } = await cmms().from('machinery_worker_systems').select('modules, is_active').eq('key', 'mantap').maybeSingle();
    if (error) return keptMantapModules(); // no table yet, or no signal: as it was
    const row = data as { modules?: string[] | null; is_active?: boolean | null } | null;
    const mods = !row ? null : row.is_active === false ? [] : (row.modules ?? []);
    try { localStorage.setItem(MODS_KEY, JSON.stringify(mods)); } catch { /* private mode */ }
    return mods;
  } catch {
    return keptMantapModules();
  }
}
/** Is anything behind the Machinery card for Mantap? */
export const machineryCardOpen = (mods: string[] | null) => !mods || mods.includes('fuel') || mods.includes('service');

/** Signs a worker login out of Machinery (never an Intranet person's own CMMS 2 sign-in). */
export async function signOutWorkerMachinery() {
  try {
    const db = cmms();
    const { data } = await db.auth.getSession();
    if (data.session?.user?.email?.endsWith('@workers.mantap.app')) await db.auth.signOut({ scope: 'local' });
  } catch { /* nothing to do */ }
}

/** The machines of the Mantap company and location (matched by Intranet id or name). null = not signed in to CMMS 2.
 *  company null = a worker login: their own company in CMMS 2. */
export async function cmmsMachinesFor(company: { id: string; name: string } | null, location: string): Promise<CmmsMachine[] | null> {
  if (!(await cmmsSignedIn())) return null;
  const db = cmms();
  type Co = { id: string; code: string | null; name: string | null; short_name: string | null; intranet_id: string | null };
  type Loc = { id: string; name: string | null; short_name: string | null; intranet_id: string | null };
  const { data: cosRaw } = await db.from('machinery_companies').select('id, code, name, short_name, intranet_id');
  const cos = (cosRaw ?? []) as unknown as Co[];
  let co: Co | undefined;
  if (company) co = cos.find((c) => key(c.intranet_id) === key(company.id)) || cos.find((c) => [c.name, c.short_name, c.code].map(key).includes(key(company.name)));
  else {
    const { data: w } = await db.from('machinery_mantap_workers').select('company_id').maybeSingle();
    const id = (w as { company_id?: string | null } | null)?.company_id;
    co = cos.find((c) => c.id === id);
  }
  if (!co) return [];
  const [{ data: locsRaw }, { data: machines }] = await Promise.all([
    db.from('machinery_company_locations').select('id, name, short_name, intranet_id').eq('company_id', co.id),
    db.from('machinery_machines').select('*').eq('company_id', co.id).order('name'),
  ]);
  const locs = (locsRaw ?? []) as unknown as Loc[];
  const loc = locs.find((l) => [l.name, l.short_name].map(key).includes(key(location)));
  const active = ((machines ?? []) as unknown as CmmsMachine[]).filter((m) => m.is_active !== false);
  // Only the machines ticked "Daily status update (Mantap)" in CMMS 2 → Machinery Profile
  // (same rule as the Machinery page). Before that column exists every machine is shown.
  const hasDaily = active.some((m) => 'daily_status' in m);
  const all = active.filter((m) => !hasDaily || m.daily_status);
  return loc ? all.filter((m) => !m.location_id || m.location_id === loc.id) : all;
}

// The Machinery screens keep the company and the site they work in under these keys.
// Set them to the company and location chosen on the Mantap home page, so Machinery
// opens on the same ones. (The old copy on this site reads them; the screens in
// CMMS 2 are on another site and get them in the link: see machineryUrl.)
const MACH_COMPANY_KEY = 'portal.company';
const MACH_LOCATION_KEY = 'mjm-fuel-record-location';

/** Points the Machinery screens at this company (Intranet id or name) and location (name).
 *  Returns the CMMS 2 ids found (null = not known now). */
export async function setMachineryPlace(company: { id: string; name: string } | null, location: string): Promise<{ companyId: string; locationId: string } | null> {
  if (!company || !(await cmmsSignedIn())) return null;
  try {
    const db = cmms();
    type Co = { id: string; code: string | null; name: string | null; short_name: string | null; intranet_id: string | null };
    const { data: cosRaw } = await db.from('machinery_companies').select('id, code, name, short_name, intranet_id');
    const cos = (cosRaw ?? []) as unknown as Co[];
    const co = cos.find((c) => key(c.intranet_id) === key(company.id)) || cos.find((c) => [c.name, c.short_name, c.code].map(key).includes(key(company.name)));
    if (!co) return null;
    localStorage.setItem(MACH_COMPANY_KEY, co.id);
    const { data: locsRaw } = await db.from('machinery_company_locations').select('id, name, short_name').eq('company_id', co.id);
    const locs = (locsRaw ?? []) as unknown as { id: string; name: string | null; short_name: string | null }[];
    const loc = location ? locs.find((l) => [l.name, l.short_name].map(key).includes(key(location))) : undefined;
    if (loc) localStorage.setItem(MACH_LOCATION_KEY, loc.id);
    else localStorage.removeItem(MACH_LOCATION_KEY); // the last site was of another company: choose again there
    return { companyId: co.id, locationId: loc?.id ?? '' };
  } catch { return null; /* Machinery keeps what it had */ }
}

// ── Machinery lives in CMMS 2 (Worker CMMS); Mantap links to it ──────
// The screens are at another site (mjmelon.github.io), so this site's Machinery
// sign-in is not seen there. The link carries a one-time sign-in token of CMMS 2
// (mantap-login again), a code for who this is, and the company / location /
// language chosen here; CMMS 2 takes them off the address when it opens.
// `from=mantap`: CMMS 2 → Worker CMMS setting says which modules Mantap may open.
const WORKER_CMMS_URL = 'https://mjmelon.github.io/MJM-Machinery-Portal/worker/?from=mantap';

async function shortHash(text: string): Promise<string> {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return String(text.length); }
}

/** A one-time CMMS 2 sign-in token for this person ('' = not now: no signal, or refused). */
async function machineryToken(body: Record<string, unknown>, portToken: string | undefined): Promise<string> {
  if (!portToken || navigator.onLine === false) return '';
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 7000);
    const res = await fetch(`${CMMS_URL}/functions/v1/mantap-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: CMMS_ANON, authorization: `Bearer ${CMMS_ANON}` },
      body: JSON.stringify({ ...body, token: portToken, session: true }),
      signal: ctl.signal,
    });
    clearTimeout(timer);
    const r = (await res.json().catch(() => ({}))) as { access?: boolean; token_hash?: string };
    return res.ok && r.access && r.token_hash ? r.token_hash : '';
  } catch { return ''; }
}

/** The address of a Machinery screen in CMMS 2 ('/app', '/app/breakdown') for this person, company and location.
 *  who: a worker login { workerId }, or a person as themselves { email, companyId }. */
export async function machineryUrl(
  path: string,
  who: { workerId: number } | { email: string; companyId?: string },
  company: { id: string; name: string } | null,
  location: string,
  lang: string,
): Promise<string> {
  const q = new URLSearchParams();
  let token = '';
  if ('workerId' in who) {
    q.set('mu', 'w' + who.workerId);
    const { data } = await supabase.auth.getSession();
    token = await machineryToken({}, data.session?.access_token);
  } else {
    q.set('mu', 'p' + (await shortHash(who.email.toLowerCase() + '|' + (who.companyId ?? ''))));
    const { data } = await adminSupabase.auth.getSession();
    token = await machineryToken({ company_id: who.companyId ?? '' }, data.session?.access_token);
  }
  if (token) q.set('mt', token);
  const place = await setMachineryPlace(company, location);
  if (place) { q.set('co', place.companyId); q.set('loc', place.locationId); }
  q.set('lang', lang === 'en' ? 'en' : 'ms');
  return `${WORKER_CMMS_URL}#${path}?${q.toString()}`;
}

// A tap on the Machinery card must open it at once, not wait for CMMS 2. So the
// address (with its one-time sign-in) is made AHEAD of the tap, while the home page
// shows: prepareMachineryUrl. The tap takes it (takeMachineryUrl): at once when it is
// ready, else the promise. A sign-in is single-use and only the newest works, so the
// address is used once and a new one is made after; one older than 4 minutes is not trusted.
const URL_FRESH_MS = 4 * 60 * 1000;
let preparedUrl: { key: string; at: number; promise: Promise<string>; value?: string } | null = null;
type MachArgs = Parameters<typeof machineryUrl>;
const argsKey = (a: MachArgs) => JSON.stringify(a);

export function prepareMachineryUrl(...a: MachArgs): void {
  const key = argsKey(a);
  if (preparedUrl && preparedUrl.key === key && Date.now() - preparedUrl.at < URL_FRESH_MS) return;
  const p: { key: string; at: number; promise: Promise<string>; value?: string } = { key, at: Date.now(), promise: Promise.resolve('') };
  p.promise = machineryUrl(...a).then((u) => { p.value = u; return u; });
  p.promise.catch(() => { if (preparedUrl === p) preparedUrl = null; });
  preparedUrl = p;
}

/** The address for a tap: a string when it was ready (open now), else a promise. Used once. */
export function takeMachineryUrl(...a: MachArgs): string | Promise<string> {
  const key = argsKey(a);
  const p = preparedUrl;
  preparedUrl = null;
  if (p && p.key === key && Date.now() - p.at < URL_FRESH_MS) {
    if (p.value && p.value.includes('mt=')) return p.value; // ready, signed in: no waiting
    if (p.value === undefined) return p.promise;
  }
  return machineryUrl(...a);
}
