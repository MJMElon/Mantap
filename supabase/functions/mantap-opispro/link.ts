// Which Mantap account an OPIS PRO person signs in to. Matched by OPIS PRO user ID
// (sub), never by email, once linked; the first sign-in links by email once.
import { OpisproError, type Identity, type NoAccessWhy } from './flow.ts';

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
  /** First OPIS PRO sign-in of someone not in the list yet: adds them with no access
   *  (Plantation Operation → User Access then gives them Mobile). */
  register(email: string, sub: string, name: string): Promise<void>;
}

const noAccess = (why: NoAccessWhy, log: string, email: string) => new OpisproError('err_opispro_no_access', log, why, email);

export async function resolveUser(id: Identity, store: Store): Promise<{ email: string; firstTime: boolean }> {
  let portal = await store.findBySub(id.sub);
  const firstTime = !portal;
  if (!portal) {
    if (!id.email) throw noAccess('no_email', 'not linked and no email in id_token', '');
    portal = await store.findByEmail(id.email);
    if (!portal) {
      // First time: registered, waiting for an admin to give access in Plantation Operation → User Access
      await store.register(id.email.toLowerCase(), id.sub, id.name);
      throw noAccess('pending_access', 'first sign-in registered, no access yet', id.email);
    }
    if (portal.opispro_user_id && portal.opispro_user_id !== id.sub) throw noAccess('linked_other', 'account already linked to another OPIS PRO user', id.email);
  }
  if (!portal.web_access && !portal.mobile_access) {
    if (!portal.opispro_user_id) await store.link(portal.email, id.sub, id.name); // shown as an OPIS PRO sign-in in User Access
    throw noAccess('pending_access', 'no web or mobile access yet', portal.email);
  }
  if (!(await store.hasCompanies(portal.email))) throw noAccess('no_company', 'no Plantation Operation / Mantap company', portal.email);
  // The email stays Mantap's account key (companies and the worker row hang off it).
  await store.link(portal.email, id.sub, id.name);
  return { email: portal.email, firstTime };
}
