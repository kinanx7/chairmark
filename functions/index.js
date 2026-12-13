import { createHash, randomBytes } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabaseWithUrl } from 'firebase-admin/database';
import { defineString } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { maximumMonthlyPriceHalalas, subscriptionCharge, subscriptionCycleDays } from './subscription.js';
import { barberTermsVersion } from './barber-terms.js';
import { addManagerCheckIn, chairCards, checkInDay, trackChairCustomer, visitDay } from './chair-activity.js';
import { maxImportedShops, maxShopAddressLength, maxShopNameLength, parseShopImport } from './shop-import.js';

const app = initializeApp();
const ownerEmail = defineString('CHAIRMARK_OWNER_EMAIL');
const databaseUrl = defineString('CHAIRMARK_DATABASE_URL');
const callable = (handler) => onCall({ region: 'europe-west1', maxInstances: 10 }, async (request) => {
  if (request.auth && await read(`accountDeletions/${request.auth.uid}`)) {
    throw new HttpsError('unauthenticated', 'This account was deleted. Sign up again to continue.', { reason: 'account-deleted' });
  }
  if (request.auth && isOwner(request.auth)) await verifyOwnerSession(request.auth);
  return handler(request);
});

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
const monthlyPrice = () => read('program/monthlyPriceHalalas');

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

async function verifyOwnerSession(auth) {
  let user;
  try { user = await getAuth(app).getUser(auth.uid); }
  catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
  }
  const validAfter = Math.floor(Date.parse(user?.tokensValidAfterTime) / 1000);
  if (!user?.emailVerified || user.disabled || user.email?.toLowerCase() !== auth.token.email.toLowerCase() ||
    (Number.isFinite(validAfter) && !(auth.token.auth_time >= validAfter))) {
    throw new HttpsError('unauthenticated', 'Your owner session has expired. Sign out and sign in again.');
  }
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

const barberRequestPath = (uid) => `barberRequests/${uid}`;

function barberRequestView(uid, entry) {
  const { name, shopName, area, chairName, email, phone, pendingAt, shopId, termsVersion, termsAcceptedAt } = entry;
  return { uid, name, shopName, area, chairName, email, phone, pendingAt, shopId: shopId ?? null,
    termsVersion: termsVersion ?? null, termsAcceptedAt: termsAcceptedAt ?? null };
}

