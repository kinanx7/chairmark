import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Armchair, CalendarDays, Camera, Check, CirclePause, ClipboardList, Clock3, Gift, QrCode, RefreshCw, Scissors, X } from 'lucide-react';
import { callableMessage, formatDate, isUnavailableChairLink } from './model';
import { Button, Feedback, Modal } from './ui';
import { useI18n } from './i18n';
import { ActivityStatus, ReservationDialog, Reservations } from './reservations';
import { DiscountOffers, DiscountRate } from './discounts';
import { CheckInRating } from './ratings';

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

function RewardProgress({ available, target }) {
  const { t, number } = useI18n();
  const progress = Math.min(available, target);
  const ready = available >= target;
  return <div className="reward-progress">
    <div className="reward-progress-label"><Gift size={19} aria-hidden="true" /><strong>{t(ready ? 'Free haircut ready' : 'Free haircut progress')}</strong></div>
    <div className="reward-meter" role="progressbar" aria-label={t('Free haircut progress')} aria-valuemin={0} aria-valuemax={target} aria-valuenow={progress}>
      <span style={{ width: `${progress / target * 100}%` }} />
    </div>
    <p>{t('{count} of {target} confirmed visits', { count: number(progress), target: number(target) })}</p>
  </div>;
}

function CheckIn({ code, chair, chairError, data, call, refresh, notify, clearChairLink }) {
  const { t } = useI18n();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState(false);
  const [sent, setSent] = useState(null);
  const requestId = useRef(null);

  useEffect(() => { setError(''); }, [chair?.suspended]);

  async function request(kind) {
    setBusy(true);
    setError('');
    try {
      if (requestId.current?.kind !== kind) requestId.current = { kind, id: crypto.randomUUID() };
      const result = await call('requestVisit', { code, kind, requestId: requestId.current.id });
      setSent({ id: result.id, kind });
      notify(kind === 'visit' ? 'Visit request sent.' : 'Free haircut request sent.');
      await refresh();
    } catch (cause) {
      if (isUnavailableChairLink(cause)) {
        clearChairLink();
        await refresh().catch(() => {});
        return;
      }
      const suspended = cause.details?.reason === 'chair-suspended';
      setError(suspended ? chairPaused : callableMessage(cause));
      if (suspended) await refresh().catch(() => {});
    }
    finally { setBusy(false); }
  }

  const available = data.cards.find((card) => card.barberId === chair?.barberId)?.available ?? 0;
  const target = chair?.threshold ?? data.threshold;
  const pendingVisit = chair && data.visits.find((visit) => visit.chairId === chair.chairId && visit.status === 'pending' && visit.kind === 'visit');
  const checkIn = sent ?? pendingVisit;
  const status = data.visits.find((visit) => visit.id === checkIn?.id)?.status;

  return <section className="panel checkin-panel">
    <span className="metric-icon"><QrCode size={24} /></span>
    <div className="checkin-copy">
      <h2>{chair ? <><bdi>{chair.barberName}</bdi> · <bdi>{chair.chairName}</bdi></> : t('Chair check-in')}</h2>
      {chair && !chair.suspended && <p className="muted">{t(chair.available ? 'Ask your chair manager to confirm this visit.' : 'This chair is waiting for a manager assignment.')}</p>}
      {!chair && !chairError && <p className="muted">{t('Finding this chair…')}</p>}
      {checkIn && <Feedback>{status === 'approved' ? 'Your request was confirmed.' : status === 'declined' ?
        'The chair manager declined this request.' : 'Sent to the chair manager. Check your activity below for the result.'}</Feedback>}
      <Feedback error>{chair?.suspended ? chairPaused : chairError || error}</Feedback>
    </div>
    {chair?.available && <>
      <Button className="reserve-action" onClick={() => setBooking(true)}><CalendarDays size={18} />{t('Reserve a time')}</Button>
      <RewardProgress available={available} target={target} />
      <div className="checkin-actions">
        {!checkIn && <Button onClick={() => request('visit')} disabled={busy}><Check size={17} />{t('Check in')}</Button>}
        {!checkIn && available >= target && <Button variant="reward" onClick={() => request('reward')} disabled={busy}><Gift size={17} />{t('Use free haircut')}</Button>}
      </div>
    </>}
    {booking && chair?.available && <ReservationDialog code={code} chair={chair} close={() => setBooking(false)} call={call} refresh={refresh} notify={notify} />}
    {checkIn?.kind === 'visit' && <CheckInRating key={checkIn.id} code={code} visitId={checkIn.id} call={call} notify={notify} />}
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
        <ActivityStatus status={visit.status} />
      </li>)}
    </ul> : <p className="empty-state">{t('Your check-in activity will appear here.')}</p>}
  </section>;
}

