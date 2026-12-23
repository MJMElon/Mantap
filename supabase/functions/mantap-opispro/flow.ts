// Sign in with OPIS PRO: OpenID Connect, Authorization Code flow with PKCE S256.
// Pure logic, no database and no Deno.serve, so it can be tested with fake
// responses (flow_test.ts). index.ts wires it to the real services.
//
//   GET  …/mantap-opispro/start?next=/m/home  → 302 to opispro.com/oauth/authorize
//   GET  …/mantap-opispro/callback?code&state → 302 back to the Mantap app with a
//        one-time handoff code (#/opispro?h=…), or with an error (#/m?sso_error=…)
//   POST …/mantap-opispro { action: 'redeem', h } → the app's Supabase session
//
// The temporary sign-in data (state, nonce, code_verifier, next) is kept in a
// signed, httpOnly cookie on the function's own address for 10 minutes. It is
// always deleted on callback. Tokens, codes and secrets are never logged.
import { jwtVerify, type JWTVerifyGetKey } from 'npm:jose@5.9.6';

export const ISSUER_DEFAULT = 'https://opispro.com';
export const SCOPE = 'openid profile email';
export const COOKIE_NAME = 'mantap_opispro';
export const COOKIE_MAX_AGE = 600; // 10 minutes
export const HANDOFF_SECONDS = 60;
const TOKEN_TIMEOUT_MS = 10_000;

export interface Config {
  issuer: string;          // https://opispro.com (no trailing slash)
  clientId: string;
  clientSecret: string;
  redirectUri: string;     // …/functions/v1/mantap-opispro/callback, as registered with OPIS PRO
  appUrl: string;          // the Mantap app, e.g. https://mjmelon.github.io/Mantap/index.html
  cookiePath: string;      // /functions/v1/mantap-opispro
  cookieKey: CryptoKey;    // HMAC key that signs the cookie
}

/** Error codes the app shows (keys in src/lib/i18n.tsx). */
export type FlowError =
  | 'err_opispro_cancelled' | 'err_opispro_failed' | 'err_opispro_expired'
  | 'err_opispro_unreachable' | 'err_opispro_not_set_up' | 'err_opispro_no_access'
  | 'err_opispro_password_off' | 'err_opispro_other_account' | 'err_wrong';

/** Why an account has no access (shown to the person with the OPIS PRO email that was checked). */
export type NoAccessWhy = 'no_email' | 'not_in_user_setting' | 'linked_other' | 'no_access_ticked' | 'no_company' | 'pending_access';

export class OpisproError extends Error {
  constructor(public code: FlowError, public logReason = '', public why?: NoAccessWhy, public email?: string) { super(code); }
}

/** The person OPIS PRO confirmed. */
export interface Identity { sub: string; name: string; email: string }

export interface Deps {
  fetch: typeof fetch;
  keys: JWTVerifyGetKey;                     // OPIS PRO signing keys (JWKS)
  random?: (bytes: number) => Uint8Array;
  now?: () => number;                        // ms
  log?: (msg: string) => void;
  /** Finds the Mantap account for this person; throws OpisproError('err_opispro_no_access') if none. */
  resolveUser: (id: Identity) => Promise<{ email: string }>;
  /** Saves a one-time handoff for this email; returns the code to put in the URL. */
  createHandoff: (email: string) => Promise<string>;
}

// ── small helpers ──────────────────────────────────────────────────────
export const b64url = (u: Uint8Array) =>
  btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const enc = (s: string) => new TextEncoder().encode(s);
const defaultRandom = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export async function sha256b64url(s: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', enc(s))));
}

export async function hmacKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', enc('mantap-opispro-cookie:' + secret));
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

/** Only a path inside the Mantap app (a hash route such as /m/home or /portal/users). */
export function safeNext(next: unknown): string {
  const s = typeof next === 'string' ? next.trim() : '';
  if (!s || s.length > 200) return '';
  if (!/^\/(m|portal)(\/[A-Za-z0-9_\-/]*)?(\?[A-Za-z0-9_\-=&]*)?$/.test(s)) return '';
  if (s.includes('//') || s.includes('\\')) return '';
  return s;
}

// ── the signed cookie ─────────────────────────────────────────────────
interface Pending { state: string; nonce: string; verifier: string; next: string; exp: number; hint?: string }

async function sealCookie(p: Pending, key: CryptoKey): Promise<string> {
  const body = b64url(enc(JSON.stringify(p)));
  const sig = b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc(body))));
  return `${body}.${sig}`;
}

async function openCookie(value: string, key: CryptoKey, now: number): Promise<Pending | null> {
  const [body, sig, extra] = value.split('.');
  if (!body || !sig || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', key, unb64url(sig), enc(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(unb64url(body))) as Pending;
    if (typeof p.exp !== 'number' || p.exp * 1000 < now) return null;
    if (![p.state, p.nonce, p.verifier].every((v) => typeof v === 'string' && v.length >= 43)) return null;
    return p;
  } catch { return null; }
}

