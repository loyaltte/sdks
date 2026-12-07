<?php
/**
 * Admin glue: settings page registration, scripts, and the two AJAX actions
 * (Test connection, Retry now). Every action checks a nonce and manage_woocommerce.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Admin.
 */
class Loyaltte_WC_Admin {

	const NONCE = 'loyaltte_wc_admin';

	/**
	 * Register hooks.
	 *
	 * @return void
	 */
	public static function init() {
		add_filter( 'woocommerce_get_settings_pages', array( __CLASS__, 'add_settings_page' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_action( 'wp_ajax_loyaltte_wc_test_connection', array( __CLASS__, 'ajax_test_connection' ) );
		add_action( 'wp_ajax_loyaltte_wc_retry', array( __CLASS__, 'ajax_retry' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( LOYALTTE_WC_FILE ), array( __CLASS__, 'action_links' ) );
		add_action( 'admin_notices', array( __CLASS__, 'setup_notice' ) );
		add_action( 'admin_init', array( __CLASS__, 'dismiss_setup_notice' ) );
	}

	/** User meta that remembers a dismissed setup notice. */
	const DISMISSED_META = 'loyaltte_wc_setup_notice_dismissed';

	/**
	 * Add the Loyaltte tab to WooCommerce settings.
	 *
	 * @param array<int,object> $pages Settings pages.
	 * @return array<int,object>
	 */
	public static function add_settings_page( $pages ) {
		require_once LOYALTTE_WC_PATH . 'includes/class-loyaltte-wc-settings-page.php';
		if ( class_exists( 'Loyaltte_WC_Settings_Page' ) ) {
			$pages[] = new Loyaltte_WC_Settings_Page();
		}
		return $pages;
	}

	/**
	 * "Settings" link on the Plugins screen.
	 *
	 * @param string[] $links Links.
	 * @return string[]
	 */
	public static function action_links( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'admin.php?page=wc-settings&tab=loyaltte' ) ) . '">' . esc_html__( 'Settings', 'loyaltte-for-woocommerce' ) . '</a>' );
		return $links;
	}

	/**
	 * A one-line, dismissible nudge on the Plugins screen only, until the plugin is connected.
	 *
	 * @return void
	 */
	public static function setup_notice() {
		$screen = get_current_screen();
		if ( ! $screen || 'plugins' !== $screen->id || Loyaltte_WC_Options::is_connected() || ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}
		if ( get_user_meta( get_current_user_id(), self::DISMISSED_META, true ) ) {
			return;
		}
		printf(
			'<div class="notice notice-info"><p>%s <a href="%s">%s</a> &middot; <a href="%s">%s</a></p></div>',
			esc_html__( 'Loyaltte for WooCommerce is installed but not connected yet.', 'loyaltte-for-woocommerce' ),
			esc_url( admin_url( 'admin.php?page=wc-settings&tab=loyaltte' ) ),
			esc_html__( 'Add your secret key', 'loyaltte-for-woocommerce' ),
			esc_url( wp_nonce_url( add_query_arg( 'loyaltte_wc_dismiss', '1', admin_url( 'plugins.php' ) ), 'loyaltte_wc_dismiss' ) ),
			esc_html__( 'Dismiss', 'loyaltte-for-woocommerce' )
		);
	}

