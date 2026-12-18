// Sign in with OPIS PRO for Mantap (see flow.ts for the steps).
//   GET  /start?next=…   → OPIS PRO sign-in page
//   GET  /callback       → back to the app with a one-time handoff code
//   POST { action: 'redeem', h } → { session, portal, worker } (same as mantap-sso)
//
// Who may sign in: a person in Mantap's list (mantap_portal_users, web and/or
// mobile access) who also has Plantation Operation / Mantap companies (given by
// MJM Intranet or PORT → User Access) or, mobile only, locations on their worker row.
// Someone signing in for the first time is added with no access and told to wait:
// a PORT admin gives them Mobile in Plantation Operation → User Access.
// OPIS PRO itself lets any of its users through; Mantap decides here.
// The first OPIS PRO sign-in links the account by email and saves the OPIS PRO
// user ID (sub); after that the account is found by that ID only.
import { createRemoteJWKSet } from 'npm:jose@5.9.6';
import { ApiError, getPortalUser, handler, portalSignIn, serviceClient, USERS_TABLE, WORKER_ROLE } from '../_shared/common.ts';
import { resolveUser, type PortalRow, type Store } from './link.ts';
import {
  b64url, callback, errorUrl, hmacKey, ISSUER_DEFAULT, HANDOFF_SECONDS, OpisproError, passwordSignIn, sha256b64url, start, type Config,
} from './flow.ts';

const env = (k: string) => (Deno.env.get(k) ?? '').trim();
const SUPABASE_URL = env('SUPABASE_URL');
const ISSUER = (env('OPISPRO_ISSUER') || ISSUER_DEFAULT).replace(/\/+$/, '');
const CLIENT_ID = env('OPISPRO_OAUTH_CLIENT_ID');
const CLIENT_SECRET = env('OPISPRO_OAUTH_CLIENT_SECRET');
const REDIRECT_URI = env('OPISPRO_OAUTH_REDIRECT_URI') || `${SUPABASE_URL}/functions/v1/mantap-opispro/callback`;
const APP_URL = env('MANTAP_APP_URL') || 'https://mjmelon.github.io/Mantap/index.html';
const COOKIE_SECRET = env('MANTAP_OPISPRO_COOKIE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY');

const keys = createRemoteJWKSet(new URL(ISSUER + '/oauth/jwks'), {
  timeoutDuration: 10_000,
  headers: { 'User-Agent': 'Mantap-SSO/1.0' },
});

let cfgPromise: Promise<Config> | null = null;
const config = () => (cfgPromise ??= hmacKey(COOKIE_SECRET).then((cookieKey) => ({
  issuer: ISSUER, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, redirectUri: REDIRECT_URI,
  appUrl: APP_URL, cookiePath: '/functions/v1/mantap-opispro', cookieKey,
})));
const isSetUp = () => !!(CLIENT_ID && CLIENT_SECRET && COOKIE_SECRET && SUPABASE_URL);

/** The database behind link.ts. */
const store: Store = {
  async findBySub(sub) {
    const { data, error } = await serviceClient().from('mantap_portal_users').select('*').eq('opispro_user_id', sub).maybeSingle();
    if (error) throw error;
    return data as PortalRow | null;
  },
  findByEmail: (email) => getPortalUser(email) as Promise<PortalRow | null>,
  async hasCompanies(email) {
    const db = serviceClient();
    const [{ count: a }, { count: b }] = await Promise.all([
      db.from('port_user_companies').select('company_id', { count: 'exact', head: true }).eq('email', email).in('module', ['stock', 'mantap']),
      db.from('port_user_company_access').select('company_id', { count: 'exact', head: true }).eq('email', email).neq('status', 'inactive'),
    ]);
    if ((a ?? 0) + (b ?? 0) > 0) return true;
    // Mobile only (given in Plantation Operation → User Access): their Mantap worker row has the locations
    const { data: w } = await db.from(USERS_TABLE).select('estates, status, permissions').eq('email', email).maybeSingle();
    const row = w as { estates?: string[] | null; status?: string; permissions?: { __role?: string } | null } | null;
    return !!row && row.status !== 'inactive' && row.permissions?.__role === WORKER_ROLE && (row.estates ?? []).length > 0;
  },
  async register(email, sub, name) {
    const { error } = await serviceClient().from('mantap_portal_users').upsert({
      email, name: name || email, web_access: false, mobile_access: false, opispro_user_id: sub, updated_at: new Date().toISOString(),
    }, { onConflict: 'email', ignoreDuplicates: true });
    if (error) throw error;
  },
  async link(email, sub, name) {
    const { error } = await serviceClient().from('mantap_portal_users').update({
      opispro_user_id: sub, ...(name ? { name } : {}), updated_at: new Date().toISOString(),
    }).eq('email', email);
    if (error) throw error;
  },
};

