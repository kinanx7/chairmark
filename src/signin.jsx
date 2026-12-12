import React, { useEffect, useId, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword, getIdToken, RecaptchaVerifier, reload, sendEmailVerification,
  sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPhoneNumber,
} from 'firebase/auth';
import { Eye, EyeOff, Mail, QrCode, Smartphone } from 'lucide-react';
import { auth } from './firebase';
import { BarberApplicationFields, BarberTermsConsent, barberApplicationFields } from './barber-requests';
import { clearBarberDraft, rememberBarberDraft, submitBarberDraft } from './barber-draft';
import { HomeScreenButton } from './home-screen';
import { isUnavailableChairLink, normalizeDigits, normalizePhone } from './model';
import { useI18n } from './i18n';
import { OfferConsent, rememberOfferChoice, SettingsButton, submitOfferChoice } from './settings';
import { Brand, Button, Feedback, PhoneInput } from './ui';

const passwordRequirements = 'Use at least 8 characters and one uppercase letter.';
const smsUnavailable = 'We couldn’t send an SMS code to this number. Try again later or continue with email.';
const smsSendErrors = new Set(['auth/error-code:-39', 'auth/error-code:39', 'auth/internal-error']);
const authErrorText = {
  'auth/invalid-verification-code': 'That code did not match. Check the SMS and try again.',
  'auth/code-expired': 'The SMS code expired. Request another code.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes before trying again.',
  'auth/unauthorized-domain': 'This website domain needs to be authorized in Firebase Authentication.',
  'auth/operation-not-allowed': 'This sign-in method needs to be enabled in Firebase Authentication.',
  'auth/billing-not-enabled': 'Firebase billing must be enabled to send real SMS codes.',
  'auth/quota-exceeded': 'The SMS limit has been reached. Try again later.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/email-already-in-use': 'This email already has an account. Sign in or reset your password.',
  'auth/invalid-credential': 'Check your email and password, then try again.',
  'auth/user-not-found': 'Check your email and password, then try again.',
  'auth/wrong-password': 'Check your email and password, then try again.',
  'auth/password-does-not-meet-requirements': passwordRequirements,
  'auth/weak-password': passwordRequirements,
};

function authMessage(error) {
  return authErrorText[error.code] ?? error.message;
}

function continueUrl() {
  const url = new URL(location.href);
  const chair = url.searchParams.get('chair');
  url.search = '';
  url.hash = '';
  if (chair) url.searchParams.set('chair', chair);
  return url.href;
}

function AuthLayout({ children, barber = false, showBanner = false }) {
  return <main className="auth-layout">
    <section className={`auth-panel${barber ? ' barber-auth-panel' : ''}`}>
      <div className="auth-top"><Brand /><div className="top-actions"><HomeScreenButton /><SettingsButton /></div></div>
      {showBanner && <div className="auth-banner" aria-hidden="true" />}
      <div className="auth-box">{children}</div>
    </section>
    <div className="auth-photo" aria-hidden="true" />
  </main>;
}

function PasswordField({ autoComplete, confirmation = false }) {
  const { t } = useI18n();
  const id = useId();
  const [visible, setVisible] = useState(false);
  const toggleLabel = confirmation
    ? (visible ? 'Hide repeated password' : 'Show repeated password')
    : (visible ? 'Hide password' : 'Show password');

  return <div className="password-field">
    <label htmlFor={id}>{t(confirmation ? 'Repeat password' : 'Password')}</label>
    <div className="password-input">
      <input id={id} name={confirmation ? 'confirmPassword' : 'password'} type={visible ? 'text' : 'password'}
        autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} required />
      <button type="button" className="icon-button password-toggle" aria-label={t(toggleLabel)} aria-controls={id}
        onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
      </button>
    </div>
  </div>;
}

