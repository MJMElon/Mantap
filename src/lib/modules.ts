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

/** Modules whose records are kept by CMMS 2 (Machinery Portal). A worker either has one or not. */
export const CMMS_SECTIONS: { id: string; icon: string; label: Record<Lang, string> }[] = [
  { id: 'cmms_fuel', icon: '⛽', label: { en: 'Diesel Usage Record', ms: 'Rekod Penggunaan Diesel' } },
  { id: 'cmms_service', icon: '🛠️', label: { en: 'Machine Service & Maintenance', ms: 'Servis & Penyelenggaraan Mesin' } },
];

/** 'edit' = the worker may send records; anything else = the module is hidden. */
export function cmmsAccess(perms: Record<string, unknown> | undefined, id: string): Access {
  return perms?.[id] === 'edit' ? 'edit' : 'none';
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
    href: `${import.meta.env.BASE_URL}stock/`,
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
  // The two below are screens of this app (src/cmms); their records go to CMMS 2.
  // An office person looking at the mobile app sees them too.
  {
    id: 'cmms_fuel',
    icon: '⛽',
    color: '#ca8a04',
    name: { en: 'Diesel Record', ms: 'Rekod Diesel' },
    desc: { en: 'Photo of the machine and the pump meter', ms: 'Gambar mesin dan meter pam' },
    href: `${import.meta.env.BASE_URL}#/m/cmms/fuel`,
    allowed: (w) => !!w.preview || cmmsAccess(w.permissions, 'cmms_fuel') === 'edit',
  },
  {
    id: 'cmms_service',
    icon: '🛠️',
    color: '#2563eb',
    name: { en: 'Machine Service', ms: 'Servis Mesin' },
    desc: { en: 'Need a mechanic, record a repair, request a service', ms: 'Perlukan mekanik, rekod pembaikan, mohon servis' },
    href: `${import.meta.env.BASE_URL}#/m/cmms/service`,
    allowed: (w) => !!w.preview || cmmsAccess(w.permissions, 'cmms_service') === 'edit',
  },
];
