import { barberTermsVersion } from '../functions/barber-terms';

const draftKey = 'chairmark-barber-application';

function readDraft() {
  try { return JSON.parse(sessionStorage.getItem(draftKey)); }
  catch { return null; }
}

export function rememberBarberDraft(details) {
  try { sessionStorage.setItem(draftKey, JSON.stringify(details)); } catch { /* The current signup can still submit directly. */ }
}

export function clearBarberDraft(contact) {
  try {
    if (!contact || readDraft()?.contact === contact) sessionStorage.removeItem(draftKey);
  } catch { /* Storage is optional. */ }
}

export async function submitBarberDraft(account, call) {
  const draft = readDraft();
  if (!draft || ![account?.email?.toLowerCase(), account?.phoneNumber].includes(draft.contact)) return;
  if (draft.termsVersion !== barberTermsVersion) {
    clearBarberDraft(draft.contact);
    return;
  }
  await call('saveBarberApplication', draft);
  clearBarberDraft(draft.contact);
}
