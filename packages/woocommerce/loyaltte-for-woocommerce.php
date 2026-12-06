<?php
/**
 * Plugin Name:       Loyaltte for WooCommerce
 * Plugin URI:        https://developers.loyaltte.com/platforms/woocommerce/
 * Description:       Records WooCommerce orders and refunds in Loyaltte so customers earn points, and shows their points in My Account.
 * Version:           0.1.3
 * Requires at least: 6.3
 * Requires PHP:      7.4
 * Requires Plugins:  woocommerce
 * WC requires at least: 8.0
 * WC tested up to:   11.3
 * Author:            Loyaltte
 * Author URI:        https://loyaltte.com/
 * License:           GPL v2 or later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       loyaltte-for-woocommerce
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

define( 'LOYALTTE_WC_VERSION', '0.1.3' );
define( 'LOYALTTE_WC_FILE', __FILE__ );
define( 'LOYALTTE_WC_PATH', plugin_dir_path( __FILE__ ) );
define( 'LOYALTTE_WC_URL', plugin_dir_url( __FILE__ ) );

// Declare compatibility with High-Performance Order Storage and the block checkout.
add_action(
	'before_woocommerce_init',
	function () {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'cart_checkout_blocks', __FILE__, true );
		}
	}
);

register_activation_hook(
	__FILE__,
	function () {
		// The My Account > Points address needs the rewrite rules rebuilt once.
		update_option( 'loyaltte_wc_flush_rewrite', '1', false );
	}
);

require_once LOYALTTE_WC_PATH . 'includes/class-loyaltte-wc-plugin.php';
add_action( 'plugins_loaded', array( 'Loyaltte_WC_Plugin', 'boot' ), 20 );
