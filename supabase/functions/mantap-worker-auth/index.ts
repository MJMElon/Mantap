// Worker sign-in for Mantap.
//   { action: 'sign_in', userId, password } → { session, worker }: the OPIS+ username + password,
//       checked by OPISPRO (_shared/opp.ts); the worker is the Mantap worker with that
//       Opispro Worker ID, or with that User ID the first time (its Opispro Worker ID is saved);
//       not in Mantap yet → added with no module, at the Intranet company / location whose
//       Opispro IDs are OPP's company_id / location_id (none: no location), for the admin to set up
//   { action: 'me' } (with the worker's JWT)  → { worker }
//   { action: 'resume', device } → a new session for a phone that stays signed in
//       (worker: { session, worker, device }; Intranet / OPIS PRO person: as mantap-sso)
//   { action: 'device' } (with a JWT) → { device } for a phone signed in before device keys
//   { action: 'forget', device } → Sign out: the key stops working
// Passwords are never saved or logged. After 5 wrong passwords the User ID is locked
// for 15 minutes here (OPISPRO has its own limit too).
import {
  ApiError, issueSession, callerEmail, handler, roleOf, serviceClient,
  toAuthEmail, toWorkerSession, USERS_TABLE, WORKER_ROLE, type UserRow,
  findDevice, forgetDevice, getPortalUser, issueDevice, portalSignIn, STOCK_ITEMS,
} from '../_shared/common.ts';
import { clientIp, findWorker, oppCheck, oppPlace, type MdCompany, type MdLocation, type OppWorker, type WorkerLink } from '../_shared/opp.ts';

