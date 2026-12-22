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

/** Machinery switches for worker logins (MANTAP User Setting). Off unless turned on. Data is in CMMS 2. */
export const MACHINERY_SECTIONS: { id: string; icon: string; label: Record<Lang, string> }[] = [
  { id: 'mach_daily', icon: '📋', label: { en: 'Daily Status Update', ms: 'Status Harian Jentera' } },
  { id: 'mach_diesel', icon: '⛽', label: { en: 'Diesel Record', ms: 'Rekod Diesel' } },
  { id: 'mach_repair', icon: '🛠️', label: { en: 'Maintenance Request', ms: 'Permohonan Servis & Baiki' } },
  // MachTrek (piece-rate work records, inside Machinery). Operator: records their own work on the
  // machines they drive (CMMS 2 → Machinery Profile → driver). Site admin: checks and corrects the
  // company's records. Site admin wins when both are ticked.
  { id: 'mach_trek', icon: '📍', label: { en: 'MachTrek (Operator)', ms: 'MachTrek (Operator)' } },
  { id: 'mach_trek_admin', icon: '🗂️', label: { en: 'MachTrek (Site admin)', ms: 'MachTrek (Penyelia tapak)' } },
];
/** The switches that open the Machinery card on the phone (Daily Status has its own button). */
const MACHINERY_CARD = ['mach_diesel', 'mach_repair', 'mach_trek', 'mach_trek_admin'];
/** Is this Machinery switch on for the worker? */
export const machineryOn = (perms: Record<string, unknown> | undefined, id: string) => stockAccess(perms, id) !== 'none';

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
    href: `${import.meta.env.BASE_URL}stock/index.html?module=stock`,
    allowed: (w) => STOCK_SECTIONS.some((s) => s.id !== 'mobile_rainfall' && stockAccess(w.permissions, s.id) !== 'none'),
  },
  {
    id: 'rainfall',
    icon: '🌧️',
    color: '#0369a1',
    name: { en: 'Rainfall', ms: 'Hujan' },
    desc: { en: 'Daily rainfall record', ms: 'Rekod hujan harian' },
    href: `${import.meta.env.BASE_URL}stock/index.html?module=rainfall`,
    allowed: (w) => stockAccess(w.permissions, 'mobile_rainfall') !== 'none',
  },
  {
    id: 'machinery',
    icon: '🚜',
    color: '#b45309',
    name: { en: 'Machinery', ms: 'Jentera' },
    desc: { en: 'Diesel record, repair and service requests, MachTrek', ms: 'Rekod diesel, baiki dan servis mesin, MachTrek' },
    // Worker CMMS phone screens: they live in CMMS 2 and Mantap links to them. This address is
    // only what a long-press shows; a tap opens the full link (sign-in, company, location, language:
    // machineryUrl in lib/cmms.ts).
    href: 'https://mjmelon.github.io/MJM-Machinery-Portal/worker/?from=mantap#/app',
    // Intranet people (they sign in to CMMS 2 through the Intranet); worker logins with Diesel Record,
    // Maintenance Request or MachTrek turned on in MANTAP User Setting (signed in to CMMS 2 by mantap-login).
    // An Intranet person's mobile view: everything unless their Machinery switches were set in User Setting.
    allowed: (w) => w.preview
      ? !MACHINERY_SECTIONS.some((s) => s.id in (w.permissions ?? {})) || MACHINERY_SECTIONS.some((s) => machineryOn(w.permissions, s.id))
      : MACHINERY_CARD.some((id) => machineryOn(w.permissions, id)),
  },
];
