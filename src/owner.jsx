import React, { Fragment, useEffect, useRef, useState } from 'react';
import { Armchair, BadgePercent, CalendarDays, Camera, Check, ChevronDown, ChevronRight, CirclePause, ClipboardCheck, ClipboardList, ClipboardPaste, Clock3, Copy, Download, ExternalLink, Flag, Gift, Pencil, Plus, Printer, QrCode, Scissors, Search, Store, Trash2, UserRound } from 'lucide-react';
import { subscriptionCycleDays } from '../functions/subscription';
import { maxImportedShops, maxShopAddressLength, parseShopImport } from '../functions/shop-import';
import { DiscountEditor, DiscountRate } from './discounts';
import { callableMessage, chairIsPaused, chairLink, formatDate, formatRiyals, normalizePhone } from './model';
import { Brand, Button, Feedback, Modal, PhoneInput } from './ui';
import { useI18n } from './i18n';

const statuses = {
  active: { label: 'Active', className: 'green' },
  partial: { label: 'Setup needed', className: 'amber' },
  partiallySuspended: { label: 'Some chairs suspended', className: 'amber' },
  suspended: { label: 'Suspended', className: 'red' },
  empty: { label: 'No chairs', className: 'neutral' },
};

function barberStatus(chairs, now) {
  if (!chairs.length) return statuses.empty;
  const suspended = chairs.filter((chair) => chairIsPaused(chair, now)).length;
  if (suspended === chairs.length) return statuses.suspended;
  if (suspended) return statuses.partiallySuspended;
  return chairs.every((chair) => chair.managerPhone || chair.managerEmail) ? statuses.active : statuses.partial;
}

function OverviewMetric({ icon: Icon, label, value, detail, attention = false }) {
  const { t, number } = useI18n();
  return <div className={`overview-metric${attention ? ' needs-attention' : ''}`}>
    <dt><span className="overview-metric-icon"><Icon size={18} aria-hidden="true" /></span>{t(label)}</dt>
    <dd><strong>{number(value)}</strong>{detail && <small>{detail}</small>}</dd>
  </div>;
}

function LoyaltyCard({ threshold, onEdit }) {
  const { t, number } = useI18n();
  return <section className="loyalty-card" aria-labelledby="overview-loyalty">
    <div className="loyalty-card-heading">
      <span className="metric-icon"><Gift size={19} aria-hidden="true" /></span>
      <h2 id="overview-loyalty">{t('Default reward target')}</h2>
    </div>
    <p>{t('New chairs start with this target. Set a different target on any chair.')}</p>
    <div className="loyalty-preview"><strong>{number(threshold)}</strong><span>{t('visits per reward')}</span></div>
    <Button variant="secondary" onClick={onEdit}><Pencil size={15} aria-hidden="true" />{t('Edit reward rule')}</Button>
  </section>;
}