	/**
	 * Remember that this user dismissed the setup notice.
	 *
	 * @return void
	 */
	public static function dismiss_setup_notice() {
		if ( ! isset( $_GET['loyaltte_wc_dismiss'] ) || ! current_user_can( 'manage_woocommerce' ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the nonce is checked just below.
			return;
		}
		check_admin_referer( 'loyaltte_wc_dismiss' );
		update_user_meta( get_current_user_id(), self::DISMISSED_META, 1 );
		wp_safe_redirect( admin_url( 'plugins.php' ) );
		exit;
	}

	/**
	 * Load the admin script on the settings tab and on order screens.
	 *
	 * @param string $hook Admin page hook.
	 * @return void
	 */
	public static function enqueue( $hook ) {
		$is_settings = 'woocommerce_page_wc-settings' === $hook && isset( $_GET['tab'] ) && 'loyaltte' === sanitize_key( wp_unslash( $_GET['tab'] ) ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- reading a tab name only.
		$screen      = get_current_screen();
		$is_order    = $screen && function_exists( 'wc_get_page_screen_id' ) && wc_get_page_screen_id( 'shop-order' ) === $screen->id;
		if ( ! $is_settings && ! $is_order ) {
			return;
		}
		wp_enqueue_script( 'loyaltte-wc-admin', LOYALTTE_WC_URL . 'assets/js/admin.js', array(), LOYALTTE_WC_VERSION, true );
		wp_localize_script(
			'loyaltte-wc-admin',
			'loyalttteWc',
			array(
				'ajaxUrl' => admin_url( 'admin-ajax.php' ),
				'nonce'   => wp_create_nonce( self::NONCE ),
				'i18n'    => array(
					'testing'     => __( 'Testing…', 'loyaltte-for-woocommerce' ),
					'connected'   => __( 'Connected to', 'loyaltte-for-woocommerce' ),
					'live'        => __( 'Live', 'loyaltte-for-woocommerce' ),
					'test'        => __( 'Test mode', 'loyaltte-for-woocommerce' ),
					'permissions' => __( 'Permissions:', 'loyaltte-for-woocommerce' ),
					'stores'      => __( 'Stores:', 'loyaltte-for-woocommerce' ),
					'reload'      => __( 'Save changes to pick a store.', 'loyaltte-for-woocommerce' ),
					'failed'      => __( 'The test did not work. Try again.', 'loyaltte-for-woocommerce' ),
					'retrying'    => __( 'Queued…', 'loyaltte-for-woocommerce' ),
				),
			)
		);
	}

	/**
	 * Warnings for a key that cannot do what this plugin needs.
	 *
	 * @param array<string,mixed> $info Key info.
	 * @return string[]
	 */
	public static function key_warnings( array $info ) {
		$scopes   = isset( $info['scopes'] ) ? (array) $info['scopes'] : array();
		$warnings = array();
		if ( ! in_array( 'bills:write', $scopes, true ) ) {
			$warnings[] = __( 'This key cannot record bills and returns (permission "Record bills and returns" is missing), so orders will not earn points.', 'loyaltte-for-woocommerce' );
		}
		if ( ! in_array( 'customers:read', $scopes, true ) ) {
			$warnings[] = __( 'This key cannot read customers (permission "Read customers" is missing), so the Points tab in My Account (if you switch it on) will not work.', 'loyaltte-for-woocommerce' );
		}
		if ( isset( $info['mode'] ) && 'live' !== $info['mode'] ) {
			$warnings[] = __( 'This is a test-mode key: bills are recorded in Loyaltte\'s test data only.', 'loyaltte-for-woocommerce' );
		}
		return $warnings;
	}

	/**
	 * AJAX: test the saved key.
	 *
	 * @return void
	 */
	public static function ajax_test_connection() {
		check_ajax_referer( self::NONCE, 'nonce' );
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			wp_send_json_error( array( 'message' => __( 'You are not allowed to do this.', 'loyaltte-for-woocommerce' ) ), 403 );
		}
		if ( '' === Loyaltte_WC_Options::secret_key() ) {
			wp_send_json_error( array( 'message' => __( 'Save a secret key first.', 'loyaltte-for-woocommerce' ) ) );
		}
		$res = Loyaltte_WC_Options::api()->check_key();
		if ( ! $res['ok'] ) {
			wp_send_json_error( array( 'message' => Loyaltte_WC_Jobs::describe_failure( $res ) ) );
		}
		Loyaltte_WC_Options::save_key_info( $res['body'] );
		$info = Loyaltte_WC_Options::key_info();
		wp_send_json_success(
			array(
				'account'  => $info['account_name'],
				'mode'     => $info['mode'],
				'scopes'   => $info['scopes'],
				'stores'   => $info['stores'],
				'warnings' => self::key_warnings( $info ),
			)
		);
	}

	/**
	 * AJAX: "Retry now" on an order.
	 *
	 * @return void
	 */
	public static function ajax_retry() {
		check_ajax_referer( self::NONCE, 'nonce' );
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			wp_send_json_error( array( 'message' => __( 'You are not allowed to do this.', 'loyaltte-for-woocommerce' ) ), 403 );
		}
		$order = wc_get_order( isset( $_POST['order_id'] ) ? absint( wp_unslash( $_POST['order_id'] ) ) : 0 );
		if ( ! $order instanceof WC_Order ) {
			wp_send_json_error( array( 'message' => __( 'Order not found.', 'loyaltte-for-woocommerce' ) ), 404 );
		}
		if ( ! Loyaltte_WC_Options::is_connected() ) {
			wp_send_json_error( array( 'message' => __( 'Loyaltte is not connected.', 'loyaltte-for-woocommerce' ) ) );
		}
		wp_send_json_success( array( 'queued' => Loyaltte_WC_Jobs::retry_order( $order ) ) );
	}
}
