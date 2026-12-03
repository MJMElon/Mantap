// Who is this MANTAP sign-in? Asked by the systems MANTAP records into.
//
// MANTAP is the phone screen for site workers; each kind of record is kept by
// another system with its own database (the first: CMMS 2, for diesel records
// and machine service requests). Such a system gets the worker's MANTAP token
// from the phone, sends it here server to server, and decides from the answer
// what that person may record:
//   (with the person's JWT) → { kind, user, name, estates, companies, access }
//     kind       'worker' (a MANTAP worker account) or 'staff' (an office
//                person looking at the mobile app; every module is open)
//     user       the MANTAP account (e.g. ali@psms.app)
//     companies  [{ id, name }] by MJM Intranet company id
//     access     the worker's module access as set in User Setting
//                (e.g. { cmms_fuel: 'edit' }); {} for staff
// Nothing is changed here, and nothing secret is returned.
import {
  ApiError, callerEmail, getPortalUser, handler, roleOf, serviceClient,
  SUPER_ADMIN_EMAIL, USERS_TABLE, WORKER_ROLE, type UserRow,
} from '../_shared/common.ts';
import { estateCompanies, myCompanies } from '../_shared/companies.ts';

Deno.serve(handler(async (req) => {
  const email = await callerEmail(req);
  if (!email) throw new ApiError('err_forbidden', 401);
  const db = serviceClient();
  const { data } = await db.from(USERS_TABLE).select('id,name,email,estates,permissions,status').eq('email', email).maybeSingle();
  const row = data as UserRow | null;
  const role = row ? roleOf(row) : '';
  const active = !!row && row.status !== 'inactive';

  // Office people (the same who may open the web portal): the mobile app as themselves
  const portal = email === SUPER_ADMIN_EMAIL ? null : await getPortalUser(email);
  const staff = email === SUPER_ADMIN_EMAIL || !!portal?.web_access || (active && (role === 'admin' || role === 'superadmin'));
  if (staff) {
    let { companies } = await myCompanies(email);
    if (!companies.length && email === SUPER_ADMIN_EMAIL) {
      const { data: cos } = await db.from('port_companies').select('id, name, is_active').order('name');
      companies = ((cos ?? []) as { id: string; name: string; is_active: boolean }[]).filter((c) => c.is_active !== false).map((c) => ({ id: c.id, name: c.name }));
    }
    return { kind: 'staff', user: email, name: portal?.name || row?.name || email, estates: [], companies, access: {} };
  }

  if (!row || role !== WORKER_ROLE) throw new ApiError('err_forbidden', 403);
  if (!active) throw new ApiError('err_inactive', 403);
  const access = Object.fromEntries(Object.entries(row.permissions ?? {}).filter(([k]) => !k.startsWith('__')));
  const estates = row.estates ?? [];
  return { kind: 'worker', user: row.email, name: row.name, estates, companies: await estateCompanies(estates), access };
}));