function isPendingBarber(entry, identity) {
  return entry?.status === 'pending' && entry.identity === identity;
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

function chairIsPaused(chair, now = Date.now()) {
  return Boolean(chair.suspendedAt || (chair.trialUntil && chair.trialUntil <= now && !(chair.paidUntil > now)));
}

async function readActiveChair(barberId, chairId) {
  const [deletedAt, chair] = await Promise.all([read(`${shopPath(barberId)}/deletedAt`), read(chairPath(barberId, chairId))]);
  return deletedAt || chair?.deletedAt ? null : chair;
}

async function transactRecord(record, mutate, { allowEmpty = false } = {}) {
  const snapshot = await record.get();
  if (!allowEmpty) requiredRecord(snapshot.val(), 'This barber could not be found.');
  let failure;
  let output;
  const result = await record.transaction((state) => {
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

function transactShop(barberId, mutate, options) {
  return transactRecord(ref(shopPath(barberId)), mutate, options);
}

function activityView(id, entry) {
  const { customerName, barberName, chairName, chairId, status, kind, createdAt, reviewedAt, requestedAt, scheduledAt } = entry;
  return { id, customerName: customerName ?? '', barberName, chairName, chairId, status, kind, createdAt,
    ...(reviewedAt ? { reviewedAt } : {}), ...(requestedAt ? { requestedAt } : {}), ...(scheduledAt ? { scheduledAt } : {}) };
}

async function listTimeline(barberId, collection, index, prefix, limit, newest, before) {
  const query = ref(`${shopPath(barberId)}/${collection}`).orderByChild(index).startAt(prefix);
  const range = before ? query.endBefore(`${prefix}${before.time}`, before.id) : query.endAt(`${prefix}\uf8ff`);
  const bounded = limit ? (newest ? range.limitToLast(limit) : range.limitToFirst(limit)) : range;
  const snapshot = await bounded.get();
  const records = [];
  snapshot.forEach((item) => { records.push({ id: item.key, value: item.val() }); });
  return newest ? records.reverse() : records;
}

async function listActivity(barberId, collection, index, prefix, limit, newest) {
  const entries = await listTimeline(barberId, collection, index, prefix, limit, newest);
  return entries.map(({ id, value }) => activityView(id, value));
}

async function ownerDashboard() {
  const [directory, defaults, monthlyPriceHalalas, openReports] = await Promise.all([
    read('directory'), rewardDefaults(), monthlyPrice(), ref('checkInStreakReports').orderByChild('reviewedAt').equalTo(null).limitToFirst(100).get(),
  ]);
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
  return { role: 'owner', name: 'Kinan', threshold: defaults.forNewChairs, approved, pending, monthlyPriceHalalas,
    openCheckInReports: openReports.numChildren(),
    barbers: barbers.map(({ counts, ...shop }) => shop) };
}

async function assignedChairs(identity) {
  const assignments = await read(`managerAssignments/${identity}`);
  const chairs = await Promise.all(Object.entries(assignments ?? {}).map(async ([id, barberId]) => {
    const chair = await readActiveChair(barberId, id);
    return managerKey(chair) === identity ? { id, barberId, name: chair.name, managerName: chair.managerName,
      subscriptionDiscount: chair.subscriptionDiscount ?? null, subscriptionDiscountRevision: chair.subscriptionDiscountRevision ?? 0 } : null;
  }));
  return chairs.filter(Boolean);
}

async function managerDashboard(chairs, identity, uid) {
  const [legacyThreshold, announcements, monthlyPriceHalalas] = await Promise.all([threshold(), announcementStatus(uid), monthlyPrice()]);
  const results = await Promise.all(chairs.map(async (chair) => {
    const { id, barberId } = chair;
    const [shop, pending, recent, bookingRequests, confirmed, declined] = await Promise.all([
      read(`directory/${barberId}`), listActivity(barberId, 'visits', 'chairTimeline', `${id}:pending:`, 50, false),
      listActivity(barberId, 'visits', 'chairTimeline', `${id}:approved:`, 12, true),
      listActivity(barberId, 'reservations', 'chairTimeline', `${id}:pending:`, 50, false),
      listActivity(barberId, 'reservations', 'chairTimeline', `${id}:approved:`, 12, true),
      listActivity(barberId, 'reservations', 'chairTimeline', `${id}:declined:`, 12, true),
    ]);
    const current = await readActiveChair(barberId, id);
    return managerKey(current) === identity && shop ? {
      ...chair, barberName: shop.name, code: current.code ?? null, suspended: chairIsPaused(current),
      subscriptionDiscount: current.subscriptionDiscount ?? null, subscriptionDiscountRevision: current.subscriptionDiscountRevision ?? 0,
      trialUntil: current.trialUntil ?? null, pending, recent,
      customersServed: current.customersServed ?? await legacyChairCustomers(barberId, id, identity),
      visitsPerReward: current.visitsPerReward ?? legacyThreshold,
      reservations: [...bookingRequests, ...confirmed, ...declined],
    } : null;
  }));
  const visible = results.filter(Boolean);
  if (!visible.length) return null;
  return { role: 'manager', name: visible[0].managerName, chairs: visible, announcements, monthlyPriceHalalas,
    discounts: await managerDiscounts(uid, visible) };
}

async function legacyChairCustomers(barberId, chairId, identity) {
  return transactShop(barberId, (shop) => {
    const chair = shop.chairs?.[chairId];
    return !shop.deletedAt && !chair?.deletedAt && managerKey(chair) === identity
      ? trackChairCustomer(shop, chair, chairId) : 0;
  });
}

async function readChairCards(barberId, uid) {
  const [cards, legacy] = await Promise.all([
    read(`${shopPath(barberId)}/chairCards/${uid}`), read(`${shopPath(barberId)}/cards/${uid}`),
  ]);
  return cards ?? (legacy ? transactShop(barberId, (shop) =>
    shop.cards?.[uid] ? { ...chairCards(shop, uid) } : shop.chairCards?.[uid] ?? {}) : {});
}

async function rememberChair(uid, barberId, chairId) {
  const saved = ref(`profiles/${uid}/savedChairs/${barberId}/${chairId}`);
  await saved.set(true);
  if (await readActiveChair(barberId, chairId)) return true;
  await saved.remove();
  return false;
}

async function customerSavedChairs(uid, profile, legacyThreshold) {
  const previouslySaved = profile?.savedChairs ?? {};
  const saved = Object.fromEntries(Object.entries(previouslySaved).map(([barberId, chairs]) => [barberId, { ...chairs }]));
  const visitedBarbers = Object.keys(profile?.barbers ?? {});
  const indexHistory = !profile?.savedChairHistoryIndexed && visitedBarbers.length > 0;
  if (indexHistory) {
    await Promise.all(visitedBarbers.map(async (barberId) => {
      const histories = await Promise.all(['visits', 'reservations'].map((collection) =>
        listTimeline(barberId, collection, 'customerTimeline', `${uid}:`)));
      for (const { value } of histories.flat()) {
        if (!value.chairId || saved[barberId]?.[value.chairId]) continue;
        (saved[barberId] ??= {})[value.chairId] = true;
      }
    }));
  }
  const groups = await Promise.all(Object.entries(saved).map(async ([barberId, ids]) => {
    const [shop, deletedAt, pending] = await Promise.all([read(`directory/${barberId}`), read(`${shopPath(barberId)}/deletedAt`),
      read(`${shopPath(barberId)}/locks/${uid}`)]);
    if (!shop || deletedAt) return [];
    const cards = await readChairCards(barberId, uid);
    const chairs = await Promise.all(Object.keys(ids).map(async (chairId) => {
      const chair = await read(chairPath(barberId, chairId));
      if (!chair || chair.deletedAt) return null;
      if (!previouslySaved[barberId]?.[chairId] && !(await rememberChair(uid, barberId, chairId))) return null;
      return { barberId, chairId, barberName: shop.name, chairName: chair.name,
        available: !chairIsPaused(chair) && Boolean(managerKey(chair)), threshold: chair.visitsPerReward ?? legacyThreshold,
        availableCredits: cards[chairId]?.available ?? 0, pendingRequest: Boolean(pending?.[chairId]) };
    }));
    return chairs.filter(Boolean);
  }));
  if (indexHistory) await ref(`profiles/${uid}/savedChairHistoryIndexed`).set(true);
  return groups.flat().sort((a, b) => a.barberName.localeCompare(b.barberName) || a.chairName.localeCompare(b.chairName));
}

async function customerDashboard(uid) {
  const [profile, requiredVisits] = await Promise.all([read(`profiles/${uid}`), threshold()]);
  const historyQuery = Promise.all(Object.keys(profile?.barbers ?? {}).map(async (barberId) => {
    const [visits, reservations, chairs] = await Promise.all([
      listActivity(barberId, 'visits', 'customerTimeline', `${uid}:`, 50, true),
      listActivity(barberId, 'reservations', 'customerTimeline', `${uid}:`, 50, true),
      read(`${shopPath(barberId)}/chairs`),
    ]);
    const hasChair = (entry) => chairs?.[entry.chairId] && !chairs[entry.chairId].deletedAt;
    return { visits: visits.filter(hasChair), reservations: reservations.filter(hasChair) };
  }));
  const [history, savedChairs] = await Promise.all([historyQuery, customerSavedChairs(uid, profile, requiredVisits)]);
  const visits = history.flatMap((item) => item.visits).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  return { role: 'customer', name: profile?.name ?? '', threshold: requiredVisits, visits, savedChairs,
    ...offerView(profile),
    reservations: history.flatMap((item) => item.reservations).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50),
    cards: savedChairs.map(({ barberId, chairId, barberName, availableCredits }) => ({ barberId, chairId, barberName, available: availableCredits })) };
}

export const getDashboard = callable(async (request) => {
  const auth = requiredAuth(request);
  if (isOwner(auth)) return ownerDashboard();
  const identity = verifiedIdentity(auth);
  const chairs = await assignedChairs(identity);
  const manager = chairs.length ? await managerDashboard(chairs, identity, auth.uid) : null;
  if (manager) return { ...manager, ...offerView(await read(`profiles/${auth.uid}`)) };
  let application = await read(barberRequestPath(auth.uid));
  if (application?.status === 'draft' && application.identity === identity) {
    application = await submitVerifiedApplication(auth.uid, application);
  }
  if (isPendingBarber(application, identity)) {
    return { role: 'applicant', name: application.name, application: barberRequestView(auth.uid, application),
      ...offerView(await read(`profiles/${auth.uid}`)) };
  }
  return customerDashboard(auth.uid);
});

export const saveBarberApplication = callable(async (request) => {
  const auth = requiredAuth(request);
  if (auth.token.email?.toLowerCase() === ownerEmail.value().trim().toLowerCase()) {
    throw new HttpsError('permission-denied', 'The owner account is protected.');
  }
  const input = request.data ?? {};
  const isDraft = auth.token.firebase?.sign_in_provider === 'password' && validEmail(auth.token.email) && auth.token.email_verified !== true;
  const identity = isDraft ? emailKey(auth.token.email) : verifiedIdentity(auth);
  const email = identity.startsWith('email_') ? auth.token.email.toLowerCase() : '';
  const phone = email ? '' : identity;
  if (input.contact !== (email || phone)) throw new HttpsError('failed-precondition', 'Verify the contact used for this barber application.');
  if (!isDraft && (await assignedChairs(identity)).length) return { status: 'approved' };
  if (input.termsVersion !== barberTermsVersion) throw new HttpsError('failed-precondition', 'Accept the barber terms to continue.');
  const entry = {
    name: label(input.name, 'name'),
    shopName: label(input.shopName, 'barbershop name'),
    area: input.area ? label(input.area, 'area') : '',
    chairName: label(input.chairName, 'chair name'),
    email, phone, identity, status: 'draft', termsVersion: barberTermsVersion, termsAcceptedAt: Date.now(),
    ...(input.shopId && { shopId: id(input.shopId) }),
    ...(typeof input.receiveOffers === 'boolean' && { receiveOffers: input.receiveOffers }),
  };
  if (!isDraft) return { status: (await submitVerifiedApplication(auth.uid, entry)).status };
  const record = ref(barberRequestPath(auth.uid));
  const result = await record.transaction((current) => {
    if (current?.identity === identity && ['pending', 'approved'].includes(current.status)) return current;
    return entry;
  }, undefined, false);
  const status = result.snapshot.val()?.status;
  if (!result.committed || !status) throw new HttpsError('aborted', 'Something went wrong. Please try again.');
  if (await read(`accountDeletions/${auth.uid}`)) {
    await record.remove();
    throw new HttpsError('unauthenticated', 'This account was deleted. Sign up again to continue.', { reason: 'account-deleted' });
  }
  return { status };
});

async function submitVerifiedApplication(uid, entry) {
  const key = ref('directory').push().key;
  const pendingAt = Date.now();
  return transactRecord(ref(), (database) => {
    if (database.accountDeletions?.[uid]) {
      throw new HttpsError('unauthenticated', 'This account was deleted. Sign up again to continue.', { reason: 'account-deleted' });
    }
    const requests = database.barberRequests ??= {};
    const current = requests[uid];
    if (current?.identity === entry.identity && ['pending', 'approved'].includes(current.status)) return current;
    const draft = current?.identity === entry.identity && current.termsAcceptedAt ? current : entry;
    const directory = database.directory ??= {};
    const selected = draft.shopId && directory[draft.shopId] && !database.shops?.[draft.shopId]?.deletedAt ? draft.shopId : null;
    const shopId = selected ?? findDirectoryShop(database, draft.shopName, draft.area) ?? key;
    const shop = directory[shopId] ??= { ...directoryListing(draft.shopName, draft.area, pendingAt), pendingListing: true };
    const pending = { ...draft, shopId, shopName: shop.name, area: shop.area ?? '', status: 'pending', pendingAt };
    if (typeof draft.receiveOffers === 'boolean') {
      const profile = (database.profiles ??= {})[uid] ??= {};
      profile.offers ??= { enabled: draft.receiveOffers, updatedAt: draft.termsAcceptedAt, source: 'signup' };
    }
    requests[uid] = pending;
    return pending;
  }, { allowEmpty: true });
}

export const listBarberRequests = callable(async (request) => {
  requiredOwner(request);
  const before = request.data?.before;
  const query = ref('barberRequests').orderByChild('pendingAt').startAt(1);
  if (before != null && (!Number.isSafeInteger(before.time) || before.time < 1 ||
    typeof before.uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(before.uid))) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  const snapshot = await (before ? query.endBefore(before.time, before.uid) : query).limitToLast(21).get();
  const requests = [];
  snapshot.forEach((item) => { requests.push(barberRequestView(item.key, item.val())); });
  requests.reverse();
  const more = requests.length > 20;
  const entries = requests.slice(0, 20);
  const last = entries.at(-1);
  return { requests: entries, before: more ? { time: last.pendingAt, uid: last.uid } : null };
});

export const approveBarberRequest = callable(async (request) => {
  const { uid, user } = await managedAccount(request);
  const applicant = requiredRecord(await read(barberRequestPath(uid)), 'This barber request could not be found.');
  if (applicant.status === 'approved') return { barberId: applicant.barberId, chairId: applicant.chairId };
  if (applicant.status !== 'pending' || !user || user.disabled || !accountIdentities(user).includes(applicant.identity)) {
    throw new HttpsError('failed-precondition', 'The applicant must have a verified email or mobile number.');
  }
  const existingBarber = request.data?.barberId ? id(request.data.barberId) : null;
  const newBarberId = ref('directory').push().key;
  const chairId = ref('directory').push().key;
  const chairName = label(request.data?.chairName, 'chair name');
  const code = randomBytes(18).toString('base64url');
  const now = Date.now();
  return transactRecord(ref(), (database) => {
    const entry = requiredRecord(database.barberRequests?.[uid], 'This barber request could not be found.');
    if (entry.status === 'approved') return { barberId: entry.barberId, chairId: entry.chairId };
    if (entry.status !== 'pending' || entry.identity !== applicant.identity || database.accountDeletions?.[uid]) {
      throw new HttpsError('failed-precondition', 'The applicant must have a verified email or mobile number.');
    }
    const directory = database.directory ??= {};
    const shops = database.shops ??= {};
    const requestedShop = entry.shopId && directory[entry.shopId] && !shops[entry.shopId]?.deletedAt ? entry.shopId : null;
    const barberId = existingBarber ?? requestedShop ?? findDirectoryShop(database, entry.shopName, entry.area) ?? newBarberId;
    if (existingBarber) {
      requiredRecord(directory[barberId], 'This barber could not be found.');
      requireActiveShop(shops[barberId] ?? {});
    }
    directory[barberId] ??= directoryListing(entry.shopName, entry.area, now);
    const shop = shops[barberId] ??= {};
    delete directory[barberId].pendingListing;
    const chairs = shop.chairs ??= {};
    if (Object.values(chairs).some((chair) => !chair.deletedAt && sameBarberLabel(chair.name, chairName))) {
      throw new HttpsError('already-exists', 'This chair name is already used at this barbershop.');
    }
    chairs[chairId] = { name: chairName, code, createdAt: now, managerName: entry.name,
      managerEmail: entry.email, managerPhone: entry.phone,
      visitsPerReward: database.program?.newChairThreshold ?? database.program?.threshold ?? 5 };
    (database.chairCodes ??= {})[code] = { barberId, chairId };
    const assignments = database.managerAssignments ??= {};
    (assignments[entry.identity] ??= {})[chairId] = barberId;
    database.barberRequests[uid] = { status: 'approved', identity: entry.identity, barberId, chairId, approvedAt: now,
      ...(entry.termsAcceptedAt && { termsAcceptedAt: entry.termsAcceptedAt, termsVersion: entry.termsVersion }) };
    return { barberId, chairId };
  });
});

function sameBarberLabel(first, second) {
  return searchText(first) === searchText(second);
}

function findDirectoryShop(database, name, area, anyArea = false) {
  return Object.entries(database.directory ?? {}).find(([key, shop]) => !database.shops?.[key]?.deletedAt &&
    sameBarberLabel(shop.name, name) && (anyArea || sameBarberLabel(shop.area ?? '', area)))?.[0];
}

function directoryListing(name, area, createdAt) {
  return { name, area, createdAt, ratingSummary: { total: 0, count: 0 } };
}

export const saveProfile = callable(async (request) => {
  const auth = requiredAuth(request);
  verifiedIdentity(auth);
  const name = label(request.data?.name, 'name');
  const receiveOffers = request.data?.receiveOffers;
  return updateOwnProfile(auth.uid, (profile) => {
    profile.name = name;
    if (typeof receiveOffers === 'boolean') profile.offers ??= { enabled: receiveOffers, updatedAt: Date.now(), source: 'signup' };
    return { ok: true };
  });
});

function updateOwnProfile(uid, mutate) {
  return transactRecord(ref(), (database) => {
    if (database.accountDeletions?.[uid]) {
      throw new HttpsError('unauthenticated', 'This account was deleted. Sign up again to continue.', { reason: 'account-deleted' });
    }
    return mutate((database.profiles ??= {})[uid] ??= {});
  }, { allowEmpty: true });
}

function offerView(profile) {
  return { receiveOffers: profile?.offers?.enabled ?? null, showOffers: profile?.showOffers !== false };
}

export const saveOfferPreference = callable(async (request) => {
  const auth = requiredAuth(request);
  const { enabled, signup = false, channel = 'contact' } = request.data ?? {};
  if (typeof enabled !== 'boolean' || typeof signup !== 'boolean' || !['contact', 'app'].includes(channel) || (signup && channel !== 'contact')) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  if (!(signup && auth.token.firebase?.sign_in_provider === 'password' && validEmail(auth.token.email))) verifiedIdentity(auth);
  const updatedAt = Date.now();
  return updateOwnProfile(auth.uid, (profile) => {
    if (channel === 'app') profile.showOffers = enabled;
    else if (!signup || !profile.offers) profile.offers = { enabled, updatedAt, source: signup ? 'signup' : 'settings' };
    return offerView(profile);
  });
});

export const addBarber = callable(async (request) => {
  requiredOwner(request);
  const name = label(request.data?.name, 'barber name');
  const area = request.data?.area ? label(request.data.area, 'area') : '';
  const key = ref('directory').push().key;
  const now = Date.now();
  return transactRecord(ref(), (database) => {
    const directory = database.directory ??= {};
    const barberId = findDirectoryShop(database, name, area) ?? key;
    const shop = directory[barberId] ??= directoryListing(name, area, now);
    delete shop.pendingListing;
    return { id: barberId };
  }, { allowEmpty: true });
});

export const importBarbershops = callable(async (request) => {
  requiredOwner(request);
  const { shops, names, area: inputArea } = request.data ?? {};
  let rows = shops;
  if (rows == null && Array.isArray(names) && names.length <= maxImportedShops && names.every((value) => typeof value === 'string')) {
    const parsed = parseShopImport(names.join('\n'));
    if (parsed.invalidLine) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
    rows = parsed.shops;
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > maxImportedShops) {
    throw new HttpsError('invalid-argument', 'Enter up to 100 shops, one per row.');
  }
  const fallbackArea = inputArea ? label(inputArea, 'location', maxShopAddressLength) : '';
  const now = Date.now();
  const entries = rows.map((row) => ({
    key: ref('directory').push().key, name: label(row?.name, 'barbershop name', maxShopNameLength),
    area: row.area == null || row.area === '' ? fallbackArea : label(row.area, 'location', maxShopAddressLength),
  }));
  return transactRecord(ref(), (database) => {
    const directory = database.directory ??= {};
    let added = 0;
    for (const { key, name, area } of entries) {
      const shopId = findDirectoryShop(database, name, area, !area) ?? key;
      if (directory[shopId] && !directory[shopId].pendingListing) continue;
      const shop = directory[shopId] ??= directoryListing(name, area, now);
      delete shop.pendingListing;
      added++;
    }
    return { added, skipped: entries.length - added };
  }, { allowEmpty: true });
});

let ratingDirectoryBackfill;

async function ratingDirectory() {
  const listings = await read('directory') ?? {};
  if (Object.values(listings).every((listing) => listing.ratingSummary)) return listings;
  ratingDirectoryBackfill ??= transactRecord(ref(), (database) => {
    for (const [barberId, listing] of Object.entries(database.directory ?? {})) {
      if (!listing.ratingSummary) syncDirectoryRating(listing, database.shops?.[barberId]);
    }
    return database.directory ?? {};
  }).finally(() => { ratingDirectoryBackfill = undefined; });
  return ratingDirectoryBackfill;
}

function syncDirectoryRating(listing, shop) {
  if (!listing) return;
  listing.ratingSummary = { total: shop?.ratingSummary?.total ?? 0, count: shop?.ratingSummary?.count ?? 0 };
  if (shop?.deletedAt) listing.deletedAt = shop.deletedAt;
}

// Use five neutral ratings as a prior so a small number of reviews cannot dominate the directory.
function directoryRank({ total, count }) {
  return count > 0 ? (total + 15) / (count + 5) : 0;
}

export const searchBarbershops = callable(async (request) => {
  const { query = '', offset = 0, application = false, chairDetails = false, visibility = 'visible' } = request.data ?? {};
  if (typeof query !== 'string' || query.length > 100 || !Number.isSafeInteger(offset) || offset < 0 ||
      typeof application !== 'boolean' || typeof chairDetails !== 'boolean' || !['visible', 'hidden'].includes(visibility)) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  if (visibility === 'hidden') requiredOwner(request);
  if (chairDetails) {
    const auth = requiredAuth(request);
    if (!isOwner(auth) && !(await assignedChairs(verifiedIdentity(auth))).length) {
      throw new HttpsError('permission-denied', 'This action requires the owner or assigned chair manager.');
    }
  }
  const keywords = searchText(query).split(' ').filter(Boolean);
  const directory = Object.entries(await ratingDirectory()).filter(([, shop]) => {
    const text = searchText(`${shop.name} ${shop.area ?? ''}`);
    return !shop.deletedAt && (application || (!shop.pendingListing && (shop.ratingsVisibility ?? 'visible') === visibility)) &&
      keywords.every((word) => text.includes(word));
  }).sort(([idA, a], [idB, b]) => {
    const rankOrder = application ? 0 : directoryRank(b.ratingSummary) - directoryRank(a.ratingSummary) ||
      b.ratingSummary.count - a.ratingSummary.count;
    return rankOrder || a.name.localeCompare(b.name) || idA.localeCompare(idB);
  });
  const limit = application ? 8 : 24;
  const shops = await Promise.all(directory.slice(offset, offset + limit).map(async ([id, shop]) => {
    const entry = { id, name: shop.name, area: shop.area ?? '' };
    if (application) return entry;
    const summary = shop.ratingSummary;
    if (!chairDetails) return { ...entry, ...ratingView(summary) };
    const [chairs, savedSummaries] = await Promise.all([
      read(`${shopPath(id)}/chairs`), read(`${shopPath(id)}/chairRatingSummaries`),
    ]);
    const summaries = savedSummaries ?? (summary?.count ? collectChairRatings(await read(`${shopPath(id)}/ratings`)) : {});
    return { ...entry, ...ratingView(summary), chairs: Object.entries(chairs ?? {})
      .filter(([, chair]) => !chair.deletedAt)
      .map(([chairId, chair]) => ({ id: chairId, name: chair.name, managerName: chair.managerName ?? '', ...ratingView(summaries[chairId]) })) };
  }));
  return { shops, next: offset + limit < directory.length ? offset + limit : null };
});

export const setBarbershopRatingVisibility = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const visibility = request.data?.visibility;
  if (!['visible', 'hidden', 'removed'].includes(visibility)) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  if (await read(`${shopPath(barberId)}/deletedAt`)) throw new HttpsError('not-found', 'This barber is no longer available.');
  return transactRecord(ref(`directory/${barberId}`), (shop) => {
    if (shop.pendingListing || (shop.ratingsVisibility === 'removed' && visibility !== 'removed')) {
      throw new HttpsError('not-found', 'This ratings listing is no longer available.');
    }
    if (visibility === 'visible') delete shop.ratingsVisibility;
    else shop.ratingsVisibility = visibility;
    return { visibility };
  });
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
  try {
    return await transactShop(barberId, (state) => {
      requireActiveShop(state);
      const chairs = state.chairs ??= {};
      const previous = editing ? requireActiveChair(chairs[chairId]) : { code, createdAt: Date.now() };
      chairs[chairId] = { ...previous, ...details,
        visitsPerReward: visitsPerReward ?? previous.visitsPerReward ?? (editing ? defaults.legacy : defaults.forNewChairs) };
      return { id: chairId };
    }, { allowEmpty: !editing });
  } catch (error) {
    if (Object.keys(lookups).length && !(await readActiveChair(barberId, chairId))) {
      await ref().update(Object.fromEntries(Object.keys(lookups).map((path) => [path, null])));
    }
    throw error;
  }
});

export const updateLoyalty = callable(async (request) => {
  requiredOwner(request);
  await ref('program/newChairThreshold').set(rewardTarget(request.data?.threshold));
  return { ok: true };
});

export const updateChairRewardTarget = callable(async (request) => {
  const identity = verifiedIdentity(requiredAuth(request));
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const visitsPerReward = rewardTarget(request.data?.visitsPerReward);
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    if (managerKey(chair) !== identity) throw new HttpsError('permission-denied', 'This action requires the assigned chair manager.');
    chair.visitsPerReward = visitsPerReward;
    return { visitsPerReward };
  });
});

