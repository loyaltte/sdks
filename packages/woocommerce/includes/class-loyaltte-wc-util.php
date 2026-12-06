<?php
/**
 * Pure helpers: money, phone numbers, idempotency keys, masking.
 *
 * Nothing in here calls WordPress, so every function is unit tested without it.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Utility functions.
 */
class Loyaltte_WC_Util {

	/**
	 * Turn a money value into whole paise, so sums never drift like floats do.
	 *
	 * @param mixed $value A number or a numeric string such as "1234.5".
	 * @return int|null Paise, or null when the value is not numeric.
	 */
	public static function to_paise( $value ) {
		if ( is_string( $value ) ) {
			$value = trim( $value );
		}
		if ( ! is_numeric( $value ) ) {
			return null;
		}
		return (int) round( (float) $value * 100 );
	}

	/**
	 * Format whole paise as the decimal string Loyaltte expects ("1234.50").
	 *
	 * @param int $paise Amount in paise.
	 * @return string
	 */
	public static function from_paise( $paise ) {
		$paise = (int) $paise;
		$sign  = $paise < 0 ? '-' : '';
		$paise = abs( $paise );
		return $sign . (string) intdiv( $paise, 100 ) . '.' . str_pad( (string) ( $paise % 100 ), 2, '0', STR_PAD_LEFT );
	}

	/**
	 * Format a money value as a two-decimal string, or null when not numeric.
	 *
	 * @param mixed $value A number or numeric string.
	 * @return string|null
	 */
	public static function format_amount( $value ) {
		$paise = self::to_paise( $value );
		return null === $paise ? null : self::from_paise( $paise );
	}

	/**
	 * Format a quantity: whole numbers without decimals, others trimmed.
	 *
	 * @param mixed $value Quantity.
	 * @return string
	 */
	public static function format_quantity( $value ) {
		if ( ! is_numeric( $value ) || (float) $value <= 0 ) {
			return '1';
		}
		$float = (float) $value;
		if ( floor( $float ) === $float ) {
			return (string) (int) $float;
		}
		return rtrim( rtrim( number_format( $float, 3, '.', '' ), '0' ), '.' );
	}

	/**
	 * Normalise an Indian mobile number to its 10 digits.
	 *
	 * Accepts "+91 98765 43210", "09876543210", "919876543210" and "9876543210".
	 * Anything that is not a valid Indian mobile returns null (the caller then
	 * falls back to the email address).
	 *
	 * @param mixed $raw Raw phone text.
	 * @return string|null
	 */
	public static function normalise_phone( $raw ) {
		if ( ! is_string( $raw ) && ! is_int( $raw ) ) {
			return null;
		}
		$digits = preg_replace( '/\D+/', '', (string) $raw );
		if ( null === $digits || '' === $digits ) {
			return null;
		}
		if ( 12 === strlen( $digits ) && 0 === strpos( $digits, '91' ) ) {
			$digits = substr( $digits, 2 );
		} elseif ( 11 === strlen( $digits ) && 0 === strpos( $digits, '0' ) ) {
			$digits = substr( $digits, 1 );
		} elseif ( 13 === strlen( $digits ) && 0 === strpos( $digits, '091' ) ) {
			$digits = substr( $digits, 3 );
		}
		return 1 === preg_match( '/^[6-9]\d{9}$/', $digits ) ? $digits : null;
	}

	/**
	 * Build the `customer` reference of a bill from an order's contact details.
	 *
	 * @param string $mode  'phone_email' (phone, then email) or 'email'.
	 * @param string $phone Billing phone as typed.
	 * @param string $email Billing email.
	 * @return array<string,string>|null Reference, or null for a walk-in.
	 */
	public static function customer_ref( $mode, $phone, $email ) {
		if ( 'email' !== $mode ) {
			$normalised = self::normalise_phone( $phone );
			if ( null !== $normalised ) {
				return array( 'phone' => $normalised );
			}
		}
		$email = is_string( $email ) ? trim( $email ) : '';
		if ( '' !== $email && strlen( $email ) <= 254 && false !== strpos( $email, '@' ) ) {
			return array( 'email' => $email );
		}
		return null;
	}

