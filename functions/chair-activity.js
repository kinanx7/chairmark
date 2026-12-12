const isVisit = (visit) => visit.status === 'approved' && visit.kind !== 'reward';

export function chairCards(shop, uid) {
  const customers = shop.chairCards ??= {};
  if (customers[uid]) return customers[uid];

  const record = customers[uid] = { version: 1 };
  const legacy = shop.cards?.[uid];
  if (!legacy) return record;
  const chairIds = Object.keys(shop.chairs ?? {}).filter((chairId) => !shop.chairs[chairId].deletedAt);
  if (chairIds.length === 1 && !shop.hasRemovedChair) {
    record[chairIds[0]] = { total: legacy.total ?? 0, available: legacy.available ?? 0 };
    return record;
  }

  const activity = {};
  for (const visit of Object.values(shop.visits ?? {})) {
    if (visit.customerId !== uid || visit.status !== 'approved' || !shop.chairs?.[visit.chairId] || shop.chairs[visit.chairId].deletedAt) continue;
    const chair = activity[visit.chairId] ??= { total: 0, redeemed: 0, latest: 0 };
    if (visit.kind === 'reward') chair.redeemed += visit.cost ?? 0;
    else {
      chair.total++;
      chair.latest = Math.max(chair.latest, visit.reviewedAt ?? visit.createdAt ?? 0);
    }
  }
  let remaining = legacy.available ?? 0;
  const recent = Object.entries(activity).sort(([a, first], [b, second]) => second.latest - first.latest || a.localeCompare(b));
  for (const [chairId, chair] of recent) {
    if (!chair.total) continue;
    const available = Math.min(remaining, Math.max(0, chair.total - chair.redeemed));
    record[chairId] = { total: chair.total, available };
    remaining -= available;
  }
  if (remaining > 0) record.unassigned = remaining;
  return record;
}

export function trackChairCustomer(shop, chair, chairId, uid = null) {
  const chairs = shop.chairCustomers ??= {};
  let customers = chairs[chairId];
  if (chair.customersServed == null) {
    customers = chairs[chairId] = {};
    for (const visit of Object.values(shop.visits ?? {})) {
      if (visit.chairId === chairId && visit.customerId && isVisit(visit)) customers[visit.customerId] = true;
    }
    chair.customersServed = Object.keys(customers).length;
  }
  if (uid && !customers?.[uid]) {
    customers ??= chairs[chairId] = {};
    customers[uid] = true;
    chair.customersServed++;
  }
  return chair.customersServed;
}

const riyadhDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' });
export const visitDay = (time) => Date.parse(riyadhDate.format(time)) / 86_400_000;

export function checkInDay(evidence) {
  return visitDay(evidence.requestedAt ?? evidence.confirmedAt);
}

export function addManagerCheckIn(days, evidence) {
  const day = checkInDay(evidence);
  if (days[day]) return null;
  days[day] = evidence;
  let start = day;
  let end = day;
  while (days[start - 1]) start--;
  while (days[end + 1]) end++;
  if (end - start < 2) return null;
  for (let date = start; date <= end; date++) {
    if (days[date].reported) return null;
  }
  const reportDay = Math.max(start + 2, day);
  days[day].reported = true;
  return { reportDay, visits: [reportDay, reportDay - 1, reportDay - 2].map((date) => {
    const { reported, managerId, managerName, ...entry } = days[date];
    return entry;
  }) };
}