export const payChairSubscription = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const days = request.data?.days ?? subscriptionCycleDays;
  const requestId = request.data?.requestId == null ? null : id(request.data.requestId);
  const paidAt = Date.now();
  const maxDays = Math.floor((8_640_000_000_000_000 - paidAt) / 86_400_000);
  if (!Number.isSafeInteger(days) || days < 1 || days > maxDays) {
    throw new HttpsError('invalid-argument', 'Enter a valid whole number of days.');
  }
  const baseMonthlyHalalas = await monthlyPrice();
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    const previous = requestId && state.paymentReceipts?.[chairId]?.[requestId];
    if (previous) {
      if (previous.days !== days) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
      return { paidUntil: previous.paidUntil, amountHalalas: previous.amountHalalas ?? null, discountPercent: previous.discountPercent };
    }
    chair.paidUntil = paidAt + days * 86_400_000;
    delete chair.suspendedAt;
    delete chair.trialUntil;
    const discountPercent = chair.subscriptionDiscount?.percent ?? 0;
    const amountHalalas = subscriptionCharge(baseMonthlyHalalas, discountPercent, days);
    chair.lastPayment = { recordedAt: paidAt, days, discountPercent,
      ...(baseMonthlyHalalas != null && { baseMonthlyHalalas, amountHalalas }) };
    if (requestId) {
      const receipts = state.paymentReceipts ??= {};
      (receipts[chairId] ??= {})[requestId] = { ...chair.lastPayment, paidUntil: chair.paidUntil };
    }
    return { paidUntil: chair.paidUntil, amountHalalas, discountPercent };
  });
});

export const setSubscriptionRate = callable(async (request) => {
  requiredOwner(request);
  const amount = request.data?.monthlyPriceHalalas;
  if (!Number.isInteger(amount) || amount < 0 || amount > maximumMonthlyPriceHalalas) {
    throw new HttpsError('invalid-argument', 'Enter a monthly price from 0 to 1,000,000 SAR with up to two decimal places.');
  }
  await ref('program/monthlyPriceHalalas').set(amount);
  return { monthlyPriceHalalas: amount };
});

export const startChairTrial = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const days = request.data?.days;
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new HttpsError('invalid-argument', 'Enter a whole number of trial days from 1 to 365.');
  }
  const trialUntil = Date.now() + days * 86_400_000;
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    chair.trialUntil = trialUntil;
    delete chair.suspendedAt;
    return { trialUntil };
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
  settlePendingRating(state, visit.customerId, id, status);
}

function declineDeletedRequests(state, time) {
  for (const [id, visit] of Object.entries(state.visits ?? {})) {
    if (visit.status === 'pending') finishVisit(state, id, visit, 'declined', time);
  }
  for (const reservation of Object.values(state.reservations ?? {})) {
    if (reservation.status === 'pending') declineReservation(reservation, time);
  }
}

