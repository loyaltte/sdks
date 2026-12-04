# loyaltte.js 2 (website SDK)

The website tracker for Loyaltte. No dependencies, about 5.6 KB gzipped.

```html
<script
  async
  src="https://<your Loyaltte app>/loyaltte.js"
  data-key="lak_…"
  data-endpoint="https://<your Loyaltte API>/api/v1"
></script>
```

Copy the exact snippet from **Settings › Website tracking** in your Loyaltte account.

- **Events**: page views are sent automatically; also `loyaltte.productViewed({...})`, `loyaltte.cartUpdated({...})`,
  `loyaltte.checkoutStarted({...})` and `loyaltte.track(name, properties)`. Events are batched, kept in
  `localStorage` while offline, retried with backoff, and sent once (each has an id).
- **Sign a customer in**: `loyaltte.identify({ customerId, timestamp, signature })`, where your **server** makes the
  signature with the identify secret: `hex(HMAC-SHA256(secret, "<customerId>:<timestamp>:<loyaltte.installId()>"))`.
  Phone numbers and emails are never sent from the browser.
- **Privacy**: Do Not Track and Global Privacy Control switch everything off. Personal-data property names
  (email, phone, …) are dropped before sending.
- `loyaltte.signOut()`, `loyaltte.flush()`, `loyaltte.installId()`.

Source: `src/loyaltte.js`. Types and the full reference: `src/loyaltte.d.ts` (rendered at
[developers.loyaltte.com/reference/web](https://developers.loyaltte.com/reference/web/)). Tests: `pnpm test` runs the
shared contract scenarios in a headless browser against the mock server in `../sdk-spec`.
