import { SUPABASE_ANON_KEY, SUPABASE_URL, SUPER_ADMIN_EMAIL, WORKER_SESSION_KEY } from './config';
import { adminSupabase, callFunction, supabase } from './supabase';
import type { WorkerSession } from './types';
import { signOutWorkerMachinery } from './cmms';

// ── Worker session (also read by the Stock module) ────────────────────
export function getWorker(): WorkerSession | null {
  try { return JSON.parse(localStorage.getItem(WORKER_SESSION_KEY) ?? 'null'); } catch { return null; }
}
function setWorker(w: WorkerSession, prev: WorkerSession | null) {
  // Keep the estate the worker last picked in Stock, if still allowed.
  const estate = prev?.estate && w.estates.includes(prev.estate) ? prev.estate : '';
  localStorage.setItem(WORKER_SESSION_KEY, JSON.stringify({ ...w, estate }));
}
/** An Intranet / PORT person opens the mobile app as themselves: a preview session
 *  built from their portal identity (every module allowed, no worker account). */
export function previewWorkerFromAdmin(me: PortalMe): WorkerSession {
  // The company PORT opened us for; else the person's first company. Its locations
  // (from the Intranet) are the estates, so the Stock / Rainfall screens always
  // open on a location (never the empty "Select an Estate" screen).
  const prev = getWorker();
  let co = portCompany();
  if (co && me.companies?.length && !me.companies.some((c) => c.id === co!.id)) co = null;
  if (!co && prev?.preview && prev.company_id) co = me.companies?.find((c) => c.id === prev.company_id) ?? null; // last company chosen here
  if (!co && me.companies?.length) co = { id: me.companies[0].id, name: me.companies[0].name };
  if (co) setPortCompany(co);
  const locs = co ? (me.locations?.[co.id] ?? []).filter(Boolean) : [];
  const estates = locs.length ? locs : co ? [co.name] : [];
  const estate = prev?.preview && prev.company_id === co?.id && prev.estate && estates.includes(prev.estate) ? prev.estate : estates[0] ?? '';
  const w: WorkerSession = { id: 0, email: me.email, name: me.name, estates, estate, ...(co ? { company_id: co.id, company_name: co.name } : {}), role: 'estate_user', permissions: {}, preview: true };
  localStorage.setItem(WORKER_SESSION_KEY, JSON.stringify(w));
  return w;
}
/** Changes the worker / preview session in place (company or location picked in the menu). */
export function updateWorker(patch: Partial<WorkerSession>): WorkerSession | null {
  const w = getWorker(); if (!w) return null;
  const n = { ...w, ...patch };
  localStorage.setItem(WORKER_SESSION_KEY, JSON.stringify(n));
  return n;
}
export async function signOutWorker() {
  localStorage.removeItem(WORKER_SESSION_KEY);
  sessionStorage.removeItem('opp_active_section');
  await signOutWorkerMachinery();
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
}

interface SignInResult {
  session: { access_token: string; refresh_token: string };
  worker: WorkerSession;
}

/** Signs in a worker or the Super Admin. Throws Error(textKey). */
export async function signIn(rawId: string, password: string): Promise<'worker' | 'admin'> {
  const id = rawId.trim().toLowerCase();
  if (!id) throw new Error('err_empty_id');
  if (!password) throw new Error('err_empty_pw');

  if (id === SUPER_ADMIN_EMAIL) {
    const { error } = await adminSupabase.auth.signInWithPassword({ email: id, password });
    if (error) throw new Error('err_wrong');
    return 'admin';
  }

  // Password is checked on the server; the browser never sees password hashes.
  const r = await callFunction<SignInResult>(supabase, 'mantap-worker-auth', { action: 'sign_in', userId: id, password });
  await supabase.auth.setSession(r.session);
  setWorker(r.worker, null);
  return 'worker';
}

/** Re-reads the signed-in worker (access, estates, status may have changed).
 *  Returns null when the worker must sign in again. */
export async function refreshWorker(): Promise<WorkerSession | null> {
  const prev = getWorker();
  if (!prev) return null;
  try {
    const r = await callFunction<{ worker: WorkerSession }>(supabase, 'mantap-worker-auth', { action: 'me' });
    setWorker(r.worker, prev);
    return getWorker();
  } catch (e) {
    if (e instanceof Error && e.message === 'err_network') return prev; // offline: keep cached
    await signOutWorker();
    return null;
  }
}

// ── Sign-in from MJM Intranet (?gw_token=…) ──────────────────────────
interface SsoResult {
  session: { access_token: string; refresh_token: string };
  portal: { email: string; name: string; web: boolean; mobile: boolean };
  worker: WorkerSession | null;
}

/** Reads and removes ?gw_token from the address bar. */
export function takeIntranetToken(): string | null {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('gw_token');
  if (!token) return null;
  url.searchParams.delete('gw_token');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  return token;
}