export const deleteChair = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  return transactRecord(ref(), (database) => {
    const shop = database.shops?.[barberId];
    if (!shop?.chairs?.[chairId]) return { ok: true };

    // Keep chair deletion and its activity, balances, and lookups in the same transaction.
    const affectedCustomers = new Set(Object.values(shop.visits ?? {}).filter((visit) => visit.chairId === chairId && visit.customerId).map((visit) => visit.customerId));
    for (const uid of affectedCustomers) {
      if (shop.cards?.[uid]) chairCards(shop, uid);
    }
    shop.hasRemovedChair = true;
    delete shop.chairs[chairId];
    if (shop.chairCustomers) delete shop.chairCustomers[chairId];
    if (shop.chairCheckIns) delete shop.chairCheckIns[chairId];
    for (const cards of Object.values(shop.chairCards ?? {})) delete cards[chairId];
    if (shop.paymentReceipts) delete shop.paymentReceipts[chairId];
    const counts = shop.counts ??= {};
    for (const [visitId, visit] of Object.entries(shop.visits ?? {})) {
      if (visit.chairId !== chairId) continue;
      if (visit.status === 'pending') counts.pending = Math.max(0, (counts.pending ?? 0) - 1);
      if (visit.status === 'approved' && visit.kind !== 'reward') {
        counts.approved = Math.max(0, (counts.approved ?? 0) - 1);
      }
      settlePendingRating(shop, visit.customerId, visitId, 'declined');
      delete shop.visits[visitId];
    }
    for (const [reservationId, reservation] of Object.entries(shop.reservations ?? {})) {
      if (reservation.chairId === chairId) delete shop.reservations[reservationId];
    }
    for (const [key, item] of Object.entries(shop.logTrash ?? {})) {
      if (item.chairId === chairId) delete shop.logTrash[key];
    }
    for (const [code, pointer] of Object.entries(database.chairCodes ?? {})) {
      if (pointer.barberId === barberId && pointer.chairId === chairId) delete database.chairCodes[code];
    }
    for (const assignments of Object.values(database.managerAssignments ?? {})) {
      if (assignments[chairId] === barberId) delete assignments[chairId];
    }
    for (const pending of Object.values(shop.locks ?? {})) delete pending[chairId];
    for (const profile of Object.values(database.profiles ?? {})) {
      const saved = profile.savedChairs?.[barberId];
      if (saved) delete saved[chairId];
    }
    return { ok: true };
  }, { allowEmpty: true });
});

export const deleteBarber = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const deletedAt = Date.now();
  return transactRecord(ref(), (database) => {
    const listing = requiredRecord(database.directory?.[barberId], 'This barber could not be found.');
    const state = (database.shops ??= {})[barberId] ??= {};
    if (!state.deletedAt) {
      state.deletedAt = deletedAt;
      declineDeletedRequests(state, deletedAt);
    }
    syncDirectoryRating(listing, state);
    return { ok: true };
  });
});

async function resolveChair(code) {
  return requiredRecord(await read(`chairCodes/${id(code)}`), 'This chair QR code could not be found.');
}

async function requireCustomer(request) {
  const auth = requiredAuth(request);
  const identity = verifiedIdentity(auth);
  const [chairs, application] = await Promise.all([assignedChairs(identity), read(barberRequestPath(auth.uid))]);
  if (isOwner(auth) || chairs.length || isPendingBarber(application, identity)) {
    throw new HttpsError('permission-denied', 'Sign in with a customer account.');
  }
  return auth.uid;
}

async function customerAtChair(request, { allowDirect = false } = {}) {
  const uid = await requireCustomer(request);
  const { barberId, chairId } = allowDirect && !request.data?.code ?
    { barberId: id(request.data?.barberId), chairId: id(request.data?.chairId) } : await resolveChair(request.data?.code);
  const [shop, name] = await Promise.all([read(`directory/${barberId}`), read(`profiles/${uid}/name`)]);
  requiredRecord(shop, 'This barber could not be found.');
  requiredRecord(name, 'Add your name before requesting a visit.');
  return { uid, barberId, chairId, shop, name };
}

export const getChair = callable(async (request) => {
  const { barberId, chairId } = await resolveChair(request.data?.code);
  const [shop, record, legacy] = await Promise.all([read(`directory/${barberId}`), readActiveChair(barberId, chairId), threshold()]);
  const chair = requireActiveChair(record);
  const suspended = chairIsPaused(chair);
  return { barberId, chairId, barberName: requiredRecord(shop, 'This barber could not be found.').name,
    chairName: chair.name, available: !suspended && Boolean(managerKey(chair)), suspended,
    threshold: chair.visitsPerReward ?? legacy };
});

export const saveScannedChair = callable(async (request) => {
  const uid = await requireCustomer(request);
  const { barberId, chairId } = await resolveChair(request.data?.code);
  requireActiveChair(await readActiveChair(barberId, chairId));
  if (!(await rememberChair(uid, barberId, chairId))) throw new HttpsError('not-found', 'This chair is no longer available.');
  return { ok: true };
});

export const requestVisit = callable(async (request) => {
  const auth = requiredAuth(request);
  const identity = verifiedIdentity(auth);
  const kind = request.data?.kind;
  if (!['visit', 'reward'].includes(kind)) throw new HttpsError('invalid-argument', 'Choose a visit or a reward.');
  const uid = auth.uid;
  const visitId = `${uid}_${id(request.data?.requestId)}`;
  const direct = kind === 'reward' && request.data?.code == null;
  const { barberId, chairId } = direct ? { barberId: id(request.data?.barberId), chairId: id(request.data?.chairId) } :
    await resolveChair(request.data?.code);
  const [shop, name, assignments, legacy, saved, application] = await Promise.all([
    read(`directory/${barberId}`), read(`profiles/${uid}/name`), assignedChairs(identity), kind === 'reward' ? threshold() : 0,
    direct ? read(`profiles/${uid}/savedChairs/${barberId}/${chairId}`) : true,
    read(barberRequestPath(uid)),
  ]);
  if (isOwner(auth) || assignments.length || isPendingBarber(application, identity)) {
    throw new HttpsError('permission-denied', 'Sign in with a customer account to request a visit.');
  }
  if (saved !== true) throw new HttpsError('failed-precondition', 'Save this chair by scanning its QR code first.');
  const barber = requiredRecord(shop, 'This barber could not be found.');
  requiredRecord(name, 'Add your name before requesting a visit.');

  // Write the customer lookup before the visit so a completed request always appears in their history.
  await ref(`profiles/${uid}/barbers/${barberId}`).set(true);
  const createdAt = Date.now();
  const result = await transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    const visits = state.visits ??= {};
    const existing = visits[visitId];
    if (existing) {
      if (existing.chairId !== chairId || existing.kind !== kind) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
      return { id: visitId };
    }
    if (chairIsPaused(chair, createdAt)) {
      throw new HttpsError('failed-precondition', 'Check-ins are paused at this chair.', { reason: 'chair-suspended' });
    }
    if (!managerKey(chair)) throw new HttpsError('failed-precondition', 'This chair is not accepting check-ins yet.');
    const locks = state.locks ??= {};
    const pending = locks[uid] ??= {};
    if (pending[chairId]) throw new HttpsError('already-exists', 'You already have a request waiting at this chair.');
    const cost = kind === 'reward' ? chair.visitsPerReward ?? legacy : 0;
    if (cost && (chairCards(state, uid)[chairId]?.available ?? 0) < cost) throw new HttpsError('failed-precondition', 'You have not earned a free haircut at this chair yet.');
    visits[visitId] = { customerId: uid, customerName: name, barberName: barber.name, chairId, chairName: chair.name, kind, cost,
      status: 'pending', createdAt, customerTimeline: `${uid}:${createdAt}`, chairTimeline: `${chairId}:pending:${createdAt}` };
    pending[chairId] = visitId;
    const counts = state.counts ??= {};
    counts.pending = (counts.pending ?? 0) + 1;
    return { id: visitId };
  });
  if (!direct) await rememberChair(uid, barberId, chairId);
  return result;
});

export const reviewVisit = callable(async (request) => {
  const auth = requiredAuth(request);
  const identity = verifiedIdentity(auth);
  const barberId = id(request.data?.barberId);
  const visitId = id(request.data?.visitId, 220);
  const status = request.data?.status;
  if (!['approved', 'declined'].includes(status)) throw new HttpsError('invalid-argument', 'Choose to confirm or decline the request.');

  function review(state, database) {
    requireActiveShop(state);
    const visit = requiredRecord(state.visits?.[visitId], 'This request could not be found.');
    const chair = requireActiveChair(state.chairs?.[visit.chairId]);
    if (managerKey(chair) !== identity) throw new HttpsError('permission-denied', 'This request belongs to another chair.');
    if (visit.customerId === auth.uid && status === 'approved') throw new HttpsError('permission-denied', 'A manager cannot confirm their own visit.');
    if (visit.status === status) return { status };
    if (visit.status !== 'pending') throw new HttpsError('failed-precondition', 'This request has already been reviewed.');

    const reviewedAt = Date.now();
    if (status === 'approved') {
      const cards = chairCards(state, visit.customerId);
      const card = cards[visit.chairId] ??= { available: 0, total: 0 };
      if (visit.kind === 'reward') {
        if (card.available < visit.cost) throw new HttpsError('failed-precondition', 'This customer has already used these credits. Decline the request to clear it.');
        card.available -= visit.cost;
      } else {
        recordCheckInApproval(database, state, barberId, visit, auth.uid, chair.managerName ?? '', reviewedAt);
        trackChairCustomer(state, chair, visit.chairId, visit.customerId);
        card.available += 1;
        card.total += 1;
        const counts = state.counts ??= {};
        counts.approved = (counts.approved ?? 0) + 1;
      }
    }
    finishVisit(state, visitId, visit, status, reviewedAt);
    if (status === 'approved') syncDirectoryRating(database.directory?.[barberId], state);
    return { status };
  }
  if (status === 'declined') return transactShop(barberId, (state) => review(state));
  return transactRecord(ref(), (database) =>
    review(requiredRecord(database.shops?.[barberId], 'This barber could not be found.'), database));
});

function recordCheckInApproval(database, shop, barberId, visit, managerId, managerName, reviewedAt) {
  const customerId = visit.customerId;
  const day = visitDay(reviewedAt);
  const daily = (shop.chairCheckIns ??= {})[visit.chairId] ??= {};
  const historicSameDay = daily[customerId] == null && Object.values(shop.visits ?? {}).some((item) =>
    item.customerId === customerId && item.chairId === visit.chairId && item.kind !== 'reward' &&
    item.status === 'approved' && Number.isFinite(item.reviewedAt) && visitDay(item.reviewedAt) === day);
  if (daily[customerId] === day || historicSameDay) {
    throw new HttpsError('failed-precondition', 'This customer already has an accepted check-in today. You can accept another on the next day.');
  }
  daily[customerId] = day;

  const customers = (database.managerStreaks ??= {})[managerId] ??= {};
  if (!customers[customerId]) {
    const days = customers[customerId] = {};
    for (const [shopId, oldShop] of Object.entries(database.shops ?? {})) {
      for (const evidence of oldShop.checkInApprovals?.[customerId]?.recent ?? []) {
        if (evidence.managerId !== managerId || !Number.isFinite(evidence.confirmedAt)) continue;
        days[checkInDay(evidence)] ??= { ...evidence, barberName: database.directory?.[shopId]?.name ?? '' };
      }
    }
  }
  const evidence = { confirmedAt: reviewedAt, requestedAt: visit.createdAt, chairName: visit.chairName ?? '', barberName: visit.barberName ?? '' };
  const report = addManagerCheckIn(customers[customerId], evidence);
  if (!report) return;

  const reportId = createHash('sha256').update(`${managerId}:${customerId}:${report.reportDay}`).digest('hex');
  const reports = database.checkInStreakReports ??= {};
  reports[reportId] = {
    barberId, barberName: visit.barberName ?? '', managerId, managerName, customerId, customerName: visit.customerName ?? '',
    count: report.visits.length, recent: report.visits, createdAt: reviewedAt, updatedAt: reviewedAt,
  };
}

