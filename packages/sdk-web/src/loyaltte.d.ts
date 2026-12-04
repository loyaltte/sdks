/**
 * Types and reference documentation for `loyaltte.js` 2, the Loyaltte website SDK.
 *
 * The script is one file with no dependencies. Add the tag from **Settings › Website tracking** to your pages and it
 * defines `window.loyaltte`:
 *
 * ```html
 * <script async src="https://app.loyaltte.com/loyaltte.js"
 *         data-key="lak_…" data-endpoint="https://api.loyaltte.com/api/v1"></script>
 * ```
 *
 * This file only describes the script; it contains no code. It is kept in step with `loyaltte.js` by a check in
 * the developer portal's samples (every method below must exist at run time, and the other way round).
 *
 * @packageDocumentation
 */

/** The attributes of the `<script>` tag. `data-key` and `data-endpoint` are required; the rest are optional. */
export interface LoyaltteScriptAttributes {
  /** The publishable key (`lak_…`). A website key (`lyt_…`) still works through the older API. */
  "data-key": string;
  /** Your Loyaltte API address including `/api/v1`, for example `https://api.loyaltte.com/api/v1`. */
  "data-endpoint": string;
  /** `"false"` stops the automatic page view and the single-page-app navigation hooks. */
  "data-auto-page"?: "false";
  /** The website key (`lyt_…`) for the rewards widget and on-site messages, when `data-key` is a publishable key. */
  "data-widget-key"?: string;
}

/** A product, as `productViewed` and the items of a cart take it. Every field is optional; unknown fields are ignored. */
export interface LoyaltteProduct {
  /** Your product id. */
  id?: string;
  /** Accepted in place of `id`. */
  productId?: string;
  /** Accepted in place of `id` when you only have a SKU. */
  sku?: string;
  /** Shown name, up to 200 characters. */
  name?: string;
  /** Category, up to 120 characters. */
  category?: string;
  /** Unit price. A number, or a string that parses as one. Negative or non-numeric values are dropped. */
  price?: number | string;
  /** Number of units. Only used inside a cart's `items`. */
  quantity?: number;
  /** Three-letter currency code, for `productViewed`. */
  currency?: string;
}

/** A cart, as `cartUpdated` and `checkoutStarted` take it. */
export interface LoyaltteCart {
  /** The cart total. */
  value?: number | string;
  /** Three-letter currency code, for example `"INR"`. */
  currency?: string;
  /** Number of units. Defaults to the sum of the items' `quantity`. */
  itemCount?: number;
  /** Up to 50 items; extra items, and items that would push the event over 4 KB, are dropped. */
  items?: LoyaltteProduct[];
}

/** What your server hands the page to sign a customer in. Make it with the identify secret; see the signing guide. */
export interface LoyaltteIdentity {
  /** Your own customer id (or the customer's mobile number), exactly as it was signed. `customer_id` is accepted too. */
  customerId: string;
  /** Unix seconds when your server signed. The signature is valid for 15 minutes. */
  timestamp: number;
  /** Hex HMAC-SHA256, keyed with the identify secret, of `<customerId>:<timestamp>:<installId>`. */
  signature: string;
  /** `"none"` if your server signed the older plain form `<customerId>:<timestamp>`. Leave out for the install-bound form. */
  bind?: "none";
}

/** What {@link Loyaltte.signOut} resolves to. */
export interface LoyaltteSignOutResult {
  /** `true` when the server was told; `false` when it could not be reached (the browser has forgotten the customer either way). */
  ok: boolean;
}

/** What {@link Loyaltte.identify} resolves to. It never rejects: read `ok` and `status`. */
export interface LoyaltteIdentifyResult {
  /** `true` only when `status` is `"signed_in"`. */
  ok: boolean;
  /**
   * - `"signed_in"`: the customer is signed in on this browser.
   * - `"not_member"`: the signature was good but the customer is not in the programme.
   * - `"unsigned"`: no `customerId`, `timestamp` and `signature` were given (a phone or email alone is never sent).
   * - `"unsupported"`: the tag uses a website key (`lyt_…`); verified sign-in needs a publishable key.
   * - `"unverified"`: older website-key tags only: the retired phone-or-email form was used.
   * - `"error"`: the server refused the sign-in or could not be reached; see `code` and `message`.
   */
  status: "signed_in" | "not_member" | "unsigned" | "unsupported" | "unverified" | "error";
  /** The customer's first name, when `status` is `"signed_in"`. */
  firstName?: string | null;
  /** The HTTP status the server answered with (0 for no connection), when `status` is `"error"`. */
  code?: number;
  /** A readable reason, when `status` is `"error"`. */
  message?: string;
}

/**
 * The object the script puts on `window.loyaltte`. Every method is safe to call at any time: when the script is
 * off (no valid key, Do Not Track, Global Privacy Control, no `fetch`) they do nothing and `enabled` is `false`.
 */
