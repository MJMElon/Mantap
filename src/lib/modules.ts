import type { Access, WorkerSession } from './types';
import type { Lang } from './i18n';

/** Stock items a worker can be given access to (IDs used by the Stock app). */
export const STOCK_SECTIONS: { id: string; icon: string; label: Record<Lang, string> }[] = [
  { id: 'estate_baja', icon: '🌿', label: { en: 'Baja (Fertilizer)', ms: 'Baja' } },
  { id: 'estate_racun', icon: '⚗️', label: { en: 'Racun (Chemical)', ms: 'Racun' } },
  { id: 'estate_anak', icon: '🌱', label: { en: 'Anak Sawit (Oil Palm Seedling)', ms: 'Anak Sawit' } },
  { id: 'mobile_rainfall', icon: '🌧️', label: { en: 'Hujan (Rainfall)', ms: 'Hujan' } },
  { id: 'tools_mobile_cat', icon: '🔧', label: { en: 'Peralatan (Tools)', ms: 'Peralatan' } },
];

const STOCK_DEFAULTS: Record<string, Access> = {
  estate_baja: 'edit', estate_racun: 'edit', estate_anak: 'edit',
  mobile_rainfall: 'edit', tools_mobile_cat: 'edit',
};

export function stockAccess(perms: Record<string, unknown> | undefined, id: string): Access {
  const v = perms?.[id];
  if (v === 'none' || v === 'view' || v === 'edit') return v;
  return STOCK_DEFAULTS[id] ?? 'none';
}

export interface PortalModule {
  id: string;
  icon: string;
  color: string;
  name: Record<Lang, string>;
  desc: Record<Lang, string>;
  /** Where the module lives (relative to the site root). */
  href: string;
  allowed: (w: WorkerSession) => boolean;
}

/** Cards on the worker home. Add a module here to show it to workers. */
export const MODULES: PortalModule[] = [
  {
    id: 'stock',
    icon: '📦',
    color: '#16a34a',
    name: { en: 'Stock', ms: 'Stok' },
    desc: { en: 'Fertilizer, chemical, seedling and tools', ms: 'Baja, racun, anak sawit dan peralatan' },
    href: `${import.meta.env.BASE_URL}stock/?module=stock`,
    allowed: (w) => STOCK_SECTIONS.some((s) => s.id !== 'mobile_rainfall' && stockAccess(w.permissions, s.id) !== 'none'),
  },
  {
    id: 'rainfall',
    icon: '🌧️',
    color: '#0369a1',
    name: { en: 'Rainfall', ms: 'Hujan' },
    desc: { en: 'Daily rainfall record', ms: 'Rekod hujan harian' },
    href: `${import.meta.env.BASE_URL}stock/?module=rainfall`,
    allowed: (w) => stockAccess(w.permissions, 'mobile_rainfall') !== 'none',
  },
  {
    id: 'machinery',
    icon: '🚜',
    color: '#b45309',
    name: { en: 'Machinery', ms: 'Jentera' },
    desc: { en: 'Diesel record, repair and service requests', ms: 'Rekod diesel, baiki dan servis mesin' },
    // Worker CMMS phone screens (machinery/ in this repo); data and sign-in are CMMS 2's.
    href: `${import.meta.env.BASE_URL}machinery/#/app`,
    // Intranet people (they sign in to CMMS 2 through the Intranet), and anyone signed in to CMMS 2 on this phone.
    allowed: (w) => !!w.preview || hasMachinerySignIn(),
  },
];

/** A CMMS 2 sign-in is stored on this phone (same site address, key 'mjm-portal-auth'). */
function hasMachinerySignIn(): boolean {
  try { return !!localStorage.getItem('mjm-portal-auth'); } catch { return false; }
}