export const listCheckInReports = callable(async (request) => {
  requiredOwner(request);
  const before = request.data?.before;
  if (before != null && (!Number.isSafeInteger(before.time) || before.time < 1)) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  const reports = ref('checkInStreakReports').orderByChild('updatedAt');
  const range = before ? reports.endBefore(before.time, id(before.id)) : reports;
  const snapshot = await range.limitToLast(21).get();
  const items = [];
  snapshot.forEach((item) => {
    const { customerId, managerId, recent, ...report } = item.val();
    items.push({ id: item.key, ...report, recent: (recent ?? []).map(({ managerId, ...entry }) => entry) });
  });
  const entries = items.reverse().slice(0, 20);
  const last = entries.at(-1);
  return { entries, before: items.length > entries.length ? { time: last.updatedAt, id: last.id } : null };
});

export const reviewCheckInReport = callable(async (request) => {
  requiredOwner(request);
  const reportId = id(request.data?.reportId);
  const now = Date.now();
  return transactRecord(ref(`checkInStreakReports/${reportId}`), (report) => {
    report.reviewedAt ??= now;
    return { reviewedAt: report.reviewedAt };
  });
});

export const deleteCheckInReport = callable(async (request) => {
  requiredOwner(request);
  const reportId = id(request.data?.reportId);
  await ref(`checkInStreakReports/${reportId}`).remove();
  return { ok: true };
});

function ratingDeviceKey(barberId, deviceId) {
  if (typeof deviceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(deviceId)) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  return createHash('sha256').update(`${barberId}:${deviceId}`).digest('hex');
}

function requireRatingCheckIn(visit, uid, chairId) {
  if (visit?.customerId !== uid || visit.kind !== 'visit' || visit.chairId !== chairId || !['pending', 'approved'].includes(visit.status)) {
    throw new HttpsError('failed-precondition', 'Submit a check-in at this chair before rating.');
  }
}

function ratingView(summary) {
  return { count: summary?.count ?? 0, average: summary?.count ? summary.total / summary.count : null };
}

function collectChairRatings(ratings) {
  const summaries = {};
  for (const rating of Object.values(ratings ?? {})) {
    if (!rating.chairId || rating.pendingVisitId) continue;
    const summary = summaries[rating.chairId] ??= { total: 0, count: 0 };
    summary.total += rating.score;
    summary.count++;
  }
  return summaries;
}

function addPublishedRating(shop, chairId, score) {
  const summaries = shop.chairRatingSummaries ??= collectChairRatings(shop.ratings);
  const chair = summaries[chairId] ??= { total: 0, count: 0 };
  chair.total += score;
  chair.count++;
  const summary = shop.ratingSummary ??= { total: 0, count: 0 };
  summary.total += score;
  summary.count++;
}

function settlePendingRating(shop, uid, visitId, status) {
  const rating = shop.ratings?.[uid];
  if (!rating || rating.pendingVisitId !== visitId) return;
  if (status === 'approved') {
    addPublishedRating(shop, rating.chairId, rating.score);
    delete rating.pendingVisitId;
    delete rating.deviceKey;
  } else {
    if (shop.ratingDevices) delete shop.ratingDevices[rating.deviceKey];
    delete shop.ratings[uid];
  }
}

export const getScannedChairRating = callable(async (request) => {
  const uid = await requireCustomer(request);
  const { barberId, chairId } = await resolveChair(request.data?.code);
  const visitId = id(request.data?.visitId, 220);
  const deviceKey = ratingDeviceKey(barberId, request.data?.deviceId);
  const [chair, listing, rating, deviceUsed, visit] = await Promise.all([
    readActiveChair(barberId, chairId), read(`directory/${barberId}`), read(`${shopPath(barberId)}/ratings/${uid}`),
    read(`${shopPath(barberId)}/ratingDevices/${deviceKey}`),
    read(`${shopPath(barberId)}/visits/${visitId}`),
  ]);
  requireActiveChair(chair);
  requireRatingCheckIn(visit, uid, chairId);
  const barberName = requiredRecord(listing, 'This barber could not be found.').name;
  return { barberName, chairName: chair.name, eligible: !rating?.score && !deviceUsed };
});

export const rateBarbershop = callable(async (request) => {
  const uid = await requireCustomer(request);
  const score = request.data?.score;
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    throw new HttpsError('invalid-argument', 'Choose a rating from 1 to 5 stars.');
  }
  const code = id(request.data?.code);
  const visitId = id(request.data?.visitId, 220);
  const { barberId } = await resolveChair(code);
  const deviceKey = ratingDeviceKey(barberId, request.data?.deviceId);
  const ratedAt = Date.now();
  return transactRecord(ref(), (database) => {
    if (database.accountDeletions?.[uid]) {
      throw new HttpsError('unauthenticated', 'This account was deleted. Sign up again to continue.', { reason: 'account-deleted' });
    }
    const pointer = database.chairCodes?.[code];
    const shop = database.shops?.[barberId];
    if (pointer?.barberId !== barberId || !database.directory?.[barberId] || !shop) {
      throw new HttpsError('not-found', 'This chair is no longer available.');
    }
    requireActiveShop(shop);
    requireActiveChair(shop.chairs?.[pointer.chairId]);
    const visit = shop.visits?.[visitId];
    requireRatingCheckIn(visit, uid, pointer.chairId);
    const ratings = shop.ratings ??= {};
    const devices = shop.ratingDevices ??= {};
    if (ratings[uid]?.score || devices[deviceKey]) return { rated: false };
    const pending = visit.status === 'pending';
    if (!pending) {
      addPublishedRating(shop, pointer.chairId, score);
      syncDirectoryRating(database.directory[barberId], shop);
    }
    ratings[uid] = { score, ratedAt, chairId: pointer.chairId, ...(pending && { pendingVisitId: visitId, deviceKey }) };
    devices[deviceKey] = true;
    return { rated: true, pending };
  });
});

function requireFutureTime(value, now) {
  if (!Number.isSafeInteger(value) || value <= now || value > 8_640_000_000_000_000) {
    throw new HttpsError('invalid-argument', 'Choose a time in the future.');
  }
  return value;
}

function declineReservation(reservation, time) {
  reservation.status = 'declined';
  reservation.reviewedAt = time;
  reservation.chairTimeline = `${reservation.chairId}:declined:${time}`;
}

export const requestReservation = callable(async (request) => {
  const { uid, barberId, chairId, shop, name } = await customerAtChair(request, { allowDirect: true });
  const reservationId = `${uid}_${id(request.data?.requestId)}`;
  const createdAt = Date.now();
  const requestedAt = request.data?.requestedAt;
  await ref(`profiles/${uid}/barbers/${barberId}`).set(true);
  const reservation = await transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    const reservations = state.reservations ??= {};
    const existing = reservations[reservationId];
    if (existing) {
      if (existing.chairId !== chairId || existing.requestedAt !== requestedAt) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
      return { id: reservationId };
    }
    requireFutureTime(requestedAt, createdAt);
    if (chairIsPaused(chair, createdAt) || !managerKey(chair)) throw new HttpsError('failed-precondition', 'This chair is not accepting reservations.');
    const duplicate = Object.values(reservations).some((entry) => entry.customerId === uid && entry.chairId === chairId && (
      (entry.status === 'pending' && entry.requestedAt === requestedAt) || (entry.status === 'approved' && entry.scheduledAt === requestedAt)
    ));
    if (duplicate) throw new HttpsError('already-exists', 'You already have a reservation for this time.');
    reservations[reservationId] = {
      customerId: uid, customerName: name, barberName: shop.name, chairId, chairName: chair.name, kind: 'reservation', status: 'pending',
      requestedAt, createdAt, customerTimeline: `${uid}:${createdAt}`, chairTimeline: `${chairId}:pending:${createdAt}`,
    };
    return { id: reservationId };
  });
  await rememberChair(uid, barberId, chairId);
  return reservation;
});

export const reviewReservation = callable(async (request) => {
  const identity = verifiedIdentity(requiredAuth(request));
  const barberId = id(request.data?.barberId);
  const reservationId = id(request.data?.reservationId, 220);
  const { status } = request.data ?? {};
  if (!['approved', 'declined'].includes(status)) throw new HttpsError('invalid-argument', 'Choose to confirm or decline the request.');
  const reviewedAt = Date.now();
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const reservation = requiredRecord(state.reservations?.[reservationId], 'This request could not be found.');
    if (managerKey(requireActiveChair(state.chairs?.[reservation.chairId])) !== identity) {
      throw new HttpsError('permission-denied', 'This request belongs to another chair.');
    }
    const scheduledAt = request.data?.scheduledAt ?? reservation.requestedAt;
    if (reservation.status === status && (status === 'declined' || reservation.scheduledAt === scheduledAt)) return { status };
    if (reservation.status !== 'pending') throw new HttpsError('failed-precondition', 'This request has already been reviewed.');
    if (status === 'declined') {
      declineReservation(reservation, reviewedAt);
    } else {
      requireFutureTime(scheduledAt, reviewedAt);
      if (Object.values(state.reservations).some((entry) => entry.chairId === reservation.chairId && entry.status === 'approved' && entry.scheduledAt === scheduledAt)) {
        throw new HttpsError('already-exists', 'This chair already has a reservation for this time.');
      }
      reservation.status = status;
      reservation.scheduledAt = scheduledAt;
      reservation.reviewedAt = reviewedAt;
      reservation.chairTimeline = `${reservation.chairId}:approved:${reviewedAt}`;
    }
    return { status };
  });
});

function chairLogSummary(barberId, chairId, shop, chair, barberDeletedAt) {
  const status = barberDeletedAt || chair.deletedAt ? 'archived' : chairIsPaused(chair) ? 'suspended' : managerKey(chair) ? 'active' : 'unassigned';
  return { barberId, chairId, barberName: shop.name, chairName: chair.name, status };
}

export const getLogChairs = callable(async (request) => {
  const auth = requiredAuth(request);
  if (!isOwner(auth)) {
    const identity = verifiedIdentity(auth);
    const assignments = await assignedChairs(identity);
    if (assignments.length === 0) throw new HttpsError('permission-denied', 'This action requires the owner or assigned chair manager.');
    const chairs = await Promise.all(assignments.map(async ({ barberId, id }) => {
      const [shop, chair] = await Promise.all([read(`directory/${barberId}`), readActiveChair(barberId, id)]);
      return shop && managerKey(chair) === identity ? chairLogSummary(barberId, id, shop, chair) : null;
    }));
    return chairs.filter(Boolean);
  }
  const directory = await read('directory');
  const shops = await Promise.all(Object.entries(directory ?? {}).map(async ([barberId, shop]) => {
    const [chairs, deletedAt] = await Promise.all([read(`${shopPath(barberId)}/chairs`), read(`${shopPath(barberId)}/deletedAt`)]);
    return Object.entries(chairs ?? {}).filter(([, chair]) => !chair.deletedAt)
      .map(([id, chair]) => chairLogSummary(barberId, id, shop, chair, deletedAt));
  }));
  return shops.flat();
});

const logPageSize = 25;
const trashRetention = 30 * 86_400_000;
const logCollections = ['visits', 'reservations'];

function logTime(entry) {
  return entry.reviewedAt ?? entry.createdAt;
}

