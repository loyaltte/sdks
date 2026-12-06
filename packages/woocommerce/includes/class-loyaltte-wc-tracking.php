<?php
/**
 * Optional website tracking: adds the loyaltte.js tag to shop pages.
 *
 * The tag is exactly the one documented for the website SDK (async script with
 * data-key and data-endpoint). Visitors are not signed in from here: the web SDK
 * only accepts a signature that is bound to each browser's install id, which
 * needs a server round trip per visitor and the identify secret. That is left
 * out of 0.1.0 on purpose, so no second secret is stored.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Tracking tag.
 */
class Loyaltte_WC_Tracking {

	const HANDLE        = 'loyaltte-js';
	const DEFAULT_APP   = 'https://app.loyaltte.com';
	const DEFAULT_API   = 'https://api.loyaltte.com';
	const API_V1_SUFFIX = '/api/v1';

	/**
	 * Register hooks.
	 *
	 * @return void
	 */
	public static function init() {
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_filter( 'script_loader_tag', array( __CLASS__, 'tag' ), 10, 2 );
	}

	/**
	 * Enqueue the script on the storefront when a valid website key is saved.
	 *
	 * @return void
	 */
	public static function enqueue() {
		if ( is_admin() || '' === self::valid_key() ) {
			return;
		}
		$app = defined( 'LOYALTTE_APP_URL' ) ? (string) LOYALTTE_APP_URL : self::DEFAULT_APP;
		if ( 0 !== strpos( $app, 'https://' ) && 1 !== preg_match( '#^http://(localhost|127\.0\.0\.1)(:\d+)?(/|$)#', $app ) ) {
			return;
		}
		wp_enqueue_script( self::HANDLE, rtrim( $app, '/' ) . '/loyaltte.js', array(), null, array( 'strategy' => 'async' ) ); // phpcs:ignore WordPress.WP.EnqueuedResourceParameters.MissingVersion -- the tag is served by Loyaltte and versioned there.
	}

	/**
	 * Add the data attributes to the script tag.
	 *
	 * @param string $tag    Script tag.
	 * @param string $handle Script handle.
	 * @return string
	 */
	public static function tag( $tag, $handle ) {
		if ( self::HANDLE !== $handle ) {
			return $tag;
		}
		$api  = defined( 'LOYALTTE_API_BASE_URL' ) ? (string) LOYALTTE_API_BASE_URL : self::DEFAULT_API;
		$attr = sprintf(
			' data-key="%s" data-endpoint="%s"',
			esc_attr( self::valid_key() ),
			esc_url( rtrim( $api, '/' ) . self::API_V1_SUFFIX )
		);
		return str_replace( '<script ', '<script' . $attr . ' ', $tag );
	}

	/**
	 * The saved publishable key if it really is one, else an empty string.
	 *
	 * @return string
	 */
	private static function valid_key() {
		$key = Loyaltte_WC_Options::web_key();
		return 1 === preg_match( '/^lak_[A-Za-z0-9_\-]{8,}$/', $key ) ? $key : '';
	}
}
