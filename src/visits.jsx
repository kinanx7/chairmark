import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Armchair, Camera, Check, CirclePause, ClipboardList, Clock3, Gift, QrCode, RefreshCw, Scissors, X } from 'lucide-react';
import { formatDate } from './model';
import { Button, Feedback } from './ui';
import { useI18n } from './i18n';

const ChairScanner = lazy(() => import('./scanner').then((module) => ({ default: module.ChairScanner })));
const chairPaused = 'Check-ins are paused at this chair.';

function ProfileForm({ chair, call, refresh }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name').trim();
    if (!name) { setError('Enter your name to finish signing up.'); return; }
    setBusy(true);
    setError('');
    try { await call('saveProfile', { name }); await refresh(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  return <section className="panel settings-panel">
    <h2>{t('Finish signing up')}</h2>
    {chair && <p className="scan-tag"><QrCode size={18} /> <bdi>{chair.barberName}</bdi> · <bdi>{chair.chairName}</bdi></p>}
    <p className="muted">{t('Your account is verified. Enter the name your barber will see on check-in requests.')}</p>
    <form className="stack-form" onSubmit={submit}>
      <label>{t('Full name')}<input name="name" dir="auto" autoComplete="name" required maxLength={80} autoFocus /></label>
      <Feedback error>{error}</Feedback><Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : 'Continue')}</Button>
    </form>
  </section>;
}

function CheckIn({ code, chair, chairError, data, call, refresh, notify }) {
  const { t, number } = useI18n();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentId, setSentId] = useState(null);
  const requestId = useRef(null);

  useEffect(() => { setError(''); }, [chair?.suspended]);

  async function request(kind) {
    setBusy(true);
    setError('');
    try {
      if (requestId.current?.kind !== kind) requestId.current = { kind, id: crypto.randomUUID() };
      const result = await call('requestVisit', { code, kind, requestId: requestId.current.id });
      setSentId(result.id);
      notify(kind === 'visit' ? 'Visit request sent.' : 'Free haircut request sent.');
      await refresh();
    } catch (cause) {
      const suspended = cause.details?.reason === 'chair-suspended';
      setError(suspended ? chairPaused : cause.message);
      if (suspended) await refresh().catch(() => {});
    }
    finally { setBusy(false); }
  }

  const available = data.cards.find((card) => card.barberId === chair?.barberId)?.available ?? 0;
  const target = chair?.threshold ?? data.threshold;
  const status = data.visits.find((visit) => visit.id === sentId)?.status;

  return <section className="panel checkin-panel">
    <span className="metric-icon"><QrCode size={24} /></span>
    <div className="checkin-copy">
      <h2>{chair ? <><bdi>{chair.barberName}</bdi> · <bdi>{chair.chairName}</bdi></> : t('Chair check-in')}</h2>
      {chair && !chair.suspended && <p className="muted">{t(chair.available ? 'Ask your chair manager to confirm this visit.' : 'This chair is waiting for a manager assignment.')}</p>}
      {!chair && !chairError && <p className="muted">{t('Finding this chair…')}</p>}
      {chair?.available && <p className="checkin-target">{t('{available} of {target} visit credits for a free haircut at this chair.', {
        available: number(available), target: number(target),
      })}</p>}
      {sentId && <Feedback>{status === 'approved' ? 'Your request was confirmed.' : status === 'declined' ?
        'The chair manager declined this request.' : 'Sent to the chair manager. Check your activity below for the result.'}</Feedback>}
      <Feedback error>{chair?.suspended ? chairPaused : chairError || error}</Feedback>
    </div>
    {chair?.available && !sentId && <div className="checkin-actions">
      <Button onClick={() => request('visit')} disabled={busy}><Check size={17} />{t('Check in')}</Button>
      {available >= target && <Button variant="secondary" onClick={() => request('reward')} disabled={busy}><Gift size={17} />{t('Use free haircut')}</Button>}
    </div>}
  </section>;
}