function canTrashEntry(entry, collection, now) {
  if (entry.trashedAt) return false;
  if (entry.status === 'declined') return true;
  return entry.status === 'approved' && (collection === 'visits' || (entry.scheduledAt ?? entry.requestedAt ?? entry.createdAt) <= now);
}

export const trashChairLog = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const collection = request.data?.collection;
  const entryId = request.data?.entryId == null ? null : id(request.data.entryId, 220);
  if (!logCollections.includes(collection)) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  const now = Date.now();
  return transactShop(barberId, (shop) => {
    requiredRecord(shop.chairs?.[chairId], 'This chair could not be found.');
    const records = shop[collection] ?? {};
    if (entryId && records[entryId]?.chairId !== chairId) throw new HttpsError('not-found', 'This log entry could not be found.');
    const entries = entryId ? [[entryId, records[entryId]]] : Object.entries(records);
    let moved = 0;
    for (const [key, entry] of entries) {
      if (entry.chairId !== chairId || entry.trashedAt) continue;
      if (!canTrashEntry(entry, collection, now)) {
        if (entryId) throw new HttpsError('failed-precondition', 'Pending requests and upcoming appointments stay active.');
        continue;
      }
      const trash = shop.logTrash ??= {};
      trash[`${collection}_${key}`] = { chairId, collection, entryId: key, expiresAt: now + trashRetention, chairTimeline: `${chairId}:${now}` };
      entry.trashedAt = now;
      delete entry.customerTimeline;
      delete entry.chairTimeline;
      moved++;
    }
    return { moved };
  });
});

export const getChairLogTrash = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const before = request.data?.before;
  if (before && (!Number.isSafeInteger(before.time) || before.time < 0)) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  if (before) id(before.id, 240);
  const rows = await listTimeline(barberId, 'logTrash', 'chairTimeline', `${chairId}:`, logPageSize + 1, true, before);
  const unexpired = rows.filter(({ value }) => value.expiresAt > Date.now());
  const page = unexpired.slice(0, logPageSize);
  const entries = await Promise.all(page.map(async ({ id, value }) => {
    const entry = await read(`${shopPath(barberId)}/${value.collection}/${value.entryId}`);
    return entry?.trashedAt ? { ...activityView(id, entry), collection: value.collection, expiresAt: value.expiresAt } : null;
  }));
  const last = page.at(-1);
  return { entries: entries.filter(Boolean), next: unexpired.length > logPageSize ? { id: last.id, time: last.value.expiresAt - trashRetention } : null };
});

export const restoreChairLog = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const key = id(request.data?.trashId, 240);
  return transactShop(barberId, (shop) => {
    const item = shop.logTrash?.[key];
    if (item?.chairId !== chairId || item.expiresAt <= Date.now()) throw new HttpsError('not-found', 'This log entry is no longer in Trash.');
    const entry = requiredRecord(shop[item.collection]?.[item.entryId], 'This log entry could not be found.');
    delete entry.trashedAt;
    entry.chairTimeline = `${entry.chairId}:${entry.status}:${logTime(entry)}`;
    if (entry.customerId) entry.customerTimeline = `${entry.customerId}:${entry.createdAt}`;
    delete shop.logTrash[key];
    return { ok: true };
  });
});

async function purgeChairTrash(barberId, cutoff) {
  const queue = ref(`${shopPath(barberId)}/logTrash`);
  for (;;) {
    const snapshot = await queue.orderByChild('expiresAt').endAt(cutoff).limitToFirst(200).get();
    const expired = Object.keys(snapshot.val() ?? {});
    if (!expired.length) return;
    await transactShop(barberId, (shop) => {
      for (const key of expired) {
        const item = shop.logTrash?.[key];
        if (!item || item.expiresAt > cutoff) continue;
        const visit = item.collection === 'visits' && shop.visits?.[item.entryId];
        if (visit?.customerId && visit.status === 'approved') {
          if (shop.cards?.[visit.customerId]) chairCards(shop, visit.customerId);
          const chair = shop.chairs?.[item.chairId];
          if (chair && visit.kind !== 'reward') trackChairCustomer(shop, chair, item.chairId, visit.customerId);
        }
        delete shop[item.collection]?.[item.entryId];
        delete shop.logTrash[key];
      }
    });
    if (expired.length < 200) return;
  }
}

async function listConfirmedLogVisits(barberId, chairId, kind, before) {
  const batchSize = 100;
  const matches = [];
  let cursor = before;
  // The existing index groups visits and rewards together. Scan older batches until the filtered page is full.
  while (matches.length <= logPageSize) {
    const batch = await listTimeline(barberId, 'visits', 'chairTimeline', `${chairId}:approved:`, batchSize, true, cursor);
    matches.push(...batch.filter(({ value }) => (value.kind ?? 'visit') === kind));
    if (batch.length < batchSize) break;
    const last = batch.at(-1);
    cursor = { id: last.id, time: logTime(last.value) };
  }
  return matches.slice(0, logPageSize + 1);
}

export const getBookableChairs = callable(async (request) => {
  await requireCustomer(request);
  const barberId = request.data?.barberId ? id(request.data.barberId) : null;
  const directory = barberId ? { [barberId]: await read(`directory/${barberId}`) } : await read('directory');
  const shops = await Promise.all(Object.entries(directory ?? {}).map(async ([barberId, shop]) => {
    if (!shop || shop.pendingListing) return [];
    const [chairs, deletedAt] = await Promise.all([read(`${shopPath(barberId)}/chairs`), read(`${shopPath(barberId)}/deletedAt`)]);
    if (deletedAt) return [];
    return Object.entries(chairs ?? {}).filter(([, chair]) => !chair.deletedAt && !chairIsPaused(chair) && managerKey(chair))
      .map(([chairId, chair]) => ({ barberId, chairId, barberName: shop.name, chairName: chair.name }));
  }));
  return shops.flat();
});

export const getChairLog = callable(async (request) => {
  const auth = requiredAuth(request);
  const identity = isOwner(auth) ? null : verifiedIdentity(auth);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const collection = request.data?.collection ?? 'visits';
  const kind = request.data?.kind ?? null;
  const before = request.data?.before;
  if (!logCollections.includes(collection) ||
      (kind !== null && (collection !== 'visits' || !['visit', 'reward'].includes(kind))) ||
      (before && (!Number.isSafeInteger(before.time) || before.time < 0))) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  if (before) id(before.id, 220);
  const [shop, record, deletedAt] = await Promise.all([
    read(`directory/${barberId}`), read(chairPath(barberId, chairId)), read(`${shopPath(barberId)}/deletedAt`),
  ]);
  if (identity && (deletedAt || record?.deletedAt || managerKey(record) !== identity)) {
    throw new HttpsError('permission-denied', 'This action requires the owner or assigned chair manager.');
  }
  const chair = requiredRecord(record, 'This chair could not be found.');
  const groups = kind ? [await listConfirmedLogVisits(barberId, chairId, kind, before)] :
    await Promise.all(['pending', 'approved', 'declined'].map((status) =>
      listTimeline(barberId, collection, 'chairTimeline', `${chairId}:${status}:`, logPageSize + 1, true, before)));
  const ranked = groups.flat().map((row) => ({ ...row, time: logTime(row.value) }));
  ranked.sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const page = ranked.slice(0, logPageSize);
  const ids = [...new Set(page.map(({ value }) => value.customerId).filter(Boolean))];
  const accounts = ids.length ? await getAuth(app).getUsers(ids.map((uid) => ({ uid }))) : { users: [] };
  const contacts = new Map(accounts.users.map((user) => [user.uid, user.phoneNumber ?? (user.emailVerified ? user.email : '') ?? '']));
  if (identity && managerKey(await readActiveChair(barberId, chairId)) !== identity) {
    throw new HttpsError('permission-denied', 'This action requires the owner or assigned chair manager.');
  }
  const last = page.at(-1);
  return {
    chair: chairLogSummary(barberId, chairId, requiredRecord(shop, 'This barber could not be found.'), chair, deletedAt),
    entries: page.map(({ id, value }) => ({ ...activityView(id, value), contact: contacts.get(value.customerId) ?? '',
      ...(identity ? {} : { canTrash: canTrashEntry(value, collection, Date.now()) }) })),
    next: ranked.length > logPageSize ? { id: last.id, time: last.time } : null,
  };
});

