import { createClient } from '@supabase/supabase-js';

// Machinery data lives in the CMMS 2 (Machinery Portal) project, not Mantap's own.
// The person is signed in there through MJM Intranet; the sign-in is kept under the
// same storage key as the Machinery pages, so it is seen here too (read only here).
const CMMS_URL = 'https://qcvbzzdbbqmnrljfnxjp.supabase.co';
const CMMS_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFjdmJ6emRiYnFtbnJsamZueGpwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg1NDM0ODQsImV4cCI6MjA5NDExOTQ4NH0.PyNPxA_KR9LZ-QzYa5OuGTSYHTjvtG9Fm9ErxXtv-jM';
let client: ReturnType<typeof createClient> | null = null;
const cmms = () => (client ??= createClient(CMMS_URL, CMMS_ANON, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'mjm-portal-auth' } }));

export interface CmmsMachine { id: string; name: string; machine_type: string; location_id: string | null; reg_no?: string | null; brand?: string | null; model?: string | null; is_active?: boolean | null; daily_status?: boolean | null }

const key = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** Is there a CMMS 2 sign-in on this device? */
export async function cmmsSignedIn(): Promise<boolean> {
  try { const { data } = await cmms().auth.getSession(); return !!data.session; } catch { return false; }
}

/** The machines of the Mantap company and location (matched by Intranet id or name). null = not signed in to CMMS 2. */
export async function cmmsMachinesFor(company: { id: string; name: string }, location: string): Promise<CmmsMachine[] | null> {
  if (!(await cmmsSignedIn())) return null;
  const db = cmms();
  type Co = { id: string; code: string | null; name: string | null; short_name: string | null; intranet_id: string | null };
  type Loc = { id: string; name: string | null; short_name: string | null; intranet_id: string | null };
  const { data: cosRaw } = await db.from('machinery_companies').select('id, code, name, short_name, intranet_id');
  const cos = (cosRaw ?? []) as unknown as Co[];
  const co = cos.find((c) => key(c.intranet_id) === key(company.id)) || cos.find((c) => [c.name, c.short_name, c.code].map(key).includes(key(company.name)));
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