export interface Loyaltte {
  /** The SDK version, also sent as `X-Loyaltte-SDK: web/<version>`. */
  readonly version: string;
  /** `false` when the script switched itself off: no valid key, Do Not Track, Global Privacy Control or no `fetch`. */
  readonly enabled: boolean;
  /** Whether this version is still supported by your account, from the last config answer; `null` until known. */
  readonly supported: boolean | null;
  /** The oldest SDK version the account supports, or `null`. */
  readonly minSupportedVersion: string | null;
  /** How many events were dropped because the 1,000-event queue overflowed. */
  readonly dropped: number;

  /**
   * Signs a customer in with a signature your server made. Phone numbers and emails are never sent from a browser.
   *
   * Pass the identity, a promise of it, or a function that fetches it from your server given the install id (the
   * signature covers the install id, so the function form is the usual one). Events sent before sign-in are
   * flushed first so they become the customer's.
   *
   * @param who - The {@link LoyaltteIdentity}, a promise of it, or `(installId) => identity`.
   * @returns A result, never a rejection: check `ok`.
   * @example
   * ```js
   * const result = await loyaltte.identify(async (installId) => {
   *   const res = await fetch("/loyaltte/sign-in", { method: "POST", body: JSON.stringify({ installId }) });
   *   return res.json(); // { customerId, timestamp, signature }
   * });
   * ```
   */
  identify(
    who:
      | LoyaltteIdentity
      | Promise<LoyaltteIdentity>
      | ((installId: string) => LoyaltteIdentity | Promise<LoyaltteIdentity>),
  ): Promise<LoyaltteIdentifyResult>;

  /**
   * Ends the sign-in. What is queued is sent first, then this browser gets a new visitor id, so the next person on
   * the same browser is not attributed to the last one.
   *
   * @returns `{ ok: true }` when the server was told; `{ ok: false }` when it could not be reached (the browser has
   *   forgotten the customer either way).
   * @example
   * ```js
   * await loyaltte.signOut();
   * ```
   */
  signOut(): Promise<LoyaltteSignOutResult>;

  /**
   * Records a page view of the current address (without its query string, except `utm_*` tags). Sent for you on
   * load and on single-page-app navigation unless `data-auto-page="false"`; call it yourself after a route change
   * the script cannot see. The same address twice in a row is sent once.
   *
   * @example
   * ```js
   * loyaltte.pageViewed();
   * ```
   */
  pageViewed(): void;

  /**
   * Records `product_viewed`.
   *
   * @param product - The product being looked at.
   * @example
   * ```js
   * loyaltte.productViewed({ id: "K-1029", name: "Teak sofa", price: 24999, currency: "INR" });
   * ```
   */
  productViewed(product: LoyaltteProduct): void;

  /**
   * Records `cart_updated`: send it whenever the cart changes.
   *
   * @param cart - The cart as it is now.
   * @example
   * ```js
   * loyaltte.cartUpdated({ value: 24999, currency: "INR", items: [{ id: "K-1029", quantity: 1, price: 24999 }] });
   * ```
   */
  cartUpdated(cart: LoyaltteCart): void;

  /**
   * Records `checkout_started`.
   *
   * @param cart - The cart being checked out.
   * @example
   * ```js
   * loyaltte.checkoutStarted({ value: 24999, currency: "INR" });
   * ```
   */
  checkoutStarted(cart: LoyaltteCart): void;

  /**
   * Records an event of your own. Names Loyaltte writes itself (`web.*`, `push_*`, `app_signed_in`,
   * `app_uninstalled`) are refused with a console warning. Names are cut at 64 characters. Properties keep only
   * strings (up to 2,000 characters), finite numbers and booleans; nested objects are dropped.
   *
   * @param name - The event name; use the same spelling everywhere (a key can start only a limited number of new names a day).
   * @param properties - Flat key-value details. Names such as `email` or `phone` are dropped on the server too.
   * @example
   * ```js
   * loyaltte.track("coupon_applied", { code: "DIWALI" });
   * ```
   */
  track(name: string, properties?: Record<string, string | number | boolean>): void;

  /**
   * Sends what is queued now. Normally unnecessary: events go in batches, and when the page is hidden or closed.
   *
   * @returns A promise that resolves when the send finished or gave up (offline, backing off); queued events stay queued.
   * @example
   * ```js
   * await loyaltte.flush();
   * ```
   */
  flush(): Promise<void>;

  /**
   * How many events are waiting to be sent.
   *
   * @returns The queue length; `0` once everything has been delivered.
   */
  pending(): number;

  /**
   * This browser's visitor id (made once, kept in `localStorage`; a new one after {@link Loyaltte.signOut}).
   * Send it to your server when it asks for a signature: the signature covers it.
   *
   * @returns The id, or `null` when the script is off.
   */
  installId(): string | null;

  /**
   * The same value as {@link Loyaltte.installId}: the visitor's anonymous id on their events.
   *
   * @returns The id, or `null` when the script is off.
   */
  anonymousId(): string | null;
}

declare global {
  interface Window {
    /** The Loyaltte web SDK, once `loyaltte.js` has loaded. */
    loyaltte: Loyaltte;
  }
}
