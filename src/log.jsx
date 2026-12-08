import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Copy, Gift, Phone, RotateCcw, Scissors, Trash2 } from 'lucide-react';
import { callableMessage, formatDate } from './model';
import { ActivityStatus, ReservationTimes } from './reservations';
import { Button, ConfirmAction, Feedback, Modal } from './ui';
import { useI18n } from './i18n';

const statuses = {
  active: ['green', 'Active'], suspended: ['red', 'Suspended'],
  archived: ['neutral', 'Archived'], unassigned: ['amber', 'No manager assigned'],
};

const managerViews = {
  visits: { label: 'Confirmed visits', collection: 'visits', kind: 'visit', icon: Scissors, empty: 'No confirmed visits for this chair yet.' },
  reservations: { label: 'Reservations', collection: 'reservations', icon: CalendarDays, empty: 'No reservations yet.' },
  rewards: { label: 'Free haircuts', collection: 'visits', kind: 'reward', icon: Gift, empty: 'No free haircuts redeemed for this chair yet.' },
};

function LogEntries({ selection, view, trash, call, onTrash, notify }) {
  const { t, locale } = useI18n();
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(null);
  const { barberId, chairId } = selection;
  const { collection, kind = null, empty = 'No activity for this chair yet.' } = view;
  const action = trash ? 'getChairLogTrash' : 'getChairLog';

  useEffect(() => {
    let active = true;
    call(action, { barberId, chairId, collection, kind }).then((result) => { if (active) setPage(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [action, barberId, chairId, collection, kind, call]);

  async function loadMore() {
    setLoading(true);
    setError('');
    try {
      const next = await call(action, { barberId, chairId, collection, kind, before: page.next });
      setPage({ ...next, entries: [...page.entries, ...next.entries] });
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setLoading(false); }
  }

  async function restore(trashId) {
    setError('');
    setRestoring(trashId);
    try {
      await call('restoreChairLog', { barberId, chairId, trashId });
      setPage((current) => ({ ...current, entries: current.entries.filter((entry) => entry.id !== trashId) }));
      notify('Log entry restored.');
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setRestoring(null); }
  }

  const [color, status] = statuses[(page?.chair ?? selection).status];
  return <>
    <div className="section-head"><h2><bdi>{selection.barberName}</bdi> · <bdi>{selection.chairName}</bdi></h2>
      <span className={`status-pill ${color}`}><i />{t(status)}</span></div>
    <Feedback error>{error}</Feedback>
    {page?.entries.length ? <ul className="activity-list log-list">{page.entries.map((entry) => {
      const reservation = (entry.collection ?? collection) === 'reservations';
      const reward = entry.kind === 'reward';
      const redeemed = reward && entry.status === 'approved';
      const Icon = reservation ? CalendarDays : reward ? Gift : Scissors;
      return <li key={entry.id} className={redeemed ? 'log-redeemed' : undefined}>
        <span className="chair-icon"><Icon size={18} aria-hidden="true" /></span>
        <div className="log-entry-details"><strong><bdi>{entry.customerName || t('Deleted account')}</bdi></strong>
          {entry.contact && <small><bdi dir="ltr">{entry.contact}</bdi></small>}
          {reservation ? <ReservationTimes reservation={entry} /> : <LogVisitTime entry={entry} redeemed={redeemed} />}
          {trash && <small>{t('Deletes permanently on {time}', { time: formatDate(entry.expiresAt, locale) })}</small>}
        </div>
        <div className="log-entry-actions"><ActivityStatus status={entry.status} />
          {trash ? <Button variant="secondary" disabled={Boolean(restoring) || loading} onClick={() => restore(entry.id)}>
            <RotateCcw size={16} aria-hidden="true" />{t(restoring === entry.id ? 'Please wait…' : 'Restore')}
          </Button> : onTrash && entry.canTrash && <Button variant="danger-quiet" onClick={() => onTrash({ entryId: entry.id })}>
            <Trash2 size={16} aria-hidden="true" />{t('Move to Trash')}
          </Button>}
        </div>
      </li>;
    })}</ul> : !error && <p className="empty-state">{t(page ? trash ? 'Trash is empty for this chair.' : empty : 'Loading chair history…')}</p>}
    {page?.next && <div className="log-more"><Button variant="secondary" onClick={loadMore} disabled={loading || Boolean(restoring)}>{t(loading ? 'Please wait…' : 'Load older activity')}</Button></div>}
  </>;
}

function LogVisitTime({ entry, redeemed }) {
  const { t, locale } = useI18n();
  const date = redeemed ? entry.reviewedAt ?? entry.createdAt : entry.createdAt;
  const time = formatDate(date, locale);
  if (entry.status === 'approved') {
    return <small className="log-entry-time">{t(redeemed ? 'Free haircut redeemed {time}' : 'Checked in {time}', { time })}</small>;
  }
  return <small>{t(entry.kind === 'reward' ? 'Free haircut' : 'Visit')} · {time}</small>;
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

export function ChairLog({ call, owner, notify }) {
  const { t } = useI18n();
  const [chairs, setChairs] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [viewId, setViewId] = useState('visits');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [numbersOpen, setNumbersOpen] = useState(false);
  const [trash, setTrash] = useState(false);
  const [trashAction, setTrashAction] = useState(null);
  const [entriesVersion, setEntriesVersion] = useState(0);

  useEffect(() => {
    let active = true;
    call('getLogChairs').then((result) => { if (active) setChairs(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, version]);

  const selected = chairs?.find((chair) => chair.chairId === selectedId) ?? chairs?.[0];
  const view = owner ? { collection: viewId } : managerViews[viewId];
  async function moveToTrash() {
    const { moved } = await call('trashChairLog', { barberId: selected.barberId, chairId: selected.chairId,
      collection: viewId, entryId: trashAction.entryId });
    setTrashAction(null);
    setEntriesVersion((current) => current + 1);
    notify(moved ? 'Moved to Trash.' : 'No completed entries to move.');
  }
  return <>
    <div className="page-heading"><div><h1>{t('Log')}</h1><p>{t('Review chair status, customer details, and past activity.')}</p></div>
      <div className="log-heading-actions">
        {owner && <Button variant={trash ? 'primary' : 'secondary'} aria-pressed={trash} onClick={() => setTrash((current) => !current)}><Trash2 size={16} aria-hidden="true" />{t('Trash')}</Button>}
        <Button variant="secondary" onClick={() => { setChairs(null); setError(''); setVersion((current) => current + 1); }}>{t('Refresh')}</Button>
      </div>
    </div>
    <section className="panel activity chair-log">
      {error && <Feedback error>{error}</Feedback>}
      {selected ? <>
        <div className="log-controls">
          <label className="chair-select">{t('Chair')}
            <select value={selected.chairId} onChange={(event) => setSelectedId(event.target.value)}>
              {chairs.map((chair) => <option key={chair.chairId} value={chair.chairId}>{chair.barberName} · {chair.chairName}{chair.status === 'archived' ? ` (${t('Archived')})` : ''}</option>)}
            </select>
          </label>
          {owner && !trash && <label className="chair-select">{t('Activity type')}
            <select value={viewId} onChange={(event) => setViewId(event.target.value)}>
              <option value="visits">{t('Visit activity')}</option><option value="reservations">{t('Reservations')}</option>
            </select>
          </label>}
          {owner && !trash && <>
            <Button variant="secondary" className="log-number-button" onClick={() => setNumbersOpen(true)}><Phone size={16} />{t('Get customer numbers')}</Button>
            <Button variant="danger-quiet" className="log-number-button" onClick={() => setTrashAction({})}><Trash2 size={16} />{t('Clear log')}</Button>
          </>}
        </div>
        {!owner && <div className="log-views" role="group" aria-label={t('Activity type')}>
          {Object.entries(managerViews).map(([id, option]) => <Button key={id} variant="secondary"
            className={id === 'rewards' ? 'log-rewards-filter' : undefined} aria-pressed={viewId === id} onClick={() => setViewId(id)}>
            <option.icon size={17} aria-hidden="true" />{t(option.label)}
          </Button>)}
        </div>}
        <LogEntries key={`${selected.chairId}:${viewId}:${trash}:${version}:${entriesVersion}`} selection={selected} view={view} trash={trash}
          call={call} onTrash={owner ? setTrashAction : undefined} notify={notify} />
      </> : !error && <p className="empty-state">{t(chairs ? 'No chairs available for this log.' : 'Loading chair history…')}</p>}
    </section>
    {owner && numbersOpen && selected && <CustomerNumbers key={selected.chairId} chair={selected} call={call} close={() => setNumbersOpen(false)} />}
    {owner && trashAction && selected && <ConfirmAction title={trashAction.entryId ? 'Move log entry to Trash' : 'Clear log'} action="Move to Trash"
      message={trashAction.entryId ? 'You can restore this entry from Trash for 30 days.' : 'Completed entries in this view go to Trash for 30 days. Pending requests and upcoming appointments stay active.'}
      close={() => setTrashAction(null)} confirm={moveToTrash}>
      <p className="muted"><bdi>{selected.barberName}</bdi> · <bdi>{selected.chairName}</bdi> · {t(viewId === 'visits' ? 'Visit activity' : 'Reservations')}</p>
    </ConfirmAction>}
  </>;
}
