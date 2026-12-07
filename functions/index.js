import { randomBytes } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getDatabaseWithUrl } from 'firebase-admin/database';
import { defineString } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const app = initializeApp();
const ownerEmail = defineString('CHAIRMARK_OWNER_EMAIL');
const databaseUrl = defineString('CHAIRMARK_DATABASE_URL');
const callable = (handler) => onCall({ region: 'europe-west1', maxInstances: 10 }, handler);

function ref(path) {
  const url = process.env.FIREBASE_DATABASE_EMULATOR_HOST
    ? `https://${process.env.GCLOUD_PROJECT}-default-rtdb.firebaseio.com`
    : databaseUrl.value();
  return getDatabaseWithUrl(url, app).ref(path);
}

const read = async (path) => (await ref(path).get()).val();
const shopPath = (barberId) => `shops/${barberId}`;
const chairPath = (barberId, chairId) => `${shopPath(barberId)}/chairs/${chairId}`;
const threshold = async () => (await read('program/threshold')) ?? 5;

async function rewardDefaults() {
  const program = await read('program');
  const legacy = program?.threshold ?? 5;
  return { legacy, forNewChairs: program?.newChairThreshold ?? legacy };
}

function requiredAuth(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  return request.auth;
}

function isOwner(auth) {
  return auth.token.email_verified === true && typeof auth.token.email === 'string' &&
    auth.token.email.toLowerCase() === ownerEmail.value().trim().toLowerCase();
}

function requiredOwner(request) {
  if (!isOwner(requiredAuth(request))) throw new HttpsError('permission-denied', 'This action requires the owner account.');
}

function validPhone(phone) {
  return typeof phone === 'string' && /^\+9665\d{8}$/.test(phone);
}

function validEmail(email) {
  return typeof email === 'string' && Buffer.byteLength(email) <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function emailKey(email) {
  return `email_${Buffer.from(email.toLowerCase(), 'utf8').toString('base64url')}`;
}

function verifiedIdentity(auth) {
  const phone = auth.token.phone_number;
  if (auth.token.firebase?.sign_in_provider === 'phone' && validPhone(phone)) return phone;
  const email = auth.token.email;
  if (auth.token.email_verified === true && validEmail(email)) return emailKey(email);
  throw new HttpsError('permission-denied', 'Sign in with a verified email or Saudi mobile number.');
}

function managerKey(chair) {
  return chair?.managerEmail ? emailKey(chair.managerEmail) : chair?.managerPhone || '';
}

function label(value, field, max = 80) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > max) throw new HttpsError('invalid-argument', `Enter a valid ${field} (1–${max} characters).`);
  return name;
}

function id(value, max = 80) {
  if (typeof value !== 'string' || value.length < 12 || value.length > max || !/^[a-zA-Z0-9_-]+$/.test(value)) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  return value;
}

function requiredRecord(record, message) {
  if (!record) throw new HttpsError('not-found', message);
  return record;
}

function rewardTarget(value) {
  if (!Number.isInteger(value) || value < 1 || value > 100) throw new HttpsError('invalid-argument', 'Enter a whole number from 1 to 100.');
  return value;
}

function requireActiveShop(shop) {
  if (shop.deletedAt) throw new HttpsError('not-found', 'This barber is no longer available.');
}

function requireActiveChair(chair) {
  if (!chair || chair.deletedAt) throw new HttpsError('not-found', 'This chair is no longer available.');
  return chair;
}

async function readActiveChair(barberId, chairId) {
  const [deletedAt, chair] = await Promise.all([read(`${shopPath(barberId)}/deletedAt`), read(chairPath(barberId, chairId))]);
  return deletedAt || chair?.deletedAt ? null : chair;
}

async function transactShop(barberId, mutate, { allowEmpty = false } = {}) {
  const shop = ref(shopPath(barberId));
  const snapshot = await shop.get();
  if (!allowEmpty) requiredRecord(snapshot.val(), 'This barber could not be found.');
  let failure;
  let output;
  const result = await shop.transaction((state) => {
    if (state === null && !allowEmpty) return null;
    const shopState = state ?? {};
    try {
      output = mutate(shopState);
      return shopState;
    } catch (error) {
      failure = error;
      return undefined;
    }
  }, undefined, false);
  if (failure) throw failure;
  if (!result.committed || !result.snapshot.exists()) throw new HttpsError('aborted', 'Something went wrong. Please try again.');
  return output;
}

function visitView(id, visit) {
  const { customerName, barberName, chairName, chairId, status, kind, createdAt } = visit;
  return { id, customerName, barberName, chairName, chairId, status, kind, createdAt };
}

