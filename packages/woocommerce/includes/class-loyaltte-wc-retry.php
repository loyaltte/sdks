<?php
/**
 * Decides what to do with an API answer: done, retry later, or give up.
 *
 * Mirrors the retry table in the Loyaltte spec (x-retry): retry 408, 425, 429,
 * 500, 502, 503, 504 and network errors, honour Retry-After, at most 8 attempts.
 * 409 is retried only while the first request with the same key is still running.
 * Everything else (400, 401, 403, 404, other 409s) is final until a person acts.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Retry decisions.
 */
class Loyaltte_WC_Retry {

	const MAX_ATTEMPTS = 8;
	const BASE_SECONDS = 60;
	const MAX_SECONDS  = 3600;

	/**
	 * Statuses worth retrying (0 is a network error).
	 *
	 * @var int[]
	 */
	const RETRY_STATUSES = array( 0, 408, 425, 429, 500, 502, 503, 504 );

	/**
	 * Decide the next step.
	 *
	 * @param int      $status      HTTP status, 0 for a network error.
	 * @param string   $error_code  Error code from the body (e.g. IDEMPOTENCY_IN_PROGRESS).
	 * @param int|null $retry_after Seconds from the Retry-After header.
	 * @param int      $attempt     Attempts made so far including this one (1 = first).
	 * @param float    $rand        A number in [0,1] for jitter (injectable for tests).
	 * @return array{action:string,delay:int} action is done, retry or fail.
	 */
	public static function decide( $status, $error_code, $retry_after, $attempt, $rand = 1.0 ) {
		$status = (int) $status;
		if ( $status >= 200 && $status < 300 ) {
			return array(
				'action' => 'done',
				'delay'  => 0,
			);
		}

		$retryable = in_array( $status, self::RETRY_STATUSES, true )
			|| ( 409 === $status && 'IDEMPOTENCY_IN_PROGRESS' === $error_code );

		if ( ! $retryable || $attempt >= self::MAX_ATTEMPTS ) {
			return array(
				'action' => 'fail',
				'delay'  => 0,
			);
		}

		return array(
			'action' => 'retry',
			'delay'  => self::delay( $attempt, $retry_after, $rand ),
		);
	}

	/**
	 * Seconds to wait: Retry-After when given, else exponential with jitter.
	 *
	 * @param int      $attempt     Attempts so far.
	 * @param int|null $retry_after Retry-After seconds.
	 * @param float    $rand        Jitter in [0,1].
	 * @return int
	 */
	public static function delay( $attempt, $retry_after, $rand = 1.0 ) {
		if ( null !== $retry_after && $retry_after > 0 ) {
			return (int) min( self::MAX_SECONDS, $retry_after );
		}
		$ceiling = min( self::MAX_SECONDS, self::BASE_SECONDS * ( 2 ** max( 0, $attempt - 1 ) ) );
		$rand    = max( 0.0, min( 1.0, (float) $rand ) );
		// Half fixed, half random: never hammers, never waits zero.
		return (int) max( 1, floor( $ceiling / 2 + ( $ceiling / 2 ) * $rand ) );
	}
}
