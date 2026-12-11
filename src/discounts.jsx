import React, { useEffect, useRef, useState } from 'react';
import { BadgePercent, Gift, Plus } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage } from './model';
import { Button, Feedback, Modal } from './ui';

const discountAudienceLabels = {
  all: 'All barbers',
  new: 'Newly approved barbers',
  shops: 'Selected barbershops',
};

function DiscountAudienceFields({ discount, barbers, busy }) {
  const { t } = useI18n();
  const [audience, setAudience] = useState(discount?.audience ?? 'all');
  return <>
    <label>{t('Discount audience')}<select name="audience" value={audience} disabled={busy} onChange={(event) => setAudience(event.target.value)}>
      {Object.entries(discountAudienceLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
    </select></label>
    {audience === 'new' && <>
      <label>{t('Show for this many days after approval')}<input name="newDays" type="number" inputMode="numeric"
        min="1" max="90" step="1" defaultValue={discount?.newDays ?? 30} required disabled={busy} /></label>
      <small className="muted">{t('This offer is for barbers who signed up and were approved during this period.')}</small>
    </>}
    {audience === 'shops' && <fieldset className="discount-shop-picker" disabled={busy}>
      <legend>{t('Choose barbershops')}</legend>
      {barbers.length ? barbers.map((barber) => <label key={barber.id}>
        <input name="barberId" type="checkbox" value={barber.id} defaultChecked={discount?.barberIds?.includes(barber.id)} />
        <span><bdi>{barber.name}</bdi>{barber.area && <> · <bdi>{barber.area}</bdi></>}</span>
      </label>) : <p className="muted">{t('No barbershops are available yet.')}</p>}
    </fieldset>}
  </>;
}

function DiscountEditor({ editor, barbers, call, close, onSaved }) {
  const { t } = useI18n();
  const { mode, discount } = editor;
  const showDetails = mode === 'create' || mode === 'details';
  const showAudience = mode === 'create' || mode === 'audience';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newDiscountId] = useState(() => mode === 'create' ? crypto.randomUUID() : null);
  const title = mode === 'create' ? 'Add discount' : mode === 'details' ? 'Change discount' : 'Discount audience';

  async function save(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await call('saveDiscount', {
        action: mode, discountId: discount?.id ?? newDiscountId,
        ...(showDetails && { percent: Number(form.get('percent')), message: form.get('message') }),
        ...(showAudience && { audience: form.get('audience'), newDays: Number(form.get('newDays')), barberIds: form.getAll('barberId') }),
      });
      close();
      onSaved('Discount saved.');
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t(title)} close={() => { if (!busy) close(); }}>
    <form className="stack-form" onSubmit={save}>
      {showDetails && <>
        <label>{t('Discount percentage')}<input name="percent" type="number" inputMode="numeric" min="1" max="100" step="1"
          placeholder="20" defaultValue={discount?.percent} required disabled={busy} /></label>
        <label>{t('Offer message')}<textarea name="message" dir="auto" rows={4} maxLength={500}
          defaultValue={discount?.message} required disabled={busy} /></label>
      </>}
      {showAudience && <DiscountAudienceFields discount={discount} barbers={barbers} busy={busy} />}
      <Feedback error>{error}</Feedback>
      <div className="modal-actions">
        <Button variant="secondary" onClick={close} disabled={busy}>{t('Cancel')}</Button>
        <Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : 'Save discount')}</Button>
      </div>
    </form>
  </Modal>;
}

