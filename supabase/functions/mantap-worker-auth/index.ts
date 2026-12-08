// Worker sign-in for Mantap.
//   { action: 'sign_in', userId, password } → { session, worker }
//   { action: 'me' } (with the worker's JWT)  → { worker }
//   { action: 'resume', device } → a new session for a phone that stays signed in
//       (worker: { session, worker, device }; Intranet / OPIS PRO person: as mantap-sso)
//   { action: 'device' } (with a JWT) → { device } for a phone signed in before device keys
//   { action: 'forget', device } → Sign out: the key stops working
// The password hash never leaves the server. After 5 wrong passwords the
// User ID is locked for 15 minutes.
import {
  ApiError, issueSession, callerEmail, handler, roleOf, serviceClient, sha256Hex,
  timingSafeEqual, toAuthEmail, toWorkerSession, USERS_TABLE, WORKER_ROLE, type UserRow,
  findDevice, forgetDevice, getPortalUser, issueDevice, portalSignIn,
} from '../_shared/common.ts';

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;

async function loadWorker(email: string): Promise<UserRow> {
  const { data, error } = await serviceClient().from(USERS_TABLE).select('*').eq('email', email).maybeSingle();
  if (error) throw error;
  if (!data) throw new ApiError('err_wrong', 401);
  return data as UserRow;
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
    const userId = String(body.userId ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    if (!userId) throw new ApiError('err_empty_id');
    if (!password) throw new ApiError('err_empty_pw');
    const email = toAuthEmail(userId);

    await checkLock(email);
    let row: UserRow;
    try {
      row = await loadWorker(email);
    } catch (e) {
      if (e instanceof ApiError) await recordAttempt(email, false);
      throw e;
    }
    const ok = !!row.password_hash && timingSafeEqual(row.password_hash, await sha256Hex(password));
    await recordAttempt(email, ok);
    if (!ok) throw new ApiError('err_wrong', 401);
    assertUsable(row);

    const session = await issueSession(row.email, { opp_user_id: row.id, name: row.name });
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
    // The worker's company (MJM Intranet company id) from their location, for Machinery (CMMS 2 mantap-login)
    let company_id: string | null = null;
    if (row.estates?.length) {
      const { data: ec } = await serviceClient().from('port_estate_company').select('estate, company_id').in('estate', row.estates);
      const hit = row.estates.map((e) => (ec ?? []).find((x: { estate: string; company_id: string | null }) => x.estate === e && x.company_id)).find(Boolean);
      company_id = (hit as { company_id?: string } | undefined)?.company_id ?? null;
    }
    return { worker: toWorkerSession(row), company_id };
  }

  throw new ApiError('err_invalid');
}));
