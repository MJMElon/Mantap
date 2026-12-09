import { useEffect, useRef, useState } from 'react';
import { useErrorText, useI18n } from '../../lib/i18n';
import { MACHINERY_SECTIONS, STOCK_SECTIONS, stockAccess } from '../../lib/modules';
import { MobileModules } from './MobileModules';
import type { Access } from '../../lib/types';
import { savePortalUser, type PortalUser } from '../../lib/workers';

interface Props {
  user: PortalUser | null; // null = add
  estates: string[];
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Add / edit an MJM Intranet user's Worker Portal access (web, mobile; for mobile also estates + Stock access). */
export function PortalUserDialog({ user, estates, isSelf, onClose, onSaved }: Props) {
  const { t } = useI18n();
  const errorText = useErrorText();
  const ref = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState(user?.email ?? '');
  const name = user?.name ?? '';
  const [web, setWeb] = useState(user?.web_access ?? true);
  const [mobile, setMobile] = useState(user?.mobile_access ?? false);
  const [picked, setPicked] = useState<string[]>(user?.estates ?? []);
  const [access, setAccess] = useState<Record<string, Access>>(() =>
    Object.fromEntries([...STOCK_SECTIONS, ...MACHINERY_SECTIONS].map((s) => [s.id, stockAccess(user?.permissions, s.id)])));
  const port = !!user?.port_account; // Plantation Operation account: locations come from its Plantation Operation access
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const snapshot = () => ({ email: email.trim().toLowerCase(), web, mobile, picked: [...picked].sort(), access });
  const start0 = useRef('');
  useEffect(() => { start0.current = JSON.stringify(snapshot()); ref.current?.showModal(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setError('');
    const e = email.trim().toLowerCase();
    if (!EMAIL_RE.test(e)) { setError(t('need_email')); return; }
    if (!web && !mobile) { setError(t('need_web_or_mobile')); return; }
    if (mobile && !port && !picked.length) { setError(t('need_estate')); return; }
    setBusy(true);
    try {
      const r = await savePortalUser({ email: e, name: name.trim(), web, mobile, estates: picked, access });
      // An email with a Plantation Operation account: no separate worker login is made for it
      if (r.portAccount) alert(t('port_account_saved'));
      onSaved();
    } catch (ex) {
      setError(errorText(ex));
    } finally {
      setBusy(false);
    }
  }

  // Changes not saved yet: ask before closing (Cancel, ✕ or Esc)
  function askClose() {
    if (JSON.stringify(snapshot()) !== start0.current && !confirm(t('discard_q'))) return;
    ref.current?.close();
  }

  const who = user ? (user.name || user.email) : '';
  return (
    <dialog ref={ref} onClose={onClose} onCancel={(e) => { e.preventDefault(); askClose(); }}>
      <div className="dlg-h dlg-hx">
        <span>{user ? t('edit_access_for').replace('{name}', who) : t('add_user')}</span>
        <button className="x-btn" type="button" aria-label={t('close')} onClick={askClose}>✕</button>
      </div>
      <div className="dlg-b">
        <div className="row">
          {user
            ? <p className="kv"><span className="label">{t('email')}:</span> <b id="pEmailText">{user.email}</b></p>
            : <>
                <label className="label" htmlFor="pEmail">{t('email')}</label>
                <input className="input" id="pEmail" value={email} onChange={(e) => setEmail(e.target.value)} autoCapitalize="none" spellCheck={false} />
              </>}
        </div>
        <div className="row">
          <span className="label">{t('access_to')}</span>
          <div className="checks">
            <label><input type="checkbox" id="pWeb" checked={web} disabled={isSelf} onChange={(e) => setWeb(e.target.checked)} /> {t('web')}</label>
            <label><input type="checkbox" id="pMobile" checked={mobile} onChange={(e) => setMobile(e.target.checked)} /> {t('mobile')}</label>
          </div>
        </div>
        {mobile && !port && (
          <div className="row">
            <span className="label">{t('estates')}</span>
            <div className="checks">
              {estates.map((n) => (
                <label key={n}>
                  <input type="checkbox" className="est-cb" value={n} checked={picked.includes(n)}
                    onChange={() => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]))} /> {n}
                </label>
              ))}
            </div>
          </div>
        )}
        {mobile && (
          <div className="row">
            <span className="label">{t('mobile_modules')}</span>
            {port && <p className="muted small">{t('port_account_locations')}</p>}
            <MobileModules access={access} setAccess={setAccess} />
          </div>
        )}
        <p className="err">{error}</p>
      </div>
      <div className="dlg-f">
        <button className="btn" type="button" onClick={askClose}>{t('cancel')}</button>
        <button className="btn primary" type="button" id="pSave" onClick={save} disabled={busy}>{busy ? t('saving') : t('save')}</button>
      </div>
    </dialog>
  );
}
