import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Rocket, Send, Trash2 } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage, formatDate } from './model';
import { Button, ConfirmAction, Feedback, Modal } from './ui';

function useMessageFeed(call, endpoint, { status, poll = false } = {}) {
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [version, setVersion] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    let active = true;
    call(endpoint, { status }).then((result) => { if (active) { setPage(result); setError(''); } })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, endpoint, status, version]);

  useEffect(() => {
    if (!poll || hasEarlier || loadingMore) return undefined;
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      try {
        const result = await call(endpoint);
        if (active) { setPage(result); setError(''); }
      } catch {
        // Keep the current list available if a background refresh fails.
      } finally { pending = false; }
    }
    const timer = window.setInterval(refresh, 20000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [call, endpoint, poll, hasEarlier, loadingMore, version]);

  async function loadMore() {
    const currentGeneration = generation.current;
    setLoadingMore(true);
    setError('');
    try {
      const next = await call(endpoint, { status, before: page.before });
      if (currentGeneration === generation.current) {
        setHasEarlier(true);
        setPage((current) => ({ ...next, entries: [...current.entries, ...next.entries] }));
      }
    } catch (cause) {
      if (currentGeneration === generation.current) setError(callableMessage(cause));
    } finally {
      if (currentGeneration === generation.current) setLoadingMore(false);
    }
  }

  const reload = useCallback(() => {
    generation.current++;
    setLoadingMore(false);
    setHasEarlier(false);
    setPage(null);
    setError('');
    setVersion((current) => current + 1);
  }, []);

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

function ComplaintStatus({ solved }) {
  const { t } = useI18n();
  return <span className={`status-pill ${solved ? 'green' : 'amber'}`}><i />{t(solved ? 'Solved' : 'Waiting for solution')}</span>;
}

function ComplaintThread({ summary, owner, call, close, onChange }) {
  const { t, locale } = useI18n();
  const [thread, setThread] = useState(null);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [changing, setChanging] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reply, setReply] = useState('');
  const { send, busy, error } = useSendMessage(call, 'replyToComplaint', () => {
    setReply('');
    setVersion((current) => current + 1);
    onChange('Reply sent.');
  });

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await call('getComplaint', { complaintId: summary.id });
        if (active) { setThread(result); setLoadError(''); }
      } catch (cause) {
        if (!active) return;
        if (cause.code === 'functions/not-found') onChange('This complaint could not be found.', true);
        else setLoadError(callableMessage(cause));
      }
    }
    load();
    const timer = owner ? null : window.setInterval(() => {
      if (document.visibilityState !== 'hidden') load();
    }, 20000);
    return () => { active = false; window.clearInterval(timer); };
  }, [call, summary.id, version, owner, onChange]);

  async function changeStatus() {
    setChanging(true);
    setActionError('');
    try {
      const { solved } = await call('setComplaintStatus', { complaintId: summary.id, solved: !thread.solved });
      setThread((current) => ({ ...current, solved }));
      onChange(solved ? 'Complaint marked as solved.' : 'Complaint reopened.');
    } catch (cause) {
      if (cause.code === 'functions/not-found') onChange('This complaint could not be found.', true);
      else setActionError(callableMessage(cause));
    } finally { setChanging(false); }
  }

  if (deleting) return <ConfirmAction title="Delete complaint" action="Delete complaint"
    message="Permanently delete this complaint and its replies for you and the chair manager?"
    close={() => setDeleting(false)} confirm={async () => {
      await call('deleteComplaint', { complaintId: summary.id });
      onChange('Complaint deleted.', true);
    }}><p><bdi>{summary.subject}</bdi></p></ConfirmAction>;

  return <Modal title={<bdi>{summary.subject}</bdi>} close={() => { if (!busy && !changing) close(); }} className="message-dialog">
    <div className="complaint-meta"><p className="muted"><ComplaintLocation complaint={summary} owner={owner} /></p>
      <ComplaintStatus solved={thread?.solved ?? summary.solved} /></div>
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
        <label>{t('Reply')}<textarea name="message" dir="auto" rows={3} maxLength={2500} value={reply}
          onChange={(event) => setReply(event.target.value)} disabled={busy || changing} required /></label>
        <Feedback error>{error}</Feedback>
        <div className="modal-actions"><Button type="submit" disabled={busy || changing}>{t(busy ? 'Please wait…' : 'Send reply')}</Button></div>
      </form>}
      {owner && <div className="complaint-controls">
        <Feedback error>{actionError}</Feedback>
        <Button variant="secondary" onClick={changeStatus} disabled={busy || changing}>
          {t(changing ? 'Please wait…' : thread.solved ? 'Reopen complaint' : 'Mark as solved')}
        </Button>
        <Button variant="danger" onClick={() => setDeleting(true)} disabled={busy || changing}><Trash2 size={16} aria-hidden="true" />{t('Delete complaint')}</Button>
      </div>}
    </> : !loadError && <p role="status">{t('Loading messages…')}</p>}
  </Modal>;
}

