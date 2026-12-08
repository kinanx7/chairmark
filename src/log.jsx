import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Copy, Gift, Phone, Scissors } from 'lucide-react';
import { callableMessage, formatDate } from './model';
import { ActivityStatus, ReservationTimes } from './reservations';
import { Button, Feedback, Modal } from './ui';
import { useI18n } from './i18n';

const statuses = {
  active: ['green', 'Active'], suspended: ['red', 'Suspended'],
  archived: ['neutral', 'Archived'], unassigned: ['amber', 'No manager assigned'],
};

function LogEntries({ selection, collection, call }) {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const { barberId, chairId } = selection;

  useEffect(() => {
    let active = true;
    call('getChairLog', { barberId, chairId, collection }).then((result) => { if (active) setPage(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [barberId, chairId, collection, call]);

  async function loadMore() {
    setLoading(true);
    setError('');
    try {
      const next = await call('getChairLog', { barberId, chairId, collection, before: page.next });
      setPage({ ...next, entries: [...page.entries, ...next.entries] });
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setLoading(false); }
  }

  const [color, status] = statuses[(page?.chair ?? selection).status];
  return <>
    <div className="section-head"><h2><bdi>{selection.barberName}</bdi> · <bdi>{selection.chairName}</bdi></h2>
      <span className={`status-pill ${color}`}><i />{t(status)}</span></div>
    <Feedback error>{error}</Feedback>
    {page?.entries.length ? <ul className="activity-list log-list">{page.entries.map((entry) => {
      const Icon = entry.kind === 'reservation' ? CalendarDays : entry.kind === 'reward' ? Gift : Scissors;
      return <li key={entry.id}>
        <span className="chair-icon"><Icon size={18} /></span>
        <div><strong><bdi>{entry.customerName}</bdi></strong>
          {entry.contact && <small><bdi dir="ltr">{entry.contact}</bdi></small>}
          {entry.kind === 'reservation' ? <ReservationTimes reservation={entry} /> :
            <small>{t(entry.kind === 'reward' ? 'Free haircut' : 'Visit')} · {formatDate(entry.createdAt, locale)}</small>}</div>
        <ActivityStatus status={entry.status} />
      </li>;
    })}</ul> : !error && <p className="empty-state">{t(page ? 'No activity for this chair yet.' : 'Loading chair history…')}</p>}
    {page?.next && <div className="log-more"><Button variant="secondary" onClick={loadMore} disabled={loading}>{t(loading ? 'Please wait…' : 'Load older activity')}</Button></div>}
  </>;
}

function CustomerNumbers({ chair, call, close }) {
  const { t, number, locale } = useI18n();
  const [contacts, setContacts] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [manualCopy, setManualCopy] = useState(false);
  const copyField = useRef(null);
  const { barberId, chairId, barberName, chairName } = chair;

  useEffect(() => {
    let active = true;
    call('getChairCustomerNumbers', { barberId, chairId }).then((rows) => { if (active) setContacts(rows); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [barberId, chairId, call]);

  useEffect(() => {
    if (!manualCopy) return;
    copyField.current?.focus();
    copyField.current?.select();
  }, [manualCopy]);

  const sorted = useMemo(() => {
    const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
    return contacts?.slice().sort((a, b) => collator.compare(a.name, b.name) || a.phone.localeCompare(b.phone)) ?? [];
  }, [contacts, locale]);

  const copyText = sorted.map(({ name, phone }) => `${(name || t('Customer')).replace(/\s+/g, ' ')}\t${phone}`).join('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      setManualCopy(false);
    } catch {
      setCopied(false);
      if (manualCopy) { copyField.current?.focus(); copyField.current?.select(); }
      else setManualCopy(true);
    }
  }

  return <Modal title={t('Customer numbers')} close={close}>
    <p className="muted"><bdi>{barberName}</bdi> · <bdi>{chairName}</bdi></p>
    <Feedback error>{error}</Feedback>
    {!error && !contacts && <p role="status">{t('Loading customer numbers…')}</p>}
    {contacts && (sorted.length ? <>
      <p>{t(sorted.length === 1 ? '{count} unique mobile number' : '{count} unique mobile numbers', { count: number(sorted.length) })}</p>
      <ul className="customer-number-list">{sorted.map(({ name, phone }) => <li key={phone}>
        <strong><bdi>{name || t('Customer')}</bdi></strong><bdi dir="ltr">{phone}</bdi>
      </li>)}</ul>
      {manualCopy && <div className="stack-form">
        <label>{t('Copy this list')}<textarea ref={copyField} rows={4} readOnly value={copyText} /></label>
      </div>}
      <Feedback>{copied ? 'Names and numbers copied.' : ''}</Feedback>
      <div className="modal-actions"><Button onClick={copy}><Copy size={17} />{t('Copy names and numbers')}</Button></div>
    </> : <p>{t('No confirmed visits with a customer mobile number yet.')}</p>)}
  </Modal>;
}

export function ChairLog({ call, owner }) {
  const { t } = useI18n();
  const [chairs, setChairs] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [collection, setCollection] = useState('visits');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [numbersOpen, setNumbersOpen] = useState(false);

  useEffect(() => {
    let active = true;
    call('getLogChairs').then((result) => { if (active) setChairs(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, version]);

  const selected = chairs?.find((chair) => chair.chairId === selectedId) ?? chairs?.[0];
  return <>
    <div className="page-heading"><div><h1>{t('Log')}</h1><p>{t('Review chair status, customer details, and past activity.')}</p></div>
      <Button variant="secondary" onClick={() => { setChairs(null); setError(''); setVersion((current) => current + 1); }}>{t('Refresh')}</Button></div>
    <section className="panel activity chair-log">
      {error && <Feedback error>{error}</Feedback>}
      {selected ? <>
        <div className="log-controls">
          <label className="chair-select">{t('Chair')}
            <select value={selected.chairId} onChange={(event) => setSelectedId(event.target.value)}>
              {chairs.map((chair) => <option key={chair.chairId} value={chair.chairId}>{chair.barberName} · {chair.chairName}{chair.status === 'archived' ? ` (${t('Archived')})` : ''}</option>)}
            </select>
          </label>
          <label className="chair-select">{t('Activity type')}
            <select value={collection} onChange={(event) => setCollection(event.target.value)}>
              <option value="visits">{t('Visit activity')}</option><option value="reservations">{t('Reservations')}</option>
            </select>
          </label>
          {owner && <Button variant="secondary" className="log-number-button" onClick={() => setNumbersOpen(true)}>
            <Phone size={16} />{t('Get customer numbers')}
          </Button>}
        </div>
        <LogEntries key={`${selected.chairId}:${collection}:${version}`} selection={selected} collection={collection} call={call} />
      </> : !error && <p className="empty-state">{t(chairs ? 'No chairs available for this log.' : 'Loading chair history…')}</p>}
    </section>
    {owner && numbersOpen && selected && <CustomerNumbers key={selected.chairId} chair={selected} call={call} close={() => setNumbersOpen(false)} />}
  </>;
}
