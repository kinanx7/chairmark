import React, { useEffect, useState } from 'react';
import { CalendarDays, Eye, EyeOff, ListOrdered, MapPin, Search, Star, Store, Trash2 } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage } from './model';
import { ReservationDialog } from './reservations';
import { Button, ConfirmAction, Feedback, Modal } from './ui';

const stars = [1, 2, 3, 4, 5];

function ratingsError(cause) {
  if (cause.code === 'functions/unavailable' || (cause.code === 'functions/internal' && /^internal(?: \[\d+\])*$/i.test(cause.message))) {
    return 'The ratings service is unavailable. Please try again.';
  }
  return callableMessage(cause);
}

function ShopStars({ average, count, prominent = false }) {
  const { t, locale, number } = useI18n();
  const score = average == null ? null : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(average);
  const rated = count > 0 && score != null;
  const ratingText = rated ? t('{score} out of 5', { score }) : '';
  return <div className={`shop-rating${prominent ? ' shop-rating-highlight' : ''}${rated ? ' rated' : ''}`}>
    {prominent && rated && <>
      <span className="shop-rating-score" aria-hidden="true"><bdi>{score}</bdi><small> / {number(5)}</small></span>
      <span className="sr-only">{ratingText}</span>
    </>}
    <div className="shop-rating-lines">
      <span className="shop-stars" aria-hidden="true">
        <span>{stars.map((i) => <Star key={i} size={prominent ? 18 : 15} />)}</span>
        {rated && <span className="shop-stars-filled" style={{ clipPath: `inset(0 ${100 - 20 * average}% 0 0)` }}>
          {stars.map((i) => <Star key={i} size={prominent ? 18 : 15} fill="currentColor" />)}
        </span>}
      </span>
      {rated && !prominent && <strong>{ratingText}</strong>}
      <small>{rated ? t(count === 1 ? '{count} rating' : '{count} ratings', { count: number(count) }) : t('No ratings yet')}</small>
    </div>
  </div>;
}

