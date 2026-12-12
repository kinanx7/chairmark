import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, X } from 'lucide-react';
import { Button, Feedback, Modal } from './ui';
import { useI18n } from './i18n';
import { callableMessage, formatDate } from './model';

const riyadhOffset = 3 * 60 * 60 * 1000;
const riyadhInput = (timestamp) => new Date(timestamp + riyadhOffset).toISOString().slice(0, 16);

export function ActivityStatus({ status }) {
  const { t } = useI18n();
  const [color, label] = status === 'approved' ? ['green', 'Confirmed'] : status === 'pending' ? ['amber', 'Pending'] : ['neutral', 'Declined'];
  return <span className={`status-pill ${color}`}><i />{t(label)}</span>;
}

export function ReservationTimes({ reservation }) {
  const { t, locale } = useI18n();
  return <>
    <small>{t('Requested {time}', { time: formatDate(reservation.requestedAt, locale) })}</small>
    {reservation.scheduledAt && <small>{t('Confirmed for {time}', { time: formatDate(reservation.scheduledAt, locale) })}</small>}
  </>;
}

export function ReservationDialog({ chair, shop, reservation, code, close, call, refresh, notify }) {
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [options, setOptions] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const request = useRef(null);
  const min = riyadhInput(Math.ceil((Date.now() + 1000) / 60_000) * 60_000);
  const selected = chair ?? options?.find((option) => option.chairId === selectedId) ?? options?.[0];

  useEffect(() => {
    if (chair) return undefined;
    let active = true;
    call('getBookableChairs', shop ? { barberId: shop.id } : undefined).then((result) => { if (active) setOptions(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [chair, call, shop]);

  async function submit(event) {
    event.preventDefault();
    const date = new FormData(event.currentTarget).get('time');
    const time = Date.parse(`${date}:00+03:00`);
    setBusy(true);
    setError('');
    try {
      if (reservation) {
        await call('reviewReservation', { barberId: chair.barberId, reservationId: reservation.id, status: 'approved', scheduledAt: time });
      } else {
        if (request.current?.time !== time || request.current?.chairId !== selected.chairId) {
          request.current = { time, chairId: selected.chairId, id: crypto.randomUUID() };
        }
        const destination = code ? { code } : { barberId: selected.barberId, chairId: selected.chairId };
        await call('requestReservation', { ...destination, requestId: request.current.id, requestedAt: time });
      }
      close();
      notify(reservation ? 'Reservation confirmed.' : 'Reservation request sent.');
      await refresh().catch(() => notify('Saved. Refresh the page to see the update.'));
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t(reservation ? 'Accept reservation' : 'Request a reservation')} close={() => { if (!busy) close(); }}>
    {chair && <p><bdi>{chair.barberName}</bdi> · <bdi>{chair.chairName ?? chair.name}</bdi></p>}
    {shop && <p><bdi>{shop.name}</bdi></p>}
    {reservation && <p className="muted">{t('Requested {time}', { time: formatDate(reservation.requestedAt, locale) })}</p>}
    {!selected ? <><Feedback error>{error}</Feedback>{!error && <p className="muted">{t(options ? 'No chairs are accepting reservations.' : 'Finding available chairs…')}</p>}</> :
    <form className="stack-form" onSubmit={submit}>
      {!chair && <label>{t('Chair')}<select value={selected.chairId} disabled={busy} onChange={(event) => setSelectedId(event.target.value)}>
        {options.map((option) => <option key={option.chairId} value={option.chairId}>{option.barberName} · {option.chairName}</option>)}
      </select></label>}
      <label>{t(reservation ? 'Confirmed date and time' : 'Preferred date and time')}
        <input name="time" type="datetime-local" dir="ltr" min={min} defaultValue={reservation ? riyadhInput(reservation.requestedAt) : undefined} required />
      </label>
      <small className="muted">{t(reservation ? 'Use the requested time or choose a new time. Times are in Saudi Arabia.' :
        'Times are in Saudi Arabia. Your chair manager will confirm the time here.')}</small>
      <Feedback error>{error}</Feedback>
      <div className="modal-actions"><Button variant="secondary" onClick={close} disabled={busy}>{t('Cancel')}</Button>
        <Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : reservation ? 'Accept reservation' : 'Send reservation request')}</Button></div>
    </form>}
  </Modal>;
}

export function Reservations({ entries = [], chair, call, refresh, notify }) {
  const { t } = useI18n();
  const [reviewId, setReviewId] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const reviewing = entries.find((entry) => entry.id === reviewId && entry.status === 'pending');
  const ordered = [...entries].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.createdAt - a.createdAt);

  async function decline(reservationId) {
    setBusy(reservationId);
    setError('');
    try {
      await call('reviewReservation', { barberId: chair.barberId, reservationId, status: 'declined' });
      notify('Reservation declined.');
      await refresh();
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(''); }
  }

  return <section className="panel activity reservation-activity">
    <div className="section-head"><h2>{t('Reservations')}</h2><CalendarDays size={22} className="muted" /></div>
    <Feedback error>{error}</Feedback>
    {ordered.length ? <ul className="activity-list manager-list">{ordered.map((entry) => <li key={entry.id}>
      <span className="chair-icon"><CalendarDays size={19} /></span>
      <div className="manager-visitor"><strong>{chair ? <bdi>{entry.customerName || t('Deleted account')}</bdi> : <><bdi>{entry.barberName}</bdi> · <bdi>{entry.chairName}</bdi></>}</strong>
        <ReservationTimes reservation={entry} /></div>
      {chair && entry.status === 'pending' ? <div className="manager-actions">
        <Button variant="secondary" disabled={Boolean(busy)} onClick={() => decline(entry.id)}><X size={16} />{t('Decline')}</Button>
        <Button disabled={Boolean(busy)} onClick={() => setReviewId(entry.id)}><Check size={16} />{t('Accept reservation')}</Button>
      </div> : <ActivityStatus status={entry.status} />}
    </li>)}</ul> : <p className="empty-state">{t('No reservations yet.')}</p>}
    {reviewing && <ReservationDialog chair={chair} reservation={reviewing} close={() => setReviewId('')} call={call} refresh={refresh} notify={notify} />}
  </section>;
}
