// Shared by User Setting and its worker dialog.
export const toUserId = (email: string) => email.replace(/@psms\.app$/, '');

export function fmtDateTime(iso: string | null, lang: string) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(lang === 'ms' ? 'ms-MY' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) +
    ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