export function Discounts({ barbers, call, notify }) {
  const { t, number } = useI18n();
  const [discounts, setDiscounts] = useState(null);
  const [editor, setEditor] = useState(null);
  const [changing, setChanging] = useState('');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    call('listDiscounts').then((result) => { if (active) { setDiscounts(result); setError(''); } })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, version]);

  function reload(message) {
    if (message) notify(message);
    setVersion((current) => current + 1);
  }

  async function changeStatus(discount) {
    setChanging(discount.id);
    setError('');
    try {
      await call('saveDiscount', { action: 'status', discountId: discount.id, active: !discount.active });
      setDiscounts((entries) => entries.map((item) => item.id === discount.id ? { ...item, active: !item.active } : item));
      reload(discount.active ? 'Discount paused.' : 'Discount resumed.');
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setChanging(''); }
  }

  return <>
    <div className="page-heading"><div><h1>{t('Discounts')}</h1><p>{t('Manage the offers chair managers see.')}</p></div>
      <Button onClick={() => setEditor({ mode: 'create' })}><Plus size={18} aria-hidden="true" />{t('Add discount')}</Button>
    </div>
    <section className="panel activity" aria-label={t('Current discounts')}>
      <div className="section-head"><h2>{t('Current discounts')}</h2></div>
      <Feedback error>{error}</Feedback>
      {discounts?.length ? <ul className="message-list discount-list">
        {discounts.map((discount) => <li key={discount.id}>
          <div className="discount-list-heading">
            <span className="metric-icon"><BadgePercent size={22} aria-hidden="true" /></span>
            <div><h3>{t('{percent}% off', { percent: number(discount.percent) })}</h3>
              <small className="muted">{t(discountAudienceLabels[discount.audience])}
                {discount.audience === 'new' && <> · {t('{count} days after approval', { count: number(discount.newDays) })}</>}
              </small>
            </div>
            <span className={`status-pill ${discount.active ? 'green' : 'neutral'}`}><i />{t(discount.active ? 'Active' : 'Paused')}</span>
          </div>
          {discount.audience === 'shops' && <p className="muted">
            {barbers.filter(({ id }) => discount.barberIds?.includes(id)).map(({ id, name }, index) =>
              <React.Fragment key={id}>{index > 0 && ' · '}<bdi>{name}</bdi></React.Fragment>)}
          </p>}
          <p className="discount-message" dir="auto">{discount.message}</p>
          <div className="discount-actions">
            <Button variant="secondary" onClick={() => setEditor({ mode: 'details', discount })} disabled={Boolean(changing)}>{t('Change discount')}</Button>
            <Button variant="secondary" onClick={() => setEditor({ mode: 'audience', discount })} disabled={Boolean(changing)}>{t('Discount audience')}</Button>
            <Button variant="quiet" onClick={() => changeStatus(discount)} disabled={Boolean(changing)}>
              {t(changing === discount.id ? 'Saving…' : discount.active ? 'Pause discount' : 'Resume discount')}
            </Button>
          </div>
        </li>)}
      </ul> : !error && <p className="empty-state">{t(discounts ? 'No discounts yet.' : 'Loading discounts…')}</p>}
    </section>
    {editor && <DiscountEditor editor={editor} barbers={barbers} call={call} close={() => setEditor(null)} onSaved={reload} />}
  </>;
}

export function DiscountOffers({ offers, enabled, call, refresh }) {
  const { t, number } = useI18n();
  const [seen, setSeen] = useState({});
  const [dismissing, setDismissing] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const visible = (offers ?? []).filter((offer) => offer.revision > (seen[offer.id] ?? 0)).slice(0, 20);

  async function dismiss() {
    if (pending.current) return;
    pending.current = true;
    setDismissing(true);
    setError('');
    const offersToDismiss = visible.map(({ id, revision }) => ({ id, revision }));
    try {
      await call('dismissDiscounts', { offers: offersToDismiss });
      setSeen((current) => ({ ...current, ...Object.fromEntries(offersToDismiss.map(({ id, revision }) => [id, revision])) }));
      refresh().catch(() => {});
    } catch (cause) { setError(callableMessage(cause)); }
    finally {
      pending.current = false;
      setDismissing(false);
    }
  }

  if (!enabled || !visible.length) return null;
  return <Modal title={t(visible.length === 1 ? 'An offer for your chair' : 'Offers for your chair')} close={dismiss} className="discount-offer-dialog">
    <ul className="discount-offer-list">{visible.map((offer) => <li key={offer.id}>
      <Gift size={28} aria-hidden="true" />
      <strong>{t('{percent}% off', { percent: number(offer.percent) })}</strong>
      <p className="discount-message" dir="auto">{offer.message}</p>
    </li>)}</ul>
    <Feedback error>{error}</Feedback>
    <div className="modal-actions"><Button onClick={dismiss} disabled={dismissing}>{t(dismissing ? 'Please wait…' : 'Got it')}</Button></div>
  </Modal>;
}
