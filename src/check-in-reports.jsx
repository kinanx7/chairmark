import React, { useEffect, useState } from 'react';
import { Check, Flag, Trash2 } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage, formatDate } from './model';
import { Button, ConfirmAction, Feedback, Modal } from './ui';

function ReportDetails({ report, call, close, reviewed }) {
  const { t, locale, number } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function markReviewed() {
    setBusy(true);
    setError('');
    try {
      const { reviewedAt } = await call('reviewCheckInReport', { reportId: report.id });
      reviewed(report.id, reviewedAt);
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t('Check-in report')} close={() => { if (!busy) close(); }} className="message-dialog">
    <p><strong><bdi>{report.customerName || t('Deleted account')}</bdi></strong> · <bdi>{report.managerName || t('Deleted account')}</bdi></p>
    <p className="muted">{t('{count} consecutive days', { count: number(report.count) })}</p>
    <h3>{t('Recent approvals')}</h3>
    <ol className="activity-list report-evidence">
      {report.recent.map((entry, index) => <li key={index}>
        <div>
          <strong><bdi>{entry.barberName}</bdi> · <bdi>{entry.chairName}</bdi></strong>
          {entry.requestedAt != null && <small>{t('Requested {time}', { time: formatDate(entry.requestedAt, locale) })}</small>}
          <small>{t('Accepted {time}', { time: formatDate(entry.confirmedAt, locale) })}</small>
        </div>
      </li>)}
    </ol>
    <Feedback error>{error}</Feedback>
    {!report.reviewedAt && <div className="modal-actions">
      <Button onClick={markReviewed} disabled={busy}><Check size={17} aria-hidden="true" />{t(busy ? 'Saving…' : 'Mark reviewed')}</Button>
    </div>}
  </Modal>;
}

export function CheckInReports({ call, openCount, refresh, notify }) {
  const { t, locale, number } = useI18n();
  const [page, setPage] = useState(null);
  const [version, setVersion] = useState(0);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const selectedReport = page?.entries.find((report) => report.id === selected);

  useEffect(() => {
    let active = true;
    call('listCheckInReports').then((result) => {
      if (active) { setPage(result); setError(''); }
    }).catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, openCount, version]);

  async function loadMore() {
    setMore(true);
    try {
      const next = await call('listCheckInReports', { before: page.before });
      setPage((current) => current === page ? { ...next, entries: [...page.entries, ...next.entries] } : current);
      setError('');
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setMore(false); }
  }

  function reviewed(id, reviewedAt) {
    setSelected(null);
    setPage((current) => current && { ...current, entries: current.entries.map((entry) => entry.id === id ? { ...entry, reviewedAt } : entry) });
    notify('Report marked reviewed.');
    refresh().catch(() => {});
  }

  async function deleteReport() {
    await call('deleteCheckInReport', { reportId: deleting.id });
    setPage((current) => current && { ...current, entries: current.entries.filter((entry) => entry.id !== deleting.id) });
    setDeleting(null);
    setVersion((current) => current + 1);
    notify('Report deleted.');
    refresh().catch(() => {});
  }

  return <>
    <div className="page-heading"><div><h1>{t('Reports')}</h1><p>{t('Review customers with accepted check-ins on three consecutive days with the same chair manager.')}</p></div>
      <Button variant="secondary" onClick={() => setVersion((current) => current + 1)}>{t('Refresh')}</Button>
    </div>
    <section className="panel activity" aria-label={t('Check-in reports')}>
      <div className="section-head"><h2>{t('Check-in reports')}</h2></div>
      <Feedback error>{error}</Feedback>
      {page?.entries.length ? <ul className="activity-list log-list">
        {page.entries.map((report) => <li key={report.id}>
          <span className="chair-icon"><Flag size={18} aria-hidden="true" /></span>
          <div className="log-entry-details"><strong><bdi>{report.customerName || t('Deleted account')}</bdi> · <bdi>{report.managerName || t('Deleted account')}</bdi></strong>
            <small>{t('{count} consecutive days', { count: number(report.count) })} · {formatDate(report.updatedAt, locale)}</small>
          </div>
          <div className="log-entry-actions">
            <span className={`status-pill ${report.reviewedAt ? 'green' : 'amber'}`}><i />{t(report.reviewedAt ? 'Reviewed' : 'Needs review')}</span>
            <Button variant="secondary" onClick={() => setSelected(report.id)}>{t('View report')}</Button>
            <Button variant="danger-quiet" onClick={() => setDeleting(report)}><Trash2 size={16} aria-hidden="true" />{t('Delete report')}</Button>
          </div>
        </li>)}
      </ul> : !error && <p className="empty-state" role="status">{t(page ? 'No check-in reports yet.' : 'Loading reports…')}</p>}
      {page?.before && <div className="log-more"><Button variant="secondary" onClick={loadMore} disabled={more}>
        {t(more ? 'Please wait…' : 'Load more reports')}
      </Button></div>}
    </section>
    {selectedReport && <ReportDetails report={selectedReport} call={call} close={() => setSelected(null)} reviewed={reviewed} />}
    {deleting && <ConfirmAction title="Delete report" action="Delete report" message="Permanently delete this check-in report?"
      close={() => setDeleting(null)} confirm={deleteReport}>
      <p><strong><bdi>{deleting.customerName || t('Deleted account')}</bdi></strong> · <bdi>{deleting.managerName || t('Deleted account')}</bdi></p>
    </ConfirmAction>}
  </>;
}