export const getChairCustomerNumbers = callable(async (request) => {
  requiredOwner(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  requiredRecord(await read(chairPath(barberId, chairId)), 'This chair could not be found.');

  const history = await listTimeline(barberId, 'visits', 'chairTimeline', `${chairId}:approved:`, undefined, true);
  const latestNames = new Map();
  for (const { value } of history) {
    if (value.customerId && !latestNames.has(value.customerId)) latestNames.set(value.customerId, value.customerName);
  }

  const byCustomer = new Map();
  const uids = [...latestNames.keys()];
  for (let offset = 0; offset < uids.length; offset += 100) {
    const { users } = await getAuth(app).getUsers(uids.slice(offset, offset + 100).map((uid) => ({ uid })));
    for (const user of users) {
      if (validPhone(user.phoneNumber)) byCustomer.set(user.uid, user.phoneNumber);
    }
  }

  const byPhone = new Map();
  for (const [uid, name] of latestNames) {
    const phone = byCustomer.get(uid);
    if (phone && !byPhone.has(phone)) byPhone.set(phone, { name: name ?? '', phone });
  }
  return [...byPhone.values()];
});

const messagePageSize = 20;

async function requiredManager(request) {
  const auth = requiredAuth(request);
  if (isOwner(auth)) throw new HttpsError('permission-denied', 'This action requires the assigned chair manager.');
  const chairs = await assignedChairs(verifiedIdentity(auth));
  if (!chairs.length) throw new HttpsError('permission-denied', 'This action requires the assigned chair manager.');
  return { uid: auth.uid, chairs };
}

function messageSummary(id, entry) {
  const { subject, managerName, barberName, chairName, createdAt, replies, solvedAt } = entry;
  return { id, subject, managerName: managerName ?? '', barberName, chairName, createdAt,
    replied: Boolean(replies), solved: Boolean(solvedAt) };
}

export const listComplaints = callable(async (request) => {
  const owner = isOwner(requiredAuth(request));
  const uid = owner ? null : (await requiredManager(request)).uid;
  const { before, status = 'all' } = request.data ?? {};
  if (!['all', 'waiting', 'solved'].includes(status) || (!owner && status !== 'all')) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  if (before != null && (!Number.isSafeInteger(before.time) || before.time < 1)) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  const records = ref('complaints');
  const query = owner ? records.orderByChild('createdAt').startAt(1) : records.orderByChild('managerTimeline').startAt(`${uid}:`);
  const entries = [];
  const batchSize = status === 'all' ? messagePageSize + 1 : 50;
  let cursor = before;
  for (;;) {
    const range = cursor ? query.endBefore(owner ? cursor.time : `${uid}:${cursor.time}`, id(cursor.id, 220)) :
      owner ? query : query.endAt(`${uid}:\uf8ff`);
    const snapshot = await range.limitToLast(batchSize).get();
    const batch = [];
    snapshot.forEach((entry) => { batch.push(messageSummary(entry.key, entry.val())); });
    batch.reverse();
    entries.push(...(status === 'all' ? batch : batch.filter((entry) => entry.solved === (status === 'solved'))));
    if (entries.length > messagePageSize || batch.length < batchSize) break;
    const last = batch.at(-1);
    cursor = { time: last.createdAt, id: last.id };
  }
  const next = entries.slice(0, messagePageSize);
  const last = next.at(-1);
  return { entries: next, before: entries.length > messagePageSize ? { time: last.createdAt, id: last.id } : null };
});

export const getComplaint = callable(async (request) => {
  const owner = isOwner(requiredAuth(request));
  const uid = owner ? null : (await requiredManager(request)).uid;
  const complaintId = id(request.data?.complaintId, 220);
  const entry = await read(`complaints/${complaintId}`);
  if (!entry?.createdAt || (!owner && entry.managerId !== uid)) throw new HttpsError('not-found', 'This complaint could not be found.');
  const replies = Object.entries(entry.replies ?? {}).map(([id, value]) => ({ id, ...value }))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return { ...messageSummary(complaintId, entry), message: entry.message, replies };
});

export const sendComplaint = callable(async (request) => {
  const { uid, chairs } = await requiredManager(request);
  const barberId = id(request.data?.barberId);
  const chairId = id(request.data?.chairId);
  const chair = chairs.find((item) => item.id === chairId && item.barberId === barberId);
  if (!chair) throw new HttpsError('permission-denied', 'This action requires the assigned chair manager.');
  const complaintId = `${uid}_${id(request.data?.requestId)}`;
  const subject = label(request.data?.subject, 'subject', 120);
  const message = label(request.data?.message, 'message', 2500);
  const shop = requiredRecord(await read(`directory/${barberId}`), 'This barber could not be found.');
  const createdAt = Date.now();
  await transactRecord(ref(`complaints/${complaintId}`), (entry) => {
    if (entry.deleted) throw new HttpsError('not-found', 'This complaint could not be found.');
    if (entry.createdAt) return;
    Object.assign(entry, { managerId: uid, managerName: chair.managerName ?? '', barberId, chairId,
      barberName: shop.name, chairName: chair.name, subject, message, createdAt, managerTimeline: `${uid}:${createdAt}` });
  }, { allowEmpty: true });
  return { id: complaintId };
});

async function updateComplaint(complaintId, change) {
  const result = await ref(`complaints/${complaintId}`).transaction((entry) => {
    // The first local value can be null before Firebase compares it with the server.
    if (!entry?.createdAt) return entry;
    return change(entry);
  }, undefined, false);
  if (!result.committed || !result.snapshot.child('createdAt').exists()) {
    throw new HttpsError('not-found', 'This complaint could not be found.');
  }
}

export const replyToComplaint = callable(async (request) => {
  requiredOwner(request);
  const complaintId = id(request.data?.complaintId, 220);
  const replyId = id(request.data?.requestId);
  const message = label(request.data?.message, 'reply', 2500);
  const createdAt = Date.now();
  await updateComplaint(complaintId, (entry) => {
    const replies = entry.replies ??= {};
    replies[replyId] ??= { message, createdAt };
    return entry;
  });
  return { ok: true };
});

export const setComplaintStatus = callable(async (request) => {
  requiredOwner(request);
  const complaintId = id(request.data?.complaintId, 220);
  const solved = request.data?.solved;
  if (typeof solved !== 'boolean') throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  const now = Date.now();
  await updateComplaint(complaintId, (entry) => {
    entry.solvedAt = solved ? entry.solvedAt ?? now : null;
    return entry;
  });
  return { solved };
});

export const deleteComplaint = callable(async (request) => {
  requiredOwner(request);
  const complaintId = id(request.data?.complaintId, 220);
  // Keep only a marker so an in-flight retry of the original send cannot restore the complaint.
  await ref(`complaints/${complaintId}`).transaction((entry) => entry?.createdAt ? { deleted: true } : entry, undefined, false);
  return { ok: true };
});

const announcementReadPath = (uid) => `profiles/${uid}/announcementsReadThrough`;

async function announcementStatus(uid) {
  const [posts, seen, revision] = await Promise.all([
    ref('announcementBoard/posts').orderByKey().limitToLast(1).get(), read(announcementReadPath(uid)), read('announcementBoard/revision'),
  ]);
  const [latest] = Object.values(posts.val() ?? {});
  return { latest: latest?.order ?? 0, seen: seen ?? 0, revision: revision ?? 0 };
}

export const publishAnnouncement = callable(async (request) => {
  requiredOwner(request);
  const requestId = id(request.data?.requestId);
  const title = label(request.data?.title, 'title', 120);
  const message = label(request.data?.message, 'message', 2500);
  const createdAt = Date.now();
  return transactRecord(ref('announcementBoard'), (board) => {
    const posts = board.posts ??= {};
    if (board.deletedRequests?.[requestId]) throw new HttpsError('not-found', 'This announcement was deleted.');
    const previous = Object.entries(posts).find(([, post]) => post.requestId === requestId);
    if (previous) return { id: previous[0] };
    const order = (board.latest ?? 0) + 1;
    const key = String(order).padStart(12, '0');
    posts[key] = { title, message, createdAt, order, requestId };
    board.latest = order;
    board.revision = (board.revision ?? 0) + 1;
    return { id: key };
  }, { allowEmpty: true });
});

export const deleteAnnouncement = callable(async (request) => {
  requiredOwner(request);
  const announcementId = id(request.data?.announcementId);
  return transactRecord(ref('announcementBoard'), (board) => {
    const post = board.posts?.[announcementId];
    if (post) {
      if (post.requestId) (board.deletedRequests ??= {})[post.requestId] = true;
      delete board.posts[announcementId];
      board.revision = (board.revision ?? 0) + 1;
    }
    return { ok: true };
  }, { allowEmpty: true });
});

export const listAnnouncements = callable(async (request) => {
  if (!isOwner(requiredAuth(request))) await requiredManager(request);
  const before = request.data?.before;
  let query = ref('announcementBoard/posts').orderByKey();
  if (before != null) query = query.endBefore(id(before));
  const snapshot = await query.limitToLast(messagePageSize + 1).get();
  const entries = [];
  snapshot.forEach((entry) => {
    const { title, message, createdAt, order } = entry.val();
    entries.push({ id: entry.key, title, message, createdAt, order });
  });
  const next = entries.reverse().slice(0, messagePageSize);
  return { entries: next, before: entries.length > messagePageSize ? next.at(-1).id : null };
});

export const readAnnouncements = callable(async (request) => {
  const { uid } = await requiredManager(request);
  const through = request.data?.through;
  if (!Number.isSafeInteger(through) || through < 1 || through > (await read('announcementBoard/latest') ?? 0)) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  const { snapshot } = await ref(announcementReadPath(uid)).transaction((seen) => Math.max(seen ?? 0, through));
  return { seen: snapshot.val() };
});

function discountAudience(input) {
  const audience = input.audience;
  if (audience === 'all') return { audience };
  if (audience === 'new') {
    if (!Number.isInteger(input.newDays) || input.newDays < 1 || input.newDays > 90) {
      throw new HttpsError('invalid-argument', 'Enter a whole number of days from 1 to 90.');
    }
    return { audience, newDays: input.newDays };
  }
  if (audience === 'shops') {
    if (!Array.isArray(input.barberIds) || !input.barberIds.length || input.barberIds.length > 500) {
      throw new HttpsError('invalid-argument', 'Select at least one barbershop.');
    }
    return { audience, barberIds: [...new Set(input.barberIds.map((barberId) => id(barberId)))].sort() };
  }
  throw new HttpsError('invalid-argument', 'Choose who can see the discount.');
}

function discountDetails(input) {
  const { percent } = input;
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new HttpsError('invalid-argument', 'Enter a whole discount percentage from 1 to 100.');
  }
  return { percent, message: label(input.message, 'message', 500) };
}

async function managerDiscounts(uid, chairs, includeSeen = false) {
  const snapshot = await ref('discounts').orderByChild('active').equalTo(true).get();
  const campaigns = Object.entries(snapshot.val() ?? {});
  const recurring = chairs.filter((chair) => chair.subscriptionDiscount).map((chair) => ({
    ...chair.subscriptionDiscount, id: `chair:${chair.id}`, revision: chair.subscriptionDiscountRevision,
    chairName: chair.name, barberName: chair.barberName ?? '', recurring: true,
  }));
  if (!campaigns.length && !recurring.length) return [];
  const [seen, application] = await Promise.all([
    includeSeen ? null : read(`profiles/${uid}/discountsSeen`),
    campaigns.some(([, entry]) => entry.audience === 'new') ? read(barberRequestPath(uid)) : null,
  ]);
  let approvedAt = application?.approvedAt;
  if (!approvedAt && application?.status === 'approved' && chairs.some(({ id }) => id === application.chairId)) {
    approvedAt = await read(`${chairPath(application.barberId, application.chairId)}/createdAt`);
  }
  const now = Date.now();
  const eligible = campaigns.filter(([, offer]) => {
    if (offer.audience === 'all') return true;
    if (offer.audience === 'new') return approvedAt > 0 && now < approvedAt + offer.newDays * 86_400_000;
    return offer.audience === 'shops' && chairs.some((chair) => offer.barberIds?.includes(chair.barberId));
  }).map(([id, { percent, message, revision, updatedAt }]) => ({ id, percent, message, revision, updatedAt }));
  return [...recurring, ...eligible].filter((offer) => (seen?.[offer.id] ?? 0) < offer.revision)
    .sort((a, b) => Number(Boolean(b.recurring)) - Number(Boolean(a.recurring)) || b.updatedAt - a.updatedAt);
}

export const listDiscounts = callable(async (request) => {
  requiredOwner(request);
  return Object.entries(await read('discounts') ?? {})
    .filter(([, entry]) => !entry.deleted).map(([id, entry]) => ({ id, ...entry }))
    .sort((a, b) => Number(b.active) - Number(a.active) || b.updatedAt - a.updatedAt);
});

async function saveChairDiscount(input) {
  const barberId = id(input.barberId);
  const chairId = id(input.chairId);
  const details = input.action === 'set-chair' ? discountDetails(input) : null;
  const now = Date.now();
  return transactShop(barberId, (state) => {
    requireActiveShop(state);
    const chair = requireActiveChair(state.chairs?.[chairId]);
    const current = chair.subscriptionDiscount;
    const revision = chair.subscriptionDiscountRevision ?? 0;
    if ((!details && !current) || (details && current?.percent === details.percent && current.message === details.message)) {
      return { revision };
    }
    if (revision !== input.revision) {
      throw new HttpsError('aborted', 'This chair discount changed. Refresh and try again.');
    }
    if (details) chair.subscriptionDiscount = { ...details, updatedAt: now };
    else delete chair.subscriptionDiscount;
    chair.subscriptionDiscountRevision = revision + 1;
    return { revision: chair.subscriptionDiscountRevision };
  });
}