function Activity({ visits }) {
  const { t, locale } = useI18n();
  return <section className="panel activity">
    <div className="section-head"><div><h2>{t('Visit activity')}</h2><p>{t('Track check-ins and free haircut requests.')}</p></div><ClipboardList size={22} className="muted" /></div>
    {visits.length ? <ul className="activity-list">
      {visits.map((visit) => <li key={visit.id}>
        <span className="chair-icon">{visit.kind === 'reward' ? <Gift size={19} /> : <Armchair size={19} />}</span>
        <div><strong><bdi>{visit.barberName}</bdi> · <bdi>{visit.chairName}</bdi></strong><small>{t(visit.kind === 'reward' ? 'Free haircut' : 'Visit')} · {formatDate(visit.createdAt, locale)}</small></div>
        <span className={`status-pill ${visit.status === 'approved' ? 'green' : visit.status === 'pending' ? 'amber' : 'neutral'}`}><i />
          {t(visit.status === 'approved' ? 'Confirmed' : visit.status === 'pending' ? 'Pending' : 'Declined')}</span>
      </li>)}
    </ul> : <p className="empty-state">{t('Your check-in activity will appear here.')}</p>}
  </section>;
}

export function Customer({ data, code, call, refresh, notify }) {
  const { t, number } = useI18n();
  const [scanning, setScanning] = useState(false);
  const [chair, setChair] = useState(null);
  const [chairError, setChairError] = useState('');

  useEffect(() => {
    if (!code) return undefined;
    let active = true;
    call('getChair', { code }).then((result) => {
      if (!active) return;
      setChair(result);
      setChairError('');
    }).catch((cause) => {
      if (!active) return;
      setChair(null);
      setChairError(cause.message);
    });
    return () => { active = false; };
  }, [call, code, data]);

  if (!data.name) return <><div className="page-heading"><div><h1>{t('Welcome to ChairMark')}</h1><p>{t('Your visits and free haircuts in one place.')}</p></div></div><ProfileForm chair={chair} call={call} refresh={refresh} /></>;

  return <>
    <div className="page-heading"><div><h1>{t('My visits')}</h1><p>{t('Hi, {name}. See your progress toward a free haircut.', { name: data.name.split(' ')[0] })}</p></div>
      {code && <Button variant="secondary" onClick={() => setScanning(true)}><Camera size={17} />{t('Scan QR code')}</Button>}
    </div>
    {code ? <CheckIn key={code} code={code} chair={chair} chairError={chairError} data={data} call={call} refresh={refresh} notify={notify} /> :
      <section className="panel checkin-panel"><span className="metric-icon"><QrCode size={24} /></span><div className="checkin-copy"><h2>{t('Check in at your chair')}</h2>
        <p className="muted">{t('Open your phone camera and scan the QR code at your barber’s chair.')}</p></div>
        <Button onClick={() => setScanning(true)}><Camera size={18} />{t('Scan QR code')}</Button>
      </section>}
    {scanning && <Suspense fallback={<p role="status">{t('Opening camera…')}</p>}><ChairScanner close={() => setScanning(false)} /></Suspense>}
    <section className="customer-balances" aria-labelledby="balance-title">
      <h2 id="balance-title">{t('My loyalty cards')}</h2>
      <div className="balance-grid">{data.cards.map((card) =>
        <article className="panel balance-card" key={card.barberId}>
          <span className="metric-icon"><Scissors size={22} /></span><h3><bdi>{card.barberName}</bdi></h3>
          <p><strong>{number(card.available)}</strong> {t('confirmed visit credits')}</p>
          <small>{t(card.unavailable ? 'This barber is no longer available.' : 'Scan a chair QR code to see its reward target.')}</small>
        </article>)}</div>
      {!data.cards.length && <div className="panel empty-state">{t('Your first confirmed visit will start a loyalty card.')}</div>}
    </section>
    <Activity visits={data.visits} />
  </>;
}

