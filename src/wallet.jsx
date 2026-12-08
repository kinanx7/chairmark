import React, { useState } from 'react';
import { MapPin, Wallet } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage } from './model';
import { Button, Feedback, Modal } from './ui';

export function WalletMessageSettings({ message, call, refresh, notify }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await call('updateWalletMessage', { message: draft ?? message ?? '' });
      await refresh();
      setDraft(null);
      notify('Wallet reminder saved.');
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <section className="panel settings-panel wallet-settings">
    <span className="metric-icon"><Wallet size={22} /></span>
    <h2>{t('Wallet reminders')}</h2>
    <p className="muted">{t('Set the default nearby reminder. You can override it in Edit chair and set each location in Barbers & chairs.')}</p>
    <form className="stack-form" onSubmit={submit}>
      <label>{t('Default nearby message')}<textarea dir="auto" maxLength={140} rows={3} value={draft ?? message ?? ''} onChange={(event) => setDraft(event.target.value)} /></label>
      <Feedback error>{error}</Feedback>
      <Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : 'Save reminder')}</Button>
    </form>
  </section>;
}

export function WalletLocationDialog({ shop, call, refresh, notify, close }) {
  const { t } = useI18n();
  const [latitude, setLatitude] = useState(shop.walletLocation?.latitude ?? '');
  const [longitude, setLongitude] = useState(shop.walletLocation?.longitude ?? '');
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');

  function locate() {
    setError('');
    if (!navigator.geolocation) { setError('Location could not be found. Enter the coordinates manually.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setLatitude(coords.latitude.toFixed(6));
      setLongitude(coords.longitude.toFixed(6));
      setLocating(false);
    }, () => {
      setError('Location could not be found. Enter the coordinates manually.');
      setLocating(false);
    }, { enableHighAccuracy: true, timeout: 10_000 });
  }

  async function submit(event) {
    event.preventDefault();
    if ((latitude === '') !== (longitude === '')) { setError('Enter a valid latitude and longitude.'); return; }
    setBusy(true);
    setError('');
    try {
      const location = latitude === '' ? null : { latitude: Number(latitude), longitude: Number(longitude) };
      await call('updateWalletLocation', { barberId: shop.id, location });
      close();
      notify('Wallet location saved.');
      await refresh().catch(() => notify('Saved. Refresh the page to see the update.'));
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t('Wallet location')} close={() => { if (!busy) close(); }}>
    <p><bdi>{shop.name}</bdi></p>
    <p className="muted">{t('Set the shop coordinates for nearby Wallet reminders. Clear both fields to turn them off for this shop.')}</p>
    <form className="stack-form" onSubmit={submit}>
      <label>{t('Latitude')}<input type="number" inputMode="decimal" dir="ltr" step="any" min="-90" max="90" value={latitude} onChange={(event) => setLatitude(event.target.value)} /></label>
      <label>{t('Longitude')}<input type="number" inputMode="decimal" dir="ltr" step="any" min="-180" max="180" value={longitude} onChange={(event) => setLongitude(event.target.value)} /></label>
      <Button variant="secondary" disabled={busy || locating} onClick={locate}><MapPin size={17} />{t(locating ? 'Please wait…' : 'Use my location')}</Button>
      <Feedback error>{error}</Feedback>
      <div className="modal-actions"><Button variant="secondary" onClick={close} disabled={busy}>{t('Cancel')}</Button>
        <Button type="submit" disabled={busy || locating}>{t(busy ? 'Saving…' : 'Save location')}</Button></div>
    </form>
  </Modal>;
}

export function AppleWalletButton({ code, call }) {
  const { t, language } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function add() {
    setBusy(true);
    setError('');
    try {
      const { url } = await call('getAppleWalletLink', { code, language });
      const download = new URL(url);
      if (download.protocol !== 'https:') throw new Error('Apple Wallet is unavailable.');
      location.assign(download.href);
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <>
    <Button variant="secondary" disabled={busy} onClick={add}><Wallet size={17} />{t(busy ? 'Please wait…' : 'Add to Apple Wallet')}</Button>
    <Feedback error>{error}</Feedback>
  </>;
}
