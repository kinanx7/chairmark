import React, { useEffect, useState } from 'react';
import { Mail, UserRound } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage } from './model';
import { Button, Feedback } from './ui';

export function Advertise({ call }) {
  const { t } = useI18n();
  const [pages, setPages] = useState([null]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const cursor = pages.at(-1);
  const current = result?.cursor === cursor ? result : null;
  const accounts = (current?.accounts ?? []).filter((account) => !account.protected && !account.pendingDeletion);

  useEffect(() => {
    let active = true;
    let loading = false;
    async function load() {
      if (!active || loading || document.hidden) return;
      loading = true;
      try {
        const page = await call('listAccounts', { next: cursor });
        if (active) { setResult({ ...page, cursor }); setError(''); }
      } catch (cause) {
        if (active) setError(callableMessage(cause));
      } finally { loading = false; }
    }
    load();
    const timer = window.setInterval(load, 8000);
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [call, cursor]);

  return <>
    <div className="page-heading"><div><h1>{t('Advertise')}</h1><p>{t('See which accounts have agreed to receive ChairMarks offers.')}</p></div></div>
    <section className="panel activity" aria-label={t('Offer preferences')}>
      <div className="section-head"><h2>{t('Offer preferences')}</h2><Mail size={20} className="muted" aria-hidden="true" /></div>
      <Feedback error>{error}</Feedback>
      {accounts.length ? <ul className="activity-list log-list">{accounts.map((account) => {
        const optedIn = account.receiveOffers === true;
        const status = optedIn ? 'Opted in' : account.receiveOffers === false ? 'Opted out' : 'No consent recorded';
        return <li key={account.uid}>
          <span className="chair-icon"><UserRound size={18} aria-hidden="true" /></span>
          <div className="log-entry-details"><strong><bdi>{account.name || account.email || account.phone}</bdi></strong>
            {account.offerContacts?.length > 0 && <small dir="ltr">{account.offerContacts.join(' · ')}</small>}
          </div>
          <span className={`status-pill ${optedIn ? 'green' : 'red'}`}><i />{t(status)}</span>
        </li>;
      })}</ul> : <p className="empty-state" role="status">{t(current ? 'No accounts on this page.' : 'Loading accounts…')}</p>}
      {(pages.length > 1 || current?.next) && <div className="log-more advertise-pages">
        <Button variant="secondary" disabled={pages.length < 2} onClick={() => setPages((items) => items.slice(0, -1))}>{t('Previous page')}</Button>
        <Button variant="secondary" disabled={!current?.next} onClick={() => setPages((items) => [...items, current.next])}>{t('Next page')}</Button>
      </div>}
    </section>
  </>;
}
