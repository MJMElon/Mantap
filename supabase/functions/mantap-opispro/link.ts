// Which Mantap account an OPIS PRO person signs in to. Matched by OPIS PRO user ID
// (sub), never by email, once linked; the first sign-in links by email once.
import { OpisproError, type Identity } from './flow.ts';

export interface PortalRow {
  email: string;
  name: string;
  web_access: boolean;
  mobile_access: boolean;
  opispro_user_id?: string | null;
}

export interface Store {
  findBySub(sub: string): Promise<PortalRow | null>;
  findByEmail(email: string): Promise<PortalRow | null>;
  /** Has Plantation Operation / Mantap companies (MJM Intranet icon or PORT → User Access). */
  hasCompanies(email: string): Promise<boolean>;
  /** Saves the OPIS PRO user ID (and name) on the account. */
  link(email: string, sub: string, name: string): Promise<void>;
}

const noAccess = (why: string) => new OpisproError('err_opispro_no_access', why);

export async function resolveUser(id: Identity, store: Store): Promise<{ email: string; firstTime: boolean }> {
  let portal = await store.findBySub(id.sub);
  const firstTime = !portal;
  if (!portal) {
    if (!id.email) throw noAccess('not linked and no email in id_token');
    portal = await store.findByEmail(id.email);
    if (!portal) throw noAccess('not in User Setting');
    if (portal.opispro_user_id && portal.opispro_user_id !== id.sub) throw noAccess('account already linked to another OPIS PRO user');
  }
  if (!portal.web_access && !portal.mobile_access) throw noAccess('no web or mobile access');
  if (!(await store.hasCompanies(portal.email))) throw noAccess('no Plantation Operation / Mantap company');
  // The email stays Mantap's account key (companies and the worker row hang off it).
  await store.link(portal.email, id.sub, id.name);
  return { email: portal.email, firstTime };
}
