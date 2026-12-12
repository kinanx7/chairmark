import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { onIdTokenChanged, signOut } from 'firebase/auth';
import { BadgePercent, CalendarDays, ClipboardList, Ellipsis, Flag, Gift, LayoutGrid, LogOut, Mail, MessageSquare, Rocket, Star, Store, UserRoundPlus, Users } from 'lucide-react';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/manrope';
import '@fontsource-variable/noto-sans-arabic';
import '@fontsource-variable/noto-sans-bengali';
import '@fontsource-variable/noto-sans-devanagari';
import { auth, liveCall } from './firebase';
import { AuthPage, VerifyEmail } from './signin';
import { clearBarberDraft, submitBarberDraft } from './barber-draft';
import { BarberRequests, PendingBarberApplication } from './barber-requests';
import { BarberTerms } from './barber-terms';
import { Discounts } from './discounts';
import { ChairQrDialog, Owner, OwnerDialog } from './owner';
import { Customer, Manager } from './visits';
import { ShopRatings } from './ratings';
import { Brand, Button, Modal } from './ui';
import { LanguageProvider, useI18n } from './i18n';
import { HomeScreenButton, HomeScreenPrompt, HomeScreenProvider } from './home-screen';
import { ThemeProvider } from './theme';
import { SettingsButton, submitOfferChoice } from './settings';
import './styles.css';

const ChairLog = lazy(() => import('./log').then((module) => ({ default: module.ChairLog })));
const AccountManager = lazy(() => import('./accounts').then((module) => ({ default: module.AccountManager })));
const Advertise = lazy(() => import('./advertise').then((module) => ({ default: module.Advertise })));
const Complaints = lazy(() => import('./communications').then((module) => ({ default: module.Complaints })));
const Announcements = lazy(() => import('./communications').then((module) => ({ default: module.Announcements })));
const CheckInReports = lazy(() => import('./check-in-reports').then((module) => ({ default: module.CheckInReports })));
const AnnouncementRocket = lazy(() => import('./communications').then((module) => ({ default: module.AnnouncementRocket })));
const navigation = {
  overview: { label: 'Overview', icon: LayoutGrid },
  barbers: { label: 'Barbers & chairs', icon: Store },
  ratings: { label: 'Barbershop ratings', icon: Star },
  barberRequests: { label: 'Barber requests', icon: UserRoundPlus },
  discounts: { label: 'Discounts', icon: BadgePercent },
  loyalty: { label: 'Loyalty settings', icon: Gift },
  log: { label: 'Log', icon: ClipboardList },
  reports: { label: 'Reports', icon: Flag },
  accounts: { label: 'Account manager', icon: Users },
  advertise: { label: 'Advertise', icon: Mail },
  complaints: { label: 'Complaints', icon: MessageSquare },
  announcements: { label: 'Announcements and updates', icon: Rocket },
};
const managerNavigation = { overview: { label: 'Visit requests', icon: LayoutGrid }, log: navigation.log, ratings: navigation.ratings, complaints: navigation.complaints };
const pendingManagerNavigation = { overview: managerNavigation.overview };
const customerNavigation = { overview: { label: 'My visits', icon: Gift }, ratings: navigation.ratings };
const roles = { owner: 'Owner', manager: 'Chair manager', customer: 'Customer', applicant: 'Chair manager' };
const shortTabLabels = { 'Barbers & chairs': 'Barbers', 'Barbershop ratings': 'Ratings', 'Visit requests': 'Visits' };

function MobileNavigation({ menu, section, owner, openReports, reportBadge, navigate, openMenu }) {
  const { t } = useI18n();
  const keys = owner ? ['overview', 'barbers', 'reports'] : Object.keys(menu);
  if (keys.length < 2) return null;
  return <nav className="mobile-nav" aria-label={t('Workspace')}>
    {keys.map((key) => {
      const { label, icon: Icon } = menu[key];
      return <button key={key} type="button" className="mobile-tab" aria-label={t(label)}
        aria-current={section === key ? 'page' : undefined} onClick={() => navigate(key)}>
        <span className="mobile-tab-icon">
          <Icon size={21} aria-hidden="true" />
          {key === 'reports' && openReports > 0 && <span className="mobile-tab-count" aria-hidden="true">{reportBadge}</span>}
        </span>
        <span>{t(shortTabLabels[label] ?? label)}</span>
      </button>;
    })}
    {owner && <button type="button" className="mobile-tab" aria-haspopup="dialog" aria-current={!keys.includes(section) ? 'page' : undefined} onClick={openMenu}>
      <span className="mobile-tab-icon"><Ellipsis size={23} aria-hidden="true" /></span><span>{t('More')}</span>
    </button>}
  </nav>;
}

