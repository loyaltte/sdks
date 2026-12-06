import { loyaltte } from "./client";

// region lookup
export async function pointsFor(phone: string) {
  const { found, customer } = await loyaltte.customers.lookup({ phone });
  if (!found || !customer) return null;

  const points = await loyaltte.customers.points(customer.id);
  return { name: customer.name, tier: customer.tier, balance: points.balance, expiringSoon: points.expiring_soon };
}
// endregion