function ChairRow({ shop, chair, now, monthlyPrice, open, call, refresh, notify }) {
  const { t, number, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const payment = useRef(null);
  const daysLeft = Math.max(0, Math.ceil(((chair.paidUntil ?? 0) - now) / 86_400_000));
  const suspended = chairIsPaused(chair, now);
  const paid = daysLeft > 0 && !suspended;
  const onTrial = chair.trialUntil > now && !suspended;

  async function markPaid() {
    setBusy(true);
    setError('');
    try {
      payment.current ??= crypto.randomUUID();
      await call('payChairSubscription', { barberId: shop.id, chairId: chair.id, requestId: payment.current });
      payment.current = null;
      notify('Chair subscription renewed for 30 days.');
      try { await refresh(); } catch { notify('Saved. Refresh the page to see the update.'); }
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  const payLabel = t('Record 30-day payment for {name}', { name: chair.name });
  const expiry = chair.paidUntil ? formatDate(chair.paidUntil, locale) : null;
  return <div className="chair-row" role="group" aria-label={chair.name}>
    <div className="chair-row-info">
      <span className="chair-icon"><Armchair size={19} /></span>
      <div className="chair-details"><div className="chair-served"><strong><bdi>{chair.name}</bdi></strong>
        {chair.customersServed != null && <span className="status-pill">{t(chair.customersServed === 1 ? '{count} customer served' : '{count} customers served',
          { count: number(chair.customersServed) })}</span>}</div>
        <small>{chair.managerName ? <><bdi>{chair.managerName}</bdi> · <bdi dir="ltr">{chair.managerEmail || chair.managerPhone}</bdi></> : t('No manager assigned')}</small></div>
      {suspended && <span className="status-pill red"><i />{t('Suspended')}</span>}
      {onTrial && <span className="status-pill green"><i />{t('Free trial active')}</span>}
      <span className="chair-reward"><Gift size={15} />{t(chair.visitsPerReward === 1 ? '{count} visit per reward' : '{count} visits per reward', {
        count: number(chair.visitsPerReward),
      })}</span>
    </div>
    <div className="chair-row-actions">
      <div className="chair-buttons">
        <DiscountRate monthlyPrice={monthlyPrice} percent={chair.subscriptionDiscount?.percent} />
        <Button variant={paid ? 'paid' : onTrial ? 'secondary' : 'danger'} disabled={busy} title={payLabel} onClick={markPaid}>
          {paid ? <Check size={16} /> : <CalendarDays size={16} />}{t(busy ? 'Saving…' : paid ? 'Paid' : onTrial ? 'Mark paid' : 'Awaiting payment')}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => open({ type: 'subscription', shop, chair })}>{t('Set days')}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => open({ type: 'trial', shop, chair })}>
          <Gift size={16} aria-hidden="true" />{t('Apply free trial')}
        </Button>
        {onTrial && <small className="subscription-expiry">{t('Trial ends {date}', { date: formatDate(chair.trialUntil, locale) })}</small>}
        {paid && <small className="subscription-expiry" title={t('Expires {date}', { date: expiry })}>
          {t(daysLeft === 1 ? '{count} day left' : '{count} days left', { count: number(daysLeft) })}
        </small>}
        {!suspended && <Button variant="danger-quiet" disabled={busy} onClick={() => open({ type: 'suspend', shop, chair })}>
          <CirclePause size={16} />{t('Suspend')}
        </Button>}
      </div>
      <div className="chair-buttons">
        <Button variant="quiet" onClick={() => open({ type: 'chair', shop, chair })}><UserRound size={16} />{t('Edit chair')}</Button>
        <Button variant="secondary" onClick={() => open({ type: 'qr', shop, chair })}><QrCode size={16} />{t('QR code')}</Button>
        <Button variant="danger-quiet" onClick={() => open({ type: 'delete-chair', shop, chair })}><Trash2 size={16} />{t('Delete chair')}</Button>
      </div>
    </div>
    {chair.lastPayment?.amountHalalas != null && <small className="muted">
      {t('Last payment recorded: {amount}', { amount: formatRiyals(chair.lastPayment.amountHalalas, locale) })}
    </small>}
    <Feedback error>{error}</Feedback>
  </div>;
}

function Directory({ barbers, threshold, monthlyPrice, open, full, call, refresh, notify }) {
  const { t, number } = useI18n();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [, tickClock] = useState(0);
  const now = Date.now();
  const filtered = barbers.filter((shop) => `${shop.name} ${shop.area}`.toLowerCase().includes(query.trim().toLowerCase()));
  useEffect(() => {
    const timer = setInterval(() => tickClock((tick) => tick + 1), 5000);
    return () => clearInterval(timer);
  }, []);
  return <section className="directory panel" aria-labelledby="directory-heading">
    <div className="section-head">
      <div><h2 id="directory-heading">{t(full ? 'Barber directory' : 'Barbers & chairs')}</h2><p>{t('Manage your locations, chairs, and managers.')}</p></div>
      <div className="directory-actions">
        <label className="search"><Search size={17} /><input type="search" aria-label={t('Search barbers')} placeholder={t('Search barbers')} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {full && <Button onClick={() => open({ type: 'barber' })}><Plus size={18} aria-hidden="true" />{t('Add barber')}</Button>}
      </div>
    </div>
    <div className="directory-scroll">
      <table>
        <thead><tr><th scope="col">{t('Barber')}</th><th scope="col">{t('Chairs')}</th><th scope="col">{t('Status')}</th><th scope="col"><span className="sr-only">{t('Actions')}</span></th></tr></thead>
        <tbody>
          {filtered.map((shop, index) => {
            const status = barberStatus(shop.chairs, now);
            const show = expanded === shop.id;
            return <Fragment key={shop.id}>
              <tr className={`directory-shop${show ? ' expanded' : ''}`}>
                <th scope="row"><button type="button" className="shop-button" aria-expanded={show} onClick={() => setExpanded(show ? null : shop.id)}>
                  <span className={`shop-icon tint-${index % 3}`}><Scissors size={18} /></span>
                  <span className="shop-name"><strong><bdi>{shop.name}</bdi></strong>{shop.area && <small><bdi>{shop.area}</bdi></small>}
                    <span className="shop-mobile-meta">
                      <span className="chair-count"><Armchair size={15} aria-hidden="true" />{number(shop.chairs.length)} <span className="sr-only">{t('Chairs')}</span></span>
                      <span className={`status-pill ${status.className}`}><i />{t(status.label)}</span>
                    </span>
                  </span>
                </button></th>
                <td className="directory-desktop-meta"><span className="chair-count"><Armchair size={16} />{number(shop.chairs.length)}</span></td>
                <td className="directory-desktop-meta"><span className={`status-pill ${status.className}`}><i />{t(status.label)}</span></td>
                <td><button className="icon-button row-arrow" aria-label={t(show ? 'Hide chairs for {name}' : 'Show chairs for {name}', { name: shop.name })} aria-expanded={show} type="button" onClick={() => setExpanded(show ? null : shop.id)}>
                  {show ? <ChevronDown size={19} /> : <ChevronRight size={19} />}</button></td>
              </tr>
              {show && <tr className="detail-row"><td colSpan={4}>
                <div className="chair-list">
                  <div className="chair-list-heading"><strong>{t('Chairs at {name}', { name: shop.name })}</strong>
                    <div className="chair-buttons">
                      <Button variant="secondary" onClick={() => open({ type: 'chair', shop, threshold })}><Plus size={16} />{t('Add chair')}</Button>
                      <Button variant="danger-quiet" onClick={() => open({ type: 'delete-barber', shop })}><Trash2 size={16} />{t('Delete barber')}</Button>
                    </div>
                  </div>
                  {shop.chairs.length ? shop.chairs.map((chair) => <ChairRow key={chair.id} shop={shop} chair={chair} now={now} monthlyPrice={monthlyPrice}
                    open={open} call={call} refresh={refresh} notify={notify} />) : <p className="muted">{t('Add the first chair to create a check-in QR code.')}</p>}
                </div>
              </td></tr>}
            </Fragment>;
          })}
          {!filtered.length && <tr className="directory-empty"><td colSpan={4} className="empty-state">
            <span className="shop-icon">{query.trim() ? <Search size={18} aria-hidden="true" /> : <Store size={18} aria-hidden="true" />}</span>
            {t(query.trim() ? 'No barbers match your search.' : 'Add your first barber to get started.')}
          </td></tr>}
        </tbody>
      </table>
    </div>
  </section>;
}

function LoyaltySettings({ data, call, refresh, notify }) {
  const { t } = useI18n();
  const [input, setInput] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await call('updateLoyalty', { threshold: Number(input ?? data.threshold) });
      await refresh();
      setInput(null);
      notify('Loyalty rule saved.');
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  return <section className="panel settings-panel">
    <span className="metric-icon"><Gift size={22} /></span>
    <h2>{t('Default reward target')}</h2>
    <p className="muted">{t('New chairs start with this target. Set a different target on any chair.')}</p>
    <form className="stack-form" onSubmit={submit}>
      <label>{t('Confirmed visits per reward')}<input type="number" inputMode="numeric" min="1" max="100" step="1" required value={input ?? data.threshold} onChange={(event) => setInput(event.target.value)} /></label>
      <Feedback error>{error}</Feedback>
      <Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : 'Save loyalty rule')}</Button>
    </form>
  </section>;
}