/** The MJM Intranet companies (with their Opispro ID) and locations (with their Opispro Location ID). */
async function intranetMaster(): Promise<{ companies: MdCompany[]; locations: MdLocation[] }> {
  const key = Deno.env.get('INTRANET_MODULE_API_KEY') ?? '';
  const url = Deno.env.get('INTRANET_SUPABASE_URL') ?? 'https://briqzyxfxsvulyizzbiu.supabase.co';
  if (!key) return { companies: [], locations: [] };
  try {
    const res = await fetch(`${url}/functions/v1/gw-master-data`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gw-api-key': key }, body: '{}' });
    if (!res.ok) return { companies: [], locations: [] };
    const md = await res.json();
    return { companies: md.companies ?? [], locations: md.locations ?? [] };
  } catch { return { companies: [], locations: [] }; }
}
/** The worker's location from OPP's company / location (none found: [] — the admin sets it). */
async function placeOf(opp: OppWorker): Promise<string[]> {
  const md = await intranetMaster();
  return oppPlace(opp, md.companies, md.locations)?.estates ?? [];
}

/** Mantap workers ↔ OPIS+ workers: the Opispro Worker ID of PORT → Worker list (port_worker_details.opispro_id). */
const workerLink: WorkerLink = {
  async byOppId(oppId) {
    const db = serviceClient();
    const { data, error } = await db.from('port_worker_details').select('user_id').eq('opispro_id', oppId);
    if (error) throw error;
    const ids = (data ?? []).map((r: { user_id: number }) => r.user_id);
    if (!ids.length) return [];
    const { data: rows, error: e2 } = await db.from(USERS_TABLE).select('id, email').in('id', ids);
    if (e2) throw e2;
    return (rows ?? []) as { id: number; email: string }[];
  },
  async byEmail(email) {
    const db = serviceClient();
    const { data, error } = await db.from(USERS_TABLE).select('id, email').eq('email', email).maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const { data: d } = await db.from('port_worker_details').select('opispro_id').eq('user_id', data.id).maybeSingle();
    return { id: data.id, email: data.email, oppId: String((d as { opispro_id?: string } | null)?.opispro_id ?? '').trim() };
  },
  async save(userId, oppId) {
    const db = serviceClient();
    const { data } = await db.from('port_worker_details').select('user_id').eq('user_id', userId).maybeSingle();
    const { error } = data
      ? await db.from('port_worker_details').update({ opispro_id: oppId }).eq('user_id', userId)
      : await db.from('port_worker_details').insert({ user_id: userId, opispro_id: oppId, updated_by: 'opis+ sign-in' });
    if (error) throw error;
  },
  async create(opp, email) {
    const db = serviceClient();
    // A PORT / Intranet account with this email is not a worker: not added
    const { data: taken } = await db.from(USERS_TABLE).select('id').eq('email', email).maybeSingle();
    if (taken) throw new ApiError('err_opp_not_set_up', 403);
    const id = Date.now();
    // Every module off (a missing key would mean "on" for Stock); the admin ticks them in User Access
    const none = Object.fromEntries(STOCK_ITEMS.map((k) => [k, 'none']));
    const { error } = await db.from(USERS_TABLE).insert({
      id, name: opp.name || opp.username, email, password_hash: '', estates: await placeOf(opp), status: 'active',
      permissions: { __role: WORKER_ROLE, ...none, __opp: { company_id: opp.company_id, location_id: opp.location_id, serial_no: opp.serial_no } },
    });
    if (error) throw error;
    await this.save(id, String(opp.worker_id));
  },
};

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

async function loadWorker(email: string): Promise<UserRow> {
  const { data, error } = await serviceClient().from(USERS_TABLE).select('*').eq('email', email).maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError('err_wrong', 401);
  return data as UserRow;
}

/** Has the admin opened at least one module for this worker (MANTAP → User Access)?
 *  Same rule as the phone's home page: a Stock item with no setting is on, a Machinery switch with none is off. */
function hasModule(row: UserRow): boolean {
  const p = (row.permissions ?? {}) as Record<string, unknown>;
  return STOCK_ITEMS.some((k) => {
    const v = p[k];
    if (v === undefined || v === null || v === '') return !k.startsWith('mach_');
    return v === 'view' || v === 'edit';
  });
}
/** No module open yet (e.g. a first OPIS+ sign-in, added with every module off): not signed in, told to ask the admin. */
function assertHasModule(row: UserRow) {
  if (!hasModule(row)) throw new ApiError('err_opp_pending', 403);
}

function assertUsable(row: UserRow) {
  if (row.status === 'inactive') throw new ApiError('err_inactive', 403);
  if (roleOf(row) !== WORKER_ROLE) throw new ApiError('err_not_worker', 403);
}

async function checkLock(email: string) {
  const { data } = await serviceClient().from('mantap_login_attempts').select('locked_until').eq('email', email).maybeSingle();
  if (data?.locked_until && new Date(data.locked_until) > new Date()) throw new ApiError('err_locked', 429);
}

async function recordAttempt(email: string, ok: boolean) {
  const db = serviceClient();
  if (ok) { await db.from('mantap_login_attempts').delete().eq('email', email); return; }
  const { data } = await db.from('mantap_login_attempts').select('fails').eq('email', email).maybeSingle();
  const fails = (data?.fails ?? 0) + 1;
  const locked_until = fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
  await db.from('mantap_login_attempts').upsert({ email, fails: locked_until ? 0 : fails, locked_until, updated_at: new Date().toISOString() });
}

Deno.serve(handler(async (req, body) => {
  if (body.action === 'sign_in') {
    // The OPIS+ username + password, checked by OPISPRO (the Mantap password is no longer used).
    // The username is sent as typed; the Mantap User ID is the same name in small letters.
    const username = String(body.userId ?? '').trim();
    const password = String(body.password ?? '');
    if (!username) throw new ApiError('err_empty_id');
    if (!password) throw new ApiError('err_empty_pw');
    const userId = username.toLowerCase();
    if (username.length > 100 || password.length > 200) throw new ApiError('err_wrong', 401);
    const lockKey = toAuthEmail(userId);

    await checkLock(lockKey);
    let opp;
    try {
      opp = await oppCheck(username, password, clientIp(req));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'err_wrong') await recordAttempt(lockKey, false);
      throw e;
    }
    await recordAttempt(lockKey, true);

    const email = await findWorker(opp, toAuthEmail, workerLink);
    let row = await loadWorker(email).catch(() => { throw new ApiError('err_opp_not_set_up', 403); });
    assertUsable(row);
    // Still waiting for a location (its OPP company had no Opispro ID in the Intranet yet): try again
    if (!row.estates?.length) {
      const estates = await placeOf(opp);
      if (estates.length) {
        await serviceClient().from(USERS_TABLE).update({ estates }).eq('id', row.id);
        row = { ...row, estates };
      }
    }
    assertHasModule(row);

    const session = await issueSession(row.email, { opp_user_id: row.id, name: row.name, opp_worker_id: opp.worker_id });
    await serviceClient().from(USERS_TABLE).update({ last_active: new Date().toISOString() }).eq('id', row.id);
    return { session, worker: toWorkerSession(row), device: await issueDevice(row.email, 'worker') };
  }

  if (body.action === 'resume') {
    const device = String(body.device ?? '');
    const found = await findDevice(device);
    if (!found) throw new ApiError('err_session_ended', 401);
    if (found.kind === 'worker') {
      const { data, error } = await serviceClient().from(USERS_TABLE).select('*').eq('email', found.email).maybeSingle();
      if (error) throw error;
      const row = data as UserRow | null;
      if (!row || row.status === 'inactive' || roleOf(row) !== WORKER_ROLE) {
        await forgetDevice(device);
        throw new ApiError('err_inactive', 403);
      }
      if (!hasModule(row)) { await forgetDevice(device); throw new ApiError('err_opp_pending', 403); }
      const session = await issueSession(row.email, { opp_user_id: row.id, name: row.name });
      await serviceClient().from(USERS_TABLE).update({ last_active: new Date().toISOString() }).eq('id', row.id);
      return { session, worker: toWorkerSession(row), device };
    }
    const portal = await getPortalUser(found.email);
    if (!portal || (!portal.web_access && !portal.mobile_access)) {
      await forgetDevice(device);
      throw new ApiError('err_no_portal_access', 403);
    }
    return portalSignIn(portal, portal.name, {}, device);
  }

  if (body.action === 'device') {
    const email = await callerEmail(req);
    if (!email) throw new ApiError('err_forbidden', 401);
    // A person in User Setting first (their linked worker row has the same email), else a worker
    const portal = await getPortalUser(email);
    if (portal && (portal.web_access || portal.mobile_access)) {
      const device = await issueDevice(email, 'portal');
      if (!device) throw new ApiError('err_network', 503);
      return { device };
    }
    const { data } = await serviceClient().from(USERS_TABLE).select('*').eq('email', email).maybeSingle();
    const row = data as UserRow | null;
    if (row && row.status !== 'inactive' && roleOf(row) === WORKER_ROLE) {
      const device = await issueDevice(email, 'worker');
      if (!device) throw new ApiError('err_network', 503);
      return { device };
    }
    throw new ApiError('err_forbidden', 403);
  }

  if (body.action === 'forget') {
    await forgetDevice(String(body.device ?? ''));
    return { ok: true };
  }

  if (body.action === 'me') {
    const email = await callerEmail(req);
    if (!email) throw new ApiError('err_forbidden', 401);
    const row = await loadWorker(email).catch(() => { throw new ApiError('err_inactive', 403); });
    assertUsable(row);
    assertHasModule(row);
    // The worker's locations grouped by company (as in Plantation Operation: company, then its
    // locations), so the phone picks a company first and only shows that company's locations.
    // company_id (first company) is kept for older pages and Machinery (CMMS 2 mantap-login).
    const companies: { id: string; name: string; locations: string[] }[] = [];
    const loose: string[] = [];
    if (row.estates?.length) {
      const db = serviceClient();
      const { data: ec } = await db.from('port_estate_company').select('estate, company_id').in('estate', row.estates);
      const coOf = new Map(((ec ?? []) as { estate: string; company_id: string | null }[]).filter((x) => x.company_id).map((x) => [x.estate, x.company_id!]));
      // Old estate names that are a company's own name (no Intranet location): that company
      const unlinked = row.estates.filter((e) => !coOf.has(e));
      if (unlinked.length) {
        const { data: byName } = await db.from('port_companies').select('id, name').in('name', unlinked);
        for (const c of (byName ?? []) as { id: string; name: string }[]) coOf.set(c.name, c.id);
      }
      // Still not found (a location not copied to Plantation Operation yet): the MJM Intranet's
      // own list of locations and companies (by name), so Machinery still knows the company
      if (row.estates.some((e) => !coOf.has(e))) {
        const md = await intranetMaster();
        const key = (x: string) => x.trim().toLowerCase();
        for (const e of row.estates) {
          if (coOf.has(e)) continue;
          const loc = md.locations.find((l) => l.is_active !== false && key(l.name) === key(e));
          const co = loc ? null : md.companies.find((c) => c.is_active !== false && key(c.name) === key(e));
          const id = loc?.company_id ?? co?.id;
          if (id) coOf.set(e, id);
        }
      }
      const ids = [...new Set(row.estates.map((e) => coOf.get(e)).filter(Boolean))] as string[];
      const { data: cos } = ids.length ? await db.from('port_companies').select('id, name').in('id', ids) : { data: [] };
      const nameOf = new Map(((cos ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]));
      for (const e of row.estates) {
        const id = coOf.get(e);
        if (!id) { loose.push(e); continue; }
        let c = companies.find((x) => x.id === id);
        if (!c) { c = { id, name: nameOf.get(id) ?? '', locations: [] }; companies.push(c); }
        if (!c.locations.includes(e)) c.locations.push(e);
      }
      companies.sort((a, b) => a.name.localeCompare(b.name));
    }
    // No location yet: the company OPIS+ gave the worker at their first sign-in
    if (!companies.length) {
      const opp = (row.permissions as Record<string, unknown> | null)?.__opp as { company_id?: unknown; location_id?: unknown } | undefined;
      if (opp?.company_id != null && String(opp.company_id).trim()) {
        const md = await intranetMaster();
        const place = oppPlace({ company_id: opp.company_id, location_id: opp.location_id } as Pick<OppWorker, 'company_id' | 'location_id'>, md.companies, md.locations);
        const co = place && md.companies.find((c) => c.id === place.companyId);
        if (co) companies.push({ id: co.id, name: co.name, locations: [] });
      }
    }
    const company_id = companies[0]?.id ?? null;
    return { worker: toWorkerSession(row), company_id, companies, loose };
  }

  throw new ApiError('err_invalid');
}));
