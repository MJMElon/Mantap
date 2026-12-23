// Tests for Sign in with OPIS PRO, with fake responses (no real tokens, no network).
// Run: deno test --node-modules-dir=none supabase/functions/mantap-opispro/
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload, type KeyLike } from 'npm:jose@5.9.6';
import { callback, COOKIE_NAME, hmacKey, safeNext, sha256b64url, start, type Config, type Deps, type Identity } from './flow.ts';
import { resolveUser, type PortalRow, type Store } from './link.ts';

const ISS = 'https://opispro.com';
const CLIENT = 'mantap-test-client';
const SECRET = 'test-secret-not-real';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const other = await generateKeyPair('RS256');
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const keys = createLocalJWKSet({ keys: [jwk] });

const cfg: Config = {
  issuer: ISS, clientId: CLIENT, clientSecret: SECRET,
  redirectUri: 'https://ref.supabase.co/functions/v1/mantap-opispro/callback',
  appUrl: 'https://mjmelon.github.io/Mantap/', cookiePath: '/functions/v1/mantap-opispro',
  cookieKey: await hmacKey('cookie-test-key'),
};

function idToken(claims: JWTPayload, opts: { key?: KeyLike; alg?: string; exp?: string } = {}) {
  // The given claims win over the defaults (so a test can send a wrong iss or aud)
  return new SignJWT({ iss: ISS, aud: CLIENT, sub: '1234', name: 'Aina Rahman', email: 'aina@example.com', user_id: 1234, ...claims })
    .setProtectedHeader({ alg: opts.alg ?? 'RS256', kid: 'k1' })
    .setIssuedAt().setExpirationTime(opts.exp ?? '1h')
    .sign(opts.key ?? privateKey);
}