export function AuthPage({ scanCode, clearChairLink, call, reportVerification }) {
  const { t, language } = useI18n();
  const [method, setMethod] = useState(scanCode ? 'phone' : 'email');
  const [mode, setMode] = useState('signIn');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [verifiedNumber, setVerifiedNumber] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [chair, setChair] = useState(null);
  const [captchaVersion, setCaptchaVersion] = useState(0);
  const verifier = useRef(null);
  const phoneApplication = useRef(null);
  const emailMode = method === 'email';
  const barberSignup = mode === 'barber';
  const signingUp = emailMode && (mode === 'signUp' || barberSignup);
  const resetting = emailMode && mode === 'reset';
  const checkIn = scanCode && !chair?.suspended;

  useEffect(() => {
    let current = true;
    if (scanCode) call('getChair', { code: scanCode }).then((result) => { if (current) setChair(result); }).catch((cause) => {
      if (current && isUnavailableChairLink(cause)) {
        setChair(null);
        clearChairLink();
      }
    });
    return () => { current = false; };
  }, [scanCode, clearChairLink, call]);

  useEffect(() => () => verifier.current?.clear(), []);

  function resetPhoneVerifier() {
    verifier.current?.clear();
    verifier.current = null;
    setCaptchaVersion((current) => current + 1);
  }

  async function submitEmail(form) {
    const address = email.trim().toLowerCase();
    if (resetting) {
      await sendPasswordResetEmail(auth, address, { url: continueUrl() });
      setNotice('Check your inbox for a link to reset your password.');
      return;
    }
    const password = form.get('password');
    if (!signingUp) {
      await signInWithEmailAndPassword(auth, address, password);
      return;
    }
    if (password.length < 8 || !/[A-Z]/.test(password)) throw new Error(passwordRequirements);
    if (password !== form.get('confirmPassword')) throw new Error('The passwords do not match.');

    const application = barberSignup ? { ...barberApplicationFields(form), contact: address } : null;
    if (application) rememberBarberDraft(application);
    const credential = await createUserWithEmailAndPassword(auth, address, password);
    if (!application) {
      rememberOfferChoice(address, form.has('receiveOffers'));
      await submitOfferChoice(credential.user, call).catch(() => {});
    }
    if (application) {
      try {
        await call('saveBarberApplication', application);
        clearBarberDraft(address);
      } catch {
        // The signup browser can retry the draft after the email address is verified.
      }
    }
    try {
      await sendEmailVerification(credential.user, { url: continueUrl() });
      reportVerification({ notice: 'Verification email sent.' });
    } catch (cause) {
      reportVerification({ error: authMessage(cause) });
    }
  }

  async function submitPhone(form) {
    if (confirmation) {
      const credential = await confirmation.confirm(normalizeDigits(form.get('code').trim()));
      if (barberSignup && phoneApplication.current) {
        const application = phoneApplication.current;
        await call('saveBarberApplication', application);
        clearBarberDraft(application.contact);
      } else if (barberSignup) await submitBarberDraft(credential.user, call);
      return;
    }
    const number = normalizePhone(phone);
    try {
      verifier.current ??= new RecaptchaVerifier(auth, 'sms-recaptcha', { size: 'invisible', badge: 'inline' });
      const result = await signInWithPhoneNumber(auth, number, verifier.current);
      if (barberSignup) {
        phoneApplication.current = { ...barberApplicationFields(form), contact: number };
        rememberBarberDraft(phoneApplication.current);
      }
      setVerifiedNumber(number);
      setConfirmation(result);
    } catch (cause) {
      resetPhoneVerifier();
      throw cause;
    }
  }

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    setNotice('');
    auth.languageCode = language;
    try {
      if (emailMode) await submitEmail(form);
      else await submitPhone(form);
    } catch (cause) {
      setError(!emailMode && !confirmation && smsSendErrors.has(cause.code) ? smsUnavailable : authMessage(cause));
    }
    finally { setBusy(false); }
  }

  function changeMode(next) {
    if (confirmation) {
      if (phoneApplication.current) clearBarberDraft(phoneApplication.current.contact);
      phoneApplication.current = null;
      setConfirmation(null);
      resetPhoneVerifier();
    }
    setMode(next);
    setError('');
    setNotice('');
  }

  const heading = barberSignup && !confirmation ? 'Sign up as a barber' : emailMode ? (resetting ? 'Reset your password' : signingUp ? 'Create your account' : 'Sign in to ChairMarks') :
    confirmation ? 'Check your messages' : checkIn ? 'Verify your mobile number to check in' : 'Sign in to ChairMarks';
  const button = emailMode ? (resetting ? 'Send reset link' : signingUp ? 'Create account' : 'Sign in') :
    confirmation ? 'Verify code' : 'Send SMS code';

  return <AuthLayout barber={barberSignup && !confirmation} showBanner={!scanCode && !confirmation && !barberSignup && !resetting}>
    {chair && <p className="scan-tag"><QrCode size={18} /> <bdi>{chair.barberName}</bdi> · <bdi>{chair.chairName}</bdi></p>}
    {chair?.suspended && <Feedback error>Check-ins are paused at this chair.</Feedback>}
    <span className="metric-icon auth-icon">{emailMode ? <Mail size={23} /> : <Smartphone size={23} />}</span>
    <h1>{t(heading)}</h1>
    {!scanCode && mode === 'signIn' && !confirmation && <p className="muted">{t('QR check-ins, haircut rewards, and booking for Saudi barbershops.')}</p>}
    {barberSignup && !confirmation && <p className="muted">{t('Verify your contact to send your chair request to the owner.')}</p>}
    <div className="auth-method" role="group" aria-label={t('Sign-in method')}>
      <button type="button" aria-pressed={emailMode} disabled={busy} onClick={() => { if (!emailMode) { setMethod('email'); changeMode(barberSignup ? 'barber' : 'signIn'); } }}><Mail size={17} />{t('Email')}</button>
      <button type="button" aria-pressed={!emailMode} disabled={busy} onClick={() => { if (emailMode) { setMethod('phone'); changeMode(barberSignup ? 'barber' : 'signIn'); } }}><Smartphone size={17} />{t('Mobile number')}</button>
    </div>
    {!emailMode && <p className="muted">{t(confirmation ? 'Enter the six-digit code sent to {number}.' : checkIn ?
      'Enter your Saudi mobile number. After the SMS code, first-time customers will be asked for their name.' : barberSignup ?
        'Enter your Saudi mobile number to verify your barber account.' :
      'Enter your Saudi mobile number to get a sign-in code by SMS.', { number: verifiedNumber })}</p>}
    <form key={mode} className="stack-form" onSubmit={submit}>
      {barberSignup && !confirmation && <BarberApplicationFields call={call} />}
      {emailMode ? <>
        <label>{t('Email address')}<input type="email" dir="ltr" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
        {!resetting && <PasswordField autoComplete={signingUp ? 'new-password' : 'current-password'} />}
        {signingUp && <>
          <small className="muted">{t(passwordRequirements)}</small>
          <PasswordField autoComplete="new-password" confirmation />
        </>}
      </> : confirmation ? <label>{t('Verification code')}<input name="code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9٠-٩۰-۹০-৯०-९]{6}" maxLength={6} placeholder="123456" required autoFocus /></label> :
        <label>{t('Mobile number')}<PhoneInput value={phone} onChange={(event) => setPhone(event.target.value)} required /></label>}
      {!emailMode && !confirmation && <small className="muted">{t('Google receives your phone number to send the code and help prevent abuse.')}</small>}
      {(signingUp || (barberSignup && !confirmation)) && <OfferConsent />}
      {barberSignup && !confirmation && <BarberTermsConsent />}
      <Feedback error>{error}</Feedback><Feedback>{notice}</Feedback>
      <Button type="submit" disabled={busy}>{t(busy ? 'Please wait…' : button)}</Button>
    </form>
    {emailMode && <div className="auth-links">
      <button className="text-button" disabled={busy} onClick={() => changeMode(mode === 'signIn' ? 'signUp' : 'signIn')}>
        {t(mode === 'signIn' ? 'Create account' : 'Back to sign-in')}
      </button>
      {mode === 'signIn' && <button className="text-button" disabled={busy} onClick={() => changeMode('reset')}>{t('Forgot password?')}</button>}
    </div>}
    {!scanCode && !resetting && !confirmation && <div className="auth-links">
      {barberSignup ? !emailMode && <button type="button" className="text-button" disabled={busy} onClick={() => changeMode('signIn')}>{t('Back to sign-in')}</button> :
        <Button variant="secondary" className="barber-signup" disabled={busy} onClick={() => changeMode('barber')}>{t('Sign up as a barber')}</Button>}
    </div>}
    {!emailMode && error === smsUnavailable && <div className="auth-links">
      <button type="button" className="text-button" onClick={() => { setMethod('email'); changeMode('signIn'); }}>{t('Continue with email')}</button>
    </div>}
    {!emailMode && confirmation && <button className="text-button" disabled={busy} onClick={() => {
      if (phoneApplication.current) clearBarberDraft(phoneApplication.current.contact);
      phoneApplication.current = null;
      setConfirmation(null);
      setError('');
      resetPhoneVerifier();
    }}>{t('Change number or resend code')}</button>}
    <div key={captchaVersion} id="sms-recaptcha" className="sms-recaptcha" hidden={emailMode} />
  </AuthLayout>;
}