export const saveDiscount = callable(async (request) => {
  requiredOwner(request);
  const input = request.data ?? {};
  if (input.action === 'set-chair' || input.action === 'delete-chair') return saveChairDiscount(input);
  const key = id(input.discountId);
  const record = ref(`discounts/${key}`);
  const now = Date.now();
  if (input.action === 'delete') {
    await record.transaction(() => ({ deleted: true, active: false }), undefined, false);
    return { id: key };
  }
  if (input.action === 'create') {
    const details = { ...discountDetails(input), ...discountAudience(input) };
    const result = await record.transaction((entry) => entry ?? { ...details, active: true, revision: 1, updatedAt: now });
    if (!result.committed) throw new HttpsError('aborted', 'Something went wrong. Please try again.');
    if (result.snapshot.val()?.deleted) throw new HttpsError('not-found', 'This discount was deleted.');
    return { id: key };
  }
  let changes;
  if (input.action === 'details') changes = discountDetails(input);
  else if (input.action === 'audience') changes = { newDays: null, barberIds: null, ...discountAudience(input) };
  else if (input.action === 'status' && typeof input.active === 'boolean') changes = { active: input.active };
  else throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  const result = await record.transaction((entry) => {
    if (!entry || entry.deleted) return entry;
    const changed = Object.entries(changes).some(([field, value]) =>
      JSON.stringify(entry[field] ?? null) !== JSON.stringify(value));
    return changed ? { ...entry, ...changes, revision: entry.revision + 1, updatedAt: now } : entry;
  }, undefined, false);
  if (!result.committed || !result.snapshot.exists() || result.snapshot.val().deleted) throw new HttpsError('not-found', 'This discount could not be found.');
  return { id: key };
});

export const dismissDiscounts = callable(async (request) => {
  const { uid, chairs } = await requiredManager(request);
  const offers = request.data?.offers;
  if (!Array.isArray(offers) || !offers.length || offers.length > 20) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  const current = new Map((await managerDiscounts(uid, chairs, true)).map((offer) => [offer.id, offer.revision]));
  const acknowledged = offers.filter((offer) => current.get(offer?.id) === offer?.revision && Number.isInteger(offer?.revision));
  if (acknowledged.length) {
    await ref(`profiles/${uid}/discountsSeen`).transaction((seen) => {
      const next = seen ?? {};
      for (const offer of acknowledged) next[offer.id] = Math.max(next[offer.id] ?? 0, offer.revision);
      return next;
    }, undefined, false);
  }
  return { ok: true };
});

function accountIdentities(user) {
  const identities = [];
  if (user.emailVerified && validEmail(user.email)) identities.push(emailKey(user.email));
  if (validPhone(user.phoneNumber)) identities.push(user.phoneNumber);
  return identities;
}

function protectedAccount(user) {
  return user.email?.toLowerCase() === ownerEmail.value().trim().toLowerCase();
}

async function managedAccount(request) {
  requiredOwner(request);
  const uid = request.data?.uid;
  if (typeof uid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  if (uid === request.auth.uid) throw new HttpsError('permission-denied', 'The owner account is protected.');
  let user;
  try { user = await getAuth(app).getUser(uid); }
  catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
  }
  if (user && protectedAccount(user)) throw new HttpsError('permission-denied', 'The owner account is protected.');
  return { uid, user };
}

async function accountSummary(user) {
  const owner = protectedAccount(user);
  const [profile, assignments, deletion, application] = await Promise.all([
    read(`profiles/${user.uid}`), Promise.all(accountIdentities(user).map(assignedChairs)), read(`accountDeletions/${user.uid}`),
    read(barberRequestPath(user.uid)),
  ]);
  const [manager] = assignments.flat();
  const verified = Boolean(user.emailVerified || user.phoneNumber);
  return { uid: user.uid, name: profile?.name || manager?.managerName || application?.name || user.displayName || '', email: user.email ?? '', phone: user.phoneNumber ?? '',
    offerContacts: [user.emailVerified && user.email, user.phoneNumber].filter(Boolean),
    role: owner ? 'owner' : manager ? 'manager' : application?.status === 'pending' ? 'applicant' : 'customer',
    protected: owner, pendingDeletion: Boolean(deletion), receiveOffers: !user.disabled && verified ? profile?.offers?.enabled ?? null : null };
}

function searchText(value) {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
}

function phoneSearch(value) {
  const numerals = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹০১২৩৪৫৬৭৮৯०१२३४५६७८९';
  return value.replace(/[٠-٩۰-۹০-৯०-९]/g, (digit) => String(numerals.indexOf(digit) % 10))
    .replace(/[^\d]/g, '').replace(/^00(?=966)/, '').replace(/^0(?=5)/, '');
}

export const listAccounts = callable(async (request) => {
  requiredOwner(request);
  const { next, query: rawQuery = '' } = request.data ?? {};
  if ((next != null && (typeof next !== 'string' || !next || next.length > 8000)) ||
      typeof rawQuery !== 'string' || rawQuery.length > 128) {
    throw new HttpsError('invalid-argument', 'This link or request is invalid.');
  }
  const query = searchText(rawQuery);
  const phone = /^[\p{Nd}+().\s-]+$/u.test(query) ? phoneSearch(query) : '';
  const accounts = [];
  let cursor = next ?? undefined;
  for (let batch = 0; batch < (query ? 4 : 1); batch++) {
    const { users, pageToken } = await getAuth(app).listUsers(30, cursor);
    const summaries = await Promise.all(users.map(accountSummary));
    accounts.push(...summaries.filter((account) => !query ||
      searchText(account.name).includes(query) || searchText(account.email).includes(query) ||
      (phone && phoneSearch(account.phone).includes(phone))));
    cursor = pageToken;
    if (!cursor || accounts.length >= 30) break;
  }
  return { accounts, next: cursor ?? null };
});

function detachAccountRoles(database, user) {
  const identities = new Set(accountIdentities(user));
  for (const identity of identities) {
    if (database.managerAssignments) delete database.managerAssignments[identity];
  }
  for (const shop of Object.values(database.shops ?? {})) {
    for (const chair of Object.values(shop.chairs ?? {})) {
      if (!identities.has(managerKey(chair))) continue;
      delete chair.managerEmail;
      delete chair.managerPhone;
      delete chair.managerName;
    }
  }
}

function eraseCustomerData(database, uid, now) {
  if (database.profiles) delete database.profiles[uid];
  if (database.barberRequests) delete database.barberRequests[uid];
  if (database.managerCheckIns) delete database.managerCheckIns[uid];
  if (database.managerStreaks) delete database.managerStreaks[uid];
  for (const customers of Object.values(database.managerStreaks ?? {})) delete customers[uid];
  for (const managerDay of Object.values(database.managerCheckIns ?? {})) {
    if (managerDay.customers) delete managerDay.customers[uid];
  }
  for (const [key, report] of Object.entries(database.checkInReports ?? {})) {
    if (report.customerId === uid) delete database.checkInReports[key];
    else for (const entry of report.recent ?? []) {
      if (entry.managerId !== uid) continue;
      delete entry.managerId;
      delete entry.managerName;
    }
  }
  for (const [key, report] of Object.entries(database.checkInStreakReports ?? {})) {
    if (report.customerId === uid) delete database.checkInStreakReports[key];
    else if (report.managerId === uid) {
      delete report.managerId;
      delete report.managerName;
    }
  }
  for (const complaint of Object.values(database.complaints ?? {})) {
    if (complaint.managerId !== uid) continue;
    delete complaint.managerId;
    delete complaint.managerName;
    delete complaint.managerTimeline;
  }
  for (const [barberId, shop] of Object.entries(database.shops ?? {})) {
    if (shop.cards) delete shop.cards[uid];
    if (shop.chairCards) delete shop.chairCards[uid];
    for (const customers of Object.values(shop.chairCheckIns ?? {})) delete customers[uid];
    for (const customers of Object.values(shop.chairCustomers ?? {})) delete customers[uid];
    if (shop.checkInApprovals) delete shop.checkInApprovals[uid];
    for (const history of Object.values(shop.checkInApprovals ?? {})) {
      for (const entry of history.recent ?? []) {
        if (entry.managerId !== uid) continue;
        delete entry.managerId;
        delete entry.managerName;
      }
    }
    if (shop.ratingPrompts) delete shop.ratingPrompts[uid];
    const rating = shop.ratings?.[uid];
    if (rating?.pendingVisitId) settlePendingRating(shop, uid, rating.pendingVisitId, 'declined');
    else if (rating?.score && shop.ratingSummary) {
      shop.ratingSummary.total -= rating.score;
      shop.ratingSummary.count--;
      syncDirectoryRating(database.directory?.[barberId], shop);
      const chair = shop.chairRatingSummaries?.[rating.chairId];
      if (chair) {
        chair.total -= rating.score;
        chair.count--;
      }
    }
    if (shop.ratings) delete shop.ratings[uid];
    for (const [key, visit] of Object.entries(shop.visits ?? {})) {
      if (visit.customerId !== uid) continue;
      if (visit.status === 'pending') finishVisit(shop, key, visit, 'declined', now);
      delete visit.customerId;
      delete visit.customerTimeline;
      delete visit.customerName;
    }
    for (const reservation of Object.values(shop.reservations ?? {})) {
      if (reservation.customerId !== uid) continue;
      if (reservation.status === 'pending' || (reservation.status === 'approved' && (reservation.scheduledAt ?? reservation.requestedAt) > now)) {
        declineReservation(reservation, now);
        delete reservation.scheduledAt;
      }
      delete reservation.customerId;
      delete reservation.customerTimeline;
      delete reservation.customerName;
    }
    if (shop.locks) delete shop.locks[uid];
  }
}

export const resetAccountRole = callable(async (request) => {
  const { uid, user } = await managedAccount(request);
  requiredRecord(user, 'This account could not be found.');
  return transactRecord(ref(), (database) => {
    detachAccountRoles(database, user);
    if (database.barberRequests) delete database.barberRequests[uid];
    return { ok: true };
  }, { allowEmpty: true });
});

export const deleteAccount = callable(async (request) => {
  const { uid, user } = await managedAccount(request);
  if (!user && !(await read(`accountDeletions/${uid}`))) return { ok: true };
  const now = Date.now();
  await transactRecord(ref(), (database) => {
    const deletions = database.accountDeletions ??= {};
    deletions[uid] ??= { startedAt: now };
    if (user) detachAccountRoles(database, user);
    eraseCustomerData(database, uid, now);
    return { ok: true };
  }, { allowEmpty: true });
  try {
    await getAuth(app).deleteUser(uid);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') {
      console.error('Firebase Authentication account deletion failed.', error.code);
      throw new HttpsError('unavailable', 'The account is blocked. Try Delete account again to finish.');
    }
  }
  await ref(`accountDeletions/${uid}/expiresAt`).set(Date.now() + 2 * 3_600_000);
  return { ok: true };
});

export const purgeExpiredTrash = onSchedule({ region: 'europe-west1', schedule: 'every 60 minutes', maxInstances: 1 }, async () => {
  const cutoff = Date.now();
  const [directory, deletions] = await Promise.all([read('directory'),
    ref('accountDeletions').orderByChild('expiresAt').startAt(1).endAt(cutoff).get()]);
  for (const barberId of Object.keys(directory ?? {})) await purgeChairTrash(barberId, cutoff);

  const expired = Object.keys(deletions.val() ?? {});
  if (expired.length) await transactRecord(ref(), (database) => {
    for (const uid of expired) {
      const entry = database.accountDeletions?.[uid];
      if (!entry?.expiresAt || entry.expiresAt > cutoff) continue;
      // An in-flight operation may have started before we blocked this UID.
      eraseCustomerData(database, uid, cutoff);
      delete database.accountDeletions[uid];
    }
  });
});