async function listVisits(barberId, index, prefix, limit, newest) {
  const range = ref(`${shopPath(barberId)}/visits`).orderByChild(index).startAt(prefix).endAt(`${prefix}\uf8ff`);
  const snapshot = await (newest ? range.limitToLast(limit) : range.limitToFirst(limit)).get();
  const visits = [];
  snapshot.forEach((item) => { visits.push(visitView(item.key, item.val())); });
  return newest ? visits.reverse() : visits;
}

async function ownerDashboard() {
  const [directory, defaults] = await Promise.all([read('directory'), rewardDefaults()]);
  const results = await Promise.all(Object.entries(directory ?? {}).map(async ([id, shop]) => {
    const deletedAt = await read(`${shopPath(id)}/deletedAt`);
    if (deletedAt) return null;
    const [chairs, counts] = await Promise.all([read(`${shopPath(id)}/chairs`), read(`${shopPath(id)}/counts`)]);
    const active = Object.entries(chairs ?? {}).filter(([, chair]) => !chair.deletedAt);
    return { id, ...shop, counts, chairs: active.map(([chairId, chair]) => ({
      id: chairId, ...chair, visitsPerReward: chair.visitsPerReward ?? defaults.legacy,
    })).sort((a, b) => a.createdAt - b.createdAt) };
  }));
  const barbers = results.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
  const approved = barbers.reduce((sum, shop) => sum + (shop.counts?.approved ?? 0), 0);
  const pending = barbers.reduce((sum, shop) => sum + (shop.counts?.pending ?? 0), 0);
  return { role: 'owner', name: 'Kinan', threshold: defaults.forNewChairs, approved, pending,
    barbers: barbers.map(({ counts, ...shop }) => shop) };
}

async function assignedChairs(identity) {
  const assignments = await read(`managerAssignments/${identity}`);
  const chairs = await Promise.all(Object.entries(assignments ?? {}).map(async ([id, barberId]) => {
    const chair = await readActiveChair(barberId, id);
    return managerKey(chair) === identity ? { id, barberId, name: chair.name, managerName: chair.managerName } : null;
  }));
  return chairs.filter(Boolean);
}

async function managerDashboard(chairs, identity) {
  const results = await Promise.all(chairs.map(async (chair) => {
    const { id, barberId } = chair;
    const [shop, pending, recent] = await Promise.all([
      read(`directory/${barberId}`), listVisits(barberId, 'chairTimeline', `${id}:pending:`, 50, false),
      listVisits(barberId, 'chairTimeline', `${id}:approved:`, 12, true),
    ]);
    const current = await readActiveChair(barberId, id);
    return managerKey(current) === identity && shop ? {
      ...chair, barberName: shop.name, suspended: Boolean(current.suspendedAt), pending, recent,
    } : null;
  }));
  const visible = results.filter(Boolean);
  return visible.length ? { role: 'manager', name: visible[0].managerName, chairs: visible } : null;
}

async function customerDashboard(uid) {
  const [profile, requiredVisits] = await Promise.all([read(`profiles/${uid}`), threshold()]);
  const history = await Promise.all(Object.keys(profile?.barbers ?? {}).map(async (barberId) => {
    const [card, visits, shop, deletedAt] = await Promise.all([
      read(`${shopPath(barberId)}/cards/${uid}`), listVisits(barberId, 'customerTimeline', `${uid}:`, 50, true),
      read(`directory/${barberId}`), read(`${shopPath(barberId)}/deletedAt`),
    ]);
    return { card: card && shop ? { barberId, barberName: shop.name, unavailable: Boolean(deletedAt), ...card } : null, visits };
  }));
  const visits = history.flatMap((item) => item.visits).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  return { role: 'customer', name: profile?.name ?? '', threshold: requiredVisits, visits,
    cards: history.map((item) => item.card).filter(Boolean) };
}

export const getDashboard = callable(async (request) => {
  const auth = requiredAuth(request);
  if (isOwner(auth)) return ownerDashboard();
  const identity = verifiedIdentity(auth);
  const chairs = await assignedChairs(identity);
  const manager = chairs.length ? await managerDashboard(chairs, identity) : null;
  return manager ?? customerDashboard(auth.uid);
});

export const saveProfile = callable(async (request) => {
  const auth = requiredAuth(request);
  verifiedIdentity(auth);
  await ref(`profiles/${auth.uid}/name`).set(label(request.data?.name, 'name'));
  return { ok: true };
});

export const addBarber = callable(async (request) => {
  requiredOwner(request);
  const name = label(request.data?.name, 'barber name');
  const area = request.data?.area ? label(request.data.area, 'area') : '';
  const barber = ref('directory').push();
  await barber.set({ name, area, createdAt: Date.now() });
  return { id: barber.key };
});