export function VerifyEmail({ account, initialMessage, signOut }) {
  const { t, language } = useI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  async function check() {
    const current = auth.currentUser;
    if (!current) return false;
    await reload(current);
    if (!current.emailVerified) return false;
    await getIdToken(current, true);
    return true;
  }

  useEffect(() => {
    const checkOnReturn = () => { if (!document.hidden) check().catch(() => {}); };
    checkOnReturn();
    document.addEventListener('visibilitychange', checkOnReturn);
    return () => document.removeEventListener('visibilitychange', checkOnReturn);
  }, []);

  async function verify() {
    setBusy(true);
    setMessage(null);
    try {
      if (!(await check())) setMessage({ error: 'Your email is awaiting verification. Open the link in your inbox.' });
    } catch (cause) { setMessage({ error: authMessage(cause) }); }
    finally { setBusy(false); }
  }

  async function resend() {
    setBusy(true);
    setMessage(null);
    auth.languageCode = language;
    try {
      await sendEmailVerification(auth.currentUser, { url: continueUrl() });
      setMessage({ notice: 'Verification email sent.' });
    } catch (cause) { setMessage({ error: authMessage(cause) }); }
    finally { setBusy(false); }
  }

  const feedback = message ?? initialMessage;
  return <AuthLayout>
    <span className="metric-icon auth-icon"><Mail size={23} /></span>
    <h1>{t('Verify your email')}</h1>
    <p className="muted">{t('Open the verification link sent to {email}, then return here.', { email: account.email })}</p>
    <div className="verify-actions">
      <Feedback error>{feedback?.error}</Feedback><Feedback>{feedback?.notice}</Feedback>
      <Button onClick={verify} disabled={busy}>{t('I verified my email')}</Button>
      <Button variant="secondary" onClick={resend} disabled={busy}>{t('Resend verification email')}</Button>
      <Button variant="quiet" onClick={signOut} disabled={busy}>{t('Sign out')}</Button>
    </div>
  </AuthLayout>;
}
