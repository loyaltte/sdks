=== Loyaltte for WooCommerce ===
Contributors: loyaltte
Tags: loyalty, points, rewards, woocommerce, customer loyalty
Requires at least: 6.3
Tested up to: 6.7
Requires PHP: 7.4
Stable tag: 0.1.1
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

For each order the plugin sends the order number, totals, items (name, SKU, category, quantity, amount) and the customer's billing phone or email to Loyaltte, your loyalty provider, so points can be calculated. Nothing is sent until you add a key. The secret key is stored in your database, is never shown again after saving (only its last four characters), and is never written to logs. The optional debug log never contains keys, phone numbers or emails. Shoppers' browsers send page and product events to Loyaltte only if you add a website key; Do Not Track and Global Privacy Control switch the tracker off.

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

= Does it work with the block checkout and HPOS? =
Yes, both are declared compatible.

== Changelog ==

= 0.1.1 =
* Bundles Loyaltte PHP SDK 0.1.2: a TLS certificate failure (expired, self-signed, wrong host) is never retried, and bad input is refused locally with clearer errors. No settings change.

= 0.1.0 =
* First release: orders to bills, refunds to returns, order box with Retry now, My Account Points tab, WP-CLI back-fill, optional website tracking.
