=== Loyaltte for WooCommerce ===
Contributors: loyaltte
Tags: loyalty, rewards, points, customer loyalty, orders
Requires at least: 6.3
Tested up to: 7.1
Requires PHP: 7.4
Stable tag: 0.1.4
Requires Plugins: woocommerce
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Let your WooCommerce customers earn Loyaltte points on every order, see their points in My Account, and have refunds take points back.

== Description ==

Loyaltte is a loyalty CRM: points, tiers, rewards and campaigns for shops that sell online and in stores. This plugin connects your WooCommerce shop to your Loyaltte account.

* **Orders earn points.** When an order reaches the status you choose (Completed or Processing), it is recorded in Loyaltte as a bill, with its items. The customer is found by billing phone (Indian numbers are tidied up) or by email.
* **Refunds take points back.** Full and partial refunds are recorded as returns against the original bill.
* **Never slows your shop.** Orders are sent in the background with Action Scheduler (built into WooCommerce). If Loyaltte cannot be reached, the plugin tries again with growing waits. Each order has one safe-to-repeat reference, so an order is never counted twice, even if you retry or run the back-fill again.
* **See what happened.** Each order gets a "Loyaltte" box with its status, bill number and points earned, a "Retry now" button, and one note in the order history.
* **Points in My Account (optional, off by default).** A "Points" tab shows the signed-in customer's balance, found by their billing phone or email.
* **Back-fill past orders** with WP-CLI: `wp loyaltte sync-orders --since=2026-11-01 --dry-run`.
* **Optional website tracking.** Paste your Loyaltte website key to add the Loyaltte tracker to your shop pages.
* Works with High-Performance Order Storage (HPOS) and the block checkout.

= What you need =

A Loyaltte account and a secret key made under Settings > API keys, with the permissions "Record bills and returns" and "Read customers". Only orders in Indian rupees are recorded.

= Your data =

For each order the plugin sends the order number, totals, items (name, SKU, category, quantity, amount) and the customer's billing phone or email to Loyaltte, your loyalty provider, so points can be calculated. Nothing is sent until you add a key. The secret key is stored in your database, is never shown again after saving (only its last four characters), and is never written to logs. The optional debug log never contains keys, phone numbers or emails. Shoppers' browsers send page and product events to Loyaltte only if you add a website key; Do Not Track and Global Privacy Control switch the tracker off. Details are under "External services" below.

== External services ==

This plugin connects your shop to Loyaltte (https://loyaltte.com), the loyalty service you sign up for separately. It does nothing until you paste your Loyaltte secret key under WooCommerce > Settings > Loyaltte.

**1. Loyaltte API (https://api.loyaltte.com), always used once a key is saved.** Your shop's server calls it:

* When you press "Test connection": your secret key, to check it and list your stores.
* When an order reaches the status you chose (and when it is refunded, or you press "Retry now" or run the WP-CLI back-fill): the order number, the order amount without shipping, the order time, the items (name, SKU, category, quantity, amount) and the billing phone or email of the customer. For a refund: the original order number, a return number and the refunded amount.
* When a signed-in customer opens My Account > Points (only if you turned that tab on): the customer's billing phone or email, to read their points balance.

**2. Loyaltte website tracker (https://app.loyaltte.com/loyaltte.js), optional and off by default.** Only if you paste a Loyaltte website key (starting with "lak_") does the shop load this script on its pages. It then sends page and product events from the shopper's browser, with an anonymous browser id, to https://api.loyaltte.com. It does not run for visitors whose browser sends Do Not Track or Global Privacy Control. Leave the website key empty and nothing is loaded.

Both are provided by Loyaltte: Terms of service https://loyaltte.com/terms and Privacy policy https://loyaltte.com/privacy-policy.

= Third-party code =

The plugin bundles the Loyaltte PHP SDK (MIT licence, GPL-compatible), under the private namespace Loyaltte_WC_Sdk, in the "lib/sdk" folder. Its licence is "lib/sdk/LICENSE-SDK-MIT". It makes no network calls of its own: every request goes through WordPress (wp_remote_request).

== Installation ==

1. Install and activate WooCommerce 8.0 or newer.
2. Upload the plugin zip under Plugins > Add New > Upload Plugin, and activate it.
3. Open WooCommerce > Settings > Loyaltte, paste your secret key, and press Save changes.
4. Press Test connection, choose your store, and save.

== Frequently Asked Questions ==

= An order did not earn points. =
Open the order. The Loyaltte box says why, and Retry now sends it again. Sending again is always safe.

= Can I record orders from before I installed the plugin? =
Yes, with WP-CLI: `wp loyaltte sync-orders --since=2026-11-01`. Loyaltte accepts a bill date at most 7 days old, so older orders are recorded with today's date.

= Does it send anything before I add a key? =
No. Nothing is sent and no script is loaded until you save a secret key, and the website tracker needs its own separate key.

= Does it cost anything? =
The plugin is free. It needs a Loyaltte account (https://loyaltte.com), which is a separate service.

= Does it work with the block checkout and HPOS? =
Yes, both are declared compatible.

= Which orders are recorded? =
Only orders in Indian rupees (INR).

== Screenshots ==

1. WooCommerce > Settings > Loyaltte: paste the secret key, test the connection, choose the store and the order status that records a bill.
2. The Loyaltte box on an order: its status, bill number and points, with a Retry now button.

== Changelog ==

= 0.1.4 =
* The "not connected yet" reminder shows only on the Plugins screen and can be dismissed. The missing-WooCommerce notice shows only on the Plugins screen.

= 0.1.3 =
* The Plugin URI now points to the plugin's own page (developers.loyaltte.com/platforms/woocommerce), separate from the author site.
* Bundles Loyaltte PHP SDK 0.1.3: a sign-in install id containing ":" is refused. No settings change.

= 0.1.2 =
* Ready for the WordPress.org directory: the bundled SDK no longer carries its own cURL transport (WordPress makes every call), no unused translation loader, tested with WordPress 7.1 and WooCommerce 11.3. No settings change.

= 0.1.1 =
* Bundles Loyaltte PHP SDK 0.1.2: a TLS certificate failure (expired, self-signed, wrong host) is never retried, and bad input is refused locally with clearer errors. No settings change.

= 0.1.0 =
* First release: orders to bills, refunds to returns, order box with Retry now, My Account Points tab, WP-CLI back-fill, optional website tracking.

== Upgrade Notice ==

= 0.1.4 =
Quieter admin notices. No settings change; safe to update.

= 0.1.3 =
Plugin page link and a newer bundled SDK. No settings change; safe to update.

= 0.1.2 =
Packaging update for the WordPress.org directory. No settings change; safe to update.

= 0.1.1 =
Bundles a newer Loyaltte PHP SDK: a TLS certificate failure fails at once instead of being retried.