/** Runs /start and returns the sign-in data it saved (read back from the cookie). */
async function begin(next = '') {
  const res = await start(new URL('https://ref.supabase.co/functions/v1/mantap-opispro/start' + (next ? '?next=' + encodeURIComponent(next) : '')), cfg, {});
  const setCookie = res.headers.get('Set-Cookie')!;
  const value = setCookie.split(';')[0].slice(COOKIE_NAME.length + 1);
  const saved = JSON.parse(atob(value.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
  return { res, setCookie, value, saved, authorize: new URL(res.headers.get('Location')!) };
}

interface Fake { deps: Deps; tokenCalls: URLSearchParams[]; logs: string[]; handoffs: string[] }
function fake(token: Response | (() => Response | Promise<Response>), resolve?: Deps['resolveUser']): Fake {
  const f: Fake = { tokenCalls: [], logs: [], handoffs: [], deps: null as unknown as Deps };
  f.deps = {
    keys,
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      assertEquals(String(url), ISS + '/oauth/token');
      f.tokenCalls.push(new URLSearchParams(String(init?.body)));
      return typeof token === 'function' ? token() : token.clone();
    }) as typeof fetch,
    log: (m) => f.logs.push(m),
    resolveUser: resolve ?? (async (id: Identity) => ({ email: id.email })),
    createHandoff: async (email) => { f.handoffs.push(email); return 'H'.repeat(43); },
  };
  return f;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function cbRequest(params: Record<string, string>, cookie: string | null) {
  const u = new URL(cfg.redirectUri);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return new Request(u, { headers: cookie ? { Cookie: `other=1; ${COOKIE_NAME}=${cookie}` } : {} });
}
const loc = (r: Response) => r.headers.get('Location')!;
/** The app route's query (after #/m?) of a redirect. */
const errQuery = (r: Response) => new URLSearchParams(loc(r).split('#')[1]?.split('?')[1] ?? '');
const errOf = (r: Response) => errQuery(r).get('sso_error') ?? '';

// ── start ─────────────────────────────────────────────────────────────
Deno.test('start: redirects to OPIS PRO with PKCE S256, state and nonce', async () => {
  const { res, setCookie, saved, authorize } = await begin('/m/home');
  assertEquals(res.status, 302);
  assertEquals(authorize.origin + authorize.pathname, ISS + '/oauth/authorize');
  const q = authorize.searchParams;
  assertEquals(q.get('response_type'), 'code');
  assertEquals(q.get('client_id'), CLIENT);
  assertEquals(q.get('redirect_uri'), cfg.redirectUri);
  assertEquals(q.get('scope'), 'openid profile email');
  assertEquals(q.get('code_challenge_method'), 'S256');
  assertEquals(q.get('state'), saved.state);
  assertEquals(q.get('nonce'), saved.nonce);
  assertEquals(q.get('code_challenge'), await sha256b64url(saved.verifier));
  assertEquals(saved.next, '/m/home');
  assert(!authorize.toString().includes(SECRET), 'secret never goes to the browser');
  for (const a of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=600', 'Path=/functions/v1/mantap-opispro']) assert(setCookie.includes(a), a);
});

Deno.test('start: state, nonce and verifier are new for every sign-in and distinct', async () => {
  const a = (await begin()).saved, b = (await begin()).saved;
  assert(a.state !== b.state && a.nonce !== b.nonce && a.verifier !== b.verifier);
  assert(a.state !== a.nonce && a.nonce !== a.verifier);
  assert(a.state.length >= 43 && a.verifier.length >= 43);
});

Deno.test('safeNext: only paths inside Mantap', () => {
  assertEquals(safeNext('/m/home'), '/m/home');
  assertEquals(safeNext('/portal/users'), '/portal/users');
  for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', '/m//evil.com', 'javascript:alert(1)', '/other', '', null, 42]) {
    assertEquals(safeNext(bad), '', String(bad));
  }
});

// ── callback ──────────────────────────────────────────────────────────
Deno.test('callback: success exchanges the code, verifies the ID token and hands off', async () => {
  const { value, saved } = await begin('/portal/users');
  const f = fake(json({ token_type: 'Bearer', access_token: 'AT', refresh_token: 'RT', id_token: await idToken({ nonce: saved.nonce }) }));
  const res = await callback(cbRequest({ code: 'CODE123', state: saved.state }, value), cfg, f.deps);
  assertEquals(res.status, 302);
  assertEquals(loc(res), `https://mjmelon.github.io/Mantap/#/opispro?h=${'H'.repeat(43)}&next=%2Fportal%2Fusers`);
  assert(res.headers.get('Set-Cookie')!.includes('Max-Age=0'), 'sign-in data deleted');
  const body = f.tokenCalls[0];
  assertEquals(body.get('grant_type'), 'authorization_code');
  assertEquals(body.get('code'), 'CODE123');
  assertEquals(body.get('code_verifier'), saved.verifier);
  assertEquals(body.get('client_secret'), SECRET);
  assertEquals(body.get('redirect_uri'), cfg.redirectUri);
  assertEquals(f.handoffs, ['aina@example.com']);
});

Deno.test('callback: state mismatch is refused before the code is used', async () => {
  const { value } = await begin();
  const f = fake(json({}));
  const res = await callback(cbRequest({ code: 'C', state: 'x'.repeat(43) }, value), cfg, f.deps);
  assertEquals(errOf(res), 'err_opispro_expired');
  assertEquals(f.tokenCalls.length, 0);
  assert(res.headers.get('Set-Cookie')!.includes('Max-Age=0'));
});

Deno.test('callback: missing, tampered or expired sign-in data is refused', async () => {
  const { value, saved } = await begin();
  const f = fake(json({}));
  assertEquals(errOf(await callback(cbRequest({ code: 'C', state: saved.state }, null), cfg, f.deps)), 'err_opispro_expired');
  const [body, sig] = value.split('.');
  const tampered = body.slice(0, -2) + (body.endsWith('AA') ? 'BB' : 'AA') + '.' + sig;
  assertEquals(errOf(await callback(cbRequest({ code: 'C', state: saved.state }, tampered), cfg, f.deps)), 'err_opispro_expired');
  const later = { ...f.deps, now: () => Date.now() + 11 * 60_000 };
  assertEquals(errOf(await callback(cbRequest({ code: 'C', state: saved.state }, value), cfg, later)), 'err_opispro_expired');
  assertEquals(f.tokenCalls.length, 0);
});

Deno.test('callback: nonce mismatch rejects the sign-in', async () => {
  const { value, saved } = await begin();
  const f = fake(json({ id_token: await idToken({ nonce: 'someone-elses-nonce' }) }));
  const res = await callback(cbRequest({ code: 'C', state: saved.state }, value), cfg, f.deps);
  assertEquals(errOf(res), 'err_opispro_failed');
  assertEquals(f.handoffs.length, 0);
});

Deno.test('callback: ID token with wrong key, issuer, audience, algorithm or expiry is rejected', async () => {
  const { value, saved } = await begin();
  const n = { nonce: saved.nonce };
  const bad = [
    await idToken(n, { key: other.privateKey }),
    await idToken({ ...n, iss: 'https://evil.example' }),
    await idToken({ ...n, aud: 'another-client' }),
    await idToken(n, { exp: '-2m' }),
    await new SignJWT({ ...n }).setProtectedHeader({ alg: 'HS256' }).setIssuer(ISS).setAudience(CLIENT).setSubject('1').setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode('x'.repeat(32))),
  ];
  for (const [i, t] of bad.entries()) {
    const f = fake(json({ id_token: t }));
    const res = await callback(cbRequest({ code: 'C', state: saved.state }, value), cfg, f.deps);
    assertEquals(errOf(res), 'err_opispro_failed', `token ${i}: ${loc(res)} ${f.logs}`);
    assertEquals(f.handoffs.length, 0);
  }
});

