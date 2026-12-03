// Small pieces shared by the CMMS screens (the same look as CMMS 2).
const cx = (...c) => c.filter(Boolean).join(' ')

const BADGE_COLORS = {
  slate: 'bg-slate-100 text-slate-600',
  green: 'bg-green-100 text-green-700',
  amber: 'bg-amber-100 text-amber-700',
  red: 'bg-red-100 text-red-700',
  blue: 'bg-brand-light text-brand-dark'
}

export function Badge({ color = 'slate', className = '', children }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', BADGE_COLORS[color], className)}>{children}</span>
}

export function Spinner({ className = '' }) {
  return (
    <svg className={cx('animate-spin h-5 w-5 text-current', className)} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
    </svg>
  )
}

export function Loading() {
  return (
    <div className="flex justify-center py-16 text-brand">
      <Spinner className="h-8 w-8" />
    </div>
  )
}

export function Notice({ title, body, tone = 'amber' }) {
  return (
    <div className={cx('mx-auto max-w-md rounded-2xl p-5 text-center', tone === 'red' ? 'bg-red-100 text-red-800' : 'bg-amber-50 text-amber-900')}>
      <p className="text-lg font-bold">{title}</p>
      {body && <p className="mt-1 text-sm">{body}</p>}
    </div>
  )
}

// ---- icons ---------------------------------------------------------------------------
const base = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }

export const IconCamera = (p) => (
  <svg {...base} {...p}>
    <path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L19 6h0a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    <circle cx="12" cy="12.5" r="3.5" />
  </svg>
)
export const IconCheck = (p) => (
  <svg {...base} {...p}>
    <path d="M20 6 9 17l-5-5" />
  </svg>
)
export const IconBack = (p) => (
  <svg {...base} {...p}>
    <path d="M15 18l-6-6 6-6" />
  </svg>
)
export const IconWarning = (p) => (
  <svg {...base} {...p}>
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4M12 17h.01" />
  </svg>
)
export const IconWrench = (p) => (
  <svg {...base} {...p}>
    <path d="M14.7 6.3a4 4 0 0 0 5 5L21 10a5.5 5.5 0 0 1-7.4 5.1L7 21.7a2.1 2.1 0 0 1-3-3l6.6-6.6A5.5 5.5 0 0 1 15.7 4.7Z" />
  </svg>
)
export const IconSun = (p) => (
  <svg {...base} strokeWidth={2} {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
)
export const IconMoon = (p) => (
  <svg {...base} strokeWidth={2} {...p}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
  </svg>
)