export const updateChair = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const name = label(request.data?.name, 'chair name');
  const managerPhone = request.data?.managerPhone || '';
  const enteredEmail = request.data?.managerEmail || '';
  if (managerPhone && !validPhone(managerPhone)) throw new HttpsError('invalid-argument', 'Enter a Saudi mobile number.');
  if (enteredEmail && !validEmail(enteredEmail)) throw new HttpsError('invalid-argument', 'Enter a valid email address.');
  if (managerPhone && enteredEmail) throw new HttpsError('invalid-argument', 'Choose one email address or mobile number for the manager.');
  const managerEmail = enteredEmail.toLowerCase();
  const managerName = managerPhone || managerEmail ? label(request.data?.managerName, 'manager name') : '';
  const visitsPerReward = request.data?.visitsPerReward == null ? null : rewardTarget(request.data.visitsPerReward);

  const [directory, defaults, deletedAt] = await Promise.all([read(`directory/${barberId}`), rewardDefaults(), read(`${shopPath(barberId)}/deletedAt`)]);
  requiredRecord(directory, 'This barber could not be found.');
  requireActiveShop({ deletedAt });
  const editing = Boolean(request.data?.chairId);
  const chairId = editing ? id(request.data.chairId) : ref(`${shopPath(barberId)}/chairs`).push().key;
  if (editing) requireActiveChair(await read(chairPath(barberId, chairId)));
  const code = editing ? null : randomBytes(18).toString('base64url');
  const details = { name, managerPhone, managerEmail, managerName };
  const lookups = {};
  if (code) lookups[`chairCodes/${code}`] = { barberId, chairId };
  // Publish lookup pointers before the chair becomes available. The chair record controls access.
  const identity = managerKey(details);
  if (identity) lookups[`managerAssignments/${identity}/${chairId}`] = barberId;
  if (Object.keys(lookups).length) await ref().update(lookups);
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chairs = state.chairs ??= {};
    const previous = editing ? requireActiveChair(chairs[chairId]) : { code, createdAt: Date.now() };
    chairs[chairId] = { ...previous, ...details,
      visitsPerReward: visitsPerReward ?? previous.visitsPerReward ?? (editing ? defaults.legacy : defaults.forNewChairs) };
    return { id: chairId };
  }, { allowEmpty: !editing });
});

export const updateLoyalty = callable(async (request) => {
  requiredOwner(request);
  await ref('program/newChairThreshold').set(rewardTarget(request.data?.threshold));
  return { ok: true };
});

export const payChairSubscription = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const days = request.data?.days ?? 30;
  const paidAt = Date.now();
  const maxDays = Math.floor((8_640_000_000_000_000 - paidAt) / 86_400_000);
  if (!Number.isSafeInteger(days) || days < 1 || days > maxDays) {
    throw new HttpsError('invalid-argument', 'Enter a valid whole number of days.');
  }
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    chair.paidUntil = paidAt + days * 86_400_000;
    delete chair.suspendedAt;
    return { paidUntil: chair.paidUntil };
  });
});

export const suspendChair = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const suspendedAt = Date.now();
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    chair.suspendedAt ??= suspendedAt;
    return { suspendedAt: chair.suspendedAt };
  });
});

function finishVisit(state, id, visit, status, time) {
  visit.status = status;
  visit.reviewedAt = time;
  visit.chairTimeline = `${visit.chairId}:${status}:${time}`;
  const pending = state.locks?.[visit.customerId];
  if (pending?.[visit.chairId] === id) delete pending[visit.chairId];
  const counts = state.counts ??= {};
  counts.pending = Math.max(0, (counts.pending ?? 0) - 1);
}

function declineDeletedRequests(state, time, chairId) {
  for (const [id, visit] of Object.entries(state.visits ?? {})) {
    if (visit.status === 'pending' && (!chairId || visit.chairId === chairId)) finishVisit(state, id, visit, 'declined', time);
  }
}

export const deleteChair = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const deletedAt = Date.now();
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requiredRecord(state.chairs?.[chairId], 'This chair could not be found.');
    if (!chair.deletedAt) {
      chair.deletedAt = deletedAt;
      declineDeletedRequests(state, deletedAt, chairId);
    }
    return { ok: true };
  });
});

export const deleteBarber = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  requiredRecord(await read(`directory/${barberId}`), 'This barber could not be found.');
  const deletedAt = Date.now();
  return transactShop(barberId, (state) => {
    if (!state.deletedAt) {
      state.deletedAt = deletedAt;
      declineDeletedRequests(state, deletedAt);
    }
    return { ok: true };
  }, { allowEmpty: true });
});

async function resolveChair(code) {
  return requiredRecord(await read(`chairCodes/${id(code)}`), 'This chair QR code could not be found.');
}

