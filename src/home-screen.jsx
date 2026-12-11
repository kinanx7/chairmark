import React, { createContext, useContext, useEffect, useState } from 'react';
import { Smartphone, X } from 'lucide-react';
import { useI18n } from './i18n';
import { Button, Modal } from './ui';

const dismissedKey = 'chairmark-home-screen-dismissed';
const standalone = '(display-mode: standalone)';
const HomeScreenContext = createContext(null);
const guide = {
  ios: ['In Safari, tap the Share button.', 'Choose Add to Home Screen.', 'Turn on Open as Web App if shown, then tap Add.'],
  android: ['In Chrome, open the three-dot menu.', 'Choose Install and create shortcut, then Create shortcut.', 'Tap Add.'],
};

function mobilePlatform() {
  const { userAgent, platform, maxTouchPoints } = navigator;
  if (/iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  return /Android/i.test(userAgent) ? 'android' : null;
}

export function HomeScreenProvider({ children }) {
  const [platform] = useState(mobilePlatform);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissedKey) === 'true');
  const [installed, setInstalled] = useState(() => navigator.standalone === true || matchMedia(standalone).matches);
  const [nativePrompt, setNativePrompt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    const displayMode = matchMedia(standalone);
    function onInstallPrompt(event) {
      event.preventDefault();
      setNativePrompt(event);
    }
    function onInstalled() {
      setInstalled(true);
      localStorage.setItem(dismissedKey, 'true');
    }
    function onDisplayMode(event) { setInstalled(event.matches || navigator.standalone === true); }
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    displayMode.addEventListener('change', onDisplayMode);
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      displayMode.removeEventListener('change', onDisplayMode);
    };
  }, []);

  function dismiss() {
    localStorage.setItem(dismissedKey, 'true');
    setDismissed(true);
  }

  async function addToHomeScreen() {
    if (!nativePrompt) {
      setShowGuide(true);
      return;
    }
    const prompt = nativePrompt;
    setNativePrompt(null);
    setBusy(true);
    try {
      await prompt.prompt();
      await prompt.userChoice;
      dismiss();
    } catch {
      setShowGuide(true);
    } finally {
      setBusy(false);
    }
  }

  return <HomeScreenContext.Provider value={{ platform, dismissed, installed, busy, showGuide, setShowGuide, dismiss, addToHomeScreen }}>
    {children}
  </HomeScreenContext.Provider>;
}

export function HomeScreenButton() {
  const { t } = useI18n();
  const { installed, busy, addToHomeScreen } = useContext(HomeScreenContext);
  if (installed) return null;
  return <Button variant="secondary" className="home-screen-launcher" onClick={addToHomeScreen} disabled={busy}
    aria-label={t('Add to Home Screen')} title={t('Add to Home Screen')}>
    <Smartphone size={17} aria-hidden="true" /><span>{t('Add to Home Screen')}</span>
  </Button>;
}

export function HomeScreenPrompt({ enabled, scannedChair, openHomepage }) {
  const { t } = useI18n();
  const { platform, dismissed, installed, busy, showGuide, setShowGuide, dismiss, addToHomeScreen } = useContext(HomeScreenContext);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!platform || !enabled || ready || dismissed || installed) return undefined;
    const timer = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(timer);
  }, [dismissed, enabled, installed, platform, ready]);

  function closeGuide() {
    setShowGuide(false);
    dismiss();
  }

  if (installed) return null;

  return <>
    {platform && enabled && !dismissed && ready && <aside className="home-screen-hud" aria-label={t('Add ChairMarks to your home screen')}>
      <img src={`${import.meta.env.BASE_URL}icons/chairmark-192.png`} width="42" height="42" alt="" />
      <div className="home-screen-action">
        <strong>ChairMarks</strong>
        <Button onClick={addToHomeScreen} disabled={busy}>{t('Add to Home Screen')}</Button>
      </div>
      <button type="button" className="icon-button" aria-label={t('Dismiss home screen prompt')} onClick={dismiss} disabled={busy}>
        <X size={19} aria-hidden="true" />
      </button>
    </aside>}
    {showGuide && <Modal title={t('Add ChairMarks to your home screen')} close={closeGuide}>
      {platform && scannedChair && <Button variant="secondary" onClick={openHomepage}>{t('Open the ChairMarks homepage first')}</Button>}
      {platform ? <ol className="home-screen-steps">{guide[platform].map((step) => <li key={step}>{t(step)}</li>)}</ol> :
        <p>{t('Open ChairMarks on your phone, then tap Add to Home Screen in the header.')}</p>}
      <div className="modal-actions"><Button onClick={closeGuide}>{t('Done')}</Button></div>
    </Modal>}
  </>;
}
