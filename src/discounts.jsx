import React, { useEffect, useRef, useState } from 'react';
import { Armchair, ArrowUpRight, BadgePercent, Pencil, Plus, Trash2 } from 'lucide-react';
import { maximumMonthlyPriceHalalas, subscriptionCharge } from '../functions/subscription';
import { useI18n } from './i18n';
import { callableMessage, formatRiyals } from './model';
import { Button, ConfirmAction, Feedback, Modal } from './ui';

const discountAudienceLabels = {
  all: 'All barbers',
  new: 'Newly approved barbers',
  shops: 'Selected barbershops',
};

function DiscountAudienceFields({ discount, barbers, busy, audience, setAudience, allowChair }) {
  const { t } = useI18n();
  return <>
    <label>{t('Discount audience')}<select name="audience" value={audience} disabled={busy} onChange={(event) => setAudience(event.target.value)}>
      {allowChair && <option value="chair">{t('Specific chair · recurring')}</option>}
      {Object.entries(discountAudienceLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
    </select></label>
    {audience === 'chair' && <label>{t('Chair receiving the discount')}
      <select name="chairId" defaultValue="" required disabled={busy}>
        <option value="" disabled>{t('Choose a chair')}</option>
        {barbers.filter((shop) => shop.chairs.length).map((shop) => <optgroup key={shop.id} label={shop.name}>
          {shop.chairs.map((chair) => <option key={chair.id} value={chair.id}>{chair.name}</option>)}
        </optgroup>)}
      </select>
    </label>}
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

export function DiscountEditor({ editor, barbers, call, close, onSaved, inline = false }) {
  const { t } = useI18n();
  const { mode, discount } = editor;
  const showDetails = mode !== 'audience';
  const [audience, setAudience] = useState(discount?.audience ?? (mode === 'create' ? 'chair' : 'all'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newDiscountId] = useState(() => mode === 'create' ? crypto.randomUUID() : null);
  const title = mode === 'create' ? 'Add discount' : mode === 'audience' ? 'Discount audience' : 'Change discount';
  const recurring = mode === 'chair' || (mode === 'create' && audience === 'chair');
  const showAudience = mode === 'create' || mode === 'audience';

  async function save(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const details = { percent: Number(form.get('percent')), message: form.get('message') };
      let updatedChair;
      if (recurring) {
        const chairId = mode === 'chair' ? discount.chair.id : form.get('chairId');
        const shop = mode === 'chair' ? discount.shop : barbers.find((branch) => branch.chairs.some((chair) => chair.id === chairId));
        const chair = mode === 'chair' ? discount.chair : shop?.chairs.find((item) => item.id === chairId);
        if (!chair) throw new Error('Choose a chair');
        const result = await call('saveDiscount', { action: 'set-chair', barberId: shop.id, chairId, revision: chair.subscriptionDiscountRevision ?? 0, ...details });
        updatedChair = { ...chair, subscriptionDiscount: details, subscriptionDiscountRevision: result.revision };
      } else {
        await call('saveDiscount', {
          action: mode, discountId: discount?.id ?? newDiscountId,
          ...(showDetails && details),
          ...(showAudience && { audience, newDays: Number(form.get('newDays')), barberIds: form.getAll('barberId') }),
        });
      }
      close();
      onSaved('Discount saved.', updatedChair);
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  const fields = (
    <form className="stack-form" onSubmit={save}>
      {mode === 'chair' && !inline && <p className="muted"><bdi>{discount.shop.name}</bdi> · <bdi>{discount.chair.name}</bdi></p>}
      {showAudience && <DiscountAudienceFields discount={discount} barbers={barbers} busy={busy} audience={audience}
        setAudience={setAudience} allowChair={mode === 'create'} />}
      {recurring && <p className="muted">{t('Applies to every renewal until the chair discount is changed or deleted. Each chair has one recurring discount.')}</p>}
      {showDetails && <>
        <label>{t('Discount percentage')}<input name="percent" type="number" inputMode="numeric" min="1" max="100" step="1"
          placeholder="20" defaultValue={discount?.percent} required disabled={busy} /></label>
        <label>{t('Offer message')}<textarea name="message" dir="auto" rows={4} maxLength={500}
          defaultValue={discount?.message} required disabled={busy} /></label>
      </>}
      <Feedback error>{error}</Feedback>
      <div className="modal-actions">
        <Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : 'Save discount')}</Button>
      </div>
    </form>
  );
  return inline ? fields : <Modal title={t(title)} close={() => { if (!busy) close(); }} explicitDismiss>{fields}</Modal>;
}

function MonthlyPriceEditor({ monthlyPrice, call, close, onSaved }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    const amount = new FormData(event.currentTarget).get('price');
    setBusy(true);
    setError('');
    try {
      await call('setSubscriptionRate', { monthlyPriceHalalas: Math.round(Number(amount) * 100) });
      close();
      onSaved('Monthly subscription price saved.');
    } catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t('Set monthly subscription price')} close={() => { if (!busy) close(); }} explicitDismiss>
    <form className="stack-form" onSubmit={save}>
      <label>{t('Monthly price (SAR)')}<input name="price" type="number" inputMode="decimal" min="0"
        max={maximumMonthlyPriceHalalas / 100} step=".01" defaultValue={monthlyPrice == null ? '' : monthlyPrice / 100}
        autoFocus required disabled={busy} /></label>
      <Feedback error>{error}</Feedback>
      <div className="modal-actions">
        <Button type="submit" disabled={busy}>{t(busy ? 'Saving…' : 'Save monthly price')}</Button>
      </div>
    </form>
  </Modal>;
}

export function DiscountRate({ monthlyPrice, percent, days }) {
  const { t, locale, number } = useI18n();
  const amount = subscriptionCharge(monthlyPrice, percent, days);
  if (amount == null) return percent ? <span className="subscription-price">{t('{percent}% off every renewal', { percent: number(percent) })}</span> : null;
  const regular = subscriptionCharge(monthlyPrice, 0, days);
  return <span className="subscription-price">
    {percent > 0 && regular !== amount && <s>{formatRiyals(regular, locale)}</s>}
    <strong>{t('{amount} / {count} days', { amount: formatRiyals(amount, locale), count: number(days ?? 30) })}</strong>
  </span>;
}

export function Discounts({ barbers, monthlyPrice, call, notify, refresh }) {
  const { t, number } = useI18n();
  const [discounts, setDiscounts] = useState(null);
  const [editor, setEditor] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [editingPrice, setEditingPrice] = useState(false);
  const [changing, setChanging] = useState('');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const recurring = barbers.flatMap((shop) => shop.chairs.filter((chair) => chair.subscriptionDiscount)
    .map((chair) => ({ id: `chair:${chair.id}`, ...chair.subscriptionDiscount, chair, shop, active: true })));
  const currentDiscounts = [...recurring, ...(discounts ?? [])];

  useEffect(() => {
    let active = true;
    call('listDiscounts').then((result) => { if (active) { setDiscounts(result); setError(''); } })
      .catch((cause) => { if (active) setError(callableMessage(cause)); });
    return () => { active = false; };
  }, [call, version]);

  function reload(message) {
    if (message) notify(message);
    setVersion((current) => current + 1);
    refresh().catch(() => notify('Saved. Refresh the page to see the update.'));
  }

  async function deleteDiscount() {
    await call('saveDiscount', deleting.chair ? {
      action: 'delete-chair', barberId: deleting.shop.id, chairId: deleting.chair.id,
      revision: deleting.chair.subscriptionDiscountRevision,
    } : { action: 'delete', discountId: deleting.id });
    setDeleting(null);
    reload('Discount deleted.');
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
    <section className="panel activity">
      <div className="section-head">
        <div><h2>{t('Monthly subscription price')}</h2>
          <p>{t('Set the standard 30-day rate in Saudi riyals. Chair discounts are applied when you record a renewal.')}</p>
          <DiscountRate monthlyPrice={monthlyPrice} />
        </div>
        <Button variant="secondary" onClick={() => setEditingPrice(true)}><Pencil size={16} aria-hidden="true" />{t('Set monthly subscription price')}</Button>
      </div>
    </section>
    <section className="panel activity" aria-label={t('Current discounts')}>
      <div className="section-head"><h2>{t('Current discounts')}</h2></div>
      <Feedback error>{error}</Feedback>
      {currentDiscounts.length ? <ul className="message-list discount-list">
        {currentDiscounts.map((discount) => <li key={discount.id}>
          <div className="discount-list-heading">
            <span className="metric-icon"><BadgePercent size={22} aria-hidden="true" /></span>
            <div><h3>{t('{percent}% off', { percent: number(discount.percent) })}</h3>
              <small className="muted">{discount.chair ? <><bdi>{discount.shop.name}</bdi> · <bdi>{discount.chair.name}</bdi></>
                : t(discountAudienceLabels[discount.audience])}
                {discount.audience === 'new' && <> · {t('{count} days after approval', { count: number(discount.newDays) })}</>}
              </small>
            </div>
            <span className={`status-pill ${discount.active ? 'green' : 'neutral'}`}><i />{t(discount.chair ? 'Recurring monthly' : discount.active ? 'Active' : 'Paused')}</span>
          </div>
          {discount.audience === 'shops' && <p className="muted">
            {barbers.filter(({ id }) => discount.barberIds?.includes(id)).map(({ id, name }, index) =>
              <React.Fragment key={id}>{index > 0 && ' · '}<bdi>{name}</bdi></React.Fragment>)}
          </p>}
          <p className="discount-message" dir="auto">{discount.message}</p>
          {discount.chair && <DiscountRate monthlyPrice={monthlyPrice} percent={discount.percent} />}
          <div className="discount-actions">
            <Button variant="secondary" onClick={() => setEditor({ mode: discount.chair ? 'chair' : 'details', discount })} disabled={Boolean(changing)}>{t('Change discount')}</Button>
            {!discount.chair && <>
              <Button variant="secondary" onClick={() => setEditor({ mode: 'audience', discount })} disabled={Boolean(changing)}>{t('Discount audience')}</Button>
              <Button variant="quiet" onClick={() => changeStatus(discount)} disabled={Boolean(changing)}>
                {t(changing === discount.id ? 'Saving…' : discount.active ? 'Pause discount' : 'Resume discount')}
              </Button>
            </>}
            <Button variant="danger-quiet" onClick={() => setDeleting(discount)} disabled={Boolean(changing)}>
              <Trash2 size={16} aria-hidden="true" />{t('Delete discount')}
            </Button>
          </div>
        </li>)}
      </ul> : !error && <p className="empty-state">{t(discounts ? 'No discounts yet.' : 'Loading discounts…')}</p>}
    </section>
    {editor && <DiscountEditor editor={editor} barbers={barbers} call={call} close={() => setEditor(null)} onSaved={reload} />}
    {editingPrice && <MonthlyPriceEditor monthlyPrice={monthlyPrice} call={call} close={() => setEditingPrice(false)} onSaved={reload} />}
    {deleting && <ConfirmAction title="Delete discount" action="Delete discount" close={() => setDeleting(null)} confirm={deleteDiscount}
      message={deleting.chair ? 'Remove this discount from future renewals for this chair?' : 'Delete this discount announcement for everyone?'}>
      {deleting.chair && <p><bdi>{deleting.shop.name}</bdi> · <bdi>{deleting.chair.name}</bdi></p>}
    </ConfirmAction>}
  </>;
}

export function DiscountOffers({ offers, monthlyPrice, enabled, call, refresh }) {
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
  return <Modal title={t(visible.some((offer) => offer.recurring) ? 'Your chair subscription offers' :
    visible.length === 1 ? 'An offer for your chair' : 'Offers for your chair')} close={dismiss} className="discount-offer-dialog">
    <ul className="discount-offer-list">{visible.map((offer) => <li key={offer.id}>
      {offer.recurring && <div className="discount-offer-location"><Armchair size={17} aria-hidden="true" />
        <bdi>{offer.barberName}</bdi><span aria-hidden="true">/</span><bdi>{offer.chairName}</bdi>
      </div>}
      <strong>{t('{percent}% off', { percent: number(offer.percent) })}</strong>
      {offer.recurring && <p className="discount-offer-period">{t('Applied to every monthly renewal')}</p>}
      <p className="discount-message" dir="auto">{offer.message}</p>
      {offer.recurring && monthlyPrice != null && <DiscountRate monthlyPrice={monthlyPrice} percent={offer.percent} />}
    </li>)}</ul>
    <Feedback error>{error}</Feedback>
    <div className="modal-actions"><Button onClick={dismiss} disabled={dismissing}>{t(dismissing ? 'Please wait…' : 'Got it')}
      <ArrowUpRight size={17} aria-hidden="true" /></Button></div>
  </Modal>;
}
