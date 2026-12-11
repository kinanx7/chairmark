import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Rocket, Send } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage, formatDate } from './model';
import { Button, Feedback, Modal } from './ui';

function useMessageFeed(call, endpoint) {
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [version, setVersion] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    call(endpoint).then((result) => { if (active) setPage(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, endpoint, version]);

  async function loadMore() {
    const currentGeneration = generation.current;
    setLoadingMore(true);
    setError('');
    try {
      const next = await call(endpoint, { before: page.before });
      if (currentGeneration === generation.current) {
        setPage((current) => ({ ...next, entries: [...current.entries, ...next.entries] }));
      }
    } catch (cause) {
      if (currentGeneration === generation.current) setError(callableMessage(cause));
    } finally {
      if (currentGeneration === generation.current) setLoadingMore(false);
    }
  }

  function reload() {
    generation.current++;
    setLoadingMore(false);
    setPage(null);
    setError('');
    setVersion((current) => current + 1);
  }

  return { page, error, loadingMore, loadMore, reload };
}

function useSendMessage(call, endpoint, onSent) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef(null);

  async function send(event, context) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = { ...Object.fromEntries(new FormData(form)), ...context };
    const content = JSON.stringify(data);
    if (attempt.current?.content !== content) attempt.current = { content, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      await call(endpoint, { ...data, requestId: attempt.current.id });
      attempt.current = null;
      form.reset();
      onSent();
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return { send, busy, error };
}

function FeedStatus({ feed, empty, children }) {
  const { t } = useI18n();
  return <>
    <Feedback error>{feed.error}</Feedback>
    {feed.page?.entries.length ? children : !feed.error && <p className="empty-state">{t(feed.page ? empty : 'Loading messages…')}</p>}
    {feed.page?.before && <div className="log-more"><Button variant="secondary" onClick={feed.loadMore} disabled={feed.loadingMore}>
      {t(feed.loadingMore ? 'Please wait…' : 'Load earlier messages')}
    </Button></div>}
  </>;
}

function ComplaintForm({ chairs, call, onSent }) {
  const { t } = useI18n();
  const [chairId, setChairId] = useState('');
  const chair = chairs.find((item) => item.id === chairId) ?? chairs[0];
  const { send, busy, error } = useSendMessage(call, 'sendComplaint', onSent);

  return <section className="panel settings-panel message-compose">
    <h2>{t('Send a complaint')}</h2>
    <form className="stack-form" onSubmit={(event) => send(event, { chairId: chair.id, barberId: chair.barberId })}>
      <label>{t('Chair')}<select value={chair.id} onChange={(event) => setChairId(event.target.value)} disabled={busy}>
        {chairs.map((item) => <option key={item.id} value={item.id}>{item.barberName} · {item.name}</option>)}
      </select></label>
      <label>{t('Subject')}<input name="subject" dir="auto" maxLength={120} disabled={busy} required /></label>
      <label>{t('Complaint')}<textarea name="message" dir="auto" rows={4} maxLength={2500} disabled={busy} required /></label>
      <Feedback error>{error}</Feedback>
      <Button type="submit" disabled={busy}><Send size={16} aria-hidden="true" />{t(busy ? 'Please wait…' : 'Send to owner')}</Button>
    </form>
  </section>;
}

function ComplaintLocation({ complaint, owner }) {
  const { t } = useI18n();
  return <>
    <bdi>{complaint.barberName}</bdi> · <bdi>{complaint.chairName}</bdi>
    {owner && <> · <bdi>{complaint.managerName || t('Deleted account')}</bdi></>}
  </>;
}

function ComplaintThread({ summary, owner, call, close, onReply }) {
  const { t, locale } = useI18n();
  const [thread, setThread] = useState(null);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState('');
  const { send, busy, error } = useSendMessage(call, 'replyToComplaint', () => {
    setVersion((current) => current + 1);
    onReply();
  });

  useEffect(() => {
    let active = true;
    call('getComplaint', { complaintId: summary.id }).then((result) => {
      if (active) { setThread(result); setLoadError(''); }
    }).catch((cause) => { if (active) setLoadError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, summary.id, version]);

  return <Modal title={<bdi>{summary.subject}</bdi>} close={() => { if (!busy) close(); }} className="message-dialog">
    <p className="muted"><ComplaintLocation complaint={summary} owner={owner} /></p>
    <Feedback error>{loadError}</Feedback>
    {thread ? <>
      <article className="thread-message">
        <small>{formatDate(thread.createdAt, locale)}</small>
        <p dir="auto">{thread.message}</p>
      </article>
      {thread.replies.map((reply) => <article key={reply.id} className="thread-message owner-reply">
        <strong>{t('Owner reply')}</strong><small>{formatDate(reply.createdAt, locale)}</small>
        <p dir="auto">{reply.message}</p>
      </article>)}
      {owner && <form className="stack-form" onSubmit={(event) => send(event, { complaintId: summary.id })}>
        <label>{t('Reply')}<textarea name="message" dir="auto" rows={3} maxLength={2500} disabled={busy} required /></label>
        <Feedback error>{error}</Feedback>
        <div className="modal-actions"><Button type="submit" disabled={busy}>{t(busy ? 'Please wait…' : 'Send reply')}</Button></div>
      </form>}
    </> : !loadError && <p role="status">{t('Loading messages…')}</p>}
  </Modal>;
}

export function Complaints({ owner, chairs, call, notify }) {
  const { t, locale } = useI18n();
  const feed = useMessageFeed(call, 'listComplaints');
  const [selected, setSelected] = useState(null);
  return <>
    <div className="page-heading"><h1>{t('Complaints')}</h1>
      <Button variant="secondary" onClick={feed.reload} disabled={feed.loadingMore}>{t('Refresh')}</Button>
    </div>
    {!owner && <ComplaintForm chairs={chairs} call={call} onSent={() => { feed.reload(); notify('Complaint sent.'); }} />}
    <section className="panel activity" aria-label={t(owner ? 'Received complaints' : 'Your complaints')}>
      <div className="section-head"><h2>{t(owner ? 'Received complaints' : 'Your complaints')}</h2></div>
      <FeedStatus feed={feed} empty="No complaints yet.">
        <ul className="message-list">{feed.page?.entries.map((entry) => <li key={entry.id}>
          <button type="button" className="complaint-row" aria-haspopup="dialog" onClick={() => setSelected(entry)}>
            <span className="chair-icon"><MessageSquare size={18} aria-hidden="true" /></span>
            <span className="complaint-summary"><strong><bdi>{entry.subject}</bdi></strong>
              <small><ComplaintLocation complaint={entry} owner={owner} /></small>
              <small>{formatDate(entry.createdAt, locale)}</small>
            </span>
            <span className={`status-pill ${entry.replied ? 'green' : 'amber'}`}><i />{t(entry.replied ? 'Replied' : 'Waiting for reply')}</span>
          </button>
        </li>)}</ul>
      </FeedStatus>
    </section>
    {selected && <ComplaintThread key={selected.id} summary={selected} owner={owner} call={call} close={() => setSelected(null)}
      onReply={() => { feed.reload(); notify('Reply sent.'); }} />}
  </>;
}

function AnnouncementList({ entries }) {
  const { locale } = useI18n();
  return <ul className="message-list announcement-list">{entries?.map((entry) => <li key={entry.id}>
    <h3><bdi>{entry.title}</bdi></h3>
    <small className="muted">{formatDate(entry.createdAt, locale)}</small>
    <p dir="auto">{entry.message}</p>
  </li>)}</ul>;
}

export function Announcements({ call, notify }) {
  const { t } = useI18n();
  const feed = useMessageFeed(call, 'listAnnouncements');
  const { send, busy, error } = useSendMessage(call, 'publishAnnouncement', () => {
    feed.reload();
    notify('Announcement published.');
  });
  return <>
    <div className="page-heading"><h1>{t('Announcements')}</h1>
      <Button variant="secondary" onClick={feed.reload} disabled={feed.loadingMore}>{t('Refresh')}</Button>
    </div>
    <section className="panel settings-panel message-compose">
      <h2>{t('New announcement')}</h2>
      <form className="stack-form" onSubmit={send}>
        <label>{t('Title')}<input name="title" dir="auto" maxLength={120} disabled={busy} required /></label>
        <label>{t('Message')}<textarea name="message" dir="auto" rows={4} maxLength={2500} disabled={busy} required /></label>
        <Feedback error>{error}</Feedback>
        <Button type="submit" disabled={busy}><Rocket size={16} aria-hidden="true" />{t(busy ? 'Please wait…' : 'Publish to managers')}</Button>
      </form>
    </section>
    <section className="panel activity" aria-label={t('Published announcements')}>
      <div className="section-head"><h2>{t('Published announcements')}</h2></div>
      <FeedStatus feed={feed} empty="No announcements yet."><AnnouncementList entries={feed.page?.entries} /></FeedStatus>
    </section>
  </>;
}

function AnnouncementDialog({ call, close, onSeen }) {
  const { t } = useI18n();
  const feed = useMessageFeed(call, 'listAnnouncements');
  const [readError, setReadError] = useState('');
  const through = feed.page?.entries[0]?.order;

  useEffect(() => {
    if (!through) return undefined;
    let active = true;
    call('readAnnouncements', { through }).then(({ seen }) => onSeen(seen))
      .catch((cause) => { if (active) setReadError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, onSeen, through]);

  return <Modal title={t('Announcements')} close={close} className="message-dialog">
    <Feedback error>{readError}</Feedback>
    <FeedStatus feed={feed} empty="No announcements yet."><AnnouncementList entries={feed.page?.entries} /></FeedStatus>
  </Modal>;
}

export function AnnouncementRocket({ status, call, open, close, showing }) {
  const { t } = useI18n();
  const [seen, setSeen] = useState(0);
  const onSeen = useCallback((through) => setSeen((current) => Math.max(current, through)), []);
  const unread = status?.latest > Math.max(status?.seen ?? 0, seen);
  return <>
    <button type="button" className="icon-button announcement-rocket" aria-label={t(unread ? 'Unread announcements' : 'Announcements')}
      title={t('Announcements')} aria-haspopup="dialog" onClick={open}>
      <Rocket size={20} aria-hidden="true" />{unread && <span className="announcement-dot" aria-hidden="true" />}
    </button>
    {showing && <AnnouncementDialog call={call} close={close} onSeen={onSeen} />}
  </>;
}
