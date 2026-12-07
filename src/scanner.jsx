import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import jsQR from 'jsqr';
import { chairLink, parseChairCode } from './model';
import { Feedback, Modal } from './ui';
import { useI18n } from './i18n';

function decodeFrame(canvas, source, width, height) {
  const scale = Math.min(1, 960 / Math.max(width, height));
  const scaledWidth = Math.max(1, Math.round(width * scale));
  const scaledHeight = Math.max(1, Math.round(height * scale));
  if (canvas.width !== scaledWidth || canvas.height !== scaledHeight) {
    canvas.width = scaledWidth;
    canvas.height = scaledHeight;
  }
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, scaledWidth, scaledHeight);
  const pixels = context.getImageData(0, 0, scaledWidth, scaledHeight);
  return jsQR(pixels.data, scaledWidth, scaledHeight, { inversionAttempts: 'dontInvert' })?.data;
}

function readChair(value, reportError) {
  const code = parseChairCode(value);
  if (!code) reportError('This QR code does not match a chair on this website.');
  return code;
}

export function ChairScanner({ close }) {
  const { t } = useI18n();
  const video = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let stream;
    let frameId;
    let lastFrame = 0;
    const preview = video.current;
    const canvas = document.createElement('canvas');

    function stopCamera() {
      cancelAnimationFrame(frameId);
      stream?.getTracks().forEach((track) => track.stop());
    }

    function scan(timestamp) {
      if (!active) return;
      if (preview.videoWidth && preview.readyState >= 2 && timestamp - lastFrame > 125) {
        lastFrame = timestamp;
        const decoded = decodeFrame(canvas, preview, preview.videoWidth, preview.videoHeight);
        const code = decoded ? readChair(decoded, setError) : null;
        if (code) {
          stopCamera();
          location.assign(chairLink(code));
          return;
        }
      }
      frameId = requestAnimationFrame(scan);
    }

    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable');
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 960 } } });
        if (!active) { stopCamera(); return; }
        preview.srcObject = stream;
        await preview.play();
        if (active) { setReady(true); frameId = requestAnimationFrame(scan); }
      } catch {
        stopCamera();
        if (active) setError('Camera unavailable. Allow camera access or choose a QR photo.');
      }
    }

    start();
    return () => { active = false; stopCamera(); };
  }, []);

  async function usePhoto(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    setError('');
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      const value = decodeFrame(document.createElement('canvas'), bitmap, bitmap.width, bitmap.height);
      if (!value) { setError('No QR code was found in this photo.'); return; }
      const code = readChair(value, setError);
      if (code) location.assign(chairLink(code));
    } catch { setError('Could not open this photo. Try a JPG or PNG image.'); }
    finally { bitmap?.close(); }
  }

  return <Modal title={t('Scan a chair QR code')} close={close}>
    <p className="muted">{t('Point your camera at the QR code on your table.')}</p>
    <div className="camera-preview" hidden={!ready}><video ref={video} muted playsInline /><span aria-hidden="true" /></div>
    {!ready && !error && <p role="status">{t('Opening camera…')}</p>}
    <Feedback error>{error}</Feedback>
    <label className="button secondary qr-photo"><ImagePlus size={17} />{t('Choose QR photo')}
      <input className="sr-only" type="file" accept="image/*" aria-label={t('Choose QR photo')} onChange={usePhoto} />
    </label>
  </Modal>;
}