export function readCookie(header: string | null, name = COOKIE_NAME): string | null {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function setCookie(cfg: Config, value: string, maxAge: number): string {
  return `${COOKIE_NAME}=${value}; Path=${cfg.cookiePath}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function redirect(location: string, cookie: string): Response {
  return new Response(null, { status: 302, headers: { Location: location, 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
}

const appRoute = (cfg: Config, route: string) => cfg.appUrl.replace(/#.*$/, '') + '#' + route;
export const errorUrl = (cfg: Config, code: FlowError, why?: NoAccessWhy, email?: string) => {
  const q = new URLSearchParams({ sso_error: code });
  if (why) q.set('why', why);
  if (email && (why || code === 'err_opispro_other_account')) q.set('who', email.slice(0, 200));
  return appRoute(cfg, `/m?${q}`);
};

// ── Step 3: start ─────────────────────────────────────────────────────
export async function start(url: URL, cfg: Config, deps: Pick<Deps, 'random' | 'now'>): Promise<Response> {
  const rnd = deps.random ?? defaultRandom;
  const now = (deps.now ?? Date.now)();
  const p: Pending = {
    state: b64url(rnd(32)),
    nonce: b64url(rnd(32)),
    verifier: b64url(rnd(32)),
    next: safeNext(url.searchParams.get('next')),
    exp: Math.floor(now / 1000) + COOKIE_MAX_AGE,
  };
  // The email typed on the Mantap sign-in page: OPIS PRO must sign in that account, not one it
  // still remembers on this phone (a shared phone signs in the previous person otherwise)
  const hint = (url.searchParams.get('login_hint') ?? '').trim().toLowerCase();
  if (/^[^@\s]{1,100}@[^@\s]{1,100}$/.test(hint)) p.hint = hint;
  const auth = new URL(cfg.issuer + '/oauth/authorize');
  auth.search = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    scope: SCOPE,
    state: p.state,
    nonce: p.nonce,
    code_challenge: await sha256b64url(p.verifier),
    code_challenge_method: 'S256',
    // The email typed on the Mantap sign-in page, filled in on OPIS PRO's page; prompt=login asks
    // OPIS PRO to show its sign-in page instead of reusing the account it remembers on this phone
    ...(p.hint ? { login_hint: p.hint, prompt: 'login' } : {}),
  }).toString();
  return redirect(auth.toString(), setCookie(cfg, await sealCookie(p, cfg.cookieKey), COOKIE_MAX_AGE));
}

// ── Steps 4–7: callback ───────────────────────────────────────────────
export async function callback(req: Request, cfg: Config, deps: Deps): Promise<Response> {
  const clear = setCookie(cfg, '', 0); // delete the sign-in data whatever happens
  const log = deps.log ?? ((m: string) => console.warn('[mantap-opispro] ' + m));
  try {
    const url = new URL(req.url);
    const now = (deps.now ?? Date.now)();
    const raw = readCookie(req.headers.get('Cookie'));
    const saved = raw ? await openCookie(raw, cfg.cookieKey, now) : null;

    const err = url.searchParams.get('error');
    if (err) {
      if (err === 'access_denied') throw new OpisproError('err_opispro_cancelled');
      throw new OpisproError('err_opispro_failed', 'OPIS PRO refused: ' + err.slice(0, 60));
    }
    const state = url.searchParams.get('state') ?? '';
    const code = url.searchParams.get('code') ?? '';
    if (!saved) throw new OpisproError('err_opispro_expired', 'no or expired sign-in data');
    if (!state || state !== saved.state) throw new OpisproError('err_opispro_expired', 'state mismatch');
    if (!code) throw new OpisproError('err_opispro_failed', 'no code');

    const idToken = await exchange(code, saved.verifier, cfg, deps);
    const id = await verifyIdToken(idToken, saved.nonce, cfg, deps);
    // Someone typed an email, but OPIS PRO answered with another account (still signed in on this
    // phone as the previous person): never signed in as that other person
    if (saved.hint && (id.email ?? '').trim().toLowerCase() !== saved.hint) {
      throw new OpisproError('err_opispro_other_account', 'OPIS PRO answered with another account than the email typed', undefined, id.email ?? '');
    }
    const user = await deps.resolveUser(id);
    const h = await deps.createHandoff(user.email);
    const q = new URLSearchParams({ h });
    if (saved.next) q.set('next', saved.next);
    return redirect(appRoute(cfg, `/opispro?${q}`), clear);
  } catch (e) {
    const fe = e instanceof OpisproError ? e : new OpisproError('err_opispro_failed', 'unexpected: ' + (e instanceof Error ? e.name : 'error'));
    if (fe.logReason) log(`${fe.code}: ${fe.logReason}`);
    return redirect(errorUrl(cfg, fe.code, fe.why, fe.email), clear);
  }
}

// ── Step 5: exchange the code (server only, 10-second timeout) ────────
export async function exchange(code: string, verifier: string, cfg: Config, deps: Pick<Deps, 'fetch'>): Promise<string> {
  let res: Response;
  try {
    res = await deps.fetch(cfg.issuer + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': 'Mantap-SSO/1.0' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: cfg.redirectUri,
        code_verifier: verifier,
        code,
      }).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch (e) {
    throw new OpisproError('err_opispro_unreachable', 'token request: ' + (e instanceof Error ? e.name : 'error'));
  }
  const body = await res.json().catch(() => ({})) as { id_token?: unknown; error?: unknown };
  if (res.status >= 500) throw new OpisproError('err_opispro_unreachable', `token HTTP ${res.status}`);
  if (res.status === 401) throw new OpisproError('err_opispro_not_set_up', 'invalid_client: check OPISPRO_OAUTH_CLIENT_ID / SECRET');
  if (!res.ok) throw new OpisproError('err_opispro_failed', `token HTTP ${res.status} ${String(body.error ?? '').slice(0, 40)}`);
  if (typeof body.id_token !== 'string' || !body.id_token) throw new OpisproError('err_opispro_failed', 'no id_token');
  return body.id_token; // the access and refresh tokens are not kept
}

// ── Step 6: verify the ID token ───────────────────────────────────────
export async function verifyIdToken(idToken: string, nonce: string | null, cfg: Config, deps: Pick<Deps, 'keys' | 'now'>): Promise<Identity> {
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(idToken, deps.keys, {
      issuer: cfg.issuer,
      audience: cfg.clientId,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'iat'],
      clockTolerance: 30,
      ...(deps.now ? { currentDate: new Date(deps.now()) } : {}),
    }));
  } catch (e) {
    const code = (e as { code?: string }).code ?? (e instanceof Error ? e.name : 'error');
    // JWKS fetch problems mean OPIS PRO could not be reached
    if (/JWKS_TIMEOUT|ERR_JWKS_NO_MATCHING_KEY_FETCH|TypeError/.test(code)) throw new OpisproError('err_opispro_unreachable', 'id_token keys: ' + code);
    throw new OpisproError('err_opispro_failed', 'id_token rejected: ' + code);
  }
  if (nonce !== null && payload.nonce !== nonce) throw new OpisproError('err_opispro_failed', 'id_token nonce does not match this sign-in');
  const sub = String(payload.sub ?? '').trim();
  if (!sub) throw new OpisproError('err_opispro_failed', 'id_token without sub');
  return {
    sub,
    name: typeof payload.name === 'string' ? payload.name.trim().slice(0, 200) : '',
    email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
  };
}

// ── Sign-in page: OPIS PRO email + password typed in Mantap (no redirect) ──
// OPIS PRO checks them (OAuth password grant for this client). If OPIS PRO does not allow
// that grant for Mantap, the error is err_opispro_password_off and the app opens OPIS PRO's
// own sign-in page instead (start, with the email filled in). The password is passed on
// once, never saved or logged.
export async function passwordSignIn(email: string, password: string, cfg: Config, deps: Deps): Promise<string> {
  let res: Response;
  try {
    res = await deps.fetch(cfg.issuer + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': 'Mantap-SSO/1.0' },
      body: new URLSearchParams({
        grant_type: 'password', client_id: cfg.clientId, client_secret: cfg.clientSecret,
        username: email, password, scope: SCOPE,
      }).toString(),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
  } catch (e) {
    throw new OpisproError('err_opispro_unreachable', 'password grant: ' + (e instanceof Error ? e.name : 'error'));
  }
  const body = await res.json().catch(() => ({})) as { id_token?: unknown; access_token?: unknown; error?: unknown };
  const err = String(body.error ?? '');
  if (res.status >= 500) throw new OpisproError('err_opispro_unreachable', `password grant HTTP ${res.status}`);
  if (err === 'invalid_grant' || err === 'invalid_credentials') throw new OpisproError('err_wrong');
  if (!res.ok) throw new OpisproError('err_opispro_password_off', `password grant HTTP ${res.status} ${err.slice(0, 40)}`);
  let id: Identity;
  if (typeof body.id_token === 'string' && body.id_token) id = await verifyIdToken(body.id_token, null, cfg, deps);
  else if (typeof body.access_token === 'string' && body.access_token) {
    // No ID token: ask OPIS PRO who this is
    let u: Response;
    try {
      u = await deps.fetch(cfg.issuer + '/oauth/userinfo', {
        headers: { Authorization: 'Bearer ' + body.access_token, Accept: 'application/json', 'User-Agent': 'Mantap-SSO/1.0' },
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      });
    } catch (e) {
      throw new OpisproError('err_opispro_unreachable', 'userinfo: ' + (e instanceof Error ? e.name : 'error'));
    }
    const info = await u.json().catch(() => ({})) as Record<string, unknown>;
    const sub = String(info.sub ?? info.id ?? '').trim();
    if (!u.ok || !sub) throw new OpisproError('err_opispro_failed', `userinfo HTTP ${u.status}`);
    id = {
      sub,
      name: typeof info.name === 'string' ? info.name.trim().slice(0, 200) : '',
      email: typeof info.email === 'string' ? info.email.trim().toLowerCase() : '',
    };
  } else throw new OpisproError('err_opispro_failed', 'password grant: no token');
  const user = await deps.resolveUser(id);
  return deps.createHandoff(user.email);
}
