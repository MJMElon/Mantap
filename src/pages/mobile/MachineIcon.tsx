/** Picture for a kind of machine (no words). The type name is free text in CMMS 2,
 *  so it is matched by keyword: generator / genset → generator, lorry / van / truck →
 *  lorry, excavator / heavy machine → excavator, tractor / tipper → tractor. */
export type MachineKind = 'generator' | 'lorry' | 'excavator' | 'tractor' | 'other';

export function machineKind(type: string): MachineKind {
  const s = type.toLowerCase();
  if (/gen(erator|set)|compressor|power/.test(s)) return 'generator';
  if (/tractor|tipper/.test(s)) return 'tractor';
  if (/excavat|heavy|backhoe|bulldozer|dozer|loader|crane|forklift|grader|roller/.test(s)) return 'excavator';
  if (/lorry|van|truck|bus|pick ?up|vehicle|car|4x4|4wd/.test(s)) return 'lorry';
  return 'other';
}

const ART: Record<MachineKind, JSX.Element> = {
  // a box with a power (lightning) sign inside
  generator: <>
    <rect x="2.5" y="5" width="19" height="13" rx="2" />
    <path d="M5 18v2M19 18v2" />
    <path d="M13 7.5 9.5 12.5h3l-1.5 4 4-5.5h-3z" fill="currentColor" />
  </>,
  // a big lorry: cargo box, cab, two wheels
  lorry: <>
    <path d="M1.5 5.5h12.5v11H1.5z" />
    <path d="M14 9h4.2l3.3 3.8v3.7H14" />
    <path d="M15.6 10.6h2l1.8 2.2h-3.8z" />
    <circle cx="5.5" cy="17.5" r="2" fill="#fff" />
    <circle cx="17.5" cy="17.5" r="2" fill="#fff" />
  </>,
  // an excavator: tracks, cab, boom and bucket
  excavator: <>
    <rect x="1.5" y="16" width="11" height="4" rx="2" />
    <path d="M2.5 16v-4.5h4.5l2.5 2.5v2" />
    <path d="M4 11.5V8.5h2.8l.7 3" />
    <path d="M9 13.5 14 6.5l6 3.5" />
    <path d="M20 10v3.8l-3-.8" />
  </>,
  // a tractor: big rear wheel, small front wheel, cab and bonnet
  tractor: <>
    <circle cx="7" cy="15.5" r="4.5" />
    <circle cx="7" cy="15.5" r="1.3" />
    <circle cx="18.5" cy="17.5" r="2.5" />
    <path d="M4 11V4.5h6.5l1 7" />
    <path d="M11.5 11.5h8v3.5M11.5 17.5H16" />
    <path d="M16.5 11.5V8" />
  </>,
  other: <>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
  </>,
};

export const KIND_ORDER: MachineKind[] = ['tractor', 'excavator', 'lorry', 'generator', 'other'];

export function MachineIcon({ type = '', kind, size = 56 }: { type?: string; kind?: MachineKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ART[kind ?? machineKind(type)]}
    </svg>
  );
}
