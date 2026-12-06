<?php
/**
 * Debug log (WooCommerce > Status > Logs, source "loyaltte").
 *
 * Off by default. It never receives keys, phone numbers or emails: callers pass
 * order ids, statuses and counts, and every message goes through
 * Loyaltte_WC_Util::scrub() as a second line of defence.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Logger.
 */
class Loyaltte_WC_Logger {

	/**
	 * Write a debug line when the toggle is on.
	 *
	 * @param string $message Message without personal data.
	 * @return void
	 */
	public static function debug( $message ) {
		if ( ! Loyaltte_WC_Options::debug() || ! function_exists( 'wc_get_logger' ) ) {
			return;
		}
		wc_get_logger()->debug( Loyaltte_WC_Util::scrub( $message, 500 ), array( 'source' => 'loyaltte' ) );
	}

	/**
	 * Write an error line (always, but scrubbed).
	 *
	 * @param string $message Message without personal data.
	 * @return void
	 */
	public static function error( $message ) {
		if ( ! function_exists( 'wc_get_logger' ) ) {
			return;
		}
		wc_get_logger()->error( Loyaltte_WC_Util::scrub( $message, 500 ), array( 'source' => 'loyaltte' ) );
	}
}
