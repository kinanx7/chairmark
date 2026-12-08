import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applicationDefault } from 'firebase-admin/app';
import { PKPass } from 'passkit-generator';

const icons = Object.fromEntries(['icon.png', 'icon@2x.png', 'icon@3x.png'].map((file) =>
  [file, readFileSync(new URL(`./wallet-assets/${file}`, import.meta.url))]));

const labels = {
  en: { reward: 'Free haircut', progress: 'Confirmed visits', barber: 'Barber', chair: 'Chair', nearby: 'You’re near your barber.' },
  ar: { reward: 'حلاقة مجانية', progress: 'الزيارات المؤكدة', barber: 'محل الحلاقة', chair: 'الكرسي', nearby: 'أنت بالقرب من محل الحلاقة.' },
  bn: { reward: 'ফ্রি হেয়ারকাট', progress: 'নিশ্চিত ভিজিট', barber: 'বারবারশপ', chair: 'চেয়ার', nearby: 'আপনি আপনার বারবারশপের কাছে আছেন।' },
};

export function appleWalletConfig() {
  const { CHAIRMARK_APPLE_PASS_TYPE_ID: passTypeIdentifier, CHAIRMARK_APPLE_TEAM_ID: teamIdentifier,
    CHAIRMARK_APPLE_SIGNING_SECRET: secret, CHAIRMARK_APPLE_WALLET_URL: url } = process.env;
  if (!passTypeIdentifier || !teamIdentifier || !/^projects\/[a-zA-Z0-9-]+\/secrets\/[a-zA-Z0-9_-]+\/versions\/(?:latest|\d+)$/.test(secret ?? '') || !url) return null;
  try {
    const download = new URL(url);
    if (download.protocol === 'https:' && !download.username && !download.password) return { passTypeIdentifier, teamIdentifier, secret, url };
  } catch { /* Leave the customer control disabled for invalid configuration. */ }
  return null;
}

let cachedSigning;
export async function appleSigning(config) {
  if (cachedSigning?.resource === config.secret && cachedSigning.until > Date.now()) return cachedSigning.value;
  const { access_token: token } = await applicationDefault().getAccessToken();
  const response = await fetch(`https://secretmanager.googleapis.com/v1/${config.secret}:access`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Apple signing credentials are unavailable.');
  const { payload } = await response.json();
  const { ticketKey, wwdr, signerCert, signerKey, signerKeyPassphrase } = JSON.parse(Buffer.from(payload.data, 'base64').toString('utf8'));
  const key = Buffer.from(ticketKey ?? '', 'base64');
  if (key.length !== 32 || !wwdr || !signerCert || !signerKey) throw new Error('Apple signing credentials are incomplete.');
  const value = { key, certificates: { wwdr, signerCert, signerKey, ...(signerKeyPassphrase ? { signerKeyPassphrase } : {}) } };
  cachedSigning = { resource: config.secret, until: Date.now() + 60_000, value };
  return value;
}

export function issueWalletTicket(key, info) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(JSON.stringify({ ...info, expires: Date.now() + 5 * 60_000 })), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64url');
}

export function readWalletTicket(key, ticket) {
  if (typeof ticket !== 'string' || !/^[a-zA-Z0-9_-]{39,1024}$/.test(ticket)) return null;
  try {
    const blob = Buffer.from(ticket, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
    decipher.setAuthTag(blob.subarray(12, 28));
    const info = JSON.parse(Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]).toString('utf8'));
    return info.expires > Date.now() ? info : null;
  } catch { return null; }
}

export function buildApplePass(config, signing, info) {
  const language = Object.hasOwn(labels, info.language) ? info.language : 'en';
  const text = labels[language];
  const number = new Intl.NumberFormat(language);
  const serialNumber = createHmac('sha256', signing.key).update(JSON.stringify([info.uid, info.barberId, info.chairId])).digest('hex');
  const pass = new PKPass(icons, signing.certificates, {
    organizationName: 'ChairMark', logoText: 'ChairMark', description: text.reward, serialNumber,
    passTypeIdentifier: config.passTypeIdentifier, teamIdentifier: config.teamIdentifier,
    backgroundColor: 'rgb(255, 245, 231)', foregroundColor: 'rgb(71, 32, 16)', labelColor: 'rgb(126, 58, 29)',
  });
  pass.type = 'storeCard';
  pass.primaryFields.push({ key: 'progress', label: `${text.reward} · ${text.progress}`, value: `${number.format(Math.min(info.available, info.target))} / ${number.format(info.target)}` });
  pass.secondaryFields.push({ key: 'barber', label: text.barber, value: info.barberName }, { key: 'chair', label: text.chair, value: info.chairName });
  if (info.location) pass.setLocations({ ...info.location, relevantText: info.message || text.nearby });
  return pass.getAsBuffer();
}
