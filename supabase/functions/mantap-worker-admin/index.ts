// Worker Portal web admin. Callers: the Stock Super Admin, or an MJM Intranet
// user with web access in Mantap's User Access list (mantap_portal_users).
// Workers: list, create, update, worker_access, set_details, reset_password, set_status, delete.
// User Access: whoami, portal_list, portal_save, portal_remove.
import {
  ApiError, callerEmail, lockPin, unlockPin, getPortalUser, handler, roleOf, serviceClient, sha256Hex, STOCK_ITEMS,
  SUPER_ADMIN_EMAIL, toAuthEmail, USERS_TABLE, WORKER_ROLE, type UserRow,
} from '../_shared/common.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const USER_ID_RE = /^[a-z0-9._-]{1,50}$/;
const PUBLIC_COLUMNS = 'id,name,email,estates,permissions,status,last_active';

function str(v: unknown, max = 200): string {
  const s = String(v ?? '').trim();
  if (!s || s.length > max) throw new ApiError('err_invalid');
  return s;
}

function password(v: unknown): string {
  const s = String(v ?? '');
  if (s.length < 6 || s.length > 200) throw new ApiError('err_invalid');
  return s;
}

// The estate list follows the MJM Intranet companies (synced by the Stock
// project's stock-master-sync); inactive rows are hidden but their data kept.
async function knownEstates(): Promise<string[]> {
  const db = serviceClient();
  let res = await db.from('port_estates').select('name, is_active').order('sort_order').order('name');
  if (res.error) res = await db.from('port_estates').select('name').order('name'); // before the 20261123 migration
  if (res.error) throw res.error;
  return (res.data ?? []).filter((r: { is_active?: boolean }) => r.is_active !== false).map((r: { name: string }) => r.name);
}

// ── One company at a time ─────────────────────────────────────────────
// Plantation Operation (PORT) opens Worker Manage for the company chosen on its
// front page and sends that company's MJM Intranet id (company_id). Then only
// that company's locations (estates) and workers are listed and changed.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function companyArg(v: unknown): string | null {
  const s = String(v ?? '').trim();
  return UUID_RE.test(s) ? s.toLowerCase() : null;
}
/** The locations (old estate names) of one Intranet company; the company name when none is linked. */
async function companyEstates(companyId: string): Promise<string[]> {
  const db = serviceClient();
  const { data, error } = await db.from('port_estate_company').select('estate').eq('company_id', companyId).order('estate');
  if (error) throw error;
  const list = ((data ?? []) as { estate: string }[]).map((r) => r.estate).filter(Boolean);
  if (list.length) return list;
  const { data: co } = await db.from('port_companies').select('name').eq('id', companyId).maybeSingle();
  return co?.name ? [String(co.name)] : [];
}
/** Estates a picker may offer: the company's, or (no company) every estate. */
const scopeEstates = (companyId: string | null) => (companyId ? companyEstates(companyId) : knownEstates());
// A worker with no location yet (added at their first OPIS+ sign-in) is waiting for setup:
// every company's admin sees it, and giving it a location puts it in that company.
const inCompany = (estates: string[] | null | undefined, scope: Set<string> | null) => !scope || (estates ?? []).some((e) => scope.has(e));
const inScope = (estates: string[] | null | undefined, scope: Set<string> | null) => !scope || !(estates ?? []).length || (estates ?? []).some((e) => scope.has(e));
/** Saving from one company keeps the person's estates of OTHER companies as they were. */
const mergeEstates = (before: string[] | null | undefined, chosen: string[], scope: Set<string> | null) =>
  scope ? [...new Set([...(before ?? []).filter((e) => !scope.has(e)), ...chosen])] : chosen;

async function estatesArg(v: unknown, companyId: string | null = null): Promise<string[]> {
  if (!Array.isArray(v) || v.length === 0) throw new ApiError('err_pick_location');
  const known = new Set(await scopeEstates(companyId));
  const list = [...new Set(v.map(String))];
  if (!list.every((e) => known.has(e))) throw new ApiError('err_invalid');
  return list;
}

function accessArg(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const src = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  for (const id of STOCK_ITEMS) {
    const a = src[id];
    if (a !== undefined) {
      if (a !== 'none' && a !== 'view' && a !== 'edit') throw new ApiError('err_invalid');
      out[id] = a;
    }
  }
  return out;
}

async function getWorker(id: unknown): Promise<UserRow> {
  const { data, error } = await serviceClient().from(USERS_TABLE).select(PUBLIC_COLUMNS).eq('id', Number(id)).maybeSingle();
  if (error) throw error;
  if (!data || roleOf(data as UserRow) !== WORKER_ROLE) throw new ApiError('err_invalid', 404);
  return data as UserRow;
}