export function Owner({ data, screen, setScreen, open, call, refresh, notify }) {
  const { t, number } = useI18n();
  if (screen === 'loyalty') return <>
    <div className="page-heading"><div><h1>{t('Loyalty settings')}</h1><p>{t('Set the reward target used when you add a chair.')}</p></div></div>
    <LoyaltySettings data={data} call={call} refresh={refresh} notify={notify} />
  </>;
  if (screen === 'barbers') return <>
    <div className="page-heading barbers-heading"><div><h1>{t('Barbers & chairs')}</h1><p>{t('Add barbers, assign chair managers, and generate check-in QR codes.')}</p></div>
      <Button variant="secondary" onClick={() => open({ type: 'import-shops' })}><ClipboardPaste size={18} aria-hidden="true" />{t('Paste shop names')}</Button>
    </div>
    <Directory barbers={data.barbers} threshold={data.threshold} monthlyPrice={data.monthlyPriceHalalas} open={open} full call={call} refresh={refresh} notify={notify} />
  </>;
  const chairs = data.barbers.flatMap((barber) => barber.chairs);
  const assigned = chairs.filter((chair) => chair.managerPhone || chair.managerEmail).length;

  return <div className="owner-overview">
    <div className="overview-heading">
      <h1>{t('Good to see you, {name}.', { name: data.name })}</h1>
      <div className="overview-actions">
        <Button variant="secondary" onClick={() => setScreen('barbers')}><Store size={17} aria-hidden="true" />{t('Manage barbers')}</Button>
        <Button onClick={() => open({ type: 'barber' })}><Plus size={18} aria-hidden="true" />{t('Add barber')}</Button>
      </div>
    </div>
    <dl className="overview-metrics" aria-label={t('Network activity')}>
      <OverviewMetric icon={Store} label="Barbers" value={data.barbers.length} />
      <OverviewMetric icon={Armchair} label="Chairs" value={chairs.length}
        detail={chairs.length ? t(assigned === 1 ? '{count} with a manager' : '{count} with managers', { count: number(assigned) }) : undefined} />
      <OverviewMetric icon={ClipboardCheck} label="Confirmed visits" value={data.approved} />
      <OverviewMetric icon={Clock3} label="Requests awaiting approval" value={data.pending} attention={data.pending > 0} />
    </dl>
    <div className="overview-grid">
      <Directory barbers={data.barbers} threshold={data.threshold} monthlyPrice={data.monthlyPriceHalalas}
        open={open} call={call} refresh={refresh} notify={notify} />
      <div className="overview-side">
        <LoyaltyCard threshold={data.threshold} onEdit={() => setScreen('loyalty')} />
        <section className="panel overview-activity" aria-labelledby="overview-activity">
          <h2 id="overview-activity">{t('Visit activity')}</h2>
          <button type="button" onClick={() => setScreen('log')}>
            <ClipboardList size={18} aria-hidden="true" /><span>{t('Log')}</span><ChevronRight className="overview-arrow" size={17} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setScreen('reports')}>
            <Flag size={18} aria-hidden="true" /><span>{t('Reports')}</span><ChevronRight className="overview-arrow" size={17} aria-hidden="true" />
          </button>
        </section>
      </div>
    </div>
  </div>;
}

