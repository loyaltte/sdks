<?php
/**
 * Plugin loader: checks the environment, then wires every part.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Loader.
 */
class Loyaltte_WC_Plugin {

	const MIN_WC = '8.0';

	/**
	 * Boot on plugins_loaded.
	 *
	 * @return void
	 */
	public static function boot() {
		load_plugin_textdomain( 'loyaltte-for-woocommerce', false, dirname( plugin_basename( LOYALTTE_WC_FILE ) ) . '/languages' );

		$problem = self::environment_problem();
		if ( null !== $problem ) {
			add_action(
				'admin_notices',
				function () use ( $problem ) {
					if ( current_user_can( 'activate_plugins' ) ) {
						echo '<div class="notice notice-error"><p>' . esc_html( $problem ) . '</p></div>';
					}
				}
			);
			return;
		}

		$dir = LOYALTTE_WC_PATH . 'includes/';
		require_once LOYALTTE_WC_PATH . 'lib/sdk/autoload.php';
		foreach ( array( 'util', 'payload', 'retry', 'wp-transport', 'api', 'options', 'logger', 'orders', 'jobs', 'admin', 'meta-box', 'account', 'tracking' ) as $name ) {
			require_once $dir . 'class-loyaltte-wc-' . $name . '.php';
		}

		Loyaltte_WC_Jobs::init();
		Loyaltte_WC_Account::init();
		Loyaltte_WC_Tracking::init();
		if ( is_admin() ) {
			Loyaltte_WC_Admin::init();
			Loyaltte_WC_Meta_Box::init();
		}
		if ( defined( 'WP_CLI' ) && WP_CLI ) {
			require_once $dir . 'class-loyaltte-wc-cli.php';
			WP_CLI::add_command( 'loyaltte', 'Loyaltte_WC_CLI' );
		}
	}

	/**
	 * Why the plugin cannot run here, or null when it can.
	 *
	 * @return string|null
	 */
	public static function environment_problem() {
		if ( version_compare( PHP_VERSION, '7.4', '<' ) ) {
			return sprintf(
				/* translators: %s: PHP version */
				__( 'Loyaltte for WooCommerce needs PHP 7.4 or newer. This site runs PHP %s.', 'loyaltte-for-woocommerce' ),
				PHP_VERSION
			);
		}
		if ( ! is_file( LOYALTTE_WC_PATH . 'lib/sdk/autoload.php' ) ) {
			return __( 'Loyaltte for WooCommerce is missing its bundled SDK. Install the plugin from its zip file (bin/build-zip.sh), or run bin/vendor-sdk.sh in a source checkout.', 'loyaltte-for-woocommerce' );
		}
		if ( ! class_exists( 'WooCommerce' ) || ! defined( 'WC_VERSION' ) ) {
			return __( 'Loyaltte for WooCommerce needs WooCommerce to be installed and active.', 'loyaltte-for-woocommerce' );
		}
		if ( version_compare( WC_VERSION, self::MIN_WC, '<' ) ) {
			return sprintf(
				/* translators: 1: required WooCommerce version, 2: installed version */
				__( 'Loyaltte for WooCommerce needs WooCommerce %1$s or newer. This site runs %2$s.', 'loyaltte-for-woocommerce' ),
				self::MIN_WC,
				WC_VERSION
			);
		}
		return null;
	}
}