async function write(q: PromiseLike<{ error: unknown }>) {
  const { error } = await q;
  if (error) throw error;
  return { ok: true };
}

// ── The caller's companies and each company's Locations (as set in the Intranet) ──
const INTRANET_URL = Deno.env.get('INTRANET_SUPABASE_URL') ?? 'https://briqzyxfxsvulyizzbiu.supabase.co';
const INTRANET_KEY = Deno.env.get('INTRANET_MODULE_API_KEY') ?? '';
interface IntranetLoc { company_id: string; group_id?: string | null; name: string; sort_order: number | null; is_active: boolean }
type IntranetCo = { id: string; opispro_id?: string | number | null; is_active?: boolean };
let mdCache: { at: number; locations: IntranetLoc[]; businesses: { id: string }[]; moduleCompanyIds: string[]; companies: IntranetCo[] } | null = null;
async function intranetLocations(): Promise<{ locations: IntranetLoc[]; businesses: { id: string }[]; moduleCompanyIds: string[]; companies: IntranetCo[] }> {
  if (mdCache && Date.now() - mdCache.at < 10 * 60 * 1000) return mdCache;
  if (!INTRANET_KEY) return { locations: [], businesses: [], moduleCompanyIds: [], companies: [] };
  try {
    const res = await fetch(`${INTRANET_URL}/functions/v1/gw-master-data`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gw-api-key': INTRANET_KEY }, body: '{}' });
    if (!res.ok) return { locations: [], businesses: [], moduleCompanyIds: [], companies: [] };
    const md = await res.json();
    mdCache = { at: Date.now(), locations: md.locations ?? [], businesses: md.businesses ?? [], moduleCompanyIds: md.module_company_ids ?? [], companies: md.companies ?? [] };
    return mdCache;
  } catch { return { locations: [], businesses: [], moduleCompanyIds: [], companies: [] }; }
}
/** The MJM Intranet company of a worker added at their first OPP sign-in (OPP's company_id = the
 *  company's Opispro ID in the Intranet); null when OPP did not say or no company has that ID. */
function oppCompanyOf(w: UserRow, companies: IntranetCo[]): string | null {
  const opp = (w.permissions as Record<string, unknown> | null)?.__opp as { company_id?: unknown } | undefined;
  const id = String(opp?.company_id ?? '').trim();
  if (!id) return null;
  return companies.find((c) => c.is_active !== false && String(c.opispro_id ?? '').trim() === id)?.id ?? null;
}
async function myCompanies(email: string, all = false): Promise<{ companies: { id: string; name: string }[]; locations: Record<string, string[]> }> {
  const db = serviceClient();
  // The companies the Intranet gave this person for the Plantation Operation or Mantap icon
  // (saved at each Intranet sign-in; other Intranet modules do not count), plus the companies
  // set for them in PORT → User Access only when the Intranet gave none. The Super Admin with no
  // Intranet companies: every company the Intranet gives the Mantap icon (every company only
  // when the Intranet cannot be asked).
  const who = email.toLowerCase();
  const [{ data: uc }, { data: ua }, md] = await Promise.all([
    db.from('port_user_companies').select('company_id').eq('email', who).in('module', ['stock', 'mantap']),
    db.from('port_user_company_access').select('company_id, status').eq('email', who),
    intranetLocations(),
  ]);
  // Someone the Intranet gave Plantation Operation / Mantap companies to: ONLY those companies
  // (a PORT User Access row in another company, or a Super Admin role, does not add more).
  // Not an Intranet person (e.g. an OPIS PRO account): the companies set in PORT → User Access.
  const fromIntranet = ((uc ?? []) as { company_id: string }[]).map((r) => r.company_id);
  const ids = [...new Set(fromIntranet.length ? fromIntranet : [
    ...((ua ?? []) as { company_id: string; status: string }[]).filter((r) => r.status !== 'inactive').map((r) => r.company_id),
    ...(all ? md.moduleCompanyIds : []),
  ])];
  const every = all && !fromIntranet.length && !md.moduleCompanyIds.length;
  if (!ids.length && !every) return { companies: [], locations: {} };
  let cq = db.from('port_companies').select('id, code, name, is_active');
  if (!every) cq = cq.in('id', ids);
  const { data: cos } = await cq.order('code').order('name');
  const companies = ((cos ?? []) as { id: string; name: string; is_active: boolean }[]).filter((c) => c.is_active !== false).map((c) => ({ id: c.id, name: c.name }));
  const bizOrder = new Map(md.businesses.map((b, i) => [b.id, i]));
  const locations: Record<string, string[]> = {};
  for (const c of companies) {
    const out: string[] = [];
    md.locations.filter((l) => l.company_id === c.id && l.is_active !== false)
      .sort((a, b) => ((a.group_id && bizOrder.get(a.group_id)) ?? 1e6) - ((b.group_id && bizOrder.get(b.group_id)) ?? 1e6) || (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name))
      .forEach((l) => { const n = l.name.trim(); if (n && !out.includes(n)) out.push(n); });
    locations[c.id] = out;
  }
  return { companies, locations };
}

/** Set Inactive in User Access (someone who is only in MANTAP): their Web / Mobile ticks kept here. */
const inactiveOf = (p: Record<string, unknown>) => !!((p.mobile_permissions as Record<string, unknown> | null)?.__inactive);

/** Who is calling: Super Admin, or Intranet user with web access. */
async function authorize(req: Request, companyId: string | null = null) {
  const email = await callerEmail(req);
  if (!email) throw new ApiError('err_forbidden', 401);
  if (email === SUPER_ADMIN_EMAIL) {
    // The name saved for this email in PORT → User Access (e.g. the person using it), else 'HQ Admin'
    const { data: sa } = await serviceClient().from(USERS_TABLE).select('name').eq('email', email).maybeSingle();
    return { email, name: (sa as { name?: string } | null)?.name?.trim() || 'HQ Admin', isSuper: true };
  }
  const p = await getPortalUser(email);
  const { data } = await serviceClient().from(USERS_TABLE).select('name, permissions, status').eq('email', email).maybeSingle();
  const row = data as (UserRow & { permissions?: Record<string, unknown> }) | null;
  const role = row ? roleOf(row) : '';
  // A Plantation Operation Super Admin (MJM Intranet super admins too) is one here as well,
  // even with MANTAP Web access of their own
  if (row && row.status !== 'inactive' && role === 'superadmin') return { email, name: row.name || p?.name || email, isSuper: true };
  if (p?.web_access) return { email, name: p.name || email, isSuper: false };
  // A Plantation Operation (PORT) Admin opens Worker Manage from PORT
  if (row && row.status !== 'inactive' && (role === 'admin' || role === 'superadmin')) {
    return { email, name: row.name || email, isSuper: role === 'superadmin' };
  }
  // PORT → User Access: an Admin, a MANTAP Admin, or Worker list (Worker Manage) = View / Edit. Set per
  // company; a company without its own row uses the person's general access (as in PORT).
  // No company given (e.g. the Mantap mobile view asking who this is): any of their companies.
  if (row && row.status !== 'inactive') {
    const level = (r: string, p: Record<string, unknown> | null | undefined): 'edit' | 'view' | null => {
      if (r === 'admin' || r === 'superadmin') return 'edit';
      // MANTAP Admin (PORT → User Access): Edit changes, View only sees User Access for Mantap
      const w = p?.workers, ma = p?.mantap_admin;
      if (ma === 'edit' || w === 'edit') return 'edit';
      return ma === 'view' || w === 'view' ? 'view' : null;
    };
    let q = serviceClient().from('port_user_company_access').select('company_id, role, status, permissions').eq('email', email.toLowerCase());
    if (companyId) q = q.eq('company_id', companyId);
    const { data: accs } = await q;
    const rows = (accs ?? []) as { company_id: string; role: string; status: string; permissions: Record<string, unknown> | null }[];
    const general = level(role, row.permissions as Record<string, unknown> | undefined);
    let best: 'edit' | 'view' | null = null;
    if (companyId) {
      const acc = rows[0];
      best = acc ? (acc.status === 'inactive' ? null : level(acc.role, acc.permissions)) : general;
    } else {
      const lv = [general, ...rows.filter((a) => a.status !== 'inactive').map((a) => level(a.role, a.permissions))];
      best = lv.includes('edit') ? 'edit' : lv.includes('view') ? 'view' : null;
    }
    if (best === 'edit') return { email, name: row.name || email, isSuper: false };
    if (best === 'view') return { email, name: row.name || email, isSuper: false, viewOnly: true };
  }
  // Mobile only (no Web): may only ask who they are (the phone view: companies, locations, modules)
  if (p?.mobile_access) return { email, name: p.name || email, isSuper: false, mobileOnly: true };
  throw new ApiError('err_forbidden', 403);
}

/**
 * Intranet user with mobile access ↔ a linked port_users worker row (same email, no password).
 * An email that already has a Plantation Operation (PORT) account (HQ / admin) gets no worker
 * row: that account is left as it is, and on the phone the person opens the Mantap mobile view
 * with their Plantation Operation companies (with Web off: the mobile view only). Returns true for such an email.
 */
async function syncMobileWorker(email: string, name: string, mobile: boolean, _web: boolean, estates: string[] | null, access: Record<string, string>): Promise<boolean> {
  const db = serviceClient();
  const { data } = await db.from(USERS_TABLE).select(PUBLIC_COLUMNS).eq('email', email).maybeSingle();
  const row = data as UserRow | null;
  // Web off + Mobile on is fine: the person then only gets the Mantap mobile view (whoami: mobileOnly)
  if (row && roleOf(row) !== WORKER_ROLE) return true;
  if (!mobile) {
    if (row) await write(db.from(USERS_TABLE).update({ status: 'inactive' }).eq('id', row.id));
    return false;
  }
  if (!estates) throw new ApiError('err_invalid');
  const permissions = { ...(row?.permissions ?? {}), ...access, __role: WORKER_ROLE };
  if (row) await write(db.from(USERS_TABLE).update({ name, estates, permissions, status: 'active' }).eq('id', row.id));
  else await write(db.from(USERS_TABLE).insert({ id: Date.now(), name, email, password_hash: '', estates, permissions, status: 'active' }));
  return false;
}

/**
 * People who have Plantation Operation access in these companies (null = every company):
 * MJM Intranet icon access to Plantation Operation / Mantap, or PORT → User Access (not inactive).
 * Their names come from their Plantation Operation account when there is one.
 */
async function peopleWithPortAccess(companyIds: string[] | null): Promise<{ email: string; name: string; portAccount: boolean }[]> {
  const db = serviceClient();
  let a = db.from('port_user_company_access').select('email, status, company_id');
  let b = db.from('port_user_companies').select('email, company_id').in('module', ['stock', 'mantap']);
  if (companyIds) { a = a.in('company_id', companyIds); b = b.in('company_id', companyIds); }
  const [{ data: ua }, { data: uc }] = await Promise.all([a, b]);
  const emails = [...new Set([
    ...((ua ?? []) as { email: string; status: string }[]).filter((r) => r.status !== 'inactive').map((r) => r.email),
    ...((uc ?? []) as { email: string }[]).map((r) => r.email),
  ].map((e) => String(e ?? '').trim().toLowerCase()).filter((e) => EMAIL_RE.test(e) && !e.endsWith('@psms.app')))];
  if (!emails.length) return [];
  const { data: rows } = await db.from(USERS_TABLE).select('email, name, permissions').in('email', emails);
  const byEmail = new Map(((rows ?? []) as UserRow[]).map((r) => [r.email.toLowerCase(), r]));
  return emails.map((email) => {
    const r = byEmail.get(email);
    return { email, name: r?.name?.trim() || '', portAccount: !!r && roleOf(r) !== WORKER_ROLE };
  });
}

/** Saves a person's Mantap mobile modules on their User Setting row (needs the 20261210 SQL; skipped before it). */
// mobile_permissions.__loc = { [company id]: [location names] }: the locations this person
// works on in the phone view, per company (a company not in it: all its locations).
type LocMap = Record<string, string[]>;
const locMapOf = (mp: unknown): LocMap => {
  const l = mp && typeof mp === 'object' ? (mp as { __loc?: unknown }).__loc : null;
  return l && typeof l === 'object' && !Array.isArray(l) ? l as LocMap : {};
};
async function saveMobileModules(email: string, perms: Record<string, string> | null, loc?: { companyId: string; list: string[] | null }) {
  let value: Record<string, unknown> | null = perms;
  if (perms) {
    const { data: was } = await serviceClient().from('mantap_portal_users').select('mobile_permissions').eq('email', email).maybeSingle();
    const map: LocMap = { ...locMapOf((was as { mobile_permissions?: unknown } | null)?.mobile_permissions) };
    if (loc) { if (loc.list) map[loc.companyId] = loc.list; else delete map[loc.companyId]; }
    value = Object.keys(map).length ? { ...perms, __loc: map } : perms;
  }
  const { error } = await serviceClient().from('mantap_portal_users').update({ mobile_permissions: value }).eq('email', email);
  if (error) console.warn('[mantap-worker-admin] mobile modules not saved (run the 20261210 SQL):', (error as { message?: string }).message);
}

/** Keeps the locked, readable copy of a worker's PIN (needs the 20261130 SQL; skipped before it). */
async function keepPin(userId: number, pin: string) {
  try {
    const { error } = await serviceClient().from('port_worker_details')
      .upsert({ user_id: userId, pin_locked: await lockPin(pin) }, { onConflict: 'user_id' });
    if (error) console.warn('[mantap-worker-admin] PIN copy skipped:', error.message);
  } catch (e) { console.warn('[mantap-worker-admin] PIN copy skipped:', e instanceof Error ? e.message : e); }
}

Deno.serve(handler(async (req, body) => {
  const companyId = companyArg(body.company_id);
  const me: { email: string; name: string; isSuper: boolean; viewOnly?: boolean; mobileOnly?: boolean } = await authorize(req, companyId);
  if (me.mobileOnly && body.action !== 'whoami') throw new ApiError('err_forbidden', 403);
  const db = serviceClient();
  // View only (Worker list = View in PORT → User Access): reading is allowed, changing is not
  if (me.viewOnly && !['whoami', 'list', 'portal_list'].includes(String(body.action))) throw new ApiError('err_forbidden', 403);
  // The company's locations: its old estate names, plus its MJM Intranet Locations
  // as PORT sends them (body.locations), plus the company name itself
  const intranetLocs = Array.isArray(body.locations) ? body.locations.map((x: unknown) => String(x ?? '').trim()).filter((x: string) => x && x.length <= 100).slice(0, 200) : [];
  const scope = companyId ? new Set([...await companyEstates(companyId), ...intranetLocs]) : null;
  if (companyId && scope) {
    const { data: co } = await serviceClient().from('port_companies').select('name').eq('id', companyId).maybeSingle();
    if (co?.name) scope.add(String(co.name));
  }
  /** A worker of another company cannot be changed from this company. */
  const mine = async (id: unknown) => {
    const w = await getWorker(id);
    if (!inScope(w.estates, scope)) throw new ApiError('err_forbidden', 403);
    return w;
  };

  switch (body.action) {
    case 'whoami': {
      const { data: pu } = await db.from('mantap_portal_users').select('*').eq('email', me.email).maybeSingle();
      const mp = (pu as { mobile_access?: boolean; mobile_permissions?: Record<string, unknown> | null } | null);
      // What this person may open in the Mantap mobile view (null = not set: everything, as before)
      const raw = mp?.mobile_access && mp.mobile_permissions && typeof mp.mobile_permissions === 'object' ? mp.mobile_permissions : null;
      const locMap = locMapOf(raw);
      const mobile_permissions = raw ? Object.fromEntries(Object.entries(raw).filter(([k]) => k !== '__loc')) : null;
      const own = await myCompanies(me.email, me.isSuper);
      // Locations chosen for this person in User Access (per company); none of them left: all
      for (const [co, list] of Object.entries(locMap)) {
        const all = own.locations[co];
        if (!all || !Array.isArray(list)) continue;
        const kept = all.filter((l) => list.includes(l));
        if (kept.length) own.locations[co] = kept;
      }
      // Web unticked and Mobile ticked in User Access: only the mobile view, also for someone with a
      // Plantation Operation account (their PORT rights still work in Plantation Operation itself)
      const webOff = !!mp?.mobile_access && (pu as { web_access?: boolean } | null)?.web_access === false;
      return { ...me, ...(webOff ? { mobileOnly: true } : {}), mobile_permissions, ...own };
    }

    case 'portal_list': {
      const [{ data, error }, linked] = await Promise.all([
        db.from('mantap_portal_users').select('*').order('name'),
        db.from(USERS_TABLE).select(PUBLIC_COLUMNS).like('email', '%@%').not('email', 'like', '%@psms.app'),
      ]);
      if (error) throw error;
      const byEmail = new Map(((linked.data ?? []) as UserRow[]).map((r) => [r.email, r]));
      const added = new Set((data ?? []).map((p: { email: string }) => String(p.email).toLowerCase()));
      const people = await peopleWithPortAccess(companyId ? [companyId] : me.isSuper ? null : (await myCompanies(me.email)).companies.map((c) => c.id));
      // One company: the people the Intranet gave this company, or who work on its estates
      let given: Set<string> | null = null;
      if (companyId) {
        const { data: uc } = await db.from('port_user_companies').select('email').eq('company_id', companyId);
        given = new Set(((uc ?? []) as { email: string }[]).map((r) => r.email.toLowerCase()));
      }
      // New OPIS PRO sign-ins on Mantap waiting for access (no access, no company anywhere yet):
      // only a super admin sees them (in any company), and gives them Mobile in their own company;
      // from then on they belong to that company (its locations) and only its admins see them
      const { data: anyCo } = await db.from('port_user_companies').select('email');
      const inAnyCompany = new Set(((anyCo ?? []) as { email: string }[]).map((r) => r.email.toLowerCase()));
      const waiting = (p: Record<string, unknown>) => {
        const em = String(p.email).toLowerCase();
        const w = byEmail.get(p.email as string);
        return !inactiveOf(p) && !p.web_access && !p.mobile_access && !!p.opispro_user_id && !inAnyCompany.has(em) && !(w?.estates ?? []).length;
      };
      const show = (p: Record<string, unknown>) => p.waiting ? me.isSuper : !given || given.has(String(p.email).toLowerCase()) || inCompany(byEmail.get(p.email as string)?.estates, scope);
      return {
        users: [
          ...(data ?? []).map((p: Record<string, unknown>) => {
            const w = byEmail.get(p.email as string);
            const worker = w && roleOf(w) === WORKER_ROLE ? w : null; // a Plantation Operation account's own permissions are not Mantap's
            const port = !!w && !worker;
            return {
              ...p, added: true, port_account: port, waiting: waiting(p), inactive: inactiveOf(p),
              estates: (worker?.estates ?? []).filter((e) => !scope || scope.has(e)),
              permissions: (port ? p.mobile_permissions : worker?.permissions) ?? p.mobile_permissions ?? {},
            };
          }).filter(show),
          // Everyone else with Plantation Operation access in this company (or in the caller's companies): Edit adds them
          ...people.filter((x) => !added.has(x.email)).map((x) => ({
            // MJM Intranet already gave them Plantation Operation / Mantap: Web is on unless turned off here
            email: x.email, name: x.name, web_access: true, mobile_access: false, estates: [], permissions: {}, added: false, port_account: x.portAccount,
          })),
        ],
        estates: await scopeEstates(companyId),
      };
    }

    case 'portal_save': {
      const email = str(body.email, 200).toLowerCase();
      if (!EMAIL_RE.test(email) || email.endsWith('@psms.app')) throw new ApiError('err_invalid');
      const name = String(body.name ?? '').trim().slice(0, 200);
      const web = body.web === true, mobile = body.mobile === true;
      if (!me.isSuper && email === me.email && !web) throw new ApiError('err_forbidden', 403); // don't lock yourself out
      const access = accessArg(body.access);
      // Neither Web nor Mobile for someone not in User Setting yet: nothing to save (no empty record,
      // which would show them with Web off although Plantation Operation gives them Web by default)
      if (!web && !mobile) {
        const { data: row } = await db.from('mantap_portal_users').select('email').eq('email', email).maybeSingle();
        if (!row) return { ok: true, portAccount: false };
      }
      // Web access comes from MJM Intranet: turning Web on needs Plantation Operation / Mantap given there
      if (web && !(await getPortalUser(email))?.web_access) {
        const { data: g } = await db.from('port_user_companies').select('email').eq('email', email).in('module', ['stock', 'mantap']).limit(1);
        if (!g?.length) throw new ApiError('err_web_needs_intranet', 409);
      }
      const { data: before } = await db.from(USERS_TABLE).select('estates, permissions').eq('email', email).maybeSingle();
      const isPortAccount = !!before && roleOf(before as UserRow) !== WORKER_ROLE;
      let estates: string[] | null = null;
      if (mobile && !isPortAccount) {
        // Someone not in Plantation Operation belongs to the company of the locations ticked here
        estates = mergeEstates((before as { estates?: string[] } | null)?.estates, await estatesArg(body.estates, companyId), scope);
      }
      const portAccount = await syncMobileWorker(email, name || email, mobile, web, estates, access);
      await write(db.from('mantap_portal_users').upsert({
        email, name, web_access: web, mobile_access: mobile, updated_at: new Date().toISOString(),
      }));
      // The phone modules (Stock, Rainfall, Machinery): used by a Plantation Operation account's mobile view
      // Locations on the phone in this company (a Plantation Operation account): all ticked = no limit
      let loc: { companyId: string; list: string[] | null } | undefined;
      if (mobile && isPortAccount && companyId && Array.isArray(body.mobile_locations) && intranetLocs.length) {
        const list = [...new Set((body.mobile_locations as unknown[]).map((x) => String(x ?? '').trim()))].filter((x) => intranetLocs.includes(x));
        if (!list.length) throw new ApiError('err_invalid');
        loc = { companyId, list: list.length >= intranetLocs.length ? null : list };
      }
      await saveMobileModules(email, mobile ? access : null, loc);
      return { ok: true, portAccount: portAccount && mobile };
    }

    case 'portal_status': {
      // Active / Inactive for someone who is only in MANTAP (not in Plantation Operation; a Plantation
      // Operation account's status is set per company in port-user-access). Inactive: no Web, no
      // Mobile (their ticks are kept and come back when made Active again).
      const email = str(body.email, 200).toLowerCase();
      if (body.status !== 'active' && body.status !== 'inactive') throw new ApiError('err_invalid');
      if (email === me.email) throw new ApiError('err_forbidden', 403);
      const { data: pu } = await db.from('mantap_portal_users').select('*').eq('email', email).maybeSingle();
      if (!pu) throw new ApiError('err_not_found', 404);
      const row = pu as { web_access?: boolean; mobile_access?: boolean; mobile_permissions?: Record<string, unknown> | null };
      const { data: acct } = await db.from(USERS_TABLE).select(PUBLIC_COLUMNS).eq('email', email).maybeSingle();
      const worker = acct && roleOf(acct as UserRow) === WORKER_ROLE ? acct as UserRow : null;
      if (acct && !worker) throw new ApiError('err_forbidden', 403); // a Plantation Operation account
      if (worker && !inCompany(worker.estates, scope) && !me.isSuper) throw new ApiError('err_forbidden', 403);
      const mp = { ...(row.mobile_permissions ?? {}) } as Record<string, unknown>;
      const was = mp.__inactive as { web?: boolean; mobile?: boolean } | undefined;
      let web = !!row.web_access, mobile = !!row.mobile_access;
      if (body.status === 'inactive') {
        if (!was) mp.__inactive = { web, mobile };
        web = false; mobile = false;
      } else if (was) {
        web = !!was.web; mobile = !!was.mobile;
        delete mp.__inactive;
      }
      await write(db.from('mantap_portal_users').update({ web_access: web, mobile_access: mobile, mobile_permissions: Object.keys(mp).length ? mp : null, updated_at: new Date().toISOString() }).eq('email', email));
      if (worker) await write(db.from(USERS_TABLE).update({ status: body.status === 'inactive' || !mobile ? 'inactive' : 'active' }).eq('id', worker.id));
      return { ok: true, web_access: web, mobile_access: mobile };
    }

    case 'portal_remove': {
      const email = str(body.email, 200).toLowerCase();
      if (email === me.email) throw new ApiError('err_forbidden', 403);
      await syncMobileWorker(email, '', false, false, null, {});
      return write(db.from('mantap_portal_users').delete().eq('email', email));
    }

    case 'list': {
      const [{ data, error }, estates, md] = await Promise.all([
        db.from(USERS_TABLE).select(PUBLIC_COLUMNS).eq('permissions->>__role', WORKER_ROLE).order('name'),
        scopeEstates(companyId),
        intranetLocations(),
      ]);
      if (error) throw error;
      // Worker details kept by PORT → Worker list (gender, type, …); empty before the 20261129 SQL
      const details = new Map<number, Record<string, unknown>>();
      {
        const { data: d } = await db.from('port_worker_details').select('*');
        for (const x of (d ?? []) as Record<string, unknown>[]) details.set(Number(x.user_id), x);
      }
      // One company: only its workers, with only its estates shown
      // A worker with no location yet (added at their first OPP sign-in): only in the company OPP
      // says they work for; OPP's company unknown in the Intranet: only a Super Admin sees them
      const placed = (r: UserRow) => (r.estates ?? []).length > 0;
      const shown = (r: UserRow) => {
        if (placed(r)) return inScope(r.estates, scope);
        const co = oppCompanyOf(r, md.companies);
        return co ? !companyId || co === companyId : me.isSuper;
      };
      const workers = (data as UserRow[]).filter(shown).map((r) => ({
        waiting: !placed(r) && !oppCompanyOf(r, md.companies),
        gender: String(details.get(r.id)?.gender ?? ''), workerType: String(details.get(r.id)?.worker_type ?? ''),
        workerNo: String(details.get(r.id)?.worker_no ?? ''), opisproId: String(details.get(r.id)?.opispro_id ?? ''),
        pinReadable: !!details.get(r.id)?.pin_locked,
        id: r.id, name: r.name, email: r.email, estates: (r.estates ?? []).filter((e) => !scope || scope.has(e)), permissions: r.permissions ?? {},
        status: r.status === 'inactive' ? 'inactive' : 'active', lastActive: r.last_active,
        intranet: !r.email.endsWith('@psms.app'),
      }));
      return { workers, estates };
    }

    case 'create': {
      const userId = str(body.userId, 50).toLowerCase();
      if (!USER_ID_RE.test(userId)) throw new ApiError('err_invalid');
      const email = toAuthEmail(userId);
      if (email === SUPER_ADMIN_EMAIL) throw new ApiError('err_reserved');
      const { data: existing } = await db.from(USERS_TABLE).select('id').eq('email', email).maybeSingle();
      if (existing) throw new ApiError('err_exists', 409);
      const newId = Date.now();
      // Workers sign in with their OPIS+ username + password (checked by OPISPRO), so a
      // Mantap password is optional now (PORT's Worker list may still send one).
      const pin = body.password ? password(body.password) : '';
      await write(db.from(USERS_TABLE).insert({
        id: newId,
        name: str(body.name),
        email,
        password_hash: pin ? await sha256Hex(pin) : '',
        estates: await estatesArg(body.estates, companyId),
        permissions: { __role: WORKER_ROLE, ...accessArg(body.access) },
        status: 'active',
      }));
      if (pin) await keepPin(newId, pin);
      return { ok: true };
    }

    case 'update': {
      const w = await mine(body.id);
      // Keep any other permission keys the Stock app stores; replace only module access.
      const permissions = { ...(w.permissions ?? {}), ...accessArg(body.access), __role: WORKER_ROLE };
      return write(db.from(USERS_TABLE).update({
        name: str(body.name), estates: mergeEstates(w.estates, await estatesArg(body.estates, companyId), scope), permissions,
      }).eq('id', w.id));
    }

    case 'worker_access': {
      // PORT → User Access → OPP Workers: only the mobile modules and the Web tick
      const w = await mine(body.id);
      const permissions: Record<string, unknown> = { ...(w.permissions ?? {}), ...accessArg(body.access), __role: WORKER_ROLE };
      if (body.web === true) {
        // Web is given in MJM Intranet: only a worker the Intranet gave Plantation Operation / Mantap (this company, or any) may have it
        let q = db.from('port_user_companies').select('email').eq('email', w.email.toLowerCase()).in('module', ['stock', 'mantap']).limit(1);
        if (companyId) q = q.eq('company_id', companyId);
        const { data: given } = await q;
        if (!given?.length) throw new ApiError('err_web_needs_intranet', 409);
        permissions.__web = true;
      } else delete permissions.__web;
      // Locations in this company (ticked in User Access); other companies' stay as they were
      const update: Record<string, unknown> = { permissions };
      if (Array.isArray(body.estates) && scope) {
        const picked = [...new Set((body.estates as unknown[]).map((x) => String(x ?? '').trim()))].filter((x) => scope.has(x));
        if (!picked.length) throw new ApiError('err_invalid');
        update.estates = mergeEstates(w.estates, picked, scope);
      }
      return write(db.from(USERS_TABLE).update(update).eq('id', w.id));
    }

    case 'set_details': {
      // PORT → Worker list: gender, type, Worker ID, Opispro Worker ID (more later)
      const w = await mine(body.id);
      const gender = String(body.gender ?? '');
      const workerType = String(body.workerType ?? '');
      if (!['', 'male', 'female'].includes(gender) || !['', 'local', 'foreign'].includes(workerType)) throw new ApiError('err_invalid');
      // Location (one of the company's Intranet Locations): replaces the worker's
      // location in this company; their estates in other companies stay
      if (body.location !== undefined) {
        const loc = String(body.location ?? '').trim();
        if (!loc || !intranetLocs.includes(loc)) throw new ApiError('err_invalid');
        const estates = mergeEstates(w.estates, [loc], scope);
        await write(db.from(USERS_TABLE).update({ estates }).eq('id', w.id));
      }
      const row: Record<string, unknown> = { user_id: w.id, gender, worker_type: workerType, updated_by: me.email, updated_at: new Date().toISOString() };
      for (const [k, col] of [['workerNo', 'worker_no'], ['opisproId', 'opispro_id']] as const) {
        if (body[k] === undefined) continue;
        const v = String(body[k] ?? '').trim();
        if (v.length > 50) throw new ApiError('err_invalid');
        row[col] = v;
      }
      return write(db.from('port_worker_details').upsert(row, { onConflict: 'user_id' }));
    }

    case 'reveal_pin': {
      // PORT → Worker list, eye button (Edit access only; View-only is refused above)
      const w = await mine(body.id);
      const { data: d } = await db.from('port_worker_details').select('pin_locked').eq('user_id', w.id).maybeSingle();
      const pin = await unlockPin((d as { pin_locked?: string } | null)?.pin_locked);
      console.log('[mantap-worker-admin] PIN shown', w.id, 'to', me.email, pin ? 'ok' : 'not available');
      return { pin };
    }

    case 'reset_password': {
      const w = await mine(body.id);
      const pin = password(body.password);
      await write(db.from(USERS_TABLE).update({ password_hash: await sha256Hex(pin) }).eq('id', w.id));
      await keepPin(w.id, pin);
      return { ok: true };
    }

    case 'set_status': {
      const w = await mine(body.id);
      if (body.status !== 'active' && body.status !== 'inactive') throw new ApiError('err_invalid');
      return write(db.from(USERS_TABLE).update({ status: body.status }).eq('id', w.id));
    }

    case 'delete': {
      const w = await mine(body.id);
      return write(db.from(USERS_TABLE).delete().eq('id', w.id));
    }
  }
  throw new ApiError('err_invalid');
}));
