import { useI18n } from '../../lib/i18n';
import { CMMS_SECTIONS } from '../../lib/modules';
import type { Access } from '../../lib/types';

interface Props {
  /** keeps the radio groups of two dialogs apart */
  name: string;
  access: Record<string, Access>;
  onChange: (id: string, value: Access) => void;
}

/** Module access for the screens whose records are kept by CMMS 2: allowed or not. */
export function CmmsAccess({ name, access, onChange }: Props) {
  const { t, lang } = useI18n();
  return (
    <div className="acc" style={{ marginTop: 10 }}>
      <div className="acc-h">🚜 {t('cmms_group')}</div>
      {CMMS_SECTIONS.map((s) => (
        <div key={s.id} className="acc-r">
          <span>{s.icon} {s.label[lang]}</span>
          {(['none', 'edit'] as Access[]).map((v) => (
            <label key={v}>
              <input type="radio" name={`${name}_${s.id}`} value={v} checked={(access[s.id] ?? 'none') === v} onChange={() => onChange(s.id, v)} />
              {' '}{t(v === 'edit' ? 'allowed' : 'none')}
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}