function SavedChairs({ chairs, error, book, showProgress }) {
  const { t } = useI18n();
  return <section className="customer-balances" aria-labelledby="saved-chairs-title">
    <h2 id="saved-chairs-title">{t('Saved chairs')}</h2>
    <Feedback error>{error}</Feedback>
    {chairs.length ? <ul className="balance-grid saved-chair-list">{chairs.map((chair) => <li className="panel saved-chair" key={chair.chairId}>
      <button type="button" className="saved-chair-summary" aria-haspopup="dialog" onClick={() => showProgress(chair.chairId)}>
        <span className="chair-icon"><Armchair size={21} aria-hidden="true" /></span>
        <span className="saved-chair-details"><strong><bdi>{chair.barberName}</bdi></strong><small><bdi>{chair.chairName}</bdi></small>
          <span className="progress-action">{t('View progress')}</span></span>
      </button>
      <Button variant="secondary" className="saved-chair-booking" disabled={!chair.available} onClick={() => book(chair)}>
        <CalendarDays size={16} aria-hidden="true" />{t(chair.available ? 'Book appointment' : 'Unavailable for booking')}
      </Button>
    </li>)}</ul> : <div className="panel empty-state">{t('Scan a chair QR code to save it for future bookings.')}</div>}
  </section>;
}

function LoyaltyCards({ chairs, cards, showProgress }) {
  const { t, number } = useI18n();
  const balances = new Map(cards.map((card) => [card.barberId, card.available]));
  const savedBarbers = new Set(chairs.map((chair) => chair.barberId));
  return <section className="customer-balances" aria-labelledby="balance-title">
    <h2 id="balance-title">{t('My loyalty cards')}</h2>
    {chairs.length || cards.length ? <div className="balance-grid">
      {chairs.map((chair) => {
        const available = balances.get(chair.barberId) ?? 0;
        return <button type="button" className="panel balance-card balance-card-button" key={chair.chairId}
          aria-haspopup="dialog" onClick={() => showProgress(chair.chairId)}>
          <span className="metric-icon"><Scissors size={22} aria-hidden="true" /></span>
          <span className="balance-card-name"><bdi>{chair.barberName}</bdi> · <bdi>{chair.chairName}</bdi></span>
          <small>{chair.threshold == null ? t('Reward progress is unavailable.') : available >= chair.threshold ? t('Free haircut ready') :
            t('{count} of {target} confirmed visits', { count: number(available), target: number(chair.threshold) })}</small>
          <span className="progress-action">{t('View progress')}</span>
        </button>;
      })}
      {cards.filter((card) => !savedBarbers.has(card.barberId)).map((card) => <article className="panel balance-card" key={card.barberId}>
        <span className="metric-icon"><Scissors size={22} aria-hidden="true" /></span><h3><bdi>{card.barberName}</bdi></h3>
        <p><strong>{number(card.available)}</strong> {t('confirmed visit credits')}</p>
        <small>{t(card.unavailable ? 'This barber is no longer available.' : 'No saved chairs are available at this barber.')}</small>
      </article>)}
    </div> : <div className="panel empty-state">{t('Scan a chair QR code to start tracking progress.')}</div>}
  </section>;
}