export const getChair = callable(async (request) => {
  const { barberId, chairId } = await resolveChair(request.data?.code);
  const [shop, record, legacy] = await Promise.all([read(`directory/${barberId}`), readActiveChair(barberId, chairId), threshold()]);
  const chair = requireActiveChair(record);
  const suspended = Boolean(chair.suspendedAt);
  return { barberId, barberName: requiredRecord(shop, 'This barber could not be found.').name,
    chairName: chair.name, available: !suspended && Boolean(managerKey(chair)), suspended, threshold: chair.visitsPerReward ?? legacy };
});

export const requestVisit = callable(async (request) => {
  const auth = requiredAuth(request);
  const identity = verifiedIdentity(auth);
  const kind = request.data?.kind;
  if (!['visit', 'reward'].includes(kind)) throw new HttpsError('invalid-argument', 'Choose a visit or a reward.');
  const uid = auth.uid;
  const visitId = `${uid}_${id(request.data?.requestId)}`;
  const { barberId, chairId } = await resolveChair(request.data?.code);
  const [shop, name, assignments, legacy] = await Promise.all([
    read(`directory/${barberId}`), read(`profiles/${uid}/name`), assignedChairs(identity), kind === 'reward' ? threshold() : 0,
  ]);
  if (isOwner(auth) || assignments.length) throw new HttpsError('permission-denied', 'Sign in with a customer account to request a visit.');
  const barber = requiredRecord(shop, 'This barber could not be found.');
  requiredRecord(name, 'Add your name before requesting a visit.');

  // Write the customer lookup before the visit so a completed request always appears in their history.
  await ref(`profiles/${uid}/barbers/${barberId}`).set(true);
  const createdAt = Date.now();
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    const visits = state.visits ??= {};
    const existing = visits[visitId];
    if (existing) {
      if (existing.chairId !== chairId || existing.kind !== kind) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
      return { id: visitId };
    }
    if (chair.suspendedAt) {
      throw new HttpsError('failed-precondition', 'Check-ins are paused at this chair.', { reason: 'chair-suspended' });
    }
    if (!managerKey(chair)) throw new HttpsError('failed-precondition', 'This chair is not accepting check-ins yet.');
    const locks = state.locks ??= {};
    const pending = locks[uid] ??= {};
    if (pending[chairId]) throw new HttpsError('already-exists', 'You already have a request waiting at this chair.');
    const cost = kind === 'reward' ? chair.visitsPerReward ?? legacy : 0;
    if (cost && (state.cards?.[uid]?.available ?? 0) < cost) throw new HttpsError('failed-precondition', 'You have not earned a free haircut at this barber yet.');
    visits[visitId] = { customerId: uid, customerName: name, barberName: barber.name, chairId, chairName: chair.name, kind, cost,
      status: 'pending', createdAt, customerTimeline: `${uid}:${createdAt}`, chairTimeline: `${chairId}:pending:${createdAt}` };
    pending[chairId] = visitId;
    const counts = state.counts ??= {};
    counts.pending = (counts.pending ?? 0) + 1;
    return { id: visitId };
  });
});

export const reviewVisit = callable(async (request) => {
  const auth = requiredAuth(request);
  const identity = verifiedIdentity(auth);
  const barberId = id(request.data?.barberId);
  const visitId = id(request.data?.visitId, 220);
  const status = request.data?.status;
  if (!['approved', 'declined'].includes(status)) throw new HttpsError('invalid-argument', 'Choose to confirm or decline the request.');

  const reviewedAt = Date.now();
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const visit = requiredRecord(state.visits?.[visitId], 'This request could not be found.');
    if (managerKey(requireActiveChair(state.chairs?.[visit.chairId])) !== identity) throw new HttpsError('permission-denied', 'This request belongs to another chair.');
    if (visit.customerId === auth.uid && status === 'approved') throw new HttpsError('permission-denied', 'A manager cannot confirm their own visit.');
    if (visit.status === status) return { status };
    if (visit.status !== 'pending') throw new HttpsError('failed-precondition', 'This request has already been reviewed.');

    if (status === 'approved') {
      const cards = state.cards ??= {};
      const card = cards[visit.customerId] ??= { available: 0, total: 0 };
      if (visit.kind === 'reward') {
        if (card.available < visit.cost) throw new HttpsError('failed-precondition', 'This customer has already used these credits. Decline the request to clear it.');
        card.available -= visit.cost;
      } else {
        card.available += 1;
        card.total += 1;
        const counts = state.counts ??= {};
        counts.approved = (counts.approved ?? 0) + 1;
      }
    }
    finishVisit(state, visitId, visit, status, reviewedAt);
    return { status };
  });
});