export function ShopRatings({ call, refresh, notify, canBook, owner, chairDetails = false }) {
  const { t } = useI18n();
  const [input, setInput] = useState('');
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState(null);
  const [visibility, setVisibility] = useState('visible');
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const query = input.trim();

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      call('searchBarbershops', { query, visibility, chairDetails }).then((result) => {
        if (active) { setPage({ ...result, query, visibility }); setError(''); }
      }).catch((cause) => { if (active) setError(ratingsError(cause)); });
    }, query ? 250 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [call, chairDetails, query, version, visibility]);

  async function loadMore() {
    setMore(true);
    try {
      const result = await call('searchBarbershops', { query, visibility, chairDetails, offset: page.next });
      setPage((current) => {
        if (current !== page) return current;
        const seen = new Set(page.shops.map((shop) => shop.id));
        return { ...result, query, visibility, shops: [...page.shops, ...result.shops.filter((shop) => !seen.has(shop.id))] };
      });
      setError('');
    } catch (cause) { setError(ratingsError(cause)); }
    finally { setMore(false); }
  }

  async function updateListing(shop, next) {
    setSaving(true);
    try {
      await call('setBarbershopRatingVisibility', { barberId: shop.id, visibility: next });
      setPage((current) => current && current.visibility !== next ?
        { ...current, shops: current.shops.filter((entry) => entry.id !== shop.id), next: null } : current);
      setVersion((current) => current + 1);
      notify(next === 'hidden' ? 'Barbershop hidden from ratings.' : next === 'visible' ? 'Barbershop visible in ratings.' : 'Ratings listing deleted.');
    } finally { setSaving(false); }
  }

  const visible = page?.query === query && page.visibility === visibility ? page : null;
  return <>
    <div className="page-heading"><div><h1>{t('Barbershop ratings')}</h1>
      <p>{t(canBook ? 'Find a shop, compare customer ratings, and request a reservation.' : 'Browse ratings from customers who checked in with a ChairMarks QR code.')}</p>
    </div></div>
    <div className="ratings-controls">
      <label className="search rating-search"><Search aria-hidden="true" size={18} />
        <span className="sr-only">{t('Search by shop name or area')}</span>
        <input type="search" maxLength={100} dir="auto" placeholder={t('Search by shop name or area')} value={input}
          onChange={(event) => { setInput(event.target.value); setError(''); }} />
      </label>
      <span className="rating-order"><ListOrdered size={16} aria-hidden="true" />{t('Ranked by star score and rating count')}</span>
      {owner && <div className="ratings-filter" role="group" aria-label={t('Ratings listing visibility')}>
        <Button variant="secondary" aria-pressed={visibility === 'visible'} onClick={() => setVisibility('visible')}>
          <Eye size={16} aria-hidden="true" />{t('Visible')}
        </Button>
        <Button variant="secondary" aria-pressed={visibility === 'hidden'} onClick={() => setVisibility('hidden')}>
          <EyeOff size={16} aria-hidden="true" />{t('Hidden')}
        </Button>
      </div>}
    </div>
    <Feedback error>{error}</Feedback>
    {error && <Button variant="secondary" onClick={() => { setError(''); setVersion((current) => current + 1); }}>
      {t('Retry')}
    </Button>}
    {visible?.shops.length ? <ul className="shop-rating-grid">{visible.shops.map((shop) => <li className="panel shop-rating-card" key={shop.id}>
      <div className="shop-rating-title"><span className="metric-icon"><Store size={22} aria-hidden="true" /></span>
        <div><h2><bdi>{shop.name}</bdi></h2>
          {shop.area && <p className="shop-rating-location"><MapPin size={14} aria-hidden="true" /><bdi>{shop.area}</bdi></p>}
        </div>
      </div>
      <ShopStars average={shop.average} count={shop.count} prominent />
      {shop.chairs?.length > 0 && <details className="rating-chairs">
        <summary>{t('Chair managers and ratings')}</summary>
        <ul>{shop.chairs.map((chair) => <li key={chair.id}>
          <strong><bdi>{chair.name}</bdi></strong>
          <span className="muted"><bdi>{chair.managerName || t('No manager assigned')}</bdi></span>
          <ShopStars average={chair.average} count={chair.count} />
        </li>)}</ul>
      </details>}
      {canBook && <Button className="shop-rating-booking" onClick={() => setSelected(shop)}><CalendarDays size={17} aria-hidden="true" />{t('Reserve a time')}</Button>}
      {owner && <div className="ratings-card-actions">
        <Button variant="secondary" disabled={saving} onClick={() => {
          setError('');
          updateListing(shop, visibility === 'visible' ? 'hidden' : 'visible').catch((cause) => setError(ratingsError(cause)));
        }}>
          {visibility === 'visible' ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          {t(visibility === 'visible' ? 'Hide from ratings' : 'Show in ratings')}
        </Button>
        <Button variant="danger-quiet" disabled={saving} onClick={() => setDeleting(shop)}>
          <Trash2 size={16} aria-hidden="true" />{t('Delete listing')}
        </Button>
      </div>}
    </li>)}</ul> : !error && <p className="empty-state" role="status">{t(visible ? 'No barbershops found.' : 'Finding barbershops…')}</p>}
    {visible?.next != null && <Button variant="secondary" onClick={loadMore} disabled={more}>{t(more ? 'Please wait…' : 'Load more barbershops')}</Button>}
    {selected && <ReservationDialog shop={selected} close={() => setSelected(null)} call={call} refresh={refresh} notify={notify} />}
    {deleting && <ConfirmAction title="Delete listing" action="Delete listing" close={() => setDeleting(null)}
      message="Permanently remove this barbershop from the ratings directory?" confirm={async () => {
        await updateListing(deleting, 'removed');
        setDeleting(null);
      }}><p><strong><bdi>{deleting.name}</bdi></strong></p></ConfirmAction>}
  </>;
}