function ScratchCard({ chair, available, visits, call, refresh }) {
  const { t, number } = useI18n();
  const [sentId, setSentId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(null);
  const target = chair.threshold;
  const completed = Math.min(available, target);
  const ready = completed >= target;
  const sentStatus = visits.find((visit) => visit.id === sentId)?.status;
  const pending = chair.pendingRequest || (sentId && !sentStatus);

  async function redeem() {
    setBusy(true);
    setError('');
    requestId.current ??= crypto.randomUUID();
    try {
      const result = await call('requestVisit', { barberId: chair.barberId, chairId: chair.chairId, kind: 'reward', requestId: requestId.current });
      setSentId(result.id);
      requestId.current = null;
      await refresh().catch(() => {});
    } catch (cause) {
      setError(isUnavailableChairLink(cause) ? 'This chair is no longer available.' : callableMessage(cause));
      await refresh().catch(() => {});
    } finally { setBusy(false); }
  }

  const rewardState = pending ? 'Waiting for approval' : !ready ? 'Locked' : chair.available ? 'Tap to request' : 'Unavailable';
  return <div className="scratch-card">
    <p className="scratch-count" aria-live="polite">{t('{count} of {target} confirmed visits', { count: number(completed), target: number(target) })}</p>
    <ol className="scratch-grid" aria-label={t('Free haircut progress')}>
      {Array.from({ length: target }, (_, index) => {
        const unlocked = index < completed;
        return <li key={index} className={`scratch-tile${unlocked ? ' unlocked' : ''}`}>
          <span className="scratch-number">{number(index + 1)}</span>
          <span className="scratch-check" aria-hidden="true"><Check size={23} strokeWidth={3} /></span>
          <span className="scratch-cover" aria-hidden="true"><Scissors size={23} /></span>
          <span className="sr-only">{t(unlocked ? 'Confirmed' : 'Locked')}</span>
        </li>;
      })}
      <li className="scratch-reward">
        <button type="button" disabled={!ready || !chair.available || Boolean(pending) || busy} onClick={redeem}>
          <Gift size={23} aria-hidden="true" /><strong>{t('Free haircut')}</strong>
          <small>{t(busy ? 'Please wait…' : rewardState)}</small>
        </button>
      </li>
    </ol>
    <Feedback error>{error}</Feedback>
    <Feedback>{sentStatus === 'approved' ? 'Free haircut confirmed.' : sentStatus === 'declined' ? 'The chair manager declined this request.' :
      sentId && pending ? 'Free haircut request sent.' : ''}</Feedback>
  </div>;
}

export function Customer({ data, code, clearChairLink, call, refresh, notify }) {
  const { t } = useI18n();
  const [scanning, setScanning] = useState(false);
  const [booking, setBooking] = useState(null);
  const [progressId, setProgressId] = useState(null);
  const [chair, setChair] = useState(null);
  const [chairError, setChairError] = useState('');
  const [saveError, setSaveError] = useState('');
  const savedChairs = data.savedChairs ?? [];
  const progressChair = savedChairs.find((saved) => saved.chairId === progressId);
  const progressCredits = data.cards.find((card) => card.barberId === progressChair?.barberId)?.available ?? 0;
  const scannedChairId = chair?.chairId;
  const scanIsSaved = savedChairs.some((saved) => saved.chairId === scannedChairId);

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
      if (isUnavailableChairLink(cause)) {
        setChairError('');
        clearChairLink();
        return;
      }
      setChairError(callableMessage(cause));
    });
    return () => { active = false; };
  }, [call, clearChairLink, code, data]);

  useEffect(() => {
    if (!code || !scannedChairId || scanIsSaved) return undefined;
    let active = true;
    call('saveScannedChair', { code }).then(async () => {
      if (!active) return;
      setSaveError('');
      await refresh();
    }).catch((cause) => {
      if (!active) return;
      if (isUnavailableChairLink(cause)) {
        setChair(null);
        clearChairLink();
      } else setSaveError(callableMessage(cause));
    });
    return () => { active = false; };
  }, [call, clearChairLink, code, refresh, scannedChairId, scanIsSaved]);

  if (!data.name) return <><div className="page-heading"><div><h1>{t('Welcome to ChairMarks')}</h1><p>{t('Your visits and free haircuts in one place.')}</p></div></div><ProfileForm chair={chair} call={call} refresh={refresh} /></>;

  return <>
    <div className="page-heading"><div><h1>{t('My visits')}</h1><p>{t('Hi, {name}. See your progress toward a free haircut.', { name: data.name.split(' ')[0] })}</p></div>
      {code && <Button variant="secondary" onClick={() => setScanning(true)}><Camera size={17} />{t('Scan QR code')}</Button>}
    </div>
    {code ? <CheckIn key={code} code={code} chair={chair} chairError={chairError} data={data} call={call} refresh={refresh} notify={notify} clearChairLink={clearChairLink} /> :
      <section className="panel checkin-panel reservation-start"><span className="metric-icon"><CalendarDays size={24} /></span>
        <div className="checkin-copy"><h2>{t('Book your next visit')}</h2><p className="muted">{t('Choose a chair and your preferred time.')}</p></div>
        <div className="checkin-actions">
          <Button className="reserve-action" onClick={() => setBooking({})}><CalendarDays size={18} />{t('Reserve a time')}</Button>
          <Button variant="secondary" onClick={() => setScanning(true)}><Camera size={18} />{t('Scan QR code')}</Button>
        </div>
      </section>}
    {scanning && <Suspense fallback={<p role="status">{t('Opening camera…')}</p>}><ChairScanner close={() => setScanning(false)} /></Suspense>}
    {booking && <ReservationDialog chair={booking.chair} close={() => setBooking(null)} call={call} refresh={refresh} notify={notify} />}
    <SavedChairs chairs={savedChairs} error={scanIsSaved ? '' : saveError} book={(chair) => setBooking({ chair })} showProgress={setProgressId} />
    <LoyaltyCards chairs={savedChairs} cards={data.cards} showProgress={setProgressId} />
    {progressChair && <Modal title={<><bdi>{progressChair.barberName}</bdi> · <bdi>{progressChair.chairName}</bdi></>}
      close={() => setProgressId(null)} className="chair-progress-dialog">
      {progressChair.threshold == null ? <p className="muted">{t('Reward progress is unavailable.')}</p> : <>
        <ScratchCard key={progressChair.chairId} chair={progressChair} available={progressCredits} visits={data.visits} call={call} refresh={refresh} />
        <p className="muted">{t('Visit credits are shared across chairs at this barber.')}</p>
      </>}
    </Modal>}
    <Reservations entries={data.reservations} />
    <Activity visits={data.visits} />
  </>;
}