// ── One sign-in per app ───────────────────────────────────────────────
// A sign-in must never be kept by two apps (or two clients) at once: each renews it in the
// background, the second renewal reuses a code the first already used, and Supabase then
// ends the sign-in for both — Mantap carried on signed out and saves were refused.
// So a sign-in handed over from elsewhere is used once, to get Mantap its own one.
async function ownSessionFor(accessToken: string): Promise<{ access_token: string; refresh_token: string } | null> {
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/mantap-worker-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ action: 'own_session' }),
    });
    if (!res.ok) return null;
    const j = await res.json();
    return j?.session?.access_token && j.session.refresh_token ? j.session : null;
  } catch { return null; }
}

/** Redeems the Intranet token. Web access → admin session; mobile access → worker session. */
export async function signInFromIntranet(token: string): Promise<SsoResult['portal']> {
  const r = await callFunction<SsoResult>(supabase, 'mantap-sso', { token });
  if (r.portal.web) await adminSupabase.auth.setSession(r.session);
  if (r.portal.mobile && r.worker) {
    // With web access too, the admin client already keeps r.session: the worker side gets its own
    const own = r.portal.web ? await ownSessionFor(r.session.access_token) : r.session;
    if (own) {
      await supabase.auth.setSession(own);
      setWorker(r.worker, getWorker());
    }
  }
  return r.portal;
}

// ── Arriving from Plantation Operation (PORT) ────────────────────────
// The company PORT opened us for (its MJM Intranet id and name), kept for this tab.
const PORT_COMPANY_KEY = 'mantap_port_company';
export interface PortCompany { id: string; name: string }
export function setPortCompany(c: PortCompany | null) {
  try { if (c) sessionStorage.setItem(PORT_COMPANY_KEY, JSON.stringify(c)); else sessionStorage.removeItem(PORT_COMPANY_KEY); } catch { /* private mode */ }
}
export function portCompany(): PortCompany | null {
  try { const c = JSON.parse(sessionStorage.getItem(PORT_COMPANY_KEY) || 'null'); return c && typeof c.id === 'string' ? c : null; } catch { return null; }
}

// PORT and Mantap share one Supabase project, so PORT's sign-in session works
// here. PORT opens #/portal/workers?pt=<access token>&pr=<refresh token>.
export async function takePortSession(): Promise<boolean> {
  const hash = window.location.hash || '';
  const q = hash.indexOf('?');
  if (q < 0) return false;
  const params = new URLSearchParams(hash.slice(q + 1));
  const pt = params.get('pt'), pr = params.get('pr');
  // The company chosen on PORT's front page: Worker Manage shows only its workers
  const co = params.get('co'), con = params.get('con');
  if (co) setPortCompany({ id: co, name: con || '' });
  params.delete('co'); params.delete('con');
  if (!pt || !pr) {
    if (co) window.history.replaceState(null, '', window.location.pathname + window.location.search + hash.slice(0, q) + (params.toString() ? '?' + params.toString() : ''));
    return false;
  }
  params.delete('pt'); params.delete('pr');
  const rest = params.toString();
  window.history.replaceState(null, '', window.location.pathname + window.location.search + hash.slice(0, q) + (rest ? '?' + rest : ''));
  // PORT keeps renewing its own sign-in, so Mantap must not keep (and renew) the same one:
  // use PORT's access only to get Mantap a separate sign-in for the same person.
  const own = await ownSessionFor(pt);
  if (!own) return false;
  const { error } = await adminSupabase.auth.setSession(own);
  return !error;
}

// ── Web portal (Super Admin or Intranet user with web access) ─────────
export interface PortalMe { email: string; name: string; isSuper: boolean; companies?: { id: string; name: string }[]; locations?: Record<string, string[]> }

/** Returns who is signed in to the web portal, or null. */
export async function portalMe(): Promise<PortalMe | null> {
  const { data } = await adminSupabase.auth.getSession();
  if (!data.session) return null;
  try {
    return await callFunction<PortalMe>(adminSupabase, 'mantap-worker-admin', { action: 'whoami' });
  } catch {
    return null;
  }
}

/** Like portalMe, but tells "not allowed / not signed in" ('denied') apart from a network hiccup (null). */
export async function portalMeOrDenied(): Promise<PortalMe | 'denied' | null> {
  const { data } = await adminSupabase.auth.getSession();
  if (!data.session) return 'denied';
  try {
    return await callFunction<PortalMe>(adminSupabase, 'mantap-worker-admin', { action: 'whoami' });
  } catch (e) {
    return e instanceof Error && /forbidden|unauthor/i.test(e.message) ? 'denied' : null;
  }
}

/** True when someone is signed in to the web portal. */
export async function isAdminSignedIn(): Promise<boolean> {
  return !!(await portalMe());
}

export async function signOutAdmin() {
  // Only this browser: the same person stays signed in to PORT and on their other devices
  await adminSupabase.auth.signOut({ scope: 'local' }).catch(() => {});
}