export function Complaints({ owner, chairs, call, notify }) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState('all');
  const feed = useMessageFeed(call, 'listComplaints', { status, poll: !owner });
  const [selected, setSelected] = useState(null);
  const onChange = useCallback((message, close = false) => {
    if (close) setSelected(null);
    feed.reload();
    notify(message);
  }, [feed.reload, notify]);
  return <>
    <div className="page-heading"><h1>{t('Complaints')}</h1>
      <Button variant="secondary" onClick={feed.reload} disabled={feed.loadingMore}>{t('Refresh')}</Button>
    </div>
    {!owner && <ComplaintForm chairs={chairs} call={call} onSent={() => { feed.reload(); notify('Complaint sent.'); }} />}
    <section className="panel activity" aria-label={t(owner ? 'Received complaints' : 'Your complaints')}>
      <div className="section-head complaint-heading"><h2>{t(owner ? 'Received complaints' : 'Your complaints')}</h2>
        {owner && <label className="complaint-filter">{t('Filter by status')}<select value={status} onChange={(event) => {
          setStatus(event.target.value);
          feed.reload();
        }}>
          <option value="all">{t('All complaints')}</option>
          <option value="waiting">{t('Waiting for solution')}</option>
          <option value="solved">{t('Solved')}</option>
        </select></label>}
      </div>
      <FeedStatus feed={feed} empty={status === 'all' ? 'No complaints yet.' : 'No complaints with this status.'}>
        <ul className="message-list">{feed.page?.entries.map((entry) => <li key={entry.id}>
          <button type="button" className="complaint-row" aria-haspopup="dialog" onClick={() => setSelected(entry)}>
            <span className="chair-icon"><MessageSquare size={18} aria-hidden="true" /></span>
            <span className="complaint-summary"><strong><bdi>{entry.subject}</bdi></strong>
              <small><ComplaintLocation complaint={entry} owner={owner} /></small>
              <small>{formatDate(entry.createdAt, locale)}</small>
            </span>
            <ComplaintStatus solved={entry.solved} />
          </button>
        </li>)}</ul>
      </FeedStatus>
    </section>
    {selected && <ComplaintThread key={selected.id} summary={selected} owner={owner} call={call} close={() => setSelected(null)} onChange={onChange} />}
  </>;
}

function AnnouncementList({ entries, onDelete }) {
  const { t, locale } = useI18n();
  return <ul className="message-list announcement-list">{entries?.map((entry) => <li key={entry.id}>
    <div className="announcement-list-heading">
      <div><h3><bdi>{entry.title}</bdi></h3><small className="muted">{formatDate(entry.createdAt, locale)}</small></div>
      {onDelete && <Button variant="danger-quiet" onClick={() => onDelete(entry)}>
        <Trash2 size={16} aria-hidden="true" />{t('Delete announcement')}
      </Button>}
    </div>
    <p dir="auto">{entry.message}</p>
  </li>)}</ul>;
}

export function Announcements({ call, notify }) {
  const { t } = useI18n();
  const feed = useMessageFeed(call, 'listAnnouncements');
  const [deleting, setDeleting] = useState(null);
  const { send, busy, error } = useSendMessage(call, 'publishAnnouncement', () => {
    feed.reload();
    notify('Announcement published.');
  });
  return <>
    <div className="page-heading"><h1>{t('Announcements and updates')}</h1>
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
      <FeedStatus feed={feed} empty="No announcements yet."><AnnouncementList entries={feed.page?.entries} onDelete={setDeleting} /></FeedStatus>
    </section>
    {deleting && <ConfirmAction title="Delete announcement" action="Delete announcement"
      message="Permanently delete this announcement for everyone?"
      close={() => setDeleting(null)} confirm={async () => {
        await call('deleteAnnouncement', { announcementId: deleting.id });
        setDeleting(null);
        feed.reload();
        notify('Announcement deleted.');
      }}><p><bdi>{deleting.title}</bdi></p></ConfirmAction>}
  </>;
}

function AnnouncementDialog({ call, close, onSeen, revision }) {
  const { t } = useI18n();
  const feed = useMessageFeed(call, 'listAnnouncements');
  const [readError, setReadError] = useState('');
  const displayedRevision = useRef(revision);
  const through = feed.page?.entries[0]?.order;

  useEffect(() => {
    if (displayedRevision.current === revision) return;
    displayedRevision.current = revision;
    feed.reload();
  }, [feed.reload, revision]);

  useEffect(() => {
    if (!through) return undefined;
    let active = true;
    call('readAnnouncements', { through }).then(({ seen }) => onSeen(seen))
      .catch((cause) => { if (active) setReadError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, onSeen, through]);

  return <Modal title={t('Announcements and updates')} close={close} className="message-dialog">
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
    <button type="button" className="icon-button announcement-rocket" aria-label={t(unread ? 'Unread announcements and updates' : 'Announcements and updates')}
      title={t('Announcements and updates')} aria-haspopup="dialog" onClick={open}>
      <Rocket size={20} aria-hidden="true" />{unread && <span className="announcement-dot" aria-hidden="true" />}
    </button>
    {showing && <AnnouncementDialog call={call} close={close} onSeen={onSeen} revision={status?.revision} />}
  </>;
}