function qrLink(code, site) {
  if (!site.trim()) return chairLink(code);
  try {
    const base = new URL(site.trim());
    return base.protocol === 'https:' && !base.username && !base.password ? chairLink(code, base) : null;
  } catch { return null; }
}

function ChairQr({ shop, chair, notify, showLinkControls }) {
  const { t, number } = useI18n();
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  const [site, setSite] = useState(() => local ? localStorage.getItem('chairmark-public-site') ?? '' : '');
  const link = qrLink(chair.code, site);
  const [codeImage, setCodeImage] = useState(null);
  const [error, setError] = useState('');
  const image = codeImage?.link === link ? codeImage.image : '';
  useEffect(() => {
    if (!link) return undefined;
    let active = true;
    import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(link, { width: 960, margin: 4, errorCorrectionLevel: 'M' }))
      .then((dataUrl) => { if (active) setCodeImage({ link, image: dataUrl }); })
      .catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [link]);

  async function copy() {
    try { await navigator.clipboard.writeText(link); notify('Chair link copied.'); }
    catch { setError('Select and copy the link below.'); }
  }

  return <div className="qr-content">
    {(showLinkControls ? chairIsPaused(chair) : chair.suspended) ? <Feedback error>Check-ins are paused at this chair.</Feedback> :
      !chair.managerPhone && !chair.managerEmail && !chair.managerName && <Feedback>Assign a manager before customers can check in.</Feedback>}
    {showLinkControls && local && <label className="qr-site">{t('Published website URL')}
      <input type="url" className="qr-link" dir="ltr" placeholder="https://your-name.github.io/your-repo/" value={site} onChange={(event) => {
        const value = event.target.value;
        setSite(value);
        setError('');
        if (!value || qrLink(chair.code, value)) localStorage.setItem('chairmark-public-site', value);
      }} />
      {!site && <small className="muted">{t('Add your published URL before printing signs for customers.')}</small>}
    </label>}
    {image && <section className="chair-sign" aria-label={t('Printable chair sign')}>
      <header className="chair-sign-header">
        <Brand />
        <dl className="chair-sign-chair"><div><dt>{t('Chair')}</dt><dd><bdi>{chair.name}</bdi></dd></div></dl>
      </header>
      <div className="chair-sign-main">
        <p className="chair-sign-barber"><bdi>{shop.name}</bdi></p>
        <h3>{t('Scan to earn a free haircut')}</h3>
        <div className="chair-sign-qr">
          <img className="qr-image" src={image} alt={t('Check-in QR code for {chair} at {shop}', { chair: chair.name, shop: shop.name })} />
        </div>
        <p className="chair-sign-camera"><Camera size={18} aria-hidden="true" />{t('Scan with your phone camera to check in.')}</p>
      </div>
      <footer className="chair-sign-footer">
        <Gift size={22} aria-hidden="true" />
        <p>{chair.visitsPerReward === 1 ? t('Your first confirmed visit earns a free haircut.') :
          chair.visitsPerReward > 1 ? t('Earn a free haircut after {count} confirmed visits.', { count: number(chair.visitsPerReward) }) :
            t('Every confirmed visit counts toward a free haircut.')}</p>
      </footer>
    </section>}
    <Feedback error>{link ? error : 'Enter your published HTTPS website URL.'}</Feedback>
    {showLinkControls && link && <input aria-label={t('Chair check-in link')} className="qr-link" dir="ltr" readOnly value={link} onFocus={(event) => event.target.select()} />}
    <div className="modal-actions qr-actions">
      {showLinkControls && <Button variant="secondary" onClick={copy} disabled={!link}><Copy size={16} />{t('Copy link')}</Button>}
      {image && <><Button onClick={() => window.print()}><Printer size={16} />{t('Print chair sign')}</Button><a className="button secondary" href={image} download={`chairmarks-${chair.id}.png`}><Download size={16} />{t('Download QR')}</a></>}
      {showLinkControls && link && <a className="button quiet" href={link} target="_blank" rel="noreferrer"><ExternalLink size={16} />{t('Open check-in')}</a>}
    </div>
  </div>;
}