function AccountDetails({ account, name, data, close, logOut }) {
  const { t } = useI18n();
  return <Modal title={t('Account details')} close={close}>
    <dl className="profile-details">
      <div><dt>{t('Full name')}</dt><dd><bdi>{name}</bdi></dd></div>
      <div><dt>{t('Role')}</dt><dd>{t(roles[data.role])}</dd></div>
      {data.role === 'applicant' && <div><dt>{t('Status')}</dt><dd>{t('Pending')}</dd></div>}
      {account.email && <div><dt>{t('Email address')}</dt><dd><bdi dir="ltr">{account.email}</bdi></dd></div>}
      {account.phoneNumber && <div><dt>{t('Mobile number')}</dt><dd><bdi dir="ltr">{account.phoneNumber}</bdi></dd></div>}
      {data.role === 'manager' && <div><dt>{t('Assigned chairs')}</dt><dd><ul>{data.chairs.map((chair) =>
        <li key={chair.id}><bdi>{chair.barberName}</bdi> · <bdi>{chair.name}</bdi></li>)}</ul></dd></div>}
    </dl>
    <div className="modal-actions mobile-signout"><Button variant="secondary" onClick={logOut}><LogOut size={17} />{t('Sign out')}</Button></div>
  </Modal>;
}

function App() {
  const { t, locale, number } = useI18n();
  const [scanCode, setScanCode] = useState(() => new URLSearchParams(location.search).get('chair'));
  const [user, setUser] = useState(undefined);
  const [verificationMessage, setVerificationMessage] = useState(null);
  const [data, setData] = useState(null);
  const [screen, setScreen] = useState('overview');
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const loadVersion = useRef(0);
  const sessionUid = useRef(null);
  const awaitingEmail = Boolean(user?.email && !user.emailVerified);

  useEffect(() => {
    localStorage.removeItem('chairmark-demo-v1');
    return auth ? onIdTokenChanged(auth, (account) => {
      const uid = account?.uid ?? null;
      if (sessionUid.current !== uid) {
        sessionUid.current = uid;
        loadVersion.current++;
        setData(null);
        setScreen('overview');
        setDialog(null);
        setError('');
      }
      setUser(account ? { uid, email: account.email, emailVerified: account.emailVerified, phoneNumber: account.phoneNumber } : null);
    }) : undefined;
  }, []);

  const refresh = useCallback(async () => {
    const version = ++loadVersion.current;
    const uid = auth?.currentUser?.uid;
    let result;
    try {
      await submitBarberDraft(auth?.currentUser, liveCall);
      await submitOfferChoice(auth?.currentUser, liveCall).catch(() => {});
      result = await liveCall('getDashboard');
    }
    catch (cause) {
      if (cause.details?.reason !== 'account-deleted' || uid !== auth?.currentUser?.uid) throw cause;
      await signOut(auth);
      return null;
    }
    if (version === loadVersion.current && uid === auth?.currentUser?.uid) {
      setData(result);
      setError('');
    }
    return result;
  }, []);

  const clearChairLink = useCallback(() => {
    const url = new URL(location.href);
    url.searchParams.delete('chair');
    history.replaceState(history.state, '', url);
    setScanCode(null);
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
    try { await signOut(auth); clearBarberDraft(); setData(null); setDialog(null); setError(''); setVerificationMessage(null); setScreen('overview'); }
    catch (cause) { setNotice(cause.message); }
  }

  const offerHomeScreen = Boolean(auth && user !== undefined && (
    (!user && !scanCode) || (!awaitingEmail && data?.role === 'customer' && data.name)
  ));
  const renderPage = (page) => <>{page}<HomeScreenPrompt enabled={offerHomeScreen} scannedChair={Boolean(scanCode)} openHomepage={clearChairLink} /></>;

  if (!auth) return renderPage(<div className="loading-screen"><Brand /><p role="alert">{t('Set the Firebase web configuration to open ChairMarks.')}</p><SettingsButton /></div>);
  if (user === undefined) return renderPage(<div className="loading-screen"><Brand /><p>{t('Loading ChairMarks…')}</p></div>);
  if (!user) return renderPage(<AuthPage scanCode={scanCode} clearChairLink={clearChairLink} call={liveCall} reportVerification={setVerificationMessage} />);
  if (awaitingEmail) return renderPage(<VerifyEmail account={user} initialMessage={verificationMessage} signOut={logOut} />);
  if (!data) return renderPage(<div className="loading-screen"><Brand />{error ? <>
    <p role="alert">{t(error)}</p><Button onClick={() => refresh().catch((cause) => setError(cause.message))}>{t('Retry')}</Button>
    <Button variant="quiet" onClick={logOut}>{t('Sign out')}</Button>
  </> : <p>{t('Loading your account…')}</p>}<SettingsButton /></div>);

  const activeRole = data.role;
  const owner = activeRole === 'owner';
  const compactWorkspace = owner || activeRole === 'manager';
  const menu = owner ? navigation : activeRole === 'manager' ? managerNavigation : activeRole === 'applicant' ? pendingManagerNavigation : customerNavigation;
  const openReports = data.openCheckInReports ?? 0;
  const reportBadge = openReports >= 100 ? `${number(99)}+` : number(openReports);
  const section = Object.hasOwn(menu, screen) ? screen : 'overview';
  const breadcrumb = menu[section].label;
  const accountName = owner ? 'Kinan Rahal' : data.name || t(roles[activeRole]);
  const initials = accountName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const managerQr = activeRole === 'manager' && dialog?.type === 'manager-qr' && data.chairs.find((chair) => chair.id === dialog.chairId && chair.code);
  const closeDialog = () => setDialog(null);
  const openAccount = () => setDialog({ type: 'account' });
  const date = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'Asia/Riyadh' }).format(new Date());
  const workspace = { owner: 'Owner workspace', manager: 'Manager workspace', customer: 'Customer workspace', applicant: 'Manager workspace' }[activeRole];

  return renderPage(<div className={`shell${activeRole !== 'applicant' ? ' has-mobile-nav' : ''}`}>
    <a className="skip" href="#main">{t('Skip to content')}</a>
    <aside className={`sidebar ${compactWorkspace ? 'workspace-sidebar' : 'visitor-sidebar'}`}>
      <button className="sidebar-brand" type="button" aria-label="ChairMarks" onClick={() => navigate('overview')}><Brand /></button>
      <div className="nav-area">
        <p className="nav-label">{t('WORKSPACE')}</p>
        {compactWorkspace && <label className="chair-select mobile-workspace-selector">
          <span className="sr-only">{t('Workspace')}</span>
          <select value={section} onChange={(event) => navigate(event.target.value)}>
            {Object.entries(menu).map(([key, item]) => <option key={key} value={key}>{t(item.label)}{key === 'reports' && openReports > 0 ? ` (${reportBadge})` : ''}</option>)}
          </select>
        </label>}
        <nav aria-label={t('Workspace')}>
          {Object.entries(menu).map(([key, item]) => <button key={key} type="button" className={`nav-item ${section === key ? 'selected' : ''}`}
            aria-current={section === key ? 'page' : undefined} onClick={() => navigate(key)}><item.icon size={19} />{t(item.label)}
            {key === 'reports' && openReports > 0 && <span className="nav-count">{reportBadge}</span>}
          </button>)}
        </nav>
      </div>
      <div className="sidebar-bottom">
        <div className="account">
          <button type="button" className="avatar" aria-label={t('Account details')} title={t('Account details')} aria-haspopup="dialog" onClick={openAccount}>{initials}</button>
          <div><strong><bdi>{accountName}</bdi></strong><small>{t(roles[activeRole])}{activeRole === 'applicant' && <> · {t('Pending')}</>}</small></div>
          <button type="button" className="icon-button logout" aria-label={t('Sign out')} title={t('Sign out')} onClick={logOut}><LogOut size={17} /></button>
        </div>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <button className="sidebar-brand compact-brand" type="button" aria-label="ChairMarks" onClick={() => navigate('overview')}><Brand /></button>
        <div className="breadcrumb"><span>{t(workspace)}</span><span className="crumb-divider">/</span><strong>{t(breadcrumb)}</strong></div>
        <div className="top-actions">
          <span className="date"><CalendarDays size={16} /> {date}</span>
          {activeRole === 'manager' && <Suspense fallback={null}><AnnouncementRocket key={user.uid} call={liveCall} status={data.announcements}
            open={() => setDialog({ type: 'announcements' })} close={closeDialog} showing={dialog?.type === 'announcements'} /></Suspense>}
          <HomeScreenButton />
          <SettingsButton key={user.uid} receiveOffers={data.receiveOffers} showOffers={data.showOffers} call={liveCall}
            onPreference={owner ? undefined : (preferences) => {
              loadVersion.current++;
              setData((current) => current && { ...current, ...preferences });
            }} />
          <button type="button" className="avatar compact-account" aria-label={t('Account details')} title={t('Account details')}
            aria-haspopup="dialog" onClick={openAccount}>{initials}</button>
        </div>
      </header>
      <main id="main" className="main">
        {error && <p className="feedback error" role="alert">{t(error)}</p>}
        {owner && section === 'barberRequests' && <BarberRequests barbers={data.barbers} call={liveCall} refresh={refresh} notify={setNotice} />}
        {section === 'ratings' && <ShopRatings call={liveCall} refresh={refresh} notify={setNotice} owner={owner}
          chairDetails={activeRole === 'manager'} canBook={activeRole === 'customer' && Boolean(data.name)} />}
        {owner && section === 'discounts' && <Discounts barbers={data.barbers} monthlyPrice={data.monthlyPriceHalalas}
          call={liveCall} notify={setNotice} refresh={refresh} />}
        {section === 'log' && <Suspense fallback={<p role="status">{t('Loading chair history…')}</p>}><ChairLog key={activeRole} call={liveCall} owner={owner} notify={setNotice} /></Suspense>}
        {owner && section === 'reports' && <Suspense fallback={<p role="status">{t('Loading reports…')}</p>}><CheckInReports
          call={liveCall} refresh={refresh} notify={setNotice} openCount={openReports} /></Suspense>}
        {owner && section === 'accounts' && <Suspense fallback={<p role="status">{t('Loading accounts…')}</p>}><AccountManager call={liveCall} notify={setNotice} /></Suspense>}
        {owner && section === 'advertise' && <Suspense fallback={<p role="status">{t('Loading accounts…')}</p>}><Advertise call={liveCall} /></Suspense>}
        {(section === 'complaints' || section === 'announcements') && <Suspense fallback={<p role="status">{t('Loading messages…')}</p>}>
          {section === 'complaints' ? <Complaints key={activeRole} owner={owner} chairs={data.chairs} call={liveCall} notify={setNotice} /> :
            <Announcements call={liveCall} notify={setNotice} />}
        </Suspense>}
        {owner && ['overview', 'barbers', 'loyalty'].includes(section) && <Owner data={data} screen={section} setScreen={navigate} open={setDialog} call={liveCall} refresh={refresh} notify={setNotice} />}
        {activeRole === 'manager' && section === 'overview' && <Manager key={user.uid} data={data} call={liveCall} refresh={refresh} notify={setNotice} showDiscounts={!dialog}
          showQr={(chairId) => setDialog({ type: 'manager-qr', chairId })} />}
        {activeRole === 'customer' && section === 'overview' && <Customer data={data} code={scanCode} clearChairLink={clearChairLink}
          call={liveCall} refresh={refresh} notify={setNotice} />}
        {activeRole === 'applicant' && <PendingBarberApplication application={data.application} refresh={refresh} />}
      </main>
    </div>
    <MobileNavigation menu={menu} section={section} owner={owner} openReports={openReports} reportBadge={reportBadge}
      navigate={navigate} openMenu={() => setDialog({ type: 'workspace-menu' })} />
    {dialog?.type === 'account' && <AccountDetails account={user} name={accountName} data={data} close={closeDialog} logOut={logOut} />}
    {owner && dialog?.type === 'workspace-menu' && <Modal title={t('Workspace')} className="workspace-menu" close={closeDialog}>
      <nav aria-label={t('Workspace')}>
        {Object.entries(menu).map(([key, item]) => <button key={key} type="button" className={`nav-item ${section === key ? 'selected' : ''}`}
          aria-current={section === key ? 'page' : undefined} onClick={() => { closeDialog(); navigate(key); }}>
          <item.icon size={19} aria-hidden="true" />{t(item.label)}
          {key === 'reports' && openReports > 0 && <span className="nav-count">{reportBadge}</span>}
        </button>)}
      </nav>
    </Modal>}
    {managerQr && <ChairQrDialog shop={{ name: managerQr.barberName }} chair={managerQr} close={closeDialog} />}
    {owner && dialog && !['account', 'manager-qr', 'workspace-menu'].includes(dialog.type) &&
      <OwnerDialog dialog={dialog} monthlyPrice={data.monthlyPriceHalalas} close={closeDialog} call={liveCall} refresh={refresh} notify={setNotice} />}
    {notice && <div role="status" className="toast">{t(notice)}</div>}
  </div>);
}

const page = new URLSearchParams(location.search).get('terms') === 'barber' ? <BarberTerms /> : <HomeScreenProvider><App /></HomeScreenProvider>;
createRoot(document.getElementById('root')).render(<LanguageProvider><ThemeProvider>{page}</ThemeProvider></LanguageProvider>);
