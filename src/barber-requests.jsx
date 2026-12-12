import React, { useEffect, useRef, useState } from 'react';
import { Armchair, Check, Clock3 } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage, formatDate } from './model';
import { Button, Feedback, Modal } from './ui';
import { barberTermsVersion } from '../functions/barber-terms';
import { barberTermsUrl } from './barber-terms';

export function BarberApplicationFields({ call }) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [area, setArea] = useState('');
  const [selected, setSelected] = useState(null);
  const [matches, setMatches] = useState([]);

  useEffect(() => {
    if (selected || name.trim().length < 2) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      call('searchBarbershops', { query: name.trim(), application: true })
        .then(({ shops }) => { if (active) setMatches(shops); })
        .catch(() => { if (active) setMatches([]); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [call, name, selected]);

  return <>
    <label>{t('Full name')}<input name="name" dir="auto" autoComplete="name" pattern={'.*\\S.*'} maxLength={80} required /></label>
    <div className="shop-lookup">
      <label>{t('Barbershop or workplace')}<input name="shopName" dir="auto" autoComplete="organization"
        placeholder={t('Search or enter a shop name')} maxLength={80} value={name} required
        onChange={(event) => { setName(event.target.value); setSelected(null); setMatches([]); }} /></label>
      <input type="hidden" name="shopId" value={selected?.id ?? ''} />
      {selected ? <small className="muted"><Check size={15} aria-hidden="true" /> {t('Existing shop selected')}</small> : matches.length > 0 &&
        <ul className="shop-matches" aria-label={t('Matching barbershops')}>{matches.map((shop) => <li key={shop.id}>
          <button type="button" onClick={() => { setName(shop.name); setArea(shop.area); setSelected(shop); setMatches([]); }}>
            <bdi>{shop.name}</bdi>{shop.area && <small><bdi>{shop.area}</bdi></small>}
          </button>
        </li>)}</ul>}
    </div>
    <label>{t('Area (optional)')}<input name="area" dir="auto" maxLength={80} value={area} readOnly={Boolean(selected)} onChange={(event) => setArea(event.target.value)} /></label>
    <label>{t('Your chair name')}<input name="chairName" dir="auto" pattern={'.*\\S.*'} maxLength={80} required /></label>
  </>;
}

export function BarberTermsConsent() {
  const { t } = useI18n();
  return <div className="terms-consent">
    <label><input name="termsVersion" type="checkbox" value={barberTermsVersion} required />
      <span>{t('I have read and agree to the Barber Terms and Conditions.')}</span>
    </label>
    <a className="text-button" href={barberTermsUrl} target="_blank" rel="noopener">{t('Read Barber Terms and Conditions')}</a>
  </div>;
}

export function barberApplicationFields(form) {
  return { ...Object.fromEntries(['name', 'shopName', 'shopId', 'area', 'chairName', 'termsVersion'].map((key) => [key, form.get(key)?.trim() ?? ''])),
    receiveOffers: form.has('receiveOffers') };
}

function ApplicationDetails({ application, showContact = false }) {
  const { t } = useI18n();
  return <dl className="profile-details">
    <div><dt>{t('Full name')}</dt><dd><bdi>{application.name}</bdi></dd></div>
    {showContact && <div><dt>{t(application.email ? 'Email address' : 'Mobile number')}</dt><dd><bdi dir="ltr">{application.email || application.phone}</bdi></dd></div>}
    <div><dt>{t('Barbershop or workplace')}</dt><dd><bdi>{application.shopName}</bdi></dd></div>
    {application.area && <div><dt>{t('Area')}</dt><dd><bdi>{application.area}</bdi></dd></div>}
    <div><dt>{t('Your chair name')}</dt><dd><bdi>{application.chairName}</bdi></dd></div>
  </dl>;
}

export function PendingBarberApplication({ application, refresh }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function check() {
    setBusy(true);
    setError('');
    try { await refresh(); }
    catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <section className="panel settings-panel application-status">
    <span className="metric-icon"><Clock3 size={22} aria-hidden="true" /></span>
    <h1>{t('Barber request pending')}</h1>
    <p className="muted">{t('Your contact is verified. Your branch and chair QR will appear here after the owner approves your request.')}</p>
    <ApplicationDetails application={application} showContact />
    <Feedback error>{error}</Feedback>
    <Button variant="secondary" onClick={check} disabled={busy}>{t(busy ? 'Please wait…' : 'Check status')}</Button>
  </section>;
}

function ReviewApplication({ application, barbers, call, close, approved }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const normalize = (value = '') => value.normalize('NFKC').trim().toLowerCase();
  const matchingBarber = barbers.find((barber) => barber.id === application.shopId) ??
    barbers.find((barber) => normalize(barber.name) === normalize(application.shopName) &&
    normalize(barber.area) === normalize(application.area));

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await call('approveBarberRequest', { uid: application.uid, barberId: form.get('barberId'), chairName: form.get('chairName') });
      approved();
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t('Review barber request')} close={() => { if (!busy) close(); }}>
    <ApplicationDetails application={application} showContact />
    <form className="stack-form" onSubmit={submit}>
      <label>{t('Assign to barbershop')}<select name="barberId" defaultValue={matchingBarber?.id ?? ''} disabled={busy}>
        <option value="">{t('Use the requested barbershop')}</option>
        {barbers.map((barber) => <option key={barber.id} value={barber.id}>{barber.name}{barber.area ? ` · ${barber.area}` : ''}</option>)}
      </select></label>
      <label>{t('Chair name')}<input name="chairName" dir="auto" defaultValue={application.chairName} maxLength={80} required disabled={busy} /></label>
      <Feedback error>{error}</Feedback>
      <div className="modal-actions">
        <Button variant="secondary" onClick={close} disabled={busy}>{t('Cancel')}</Button>
        <Button type="submit" disabled={busy}><Check size={17} aria-hidden="true" />{t(busy ? 'Please wait…' : 'Approve barber request')}</Button>
      </div>
    </form>
  </Modal>;
}

export function BarberRequests({ barbers, call, refresh, notify }) {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [application, setApplication] = useState(null);
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    call('listBarberRequests').then((result) => { if (active) setPage(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, version]);

  function reload() {
    generation.current++;
    setError('');
    setPage(null);
    setLoadingMore(false);
    setVersion((value) => value + 1);
  }

  async function loadMore() {
    const current = generation.current;
    setLoadingMore(true);
    setError('');
    try {
      const next = await call('listBarberRequests', { before: page.before });
      if (generation.current === current) setPage({ ...next, requests: [...page.requests, ...next.requests] });
    } catch (cause) {
      if (generation.current === current) setError(callableMessage(cause));
    } finally {
      if (generation.current === current) setLoadingMore(false);
    }
  }

  function approved() {
    setApplication(null);
    notify('Barber request approved.');
    reload();
    refresh().catch((cause) => setError(callableMessage(cause)));
  }

  return <>
    <div className="page-heading"><div><h1>{t('Barber requests')}</h1>
      <p>{t('Review verified applicants and assign them to a barbershop and chair.')}</p></div>
      <Button variant="secondary" onClick={reload} disabled={loadingMore}>{t('Refresh')}</Button>
    </div>
    <section className="panel activity" aria-label={t('Pending barber requests')}>
      <div className="section-head"><h2>{t('Pending barber requests')}</h2></div>
      <Feedback error>{error}</Feedback>
      {page?.requests.length ? <ul className="activity-list log-list">
        {page.requests.map((item) => <li key={item.uid}>
          <span className="chair-icon"><Armchair size={18} aria-hidden="true" /></span>
          <div className="log-entry-details">
            <strong><bdi>{item.name}</bdi> · <bdi>{item.shopName}</bdi></strong>
            <small><bdi>{item.chairName}</bdi>{item.area && <> · <bdi>{item.area}</bdi></>}</small>
            <small><bdi dir="ltr">{item.email || item.phone}</bdi> · {formatDate(item.pendingAt, locale)}</small>
          </div>
          <Button variant="secondary" onClick={() => setApplication(item)}>{t('Review request')}</Button>
        </li>)}
      </ul> : !error && <p className="empty-state">{t(page ? 'No pending barber requests.' : 'Loading barber requests…')}</p>}
      {page?.before && <div className="log-more"><Button variant="secondary" onClick={loadMore} disabled={loadingMore}>
        {t(loadingMore ? 'Please wait…' : 'Load more requests')}
      </Button></div>}
    </section>
    {application && <ReviewApplication key={application.uid} application={application} barbers={barbers}
      call={call} close={() => setApplication(null)} approved={approved} />}
  </>;
}
