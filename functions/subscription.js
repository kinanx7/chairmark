export const subscriptionCycleDays = 30;
export const maximumMonthlyPriceHalalas = 100_000_000;

export function subscriptionCharge(monthlyPrice, discountPercent = 0, days = subscriptionCycleDays) {
  if (monthlyPrice == null || !Number.isSafeInteger(days) || days < 1) return null;
  const scale = BigInt(subscriptionCycleDays * 100);
  const amount = BigInt(monthlyPrice) * BigInt(100 - discountPercent) * BigInt(days);
  return Number((amount + scale / 2n) / scale);
}
