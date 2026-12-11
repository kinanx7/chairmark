import React, { useEffect, useState } from 'react';
import { RotateCcw, Search, Trash2, UserRound } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage } from './model';
import { Button, ConfirmAction, Feedback } from './ui';

const roles = { owner: 'Owner', manager: 'Chair manager', customer: 'Customer', applicant: 'Pending barber' };

export function AccountManager({ call, notify }) {
  const { t } = useI18n();
  const [page, setPage] = useState(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [action, setAction] = useState(null);

  useEffect(() => {
    let active = true;
    call('listAccounts', { query }).then((result) => { if (active) setPage(result); })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, query, version]);

  function refresh() {
    setError('');
    setPage(null);
    setVersion((current) => current + 1);
  }

  function submitSearch(event) {
    event.preventDefault();
    setQuery(search.trim());
    refresh();
  }

  function clearSearch() {
    setSearch('');
    setQuery('');
    refresh();
  }

  async function loadMore() {
    setError('');
    setLoading(true);
    try {
      const next = await call('listAccounts', { next: page.next, query });
      setPage((current) => current === page ? { ...next, accounts: [...page.accounts, ...next.accounts] } : current);
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setLoading(false); }
  }

  async function confirm() {
    const removing = action.type === 'delete';
    await call(removing ? 'deleteAccount' : 'resetAccountRole', { uid: action.account.uid });
    setAction(null);
    notify(removing ? 'Account deleted.' : 'Role reset to Customer.');
    refresh();
  }

  return <>
    <div className="page-heading"><div><h1>{t('Account manager')}</h1><p>{t('Manage registered customer and chair manager accounts.')}</p></div>
      <Button variant="secondary" onClick={refresh} disabled={loading}>{t('Refresh')}</Button>
    </div>
    <section className="panel activity" aria-label={t('Registered accounts')}>
      <form className="account-search" role="search" aria-label={t('Search accounts')} onSubmit={submitSearch}>
        <label className="search">
          <Search size={17} aria-hidden="true" />
          <span className="sr-only">{t('Search by name, email, or phone')}</span>
          <input type="search" dir="auto" maxLength={128} value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder={t('Search by name, email, or phone')} />
        </label>
        <Button type="submit" variant="secondary" disabled={loading}>{t('Search accounts')}</Button>
        {query && <Button variant="quiet" onClick={clearSearch} disabled={loading}>{t('Clear search')}</Button>}
      </form>
      <Feedback error>{error}</Feedback>
      {page?.accounts.length ? <ul className="activity-list log-list" aria-label={t('Registered accounts')}>
        {page.accounts.map((account) => <li key={account.uid}>
          <span className="chair-icon"><UserRound size={18} aria-hidden="true" /></span>
          <div className="log-entry-details"><strong><bdi>{account.name || t('Unnamed account')}</bdi></strong>
            {account.email && <small><bdi dir="ltr">{account.email}</bdi></small>}
            {account.phone && <small><bdi dir="ltr">{account.phone}</bdi></small>}
          </div>
          <div className="log-entry-actions">
            <span className={`status-pill ${account.pendingDeletion ? 'red' : 'neutral'}`}><i />{t(account.pendingDeletion ? 'Deletion pending' : roles[account.role])}</span>
            {!account.protected && <>
              {['manager', 'applicant'].includes(account.role) && !account.pendingDeletion && <Button variant="secondary" onClick={() => setAction({ type: 'reset', account })}>
                <RotateCcw size={16} aria-hidden="true" />{t('Reset role')}
              </Button>}
              <Button variant="danger-quiet" onClick={() => setAction({ type: 'delete', account })}>
                <Trash2 size={16} aria-hidden="true" />{t('Delete account')}
              </Button>
            </>}
          </div>
        </li>)}
      </ul> : !error && <p className="empty-state" role="status">{t(!page ? 'Loading accounts…' : !query ? 'No registered accounts.' :
        page.next ? 'No matches yet. Search more accounts to continue.' : 'No matching accounts.')}</p>}
      {page?.next && <div className="log-more"><Button variant="secondary" onClick={loadMore} disabled={loading}>
        {t(loading ? 'Please wait…' : query ? 'Search more accounts' : 'Load more accounts')}
      </Button></div>}
    </section>
    {action && <ConfirmAction title={action.type === 'delete' ? 'Delete account' : 'Reset role'} action={action.type === 'delete' ? 'Delete account' : 'Reset role'}
      message={action.type === 'delete' ? 'This deletes the account and its loyalty balance, releases upcoming bookings, and removes their name and contact details from past logs. They can sign up again with the same email or phone number.' :
        'Remove this account’s chair assignments and return it to customer access?'} confirm={confirm} close={() => setAction(null)}>
      <p className="muted"><bdi>{action.account.name || action.account.email || action.account.phone || t('Unnamed account')}</bdi>
        {action.account.name && (action.account.email || action.account.phone) && <> · <bdi dir="ltr">{action.account.email || action.account.phone}</bdi></>}
      </p>
    </ConfirmAction>}
  </>;
}
