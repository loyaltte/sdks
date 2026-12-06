// Hand-written from packages/sdk-spec/openapi.yaml ("Server API"). Money is always a decimal STRING ("4200.00").

/** A decimal amount in rupees as text, like `"4200.00"`. Never a number: floats lose paise. */
export type Money = string;

export interface KeyInfo {
  key_id: string;
  /** `live` or `test`. */
  mode: "live" | "test";
  /** The permissions this key holds, e.g. `bills:write`. */
  scopes: string[];
  account: { id: string; name: string };
  /** The ids of the stores this key may use. */
  stores: string[];
}

/** Say who a customer is: any one of these. */
export interface CustomerRef {
  phone?: string | null;
  customer_id?: string | null;
  external_id?: string | null;
  email?: string | null;
}

export interface ServerEvent {
  /** Your id for the event; a resend with the same id is counted once. */
  id?: string;
  /** `page_viewed`, `product_viewed`, `cart_updated`, `checkout_started` or your own name. */
  type: string;
  /** ISO 8601; not older than 7 days. */
  occurred_at?: string;
  /** The visitor (8-128 letters, digits or . _ : -). */
  anonymous_id?: string;
  customer?: { phone?: string; email?: string; external_id?: string };
  properties?: Record<string, unknown>;
}

export interface EventsResult {
  accepted: number;
  duplicates: number;
  rejected: { index: number; id?: string; reason: string }[];
  dropped_properties: unknown[];
}

export interface IdentifyParams {
  /** The visitor's anonymous id. */
  anonymous_id: string;
  /** At least one of these says which customer. */
  phone?: string;
  email?: string;
  external_id?: string;
}

export interface IdentifyResult {
  status: string;
  /** How many of the visitor's earlier events became the customer's. */
  earlier_events: number;
}

export interface LookupParams {
  phone?: string;
  email?: string;
  external_id?: string;
}

export interface Customer {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  external_ids: string[];
  member: boolean;
  program: string | null;
  tier: string | null;
  points_balance: number;
  points_value: Money;
  lifetime_spend: Money;
  visits: number;
  last_visit_at: string | null;
  joined_at: string | null;
  consent: Record<string, string>;
}

export interface LookupResult {
  found: boolean;
  customer: Customer | null;
}

export interface CustomerResult {
  customer: Customer;
}

export interface Points {
  customer_id: string;
  balance: number;
  lifetime_earned: number;
  lifetime_redeemed: number;
  /** Points expiring in the next 30 days. */
  expiring_soon: number;
}

export interface BillLine {
  amount: Money;
  name?: string;
  sku?: string | null;
  category?: string | null;
  quantity?: string | number;
}

export interface BillPreviewParams {
  store_id: string;
  amount: Money;
  /** Leave out for a walk-in. */
  customer?: CustomerRef | null;
  items?: BillLine[];
  redeem_points?: number;
  voucher_code?: string | null;
  bill_number?: string | null;
  /** ISO 8601 with a timezone offset; at most 7 days in the past and 5 minutes ahead. */
  occurred_at?: string | null;
  ebill_consent?: boolean | null;
  how_identified?: "phone" | "qr" | "member_code" | "pos" | null;
}

export interface BillParams extends BillPreviewParams {
  /** Unique per bill: the same bill again returns the first receipt with `replayed: true`. */
  bill_number: string;
}

export interface BillPreview {
  customer_found: boolean;
  member: boolean;
  subtotal: Money;
  voucher: unknown;
  points_balance: number;
  max_redeemable_points: number;
  point_value: Money;
  redeem_points: number;
  points_discount: Money;
  payable: Money;
  earn: { points: number };
  program_here: boolean;
  program_note: string | null;
  referral: unknown;
  /** Anything that would stop the bill going through. */
  problems: unknown[];
  limit_reached: boolean;
  points_left_today: number | null;
  ebill: unknown;
}

export interface Bill {
  bill_id: string;
  bill_number: string;
  customer_id: string | null;
  voucher: unknown;
  points_discount: Money;
  /** True when this is the first receipt again (a retry or a repeat), nothing new was recorded. */
  replayed: boolean;
  subtotal: Money;
  discount: Money;
  payable: Money;
  points_earned: number;
  points_spent: number;
  referral_points: number;
  points_balance: number;
  earn: { points: number };
}

export interface ReturnParams {
  /** The original bill. */
  bill_number: string;
  /** Unique per return. */
  return_number: string;
  /** The amount returned, in rupees. */
  amount: Money;
}

export interface BillReturn {
  bill_id: string;
  bill_number: string;
  customer_id: string | null;
  customer_name: string | null;
  replayed: boolean;
  returned_amount: Money;
  points_taken_back: number;
  points_given_back: number;
  points_balance: number;
}

/** A webhook from Loyaltte, after `constructEvent` has verified it. */
export interface WebhookEvent<T = Record<string, unknown>> {
  /** Unique per event: ignore one you have handled. */
  id: string;
  /** e.g. `purchase.completed`. */
  type: string;
  created_at: string;
  account_id: string;
  /** Always has `customer_id` and `store_id` (either may be null); never a phone number or email. */
  data: T;
}