export function Manager({ data, call, refresh, notify }) {
  const { t, locale, number } = useI18n();
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const chair = data.chairs.find((item) => item.id === selectedId) ?? data.chairs[0];
  const suspendedChairs = data.chairs.filter((item) => item.suspended);

  async function refreshQueue() {
    setError('');
    setRefreshing(true);
    try { await refresh(); }
    catch (cause) { setError(cause.message); }
    finally { setRefreshing(false); }
  }

  async function update(visit, status) {
    setBusy(visit.id);
    setError('');
    try {
      await call('reviewVisit', { barberId: chair.barberId, visitId: visit.id, status });
      notify(status === 'declined' ? 'Request declined.' : visit.kind === 'reward' ? 'Free haircut confirmed.' : 'Visit confirmed. One credit added.');
      await refresh();
    } catch (cause) { setError(cause.message); }
    finally { setBusy(''); }
  }

  return <>
    <div className="page-heading"><div><h1>{t('Visit requests')}</h1><p>{t('Confirm check-ins and free haircuts for your assigned chairs.')}</p></div>
      <Button variant="secondary" onClick={refreshQueue} disabled={refreshing || Boolean(busy)}><RefreshCw size={16} />{t(refreshing ? 'Refreshing…' : 'Refresh')}</Button></div>
    {suspendedChairs.length > 0 && <section className="renewal-alert" role="alert" aria-labelledby="renewal-title">
      <span className="metric-icon"><CirclePause size={24} aria-hidden="true" /></span>
      <div>
        <h2 id="renewal-title">{t('Renew the subscription')}</h2>
        <p>{t('Check-ins are paused. Ask the owner to record a payment to reopen the chairs listed below.')}</p>
        <ul>{suspendedChairs.map((item) => <li key={item.id}><bdi>{item.barberName}</bdi> · <bdi>{item.name}</bdi></li>)}</ul>
      </div>
    </section>}
    {!chair ? <p className="panel empty-state">{t('No chairs are assigned to this account.')}</p> : <>
      <div className="panel checkin-panel manager-chair"><span className="metric-icon"><Armchair size={24} /></span>
        <div className="checkin-copy"><h2><bdi>{chair.barberName}</bdi></h2><p className="muted"><bdi>{chair.name}</bdi></p></div>
        {chair.suspended && <span className="status-pill red"><i />{t('Suspended')}</span>}
        {data.chairs.length > 1 && <label className="chair-select">{t('Assigned chair')}<select value={chair.id} onChange={(event) => { setSelectedId(event.target.value); setError(''); }}>
          {data.chairs.map((item) => <option key={item.id} value={item.id}>{item.barberName} · {item.name}</option>)}
        </select></label>}
      </div>
      <section className="panel activity">
        <div className="section-head"><div><h2>{t('Waiting for approval')}</h2><p>{t(chair.pending.length === 1 ? '{count} pending request' : '{count} pending requests', { count: number(chair.pending.length) })}</p></div><Clock3 size={22} className="muted" /></div>
        <Feedback error>{error}</Feedback>
        {chair.pending.length ? <ul className="activity-list manager-list">{chair.pending.map((visit) => <li key={visit.id}>
          <span className="chair-icon">{visit.kind === 'reward' ? <Gift size={19} /> : <Scissors size={19} />}</span>
          <div className="manager-visitor"><strong><bdi>{visit.customerName}</bdi></strong><small>{t(visit.kind === 'reward' ? 'Free haircut' : 'Visit')} · {formatDate(visit.createdAt, locale)}</small></div>
          <div className="manager-actions"><Button variant="secondary" onClick={() => update(visit, 'declined')} disabled={refreshing || Boolean(busy)}><X size={16} />{t('Decline')}</Button>
            <Button onClick={() => update(visit, 'approved')} disabled={refreshing || Boolean(busy)}><Check size={16} />{t(busy === visit.id ? 'Saving…' : 'Confirm')}</Button></div>
        </li>)}</ul> : <p className="empty-state">{t('You’re all caught up. New check-ins will appear here.')}</p>}
      </section>
      <Activity visits={chair.recent} />
    </>}
  </>;
}
