import { useState } from 'react';
import { useI18n, type Lang } from '../../lib/i18n';
import { MACHINERY_SECTIONS, STOCK_SECTIONS } from '../../lib/modules';
import type { Access } from '../../lib/types';

type Section = { id: string; icon: string; label: Record<Lang, string> };
interface Group { id: string; icon: string; name: Record<Lang, string>; subs: Section[]; levels?: boolean }

/** The modules of the mobile app, each with its pages. Rainfall is a module of its own. */
export const MOBILE_GROUPS: Group[] = [
  { id: 'stock', icon: '📦', name: { en: 'Stock', ms: 'Stok' }, subs: STOCK_SECTIONS.filter((s) => s.id !== 'mobile_rainfall'), levels: true },
  { id: 'rainfall', icon: '🌧️', name: { en: 'Rainfall', ms: 'Hujan' }, subs: STOCK_SECTIONS.filter((s) => s.id === 'mobile_rainfall') },
  { id: 'machinery', icon: '🚜', name: { en: 'Machinery', ms: 'Jentera' }, subs: MACHINERY_SECTIONS },
];

interface Props {
  access: Record<string, Access>;
  setAccess: (f: (a: Record<string, Access>) => Record<string, Access>) => void;
}

/** "Module in mobile apps": tick a module, then tick its pages one by one or all at once. */
export function MobileModules({ access, setAccess }: Props) {
  const { t, lang } = useI18n();
  const on = (id: string) => (access[id] ?? 'none') !== 'none';
  // A module stays open once ticked, even before any page in it is ticked
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(MOBILE_GROUPS.map((g) => [g.id, g.subs.some((s) => on(s.id))])));
  const setMany = (ids: string[], v: Access) => setAccess((a) => ({ ...a, ...Object.fromEntries(ids.map((id) => [id, v])) }));

  function tickModule(g: Group, checked: boolean) {
    setOpen((o) => ({ ...o, [g.id]: checked }));
    // One page only (Rainfall): the module tick is the page tick. Unticked: none of its pages.
    if (!checked || g.subs.length === 1) setMany(g.subs.map((s) => s.id), checked ? 'edit' : 'none');
  }

  return (
    <div className="acc mods">
      {MOBILE_GROUPS.map((g) => {
        const ids = g.subs.map((s) => s.id);
        const isOpen = open[g.id] || ids.some(on);
        const all = ids.every(on);
        return (
          <div key={g.id} className="mod-g">
            <div className="acc-h mod-h">
              <label><input type="checkbox" className="mod-cb" data-mod={g.id} checked={isOpen} onChange={(e) => tickModule(g, e.target.checked)} /> {g.icon} {g.name[lang]}</label>
              {isOpen && g.subs.length > 1 && (
                <button type="button" className="link-btn" onClick={() => setMany(ids, all ? 'none' : 'edit')}>{all ? t('untick_all') : t('tick_all')}</button>
              )}
            </div>
            {isOpen && g.subs.length > 1 && g.subs.map((s) => (
              <div key={s.id} className="acc-r">
                <label className="sub-l"><input type="checkbox" className="sub-cb" data-sub={s.id} checked={on(s.id)}
                  onChange={(e) => setMany([s.id], e.target.checked ? 'edit' : 'none')} /> {s.icon} {s.label[lang]}</label>
                {g.levels && on(s.id) && (
                  <select className="lvl" value={access[s.id]} onChange={(e) => setMany([s.id], e.target.value as Access)}>
                    <option value="edit">{t('can_edit')}</option>
                    <option value="view">{t('view_only')}</option>
                  </select>
                )}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