export function ChairQrDialog({ shop, chair, close, notify, showLinkControls = false }) {
  const { t } = useI18n();
  return <Modal title={t('Chair QR code')} className="chair-qr-dialog" close={close}>
    <ChairQr shop={shop} chair={chair} notify={notify} showLinkControls={showLinkControls} />
  </Modal>;
}

function ImportBarbershops({ close, call, refresh, notify }) {
  const { t, number } = useI18n();
  const [input, setInput] = useState('');
  const [area, setArea] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { shops, invalidLine } = parseShopImport(input);
  const inputError = invalidLine ? t('Check the name and location on line {line}.', { line: number(invalidLine) }) :
    shops.length > maxImportedShops ? t('Enter up to 100 shops, one per row.') : '';

  async function submit(event) {
    event.preventDefault();
    if (!shops.length || inputError) return;
    setBusy(true);
    setError('');
    try {
      const { added, skipped } = await call('importBarbershops', { shops, area: area.trim() });
      close();
      notify(t('Added {added}. Skipped {skipped} existing names.', { added: number(added), skipped: number(skipped) }));
      await refresh().catch(() => notify('Saved. Refresh the page to see the update.'));
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t('Paste shop names')} className="shop-import-dialog" explicitDismiss close={() => { if (!busy) close(); }}>
    <p className="muted">{t('Paste a two-column table with the shop name first and its location second. Plain names also work, one per line.')}</p>
    <form className="stack-form" onSubmit={submit}>
      <label>{t('Shop names and locations')}<textarea className="shop-import-input" rows={6} dir="ltr" wrap="off"
        maxLength={40000} required autoFocus disabled={busy} value={input}
        onChange={(event) => { setInput(event.target.value); setError(''); }} /></label>
      <label>{t('Location for rows without one')}<input maxLength={maxShopAddressLength} dir="auto" disabled={busy} value={area}
        onChange={(event) => { setArea(event.target.value); setError(''); }} /></label>
      {shops.length > 0 && !inputError && <section className="shop-import-preview" aria-label={t('Import preview')}>
        <h3>{t('Import preview')}</h3>
        <ul>{shops.map((shop, index) => <li key={index}>
          <strong><bdi>{shop.name}</bdi></strong>
          {(shop.area || area.trim()) && <small><bdi>{shop.area || area.trim()}</bdi></small>}
        </li>)}</ul>
      </section>}
      <Feedback error>{inputError || error}</Feedback>
      <div className="modal-actions"><Button type="submit" disabled={busy || !shops.length || Boolean(inputError)}>{t(busy ? 'Saving…' : 'Import barbershops')}</Button></div>
    </form>
  </Modal>;
}

export function OwnerDialog({ dialog, monthlyPrice, close, call, refresh, notify }) {
  const { t } = useI18n();
  const { type, shop, chair } = dialog;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [renewalDays, setRenewalDays] = useState(subscriptionCycleDays);
  const [editingDiscount, setEditingDiscount] = useState(false);
  const [updatedChair, setUpdatedChair] = useState(null);
  const payment = useRef(null);
  const [managerMethod, setManagerMethod] = useState(chair?.managerEmail ? 'email' : 'phone');
  const adding = type === 'barber';
  const paying = type === 'subscription';
  const trial = type === 'trial';
  const suspending = type === 'suspend';
  const deleting = type === 'delete-chair' || type === 'delete-barber';
  const editingChair = type === 'chair' && Boolean(chair);
  const chairRate = updatedChair ?? chair;
  const title = trial ? 'Apply free trial' : paying ? 'Set subscription days' : suspending ? 'Suspend chair' : deleting ? (chair ? 'Delete chair' : 'Delete barber') :
    adding ? 'Add a barber' : chair ? 'Edit chair' : 'Add a chair';
  const action = paying ? 'Mark paid' : trial || suspending || deleting ? title : adding ? 'Add barber' : chair ? 'Save chair' : 'Add chair';

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      let message;
      if (trial) {
        await call('startChairTrial', { barberId: shop.id, chairId: chair.id, days: Number(form.get('days')) });
        message = 'Free trial applied.';
      } else if (paying) {
        const days = Number(form.get('days'));
        if (payment.current?.days !== days) payment.current = { days, requestId: crypto.randomUUID() };
        await call('payChairSubscription', { barberId: shop.id, chairId: chair.id, ...payment.current });
        message = 'Chair subscription renewed.';
      } else if (suspending) {
        await call('suspendChair', { barberId: shop.id, chairId: chair.id });
        message = 'Chair suspended.';
      } else if (deleting) {
        await call(chair ? 'deleteChair' : 'deleteBarber', { barberId: shop.id, chairId: chair?.id });
        message = chair ? 'Chair deleted.' : 'Barber deleted.';
      } else {
        const name = form.get('name').trim();
        if (!name) throw new Error(`Enter a ${adding ? 'barber' : 'chair'} name.`);
        if (adding) await call('addBarber', { name, area: form.get('area').trim() });
        else {
          const identifier = (form.get(managerMethod) ?? '').trim();
          const managerName = form.get('manager').trim();
          if (Boolean(identifier) !== Boolean(managerName)) throw new Error('Enter the manager’s name and their email or mobile number.');
          await call('updateChair', { barberId: shop.id, chairId: chair?.id, name, visitsPerReward: Number(form.get('visitsPerReward')),
            managerName, managerPhone: managerMethod === 'phone' && identifier ? normalizePhone(identifier) : '',
            managerEmail: managerMethod === 'email' ? identifier.toLowerCase() : '' });
        }
        message = adding ? 'Barber added.' : chair ? 'Chair updated.' : 'Chair added. Its QR code is ready.';
      }
      close();
      notify(message);
      try { await refresh(); } catch { notify('Saved. Refresh the page to see the update.'); }
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  if (type === 'qr') return <ChairQrDialog shop={shop} chair={chair} close={close} notify={notify} showLinkControls />;
  if (type === 'import-shops') return <ImportBarbershops close={close} call={call} refresh={refresh} notify={notify} />;
  return <Modal title={t(title)} close={() => { if (!busy) close(); }} explicitDismiss={editingChair} className={editingChair ? 'chair-edit-dialog' : ''}>
    {!adding && !deleting && <p className="muted"><bdi>{shop.name}</bdi>{(trial || paying || suspending) && <> · <bdi>{chair.name}</bdi></>}</p>}
    {editingChair && <section className="chair-edit-discount">
      <div className="chair-edit-discount-heading">
        <div><h3>{t('Chair subscription discount')}</h3>
          {chairRate.subscriptionDiscount && <DiscountRate monthlyPrice={monthlyPrice} percent={chairRate.subscriptionDiscount.percent} />}
        </div>
        <Button variant="secondary" aria-expanded={editingDiscount} aria-controls={editingDiscount ? 'chair-discount-editor' : undefined}
          onClick={() => setEditingDiscount((current) => !current)}>
          <BadgePercent size={17} aria-hidden="true" />{t(chairRate.subscriptionDiscount ? 'Change discount' : 'Apply discount')}
        </Button>
      </div>
      {editingDiscount && <div id="chair-discount-editor">
        <DiscountEditor inline editor={{ mode: 'chair', discount: { ...chairRate.subscriptionDiscount, shop, chair: chairRate } }}
          call={call} close={() => setEditingDiscount(false)} onSaved={(message, next) => {
            setUpdatedChair(next);
            notify(message);
            refresh().catch(() => notify('Saved. Refresh the page to see the update.'));
          }} />
      </div>}
    </section>}
    <form className="stack-form" onSubmit={submit}>
      {deleting ? <p>{t(chair ? 'Permanently delete {name}, its visits, and its reservations? Its QR code will stop working.' :
        'Delete {name} and all its chairs? Their QR codes will stop working and pending requests will be declined.', { name: chair?.name ?? shop.name })}</p> : suspending ?
        <p>{t('Pause new check-ins, free haircut requests, and reservations for this chair until you record a payment?')}</p> : trial ? <>
        <label>{t('Free trial days')}<input name="days" type="number" inputMode="numeric" min="1" max="365" step="1" placeholder="14" required autoFocus /></label>
        <small className="muted">{t('The free trial starts today.')}</small>
      </> : paying ? <>
        <label>{t('Subscription days')}<input name="days" type="number" inputMode="numeric" min="1" step="1" value={renewalDays}
          onChange={(event) => setRenewalDays(event.target.value)} required autoFocus /></label>
        <small className="muted">{t('The subscription will run from today.')}</small>
        <DiscountRate monthlyPrice={monthlyPrice} percent={chair.subscriptionDiscount?.percent} days={Number(renewalDays)} />
      </> : <>
        <label>{t(adding ? 'Barber name' : 'Chair name')}<input name="name" dir="auto" placeholder={t(adding ? 'e.g. The Cut House' : 'e.g. Chair 01')} defaultValue={chair?.name} required maxLength={80} autoFocus /></label>
        {adding ? <label><span>{t('Area')} <span className="optional">{t('(optional)')}</span></span><input name="area" dir="auto" placeholder={t('e.g. Al Olaya, Riyadh')} maxLength={80} /></label> : <>
          <label>{t('Confirmed visits per reward')}<input name="visitsPerReward" type="number" inputMode="numeric" min="1" max="100" step="1" defaultValue={chair?.visitsPerReward ?? dialog.threshold ?? 5} required /></label>
          <label><span>{t('Manager name')} <span className="optional">{t('(optional)')}</span></span><input name="manager" dir="auto" defaultValue={chair?.managerName} placeholder={t('e.g. Omar Al-Qahtani')} maxLength={80} /></label>
          <label>{t('Manager sign-in method')}<select value={managerMethod} onChange={(event) => setManagerMethod(event.target.value)}>
            <option value="phone">{t('Mobile number')}</option><option value="email">{t('Email')}</option>
          </select></label>
          {managerMethod === 'email' ? <label>{t('Manager email address')}<input name="email" type="email" dir="ltr" defaultValue={chair?.managerEmail} maxLength={254} /></label> :
            <label>{t('Manager mobile number')}<PhoneInput name="phone" defaultValue={chair?.managerPhone?.replace(/^\+966/, '')} /></label>}
          <small className="muted">{t('The manager gets access after verifying this email or mobile number.')}</small>
        </>}
      </>}
      <Feedback error>{error}</Feedback>
      <div className="modal-actions"><Button variant="secondary" disabled={busy} autoFocus={suspending || deleting} onClick={close}>{t('Cancel')}</Button><Button variant={suspending || deleting ? 'danger' : 'primary'} type="submit" disabled={busy}>{t(busy ? 'Saving…' : action)}</Button></div>
    </form>
  </Modal>;
}