/** One-time code (60 s) that the app trades for its session. Only its hash is stored. */
async function createHandoff(email: string): Promise<string> {
  const db = serviceClient();
  await db.from('mantap_opispro_handoffs').delete().lt('expires_at', new Date().toISOString());
  const h = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const { error } = await db.from('mantap_opispro_handoffs').insert({
    code_hash: await sha256b64url(h), email, expires_at: new Date(Date.now() + HANDOFF_SECONDS * 1000).toISOString(),
  });
  if (error) throw error;
  return h;
}

const redeem = handler(async (_req, body) => {
  // Sign-in page: OPIS PRO email + password → a one-time code (as after OPIS PRO's own page)
  if (body.action === 'password') {
    const email = String(body.email ?? '').trim().toLowerCase().slice(0, 200);
    const password = String(body.password ?? '');
    if (!email.includes('@')) throw new ApiError('err_empty_id', 400);
    if (!password) throw new ApiError('err_empty_pw', 400);
    if (!isSetUp()) return { ok: false, code: 'err_opispro_not_set_up' };
    try {
      const h = await passwordSignIn(email, password, await config(), { fetch, keys, resolveUser: (id) => resolveUser(id, store), createHandoff });
      return { ok: true, h };
    } catch (e) {
      const fe = e instanceof OpisproError ? e : new OpisproError('err_opispro_failed', 'unexpected: ' + (e instanceof Error ? e.name : 'error'));
      if (fe.logReason) console.warn(`[mantap-opispro] ${fe.code}: ${fe.logReason}`);
      return { ok: false, code: fe.code, why: fe.why ?? '', who: fe.why ? fe.email ?? '' : '' };
    }
  }
  if (body.action !== 'redeem') throw new ApiError('err_invalid');
  const h = String(body.h ?? '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(h)) throw new ApiError('err_opispro_expired', 400);
  // Delete-and-return: each code works once
  const { data, error } = await serviceClient().from('mantap_opispro_handoffs')
    .delete().eq('code_hash', await sha256b64url(h)).select('email, expires_at');
  if (error) throw error;
  const row = (data ?? [])[0] as { email: string; expires_at: string } | undefined;
  if (!row || new Date(row.expires_at) < new Date()) throw new ApiError('err_opispro_expired', 400);
  const portal = await getPortalUser(row.email);
  if (!portal || (!portal.web_access && !portal.mobile_access)) throw new ApiError('err_opispro_no_access', 403);
  const { data: link } = await serviceClient().from('mantap_portal_users').select('opispro_user_id').eq('email', row.email).maybeSingle();
  return portalSignIn(portal, portal.name, { opispro_user_id: (link as { opispro_user_id?: string } | null)?.opispro_user_id ?? null });
});

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET' && (url.pathname.endsWith('/start') || url.pathname.endsWith('/callback'))) {
    const cfg = await config();
    if (!isSetUp()) {
      console.warn('[mantap-opispro] not set up: OPISPRO_OAUTH_CLIENT_ID / OPISPRO_OAUTH_CLIENT_SECRET missing');
      return new Response(null, { status: 302, headers: { Location: errorUrl(cfg, 'err_opispro_not_set_up') } });
    }
    if (url.pathname.endsWith('/start')) return start(url, cfg, {});
    return callback(req, cfg, { fetch, keys, resolveUser: (id) => resolveUser(id, store), createHandoff });
  }
  return redeem(req);
});
