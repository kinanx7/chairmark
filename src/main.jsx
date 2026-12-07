import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { onIdTokenChanged, signOut } from 'firebase/auth';
import { CalendarDays, Gift, LayoutGrid, LogOut, Scissors, Store } from 'lucide-react';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/manrope';
import '@fontsource-variable/noto-sans-arabic';
import '@fontsource-variable/noto-sans-bengali';
import { auth, liveCall } from './firebase';
import { AuthPage, VerifyEmail } from './signin';
import { Owner, OwnerDialog } from './owner';
import { Customer, Manager } from './visits';
import { Brand, Button } from './ui';
import { LanguageProvider, LanguageSelect, useI18n } from './i18n';
import './styles.css';

const scanCode = new URLSearchParams(location.search).get('chair');
const navigation = {
  overview: { label: 'Overview', icon: LayoutGrid },
  barbers: { label: 'Barbers & chairs', icon: Store },
  loyalty: { label: 'Loyalty settings', icon: Gift },
};
const roles = { owner: 'Owner', manager: 'Chair manager', customer: 'Customer' };

function App() {
  const { t, locale } = useI18n();
  const [user, setUser] = useState(undefined);
  const [verificationMessage, setVerificationMessage] = useState(null);
  const [data, setData] = useState(null);
  const [screen, setScreen] = useState('overview');
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loadVersion = useRef(0);
  const awaitingEmail = Boolean(user?.email && !user.emailVerified);

  useEffect(() => {
    localStorage.removeItem('chairmark-demo-v1');
    return auth ? onIdTokenChanged(auth, (account) => setUser(account ? {
      uid: account.uid, email: account.email, emailVerified: account.emailVerified,
    } : null)) : undefined;
  }, []);

  const refresh = useCallback(async () => {
    const version = ++loadVersion.current;
    const uid = auth?.currentUser?.uid;
    const result = await liveCall('getDashboard');
    if (version === loadVersion.current && uid === auth?.currentUser?.uid) {
      setData(result);
      setError('');
    }
    return result;
  }, []);

  useEffect(() => {
    if (!user || awaitingEmail) return undefined;
    let active = true;
    let loading = false;
    async function load() {
      if (!active || loading || document.visibilityState === 'hidden') return;
      loading = true;
      try {
        await refresh();
      } catch (cause) {
        if (active) setError(cause.message);
      } finally { loading = false; }
    }
    load();
    const interval = window.setInterval(load, 20000);
    document.addEventListener('visibilitychange', load);
    return () => { active = false; clearInterval(interval); document.removeEventListener('visibilitychange', load); };
  }, [user, awaitingEmail, refresh]);

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timeout);
  }, [notice]);

  function navigate(nextScreen) {
    setScreen(nextScreen);
    window.scrollTo(0, 0);
  }

  async function logOut() {
    try { await signOut(auth); setData(null); setDialog(null); setError(''); setVerificationMessage(null); setScreen('overview'); }
    catch (cause) { setNotice(cause.message); }
  }

  if (!auth) return <div className="loading-screen"><Brand /><p role="alert">{t('Set the Firebase web configuration to open ChairMark.')}</p><LanguageSelect /></div>;
  if (user === undefined) return <div className="loading-screen"><Brand /><p>{t('Loading ChairMark…')}</p></div>;
  if (!user) return <AuthPage scanCode={scanCode} call={liveCall} reportVerification={setVerificationMessage} />;
  if (awaitingEmail) return <VerifyEmail account={user} initialMessage={verificationMessage} signOut={logOut} />;
  if (!data) return <div className="loading-screen"><Brand />{error ? <>
    <p role="alert">{t(error)}</p><Button onClick={() => refresh().catch((cause) => setError(cause.message))}>{t('Retry')}</Button>
    <Button variant="quiet" onClick={logOut}>{t('Sign out')}</Button>
  </> : <p>{t('Loading your account…')}</p>}<LanguageSelect /></div>;

  const activeRole = data.role;
  const breadcrumb = activeRole === 'owner' ? navigation[screen].label : activeRole === 'manager' ? 'Visit requests' : 'My visits';
  const owner = activeRole === 'owner';
  const initials = owner ? 'KR' : (data.name || roles[activeRole]).split(' ').slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const date = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh' }).format(new Date());
  const workspace = { owner: 'Owner workspace', manager: 'Manager workspace', customer: 'Customer workspace' }[activeRole];

  return <div className="shell">
    <a className="skip" href="#main">{t('Skip to content')}</a>
    <aside className={`sidebar${owner ? '' : ' single-section'}`}>
      <div className="sidebar-brand"><Brand /></div>
      <div className="nav-area">
        <p className="nav-label">{t('WORKSPACE')}</p>
        <nav aria-label={t('Workspace')}>
          {owner ? Object.entries(navigation).map(([key, item]) => <button key={key} type="button" className={`nav-item ${screen === key ? 'selected' : ''}`}
            aria-current={screen === key ? 'page' : undefined} onClick={() => navigate(key)}><item.icon size={19} />{t(item.label)}</button>) :
            <span className="nav-item selected" aria-current="page">{activeRole === 'manager' ? <LayoutGrid size={19} /> : <Gift size={19} />}{t(breadcrumb)}</span>}
        </nav>
      </div>
      <div className="sidebar-bottom">
        <div className="account">
          <span className="avatar">{initials}</span>
          <div><strong><bdi>{owner ? 'Kinan Rahal' : data.name || t(roles[activeRole])}</bdi></strong><small>{t(roles[activeRole])}</small></div>
          <button type="button" className="icon-button logout" aria-label={t('Sign out')} title={t('Sign out')} onClick={logOut}><LogOut size={17} /></button>
        </div>
      </div>
    </aside>
    <div className={`workspace${owner ? '' : ' single-section'}`}>
      <header className="topbar">
        <div className="breadcrumb"><span>{t(workspace)}</span><span className="crumb-divider">/</span><strong>{t(breadcrumb)}</strong></div>
        <div className="top-actions">
          <span className="date"><CalendarDays size={16} /> {date}</span>
          <LanguageSelect />
        </div>
      </header>
      <main id="main" className="main">
        {error && <p className="feedback error" role="alert">{t(error)}</p>}
        {owner && <Owner data={data} screen={screen} setScreen={navigate} open={setDialog} date={date} call={liveCall} refresh={refresh} notify={setNotice} />}
        {activeRole === 'manager' && <Manager data={data} call={liveCall} refresh={refresh} notify={setNotice} />}
        {activeRole === 'customer' && <Customer data={data} code={scanCode} call={liveCall} refresh={refresh} notify={setNotice} />}
        <footer className="main-footer"><Scissors size={14} /> <span>ChairMark</span><span className="footer-divider" /> {t('Barber loyalty')}</footer>
      </main>
    </div>
    {dialog && <OwnerDialog dialog={dialog} close={() => setDialog(null)} call={liveCall} refresh={refresh} notify={setNotice} />}
    {notice && <div role="status" className="toast">{t(notice)}</div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<LanguageProvider><App /></LanguageProvider>);