Deno.test('callback: failed token exchange shows the right message', async () => {
  const { value, saved } = await begin();
  const cases: [() => Response | Promise<Response>, string][] = [
    [() => json({ error: 'invalid_grant' }, 400), 'err_opispro_failed'],
    [() => json({ error: 'invalid_client' }, 401), 'err_opispro_not_set_up'],
    [() => json({}, 503), 'err_opispro_unreachable'],
    [() => { throw new TypeError('network down'); }, 'err_opispro_unreachable'],
    [() => json({ access_token: 'AT' }), 'err_opispro_failed'],
  ];
  for (const [respond, code] of cases) {
    const f = fake(respond);
    const res = await callback(cbRequest({ code: 'SECRETCODE', state: saved.state }, value), cfg, f.deps);
    assertEquals(errOf(res), code);
    assert(f.logs.every((l) => !l.includes('SECRETCODE') && !l.includes(SECRET)), 'no codes or secrets in logs');
  }
});

Deno.test('callback: cancel and other OPIS PRO errors', async () => {
  const { value, saved } = await begin();
  const f = fake(json({}));
  assertEquals(errOf(await callback(cbRequest({ error: 'access_denied', state: saved.state }, value), cfg, f.deps)), 'err_opispro_cancelled');
  assertEquals(errOf(await callback(cbRequest({ error: 'server_error', state: saved.state }, value), cfg, f.deps)), 'err_opispro_failed');
  assertEquals(f.tokenCalls.length, 0);
});

Deno.test('callback: a person without Mantap access is turned away', async () => {
  const { value, saved } = await begin();
  const store = memoryStore([]);
  const f = fake(json({ id_token: await idToken({ nonce: saved.nonce }) }), (id) => resolveUser(id, store));
  const r = await callback(cbRequest({ code: 'C', state: saved.state }, value), cfg, f.deps);
  assertEquals(errOf(r), 'err_opispro_no_access');
  // the reason and the OPIS PRO email that was checked, so the person can tell the admin
  assertEquals([errQuery(r).get('why'), errQuery(r).get('who')], ['pending_access', 'aina@example.com']);
  // ...and is registered (no access yet), for an admin to give Mobile in Plantation Operation → User Access
  assertEquals(store.rows.map((x) => [x.email, x.web_access, x.mobile_access, x.opispro_user_id]), [['aina@example.com', false, false, '1234']]);
});

// ── which account (link.ts) ───────────────────────────────────────────
function memoryStore(rows: PortalRow[], companies: string[] = rows.map((r) => r.email)): Store & { rows: PortalRow[] } {
  return {
    rows,
    findBySub: async (sub) => rows.find((r) => r.opispro_user_id === sub) ?? null,
    findByEmail: async (email) => rows.find((r) => r.email === email) ?? null,
    hasCompanies: async (email) => companies.includes(email),
    link: async (email, sub, name) => { const r = rows.find((x) => x.email === email)!; r.opispro_user_id = sub; if (name) r.name = name; },
    register: async (email, sub, name) => { if (!rows.some((x) => x.email === email)) rows.push({ email, name, web_access: false, mobile_access: false, opispro_user_id: sub }); },
  };
}
const person = (over: Partial<PortalRow> = {}): PortalRow => ({ email: 'aina@example.com', name: 'Aina', web_access: true, mobile_access: false, opispro_user_id: null, ...over });
const who = (over: Partial<Identity> = {}): Identity => ({ sub: '1234', name: 'Aina Rahman', email: 'aina@example.com', ...over });

Deno.test('first-time user: linked by email once, OPIS PRO ID saved', async () => {
  const s = memoryStore([person()]);
  const r = await resolveUser(who(), s);
  assertEquals(r, { email: 'aina@example.com', firstTime: true });
  assertEquals(s.rows[0].opispro_user_id, '1234');
  assertEquals(s.rows[0].name, 'Aina Rahman');
});

Deno.test('returning user: found by OPIS PRO ID even after the email changed', async () => {
  const s = memoryStore([person({ opispro_user_id: '1234' })]);
  const r = await resolveUser(who({ email: 'aina.new@example.com' }), s);
  assertEquals(r, { email: 'aina@example.com', firstTime: false });
});

Deno.test('an account already linked to another OPIS PRO user cannot be taken by email', async () => {
  const s = memoryStore([person({ opispro_user_id: '999' })]);
  await assertRejects(() => resolveUser(who(), s), Error, 'err_opispro_no_access');
});

