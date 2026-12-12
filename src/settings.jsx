import React, { useState } from 'react';
import { Settings } from 'lucide-react';
import { LanguageSelect, useI18n } from './i18n';
import { callableMessage } from './model';
import { ThemeSetting } from './theme';
import { Feedback, Modal } from './ui';

const offersLabel = 'Receive advertising and offers';
const offersDetails = 'Allow ChairMarks to use your email address or mobile number to send you offers. You can turn this off anytime in Settings.';
const draftKey = 'chairmark-offer-choice';

export function OfferConsent() {
  const { t } = useI18n();
  return <div className="offer-consent">
    <label><input name="receiveOffers" type="checkbox" /> <span>{t(offersLabel)} <small>({t('Optional')})</small></span></label>
    <p>{t(offersDetails)}</p>
  </div>;
}

export function rememberOfferChoice(contact, enabled) {
  try { sessionStorage.setItem(draftKey, JSON.stringify({ contact, enabled })); }
  catch { /* First-time customers can also choose after verification. */ }
}

export async function submitOfferChoice(account, call) {
  let draft;
  try { draft = JSON.parse(sessionStorage.getItem(draftKey)); } catch { return; }
  if (!draft || draft.contact !== account?.email?.toLowerCase()) return;
  await call('saveOfferPreference', { enabled: draft.enabled, signup: true });
  try { sessionStorage.removeItem(draftKey); } catch { /* Retrying the saved choice is safe. */ }
}

export function SettingsButton({ receiveOffers, showOffers, call, onPreference }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function toggle(channel, enabled) {
    setPending({ channel, enabled });
    setError('');
    setNotice('');
    try {
      const result = await call('saveOfferPreference', { channel, enabled });
      onPreference(result);
      setNotice('Offer preference saved.');
    } catch (cause) {
      setError(callableMessage(cause));
    } finally { setPending(null); }
  }

  return <>
    <button type="button" className="icon-button settings-button" aria-label={t('Settings')} title={t('Settings')}
      aria-haspopup="dialog" onClick={() => { setError(''); setNotice(''); setOpen(true); }}><Settings size={19} aria-hidden="true" /></button>
    {open && <Modal title={t('Settings')} close={() => { if (!pending) setOpen(false); }}>
      <div className="settings-options">
        <div className="setting-row"><strong>{t('Language')}</strong><LanguageSelect /></div>
        <ThemeSetting />
        {onPreference && <>
          <label className="setting-row"><strong>{t('Show offers in ChairMarks')}</strong>
            <input type="checkbox" role="switch" checked={pending?.channel === 'app' ? pending.enabled : showOffers !== false}
              onChange={(event) => toggle('app', event.target.checked)} disabled={Boolean(pending)} />
          </label>
          <div className="setting-row setting-consent">
            <label><strong>{t(offersLabel)}</strong>
              <input type="checkbox" role="switch" checked={pending?.channel === 'contact' ? pending.enabled : receiveOffers === true}
                onChange={(event) => toggle('contact', event.target.checked)} disabled={Boolean(pending)} />
            </label>
            <p>{t(offersDetails)}</p>
          </div>
        </>}
      </div>
      <Feedback error>{error}</Feedback><Feedback>{notice}</Feedback>
    </Modal>}
  </>;
}
