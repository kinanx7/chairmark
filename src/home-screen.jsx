import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from './i18n';
import { Button, Modal } from './ui';

const dismissedKey = 'chairmark-home-screen-dismissed';
const standalone = '(display-mode: standalone)';
const guide = {
  ios: ['In Safari, tap the Share button.', 'Choose Add to Home Screen.', 'Tap Add.'],
  android: ['In Chrome, open the three-dot menu.', 'Choose Install and create shortcut, then Create shortcut.', 'Tap Add.'],
};

function mobilePlatform() {
  const { userAgent, platform, maxTouchPoints } = navigator;
  if (/iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  return /Android/i.test(userAgent) ? 'android' : null;
}

export function HomeScreenPrompt({ enabled, scannedChair, openHomepage }) {
  const { t } = useI18n();
  const [platform] = useState(mobilePlatform);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissedKey) === 'true');
  const [installed, setInstalled] = useState(() => navigator.standalone === true || matchMedia(standalone).matches);
  const [ready, setReady] = useState(false);
  const [nativePrompt, setNativePrompt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    if (!platform || dismissed || installed) return undefined;
    const displayMode = matchMedia(standalone);
    function onInstallPrompt(event) {
      event.preventDefault();
      setNativePrompt(event);
    }
    function onInstalled() {
      setInstalled(true);
      localStorage.setItem(dismissedKey, 'true');
    }
    function onDisplayMode(event) { setInstalled(event.matches); }
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    displayMode.addEventListener('change', onDisplayMode);
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      displayMode.removeEventListener('change', onDisplayMode);
    };
  }, [dismissed, installed, platform]);

  useEffect(() => {
    if (!platform || !enabled || ready || dismissed || installed) return undefined;
    const timer = window.setTimeout(() => setReady(true), 1500);
    return () => window.clearTimeout(timer);
  }, [dismissed, enabled, installed, platform, ready]);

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

  if (!platform || !enabled || dismissed || installed || !ready) return null;

  return <>
    <aside className="home-screen-hud" aria-label={t('Add ChairMark to your home screen')}>
      <img src={`${import.meta.env.BASE_URL}icons/chairmark-192.png`} width="42" height="42" alt="" />
      <div className="home-screen-action">
        <strong>ChairMark</strong>
        <Button onClick={addToHomeScreen} disabled={busy}>{t('Add to Home Screen')}</Button>
      </div>
      <button type="button" className="icon-button" aria-label={t('Dismiss home screen prompt')} onClick={dismiss} disabled={busy}>
        <X size={19} aria-hidden="true" />
      </button>
    </aside>
    {showGuide && <Modal title={t('Add ChairMark to your home screen')} close={() => setShowGuide(false)}>
      {scannedChair && <Button variant="secondary" onClick={openHomepage}>{t('Open the ChairMark homepage first')}</Button>}
      <ol className="home-screen-steps">{guide[platform].map((step) => <li key={step}>{t(step)}</li>)}</ol>
      <div className="modal-actions"><Button onClick={dismiss}>{t('Done')}</Button></div>
    </Modal>}
  </>;
}