Deno.test('first sign-in of someone new: registered with no access, then waits', async () => {
  const s = memoryStore([]);
  await assertRejects(() => resolveUser(who(), s), Error, 'err_opispro_no_access');
  assertEquals(s.rows.length, 1);
  // signing in again before access is given: still waiting, found by OPIS PRO ID
  await assertRejects(() => resolveUser(who(), s), Error, 'err_opispro_no_access');
  assertEquals(s.rows.length, 1);
  // Mobile given (with locations) → signs in
  s.rows[0].mobile_access = true;
  const r = await resolveUser(who(), memoryStore(s.rows, ['aina@example.com']));
  assertEquals(r.email, 'aina@example.com');
});

Deno.test('no access: not in User Setting, no web/mobile access, or no Plantation Operation company', async () => {
  await assertRejects(() => resolveUser(who(), memoryStore([])), Error, 'err_opispro_no_access');
  await assertRejects(() => resolveUser(who(), memoryStore([person({ web_access: false })])), Error, 'err_opispro_no_access');
  await assertRejects(() => resolveUser(who(), memoryStore([person()], [])), Error, 'err_opispro_no_access');
  await assertRejects(() => resolveUser(who({ email: '' }), memoryStore([person()])), Error, 'err_opispro_no_access');
});

Deno.test('email + password: signs in with the password grant (ID token, no nonce)', async () => {
  const { passwordSignIn } = await import('./flow.ts');
  const f = fake(json({ id_token: await idToken({}) }));
  const h = await passwordSignIn('aina@example.com', 'pw', cfg, f.deps);
  assertEquals(h, 'H'.repeat(43));
  assertEquals(f.tokenCalls[0].get('grant_type'), 'password');
  assertEquals(f.tokenCalls[0].get('username'), 'aina@example.com');
  assertEquals(f.handoffs, ['aina@example.com']);
});

Deno.test('email + password: wrong password, grant not allowed, OPIS PRO down', async () => {
  const { passwordSignIn } = await import('./flow.ts');
  await assertRejects(() => passwordSignIn('a@b.com', 'x', cfg, fake(json({ error: 'invalid_grant' }, 400)).deps), Error, 'err_wrong');
  await assertRejects(() => passwordSignIn('a@b.com', 'x', cfg, fake(json({ error: 'unsupported_grant_type' }, 400)).deps), Error, 'err_opispro_password_off');
  await assertRejects(() => passwordSignIn('a@b.com', 'x', cfg, fake(json({}, 503)).deps), Error, 'err_opispro_unreachable');
});

// ── shared phone: the email typed must be the account OPIS PRO signs in ──
async function beginWithEmail(email: string) {
  const res = await start(new URL('https://ref.supabase.co/functions/v1/mantap-opispro/start?login_hint=' + encodeURIComponent(email)), cfg, {});
  const value = res.headers.get('Set-Cookie')!.split(';')[0].slice(COOKIE_NAME.length + 1);
  const saved = JSON.parse(atob(value.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
  return { value, saved, authorize: new URL(res.headers.get('Location')!) };
}

Deno.test('start: an email typed on Mantap is sent as login_hint with prompt=login', async () => {
  const { saved, authorize } = await beginWithEmail('Kho@Example.com');
  assertEquals(authorize.searchParams.get('login_hint'), 'kho@example.com');
  assertEquals(authorize.searchParams.get('prompt'), 'login');
  assertEquals(saved.hint, 'kho@example.com');
  const plain = (await begin()).authorize.searchParams;
  assertEquals(plain.get('prompt'), null, 'Sign in with OPIS PRO button: no forced sign-in page');
});

Deno.test('callback: OPIS PRO answering as another account than the email typed is refused', async () => {
  const { value, saved } = await beginWithEmail('kho@example.com');
  const f = fake(json({ token_type: 'Bearer', access_token: 'AT', id_token: await idToken({ nonce: saved.nonce, email: 'goh@example.com' }) }));
  const res = await callback(cbRequest({ code: 'C', state: saved.state }, value), cfg, f.deps);
  assertEquals(errOf(res), 'err_opispro_other_account');
  assertEquals(errQuery(res).get('who'), 'goh@example.com');
  assertEquals(f.handoffs, [], 'nobody signed in');
});

Deno.test('callback: the email typed matching the OPIS PRO account signs in (any letter case)', async () => {
  const { value, saved } = await beginWithEmail('aina@example.com');
  const f = fake(json({ token_type: 'Bearer', access_token: 'AT', id_token: await idToken({ nonce: saved.nonce, email: 'Aina@Example.com' }) }));
  const res = await callback(cbRequest({ code: 'C', state: saved.state }, value), cfg, f.deps);
  assert(loc(res).includes('#/opispro?h='));
  assertEquals(f.handoffs, ['aina@example.com']);
});
