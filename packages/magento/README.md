# Loyaltte for Magento 2

Records your Magento orders as loyalty bills in [Loyaltte](https://loyaltte.com), sends credit memos as returns, and
shows each customer their points in My Account.

- Magento Open Source or Adobe Commerce **2.4.6+**, PHP **8.1 to 8.3**
- Module `Loyaltte_Connector`, Composer package `loyaltte/magento2-module`, MIT licensed
- Uses the [`loyaltte/loyaltte-php`](https://github.com/loyaltte/sdk-php) server SDK (installed by Composer)

## Install

```bash
composer require loyaltte/magento2-module
bin/magento module:enable Loyaltte_Connector
bin/magento setup:upgrade
bin/magento setup:di:compile   # production mode
bin/magento cache:flush
```

**Cron must be running.** Orders are never sent while a customer or admin waits: the module writes each order to
its own outbox table (`loyaltte_outbox`) and a cron job (every minute, `loyaltte_drain_outbox`) sends it. If your
store has no Magento cron, nothing reaches Loyaltte. Check with `bin/magento cron:run` and Stores, Configuration,
Advanced, System, Cron.

Then open **Stores › Configuration › Loyaltte** and follow the steps below. Full guide:
[developers.loyaltte.com](https://developers.loyaltte.com/platforms/magento/).

## Set up

Stores, Configuration, **Loyaltte** (allowed per admin role by the ACL resource `Loyaltte_Connector::config`).

| Setting                | Notes                                                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secret key             | A server key (`lyt_live_...` or `lyt_test_...`) from Loyaltte, Settings, API keys. Stored encrypted, never shown again (the field shows asterisks). A publishable key (`lak_`) or identify secret (`lps_`) is refused. Needs the permissions **Record bills and returns** and **Read customers**. |
| Loyaltte store         | The Loyaltte store id that bills from this store view are recorded against. Set it per store view.                                                                                                                                                                                                |
| API URL                | Leave as is.                                                                                                                                                                                                                                                                                      |
| Check the key (button) | Checks the key and shows the account, mode (live or test), permissions and stores, and warns if `bills:write` or `customers:read` is missing.                                                                                                                                                     |
| Record a bill when     | The order is **complete** (default), or an invoice is **paid**.                                                                                                                                                                                                                                   |
| Debug log              | Writes `var/log/loyaltte.log`. Keys, phone numbers and emails are masked.                                                                                                                                                                                                                         |
| Website tracking       | Optional. Adds the `loyaltte.js` snippet to the storefront with your publishable key (`lak_...`). Shoppers are not signed in to Loyaltte from the browser: that needs a server-signed identity and is not part of 0.1.                                                                            |

## What it does

- **Order to bill.** When an order reaches the chosen state, a row is queued; the cron sends `POST /v1/bills` with
  the order number as bill number and the idempotency key `mg-<install id>-order-<order number>`. The amount is the
  order total less shipping (decimal string), lines carry SKU, name, quantity and the amount after discounts and
  including tax. The customer is the billing telephone as a 10-digit Indian mobile (`+91` and `0` prefixes
  dropped), else the email, else a walk-in. The result is added to the order history ("Loyaltte: 120 points
  earned") and shown in the order's **Loyaltte** tab.
- **Credit memo to return.** Each credit memo (full or partial) queues `POST /v1/returns` for the credit memo total, linked
  to the order's bill number, key `mg-<install id>-creditmemo-<credit memo number>`. A return waits until its
  order's bill has been recorded.
- **Retries.** Network errors, 408, 425, 429 and 5xx are retried with backoff (1, 2, 4... minutes, up to an hour,
  honouring `Retry-After`) up to 8 attempts. Other 4xx, including a 409 that is not a replay (a replay returns the first receipt as success), stop the row as **failed**; fix the cause (key, permissions,
  store id) and press **Retry** on the order's Loyaltte tab (needs the ACL resource `Loyaltte_Connector::retry`).
  An order is recorded once however its state changes later, and a retry reuses the same idempotency key, so
  nothing is ever billed twice. Two overlapping crons cannot send the same row: a row is claimed with one atomic
  `UPDATE ... WHERE status = 'pending'`.
- **My account, My points** (off by default, turn on under Customer account; the billing phone is not verified, so a shopper could enter someone else's number). Shows the signed-in customer's balance, tier and expiring points (looked up by
  billing phone, else email). Cached for 60 seconds in the Magento cache (tag `LOYALTTE`); on any failure the page
  shows a friendly message.
- **Backfill.**

  ```bash
  bin/magento loyaltte:sync-orders --since=2026-12-01 --dry-run
  bin/magento loyaltte:sync-orders --since=2026-12-01 --limit=500
  ```

  Queues completed orders (and their credit memos) with a progress bar and a summary. Running it again never
  duplicates anything (the idempotency key is unique). Loyaltte takes bills up to 7 days old, so orders
  completed more than 6 days ago are skipped and counted as such.

## Notes

- Money is always sent as decimal strings. Bundle products are billed by their parent line; configurable products by
  the parent line with its price.
- The SDK is used in exactly one file, `Model/Api/Client.php`, over Magento's own HTTP client
  (`Model/Api/MagentoTransport.php`, TLS verification on). The SDK's own retries are off there because the outbox
  does the retrying between cron runs.
- Logs never contain keys, full phone numbers or emails (masked). Personal data in the outbox is limited to the
  request body needed for a retry (phone or email of the customer).

## Development

The unit tests and the coding standard need no Magento credentials. Their tools live in `Test/ci` (PHPUnit and
the Magento coding standard only), and `Test/bootstrap.php` loads the module and the Loyaltte PHP SDK itself
(from `LOYALTTE_SDK_PHP_SRC`, `../sdk-php/src` in the monorepo, or Composer's `vendor`).

```bash
composer install -d Test/ci
Test/ci/vendor/bin/phpunit
Test/ci/vendor/bin/phpcs --standard=phpcs.xml.dist --extensions=php,phtml .
```

Source and issues: [github.com/loyaltte/sdks](https://github.com/loyaltte/sdks/tree/main/packages/magento). This
repository (`loyaltte/magento2-module`) is a read-only mirror of that folder.
