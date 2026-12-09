// Worker sign-in with the OPIS+ (OPP) username and password.
// OPISPRO only says whether the username + password are right and who the worker is;
// Mantap then signs the worker in to its own account (mantap-worker-auth).
// The API key lives in Edge Function secrets (OPISPRO_URL, OPISPRO_WORKER_AUTH_TOKEN),
// never in the app. The password is passed on once and never saved or logged.
import { ApiError } from './common.ts';

export interface OppWorker {
  worker_id: number;
  name: string;
  username: string;
  company_id: number | null;
  location_id: number | null;
  serial_no: string | null;
}

export interface OppDeps {
  url?: string;
  token?: string;
  fetch?: typeof fetch;
  log?: (m: string) => void;
  timeoutMs?: number;
}

/** OPISPRO's error_no → this app's message code (texts in src/lib/i18n.tsx). */
const ERRORS: Record<number, [string, number]> = {
  2001: ['err_empty_pw', 400], // username or password left empty
  3001: ['err_wrong', 401], // wrong username or password
  3002: ['err_opp_inactive', 403], // inactive in OPP
  3003: ['err_opp_hr', 403], // a problem with the worker's records
  4290: ['err_opp_wait', 429], // too many wrong tries: wait a minute
};

/** Asks OPISPRO whether this OPIS+ username + password are right. Returns the worker, or throws ApiError. */
export async function oppCheck(username: string, password: string, clientIp: string, deps: OppDeps = {}): Promise<OppWorker> {
  const url = (deps.url ?? Deno.env.get('OPISPRO_URL') ?? '').replace(/\/+$/, '');
  const token = deps.token ?? Deno.env.get('OPISPRO_WORKER_AUTH_TOKEN') ?? '';
  const log = deps.log ?? ((m: string) => console.warn('[opp-worker-auth] ' + m));
  if (!url || !token) {
    log('not set up: OPISPRO_URL / OPISPRO_WORKER_AUTH_TOKEN missing');
    throw new ApiError('err_opp_unavailable', 503);
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (clientIp) headers['X-Client-IP'] = clientIp;

  let res: Response;
  try {
    res = await (deps.fetch ?? fetch)(`${url}/api/application/opp-worker-auth/login`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ username, password }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
    });
  } catch (e) {
    log('OPISPRO not reached: ' + (e instanceof Error ? e.name : 'error'));
    throw new ApiError('err_opp_unavailable', 503);
  }
  if (res.status === 401) {
    log('OPISPRO refused the API key (HTTP 401): check OPISPRO_WORKER_AUTH_TOKEN with the OPISPRO team');
    throw new ApiError('err_opp_unavailable', 503);
  }
  let out: { error_no?: unknown; data?: Partial<OppWorker> | null } | null = null;
  try {
    out = await res.json();
  } catch { /* not JSON */ }
  if (!out || typeof out.error_no !== 'number') {
    log(`OPISPRO answered HTTP ${res.status} without a result`);
    throw new ApiError('err_opp_unavailable', 503);
  }
  if (out.error_no !== 0) {
    const known = ERRORS[out.error_no];
    if (!known) log(`OPISPRO error_no ${out.error_no}`);
    const [code, status] = known ?? ['err_opp_unavailable', 503];
    throw new ApiError(code, status);
  }
  const d = out.data ?? {};
  if (typeof d.worker_id !== 'number' || !d.worker_id) {
    log('OPISPRO said ok without a worker_id');
    throw new ApiError('err_opp_unavailable', 503);
  }
  return {
    worker_id: d.worker_id,
    name: String(d.name ?? ''),
    username: String(d.username ?? username),
    company_id: typeof d.company_id === 'number' ? d.company_id : null,
    location_id: typeof d.location_id === 'number' ? d.location_id : null,
    serial_no: d.serial_no == null ? null : String(d.serial_no),
  };
}

/** The worker's IP for OPISPRO's per-IP limit (first address of X-Forwarded-For). */
export const clientIp = (req: Request) => (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();

// ---- Where an OPIS+ worker works, in the MJM Intranet ----------------------------------
export interface MdCompany { id: string; name: string; opispro_id?: string | null; location_id?: string | null; is_active?: boolean }
export interface MdLocation { company_id: string; name: string; location_id?: string | null; is_active?: boolean }
const sameId = (a: unknown, b: unknown) => a != null && b != null && String(a).trim() !== '' && String(a).trim() === String(b).trim();

/**
 * The Mantap location (estate name) of an OPIS+ worker: the Intranet company whose Opispro ID is
 * OPP's company_id, then its location whose Opispro Location ID is OPP's location_id. A company
 * with one location (its Location ID on the company itself), or no matching location: the company
 * name (Mantap's name for a company's own location). No company with that Opispro ID: [] (the
 * admin sets the location by hand).
 */
export function oppPlace(opp: Pick<OppWorker, 'company_id' | 'location_id'>, companies: MdCompany[], locations: MdLocation[]): { companyId: string; estates: string[] } | null {
  const co = companies.find((c) => c.is_active !== false && sameId(c.opispro_id, opp.company_id));
  if (!co) return null;
  const loc = locations.find((l) => l.company_id === co.id && l.is_active !== false && sameId(l.location_id, opp.location_id));
  return { companyId: co.id, estates: [(loc?.name ?? co.name).trim()] };
}

// ---- Which Mantap worker an OPIS+ worker signs in to --------------------------------

export interface WorkerLink {
  /** Mantap workers whose Opispro Worker ID (PORT → Worker list) is this OPP worker_id. */
  byOppId(oppId: string): Promise<{ id: number; email: string }[]>;
  /** The Mantap worker with this User ID (sign-in email), and its Opispro Worker ID ('' if none). */
  byEmail(email: string): Promise<{ id: number; email: string; oppId: string } | null>;
  /** Saves the OPP worker_id as the worker's Opispro Worker ID. */
  save(userId: number, oppId: string): Promise<void>;
  /** Adds a new Mantap worker for this OPIS+ worker: no locations, no modules (waiting for setup). */
  create(opp: OppWorker, email: string): Promise<void>;
}

/**
 * The Mantap worker's email for this OPIS+ worker:
 * 1. the worker whose Opispro Worker ID is this OPP worker_id (set by the admin, or by an earlier sign-in);
 * 2. else the worker whose User ID is the OPIS+ username, if it has no Opispro Worker ID yet
 *    (it is saved now, so later sign-ins match by ID).
 * 3. else (first OPIS+ sign-in of a worker not in Mantap yet) a new worker is added, with no
 *    location and no module: it shows in User Access as "waiting for setup" for the admin.
 * The User ID has another Opispro Worker ID → err_opp_mismatch.
 */
export async function findWorker(opp: OppWorker, emailOf: (userId: string) => string, link: WorkerLink): Promise<string> {
  const oppId = String(opp.worker_id);
  const linked = await link.byOppId(oppId);
  if (linked.length === 1) return linked[0].email;
  if (linked.length > 1) throw new ApiError('err_opp_mismatch', 403); // two workers with the same Opispro Worker ID
  const userId = opp.username.trim().toLowerCase();
  const row = await link.byEmail(emailOf(userId));
  if (!row) {
    if (!/^[a-z0-9._-]{1,50}$/.test(userId)) throw new ApiError('err_opp_not_set_up', 403); // not usable as a User ID
    await link.create(opp, emailOf(userId));
    return emailOf(userId);
  }
  if (row.oppId && row.oppId !== oppId) throw new ApiError('err_opp_mismatch', 403);
  await link.save(row.id, oppId);
  return row.email;
}
