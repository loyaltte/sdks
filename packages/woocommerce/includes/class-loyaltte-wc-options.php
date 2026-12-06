<?php
/**
 * Typed access to the plugin's options.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Options.
 */
class Loyaltte_WC_Options {

	const SECRET_KEY = 'loyaltte_wc_secret_key';
	const KEY_INFO   = 'loyaltte_wc_key_info';
	const STORE_ID   = 'loyaltte_wc_store_id';
	const STATUS     = 'loyaltte_wc_trigger_status';
	const IDENTIFIER = 'loyaltte_wc_identifier';
	const WEB_KEY    = 'loyaltte_wc_web_key';
	const DEBUG      = 'loyaltte_wc_debug';
	const POINTS_TAB = 'loyaltte_wc_points_tab';
	const SITE_ID    = 'loyaltte_wc_site_id';

	/**
	 * Every option the plugin owns (uninstall removes them all).
	 *
	 * @return string[]
	 */
	public static function all() {
		return array(
			self::SECRET_KEY,
			self::KEY_INFO,
			self::STORE_ID,
			self::STATUS,
			self::IDENTIFIER,
			self::WEB_KEY,
			self::DEBUG,
			self::SITE_ID,
			'loyaltte_wc_version',
			'loyaltte_wc_flush_rewrite',
		);
	}

	/**
	 * The saved secret key, or an empty string. Never print it.
	 *
	 * @return string
	 */
	public static function secret_key() {
		return (string) get_option( self::SECRET_KEY, '' );
	}

	/**
	 * Save the secret key (not autoloaded, so it is not loaded on every page).
	 *
	 * @param string $key Secret key; empty removes it.
	 * @return void
	 */
	public static function save_secret_key( $key ) {
		if ( '' === $key ) {
			delete_option( self::SECRET_KEY );
			delete_option( self::KEY_INFO );
			return;
		}
		update_option( self::SECRET_KEY, $key, false );
	}

	/**
	 * Cached answer of GET /v1/key (no secrets in it).
	 *
	 * @return array<string,mixed>
	 */
	public static function key_info() {
		$info = get_option( self::KEY_INFO, array() );
		return is_array( $info ) ? $info : array();
	}

	/**
	 * Cache the answer of GET /v1/key.
	 *
	 * @param array<string,mixed> $body Response body.
	 * @return void
	 */
	public static function save_key_info( array $body ) {
		$stores = array();
		if ( isset( $body['stores'] ) && is_array( $body['stores'] ) ) {
			foreach ( $body['stores'] as $store ) {
				$stores[] = is_array( $store ) && isset( $store['id'] ) ? (string) $store['id'] : (string) $store;
			}
		}
		$info = array(
			'account_name' => isset( $body['account']['name'] ) ? (string) $body['account']['name'] : '',
			'mode'         => isset( $body['mode'] ) && 'live' === $body['mode'] ? 'live' : 'test',
			'scopes'       => isset( $body['scopes'] ) && is_array( $body['scopes'] ) ? array_map( 'strval', $body['scopes'] ) : array(),
			'stores'       => $stores,
			'checked_at'   => time(),
		);
		update_option( self::KEY_INFO, $info, false );

		// With one store there is nothing to choose.
		if ( 1 === count( $stores ) && '' === self::store_id() ) {
			update_option( self::STORE_ID, $stores[0] );
		}
	}

	/**
	 * Chosen Loyaltte store id.
	 *
	 * @return string
	 */
	public static function store_id() {
		return (string) get_option( self::STORE_ID, '' );
	}

	/**
	 * Order status that records a bill: completed or processing.
	 *
	 * @return string
	 */
	public static function trigger_status() {
		return 'processing' === get_option( self::STATUS, 'completed' ) ? 'processing' : 'completed';
	}

	/**
	 * Statuses that count as "paid and done" for the chosen setting.
	 *
	 * With "processing", an order that skips it (virtual goods go straight to completed) still counts.
	 *
	 * @return string[]
	 */
	public static function trigger_statuses() {
		return 'processing' === self::trigger_status() ? array( 'processing', 'completed' ) : array( 'completed' );
	}

	/**
	 * How the customer is identified: phone_email or email.
	 *
	 * @return string
	 */
	public static function identifier() {
		return 'email' === get_option( self::IDENTIFIER, 'phone_email' ) ? 'email' : 'phone_email';
	}

	/**
	 * Publishable website key (lak_...), or empty.
	 *
	 * @return string
	 */
	public static function web_key() {
		return (string) get_option( self::WEB_KEY, '' );
	}

	/**
	 * Whether debug logging is on.
	 *
	 * @return bool
	 */
	public static function debug() {
		return 'yes' === get_option( self::DEBUG, 'no' );
	}

	/**
	 * Whether the My Account > Points tab is on. Off by default: the tab finds the customer by the billing phone
	 * or email, which shoppers can edit, so a shop switches it on knowingly.
	 *
	 * @return bool
	 */
	public static function points_tab() {
		return 'yes' === get_option( self::POINTS_TAB, 'no' );
	}

	/**
	 * Short stable id of this site, created once.
	 *
	 * @return string
	 */
	public static function site_id() {
		$id = (string) get_option( self::SITE_ID, '' );
		if ( '' === $id ) {
			$id = Loyaltte_WC_Util::make_site_id( home_url(), wp_generate_password( 16, false ) );
			add_option( self::SITE_ID, $id, '', false );
			$id = (string) get_option( self::SITE_ID, $id );
		}
		return $id;
	}

	/**
	 * Whether the plugin has what it needs to send bills.
	 *
	 * @return bool
	 */
	public static function is_connected() {
		return '' !== self::secret_key() && '' !== self::store_id();
	}

	/**
	 * Build the API adapter from the saved key.
	 *
	 * @return Loyaltte_WC_Api
	 */
	public static function api() {
		return new Loyaltte_WC_Api( self::secret_key() );
	}
}