	/**
	 * Short stable id of this site, used inside idempotency keys.
	 *
	 * @param string $home_url The site's home URL.
	 * @param string $salt     Random salt generated once, so two shops on one URL never collide.
	 * @return string Eight hex characters.
	 */
	public static function make_site_id( $home_url, $salt = '' ) {
		return substr( hash( 'sha256', strtolower( rtrim( (string) $home_url, '/' ) ) . '|' . $salt ), 0, 8 );
	}

	/**
	 * Idempotency key for an order's bill.
	 *
	 * @param string $site_id  Site id.
	 * @param int    $order_id Order id.
	 * @return string
	 */
	public static function bill_key( $site_id, $order_id ) {
		return 'wc-' . $site_id . '-order-' . (int) $order_id;
	}

	/**
	 * Idempotency key for a refund's return.
	 *
	 * @param string $site_id   Site id.
	 * @param int    $refund_id Refund id.
	 * @return string
	 */
	public static function return_key( $site_id, $refund_id ) {
		return 'wc-' . $site_id . '-refund-' . (int) $refund_id;
	}

	/**
	 * Mask a phone number for logs: only the last two digits remain.
	 *
	 * @param string $phone Phone.
	 * @return string
	 */
	public static function mask_phone( $phone ) {
		$digits = preg_replace( '/\D+/', '', (string) $phone );
		if ( null === $digits || strlen( $digits ) < 4 ) {
			return '***';
		}
		return str_repeat( '*', strlen( $digits ) - 2 ) . substr( $digits, -2 );
	}

	/**
	 * Mask an email for logs: "a***@e***.com".
	 *
	 * @param string $email Email.
	 * @return string
	 */
	public static function mask_email( $email ) {
		$email = (string) $email;
		$at    = strrpos( $email, '@' );
		if ( false === $at || 0 === $at ) {
			return '***';
		}
		$local  = substr( $email, 0, 1 ) . '***';
		$domain = substr( $email, $at + 1 );
		$dot    = strrpos( $domain, '.' );
		if ( false === $dot || 0 === $dot ) {
			return $local . '@***';
		}
		return $local . '@' . substr( $domain, 0, 1 ) . '***' . substr( $domain, $dot );
	}

	/**
	 * Show only the end of a secret: "ends in …abcd".
	 *
	 * @param string $secret Secret key.
	 * @return string The last four characters.
	 */
	public static function key_tail( $secret ) {
		$secret = (string) $secret;
		return strlen( $secret ) > 8 ? substr( $secret, -4 ) : '';
	}

	/**
	 * Remove anything that looks like a key, an email or a phone number from text.
	 *
	 * Applied to every message that reaches a log or an order note.
	 *
	 * @param string $text Text.
	 * @param int    $max  Maximum length.
	 * @return string
	 */
	public static function scrub( $text, $max = 300 ) {
		$text = (string) $text;
		$text = preg_replace( '/\b(?:lyt|lak|lps|whsec)_[A-Za-z0-9_\-]+/', '[key]', $text );
		$text = preg_replace( '/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/', '[email]', (string) $text );
		$text = preg_replace( '/(?<!\d)(?:\+?91[\s\-]?|0)?[6-9]\d{4}[\s\-]?\d{5}(?!\d)/', '[phone]', (string) $text );
		$text = strip_tags( (string) $text ); // phpcs:ignore WordPress.WP.AlternativeFunctions.strip_tags_strip_tags -- pure helper, runs without WordPress.
		$text = trim( (string) preg_replace( '/\s+/', ' ', $text ) );
		if ( strlen( $text ) > $max ) {
			$text = substr( $text, 0, $max - 1 ) . '…';
		}
		return $text;
	}

	/**
	 * Whether a key is a publishable (`lak_`) or identify (`lps_`) key, which must never be used as a server key.
	 *
	 * @param string $key Key.
	 * @return bool
	 */
	public static function is_wrong_key_type( $key ) {
		return 0 === strpos( (string) $key, 'lak_' ) || 0 === strpos( (string) $key, 'lps_' );
	}
}