function ChairRewardSettings({ chair, close, call, refresh, notify }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const visitsPerReward = Number(new FormData(event.currentTarget).get('visitsPerReward'));
    setBusy(true);
    setError('');
    try {
      await call('updateChairRewardTarget', { barberId: chair.barberId, chairId: chair.id, visitsPerReward });
      close();
      notify('Reward rule updated.');
      await refresh().catch(() => notify('Saved. Refresh the page to see the update.'));
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t('Edit reward rule')} close={() => { if (!busy) close(); }}>
    <p><bdi>{chair.barberName}</bdi> · <bdi>{chair.name}</bdi></p>
    <form className="stack-form" onSubmit={submit}>
      <label>{t('Confirmed visits per reward')}
        <input name="visitsPerReward" type="number" inputMode="numeric" min="1" max="100" defaultValue={chair.visitsPerReward} required />
      </label>
      <Feedback error>{error}</Feedback>
      <div className="modal-actions"><Button variant="secondary" onClick={close} disabled={busy}>{t('Cancel')}</Button>
        <Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : 'Save')}</Button></div>
    </form>
  </Modal>;
}

export function Manager({ data, call, refresh, notify, showQr, showDiscounts }) {
  const { t, locale, number } = useI18n();
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [rewardChairId, setRewardChairId] = useState(null);
  const chair = data.chairs.find((item) => item.id === selectedId) ?? data.chairs[0];
  const rewardChair = data.chairs.find((item) => item.id === rewardChairId);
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
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(''); }
  }

  return <>
    <DiscountOffers offers={data.discounts} monthlyPrice={data.monthlyPriceHalalas} enabled={showDiscounts && !rewardChair} call={call} refresh={refresh} />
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
        <div className="checkin-copy"><h2><bdi>{chair.barberName}</bdi></h2><p className="muted"><bdi>{chair.name}</bdi></p>
          <DiscountRate monthlyPrice={data.monthlyPriceHalalas} percent={chair.subscriptionDiscount?.percent} />
        </div>
        {chair.suspended && <span className="status-pill red"><i />{t('Suspended')}</span>}
        {!chair.suspended && chair.trialUntil > Date.now() && <span className="status-pill green"><i />{t('Trial ends {date}', { date: formatDate(chair.trialUntil, locale) })}</span>}
        {data.chairs.length > 1 && <label className="chair-select">{t('Assigned chair')}<select value={chair.id} onChange={(event) => { setSelectedId(event.target.value); setError(''); }}>
          {data.chairs.map((item) => <option key={item.id} value={item.id}>{item.barberName} · {item.name}</option>)}
        </select></label>}
        <Button variant="secondary" onClick={() => setRewardChairId(chair.id)}><Gift size={17} />{t('Edit reward rule')}</Button>
        {chair.code && <Button variant="secondary" onClick={() => showQr(chair.id)}><QrCode size={17} />{t('Show chair QR')}</Button>}
      </div>
      {rewardChair && <ChairRewardSettings key={`reward:${rewardChair.id}`} chair={rewardChair} close={() => setRewardChairId(null)} call={call} refresh={refresh} notify={notify} />}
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
      <Reservations key={chair.id} entries={chair.reservations} chair={chair} call={call} refresh={refresh} notify={notify} />
      <Activity visits={chair.recent} />
    </>}
  </>;
}
