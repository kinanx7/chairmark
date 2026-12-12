import React, { useEffect, useId, useRef, useState } from 'react';
import { Scissors, X } from 'lucide-react';
import { useI18n } from './i18n';
import { callableMessage } from './model';

export function Brand() {
  const { t } = useI18n();
  return <span className="brand"><span className="brand-mark"><Scissors size={23} strokeWidth={2.25} /></span><span><bdi>ChairMarks<span className="brand-period">.</span></bdi><small>{t('BARBER LOYALTY')}</small></span></span>;
}

export function Button({ children, variant = 'primary', type = 'button', className = '', ...props }) {
  return <button type={type} className={`button ${variant} ${className}`} {...props}>{children}</button>;
}

export function PhoneInput({ inputRef, ...props }) {
  return <div className="phone-input" dir="ltr"><span aria-hidden="true">+966</span><input ref={inputRef} type="tel" inputMode="tel" autoComplete="tel-national" placeholder="50 123 4567" {...props} /></div>;
}

export function Modal({ title, children, close, className = '', explicitDismiss = false }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const startedOnBackdrop = useRef(false);
  const titleId = useId();
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className={`modal ${className}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!explicitDismiss) close(); }}
    onPointerDown={(event) => { startedOnBackdrop.current = event.target === ref.current; }}
    onClick={(event) => {
      if (!explicitDismiss && startedOnBackdrop.current && event.target === ref.current) close();
      startedOnBackdrop.current = false;
    }}>
    <div className="modal-body">
      <div className="modal-heading"><h2 id={titleId}>{title}</h2><button type="button" className="icon-button" aria-label={t('Close dialog')} onClick={close}><X size={20} /></button></div>
      {children}
    </div>
  </dialog>;
}

export function Feedback({ children, error = false }) {
  const { t } = useI18n();
  return children ? <p className={`feedback ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{t(children)}</p> : null;
}

export function ConfirmAction({ title, message, action, confirm, close, children }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await confirm(); }
    catch (cause) { setError(callableMessage(cause)); }
    finally { setBusy(false); }
  }

  return <Modal title={t(title)} close={() => { if (!busy) close(); }}>
    {children}
    <form className="stack-form" onSubmit={submit}>
      <p>{t(message)}</p>
      <Feedback error>{error}</Feedback>
      <div className="modal-actions">
        <Button variant="secondary" onClick={close} disabled={busy} autoFocus>{t('Cancel')}</Button>
        <Button type="submit" variant="danger" disabled={busy}>{t(busy ? 'Please wait…' : action)}</Button>
      </div>
    </form>
  </Modal>;
}