function ratingDeviceId() {
  const key = 'chairmarks-rating-device';
  function readOrCreate() {
    try {
      const saved = localStorage.getItem(key);
      if (saved) return saved;
      const deviceId = crypto.randomUUID();
      localStorage.setItem(key, deviceId);
      return deviceId;
    } catch {
      return null;
    }
  }
  return navigator.locks?.request(key, readOrCreate) ?? readOrCreate();
}

function RateChair({ code, visitId, prompt, call, close, notify }) {
  const { t, number } = useI18n();
  const [score, setScore] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { rated, pending } = await call('rateBarbershop', { code, visitId, deviceId: prompt.deviceId, score });
      close();
      notify(!rated ? 'This barbershop has already been rated.' :
        pending ? 'Rating saved. It will appear when your check-in is accepted.' : 'Thanks for your rating.');
    } catch (cause) {
      setError(ratingsError(cause));
    } finally { setBusy(false); }
  }

  return <Modal title={t('Rate this chair')} close={() => { if (!busy) close(); }} className="rating-dialog">
    <div className="rating-invite">
      <span className="metric-icon"><Star size={25} aria-hidden="true" /></span>
      <strong><bdi>{prompt.barberName}</bdi> · <bdi>{prompt.chairName}</bdi></strong>
      <p className="muted">{t('How was your experience at this barbershop?')}</p>
    </div>
    <form className="stack-form" onSubmit={save}>
      <fieldset className="rating-picker" disabled={busy}><legend className="sr-only">{t('Choose a star rating')}</legend>
        {stars.map((i) => <label key={i}>
          <input className="sr-only" type="radio" name="rating" value={i} checked={score === i} onChange={() => setScore(i)} required />
          <span><Star size={26} fill={i <= score ? 'currentColor' : 'none'} aria-hidden="true" /></span>
          <small className="sr-only">{t(i === 1 ? '{count} star' : '{count} stars', { count: number(i) })}</small>
        </label>)}
      </fieldset>
      <Feedback error>{error}</Feedback>
      <div className="modal-actions">
        <Button variant="secondary" onClick={close} disabled={busy}>{t('Skip rating')}</Button>
        <Button type="submit" disabled={!score || busy}>{t(busy ? 'Saving…' : 'Submit rating')}</Button>
      </div>
    </form>
  </Modal>;
}

export function CheckInRating({ code, visitId, call, notify }) {
  const { t } = useI18n();
  const [prompt, setPrompt] = useState(null);
  const [blocked, setBlocked] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function prepare() {
      const deviceId = await ratingDeviceId();
      if (!active || !deviceId) return;
      const result = await call('getScannedChairRating', { code, visitId, deviceId });
      if (active && result.eligible) setPrompt({ barberName: result.barberName, chairName: result.chairName, deviceId });
    }
    prepare().catch((cause) => { if (active) setError(ratingsError(cause)); });
    return () => { active = false; };
  }, [attempt, call, code, visitId]);

  useEffect(() => {
    if (!prompt) return undefined;
    function update() { setBlocked(Boolean(document.querySelector('dialog[open]:not(.rating-dialog)'))); }
    const observer = new MutationObserver(update);
    observer.observe(document.getElementById('root'), { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    update();
    return () => observer.disconnect();
  }, [prompt]);

  if (error) return <div className="checkin-rating-error">
    <Feedback error>{error}</Feedback>
    <Button variant="secondary" onClick={() => { setError(''); setAttempt((current) => current + 1); }}>{t('Retry rating')}</Button>
  </div>;
  if (!prompt || blocked) return null;
  return <RateChair code={code} visitId={visitId} prompt={prompt} call={call} close={() => setPrompt(null)} notify={notify} />;
}
