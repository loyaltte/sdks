<?php
/**
 * Background jobs: record a bill when an order reaches the chosen status and a
 * return when a refund is made. Jobs run in Action Scheduler (bundled with
 * WooCommerce), group "loyaltte", so checkout and admin saves never wait on the API.
 *
 * Why a bill is never counted twice:
 * - the Idempotency-Key is fixed per order (and per refund), so a repeat of the same
 *   request returns the first receipt;
 * - an order already recorded is skipped before any request is made, so a status
 *   going completed, processing, completed again does nothing;
 * - an order already waiting in the queue is not queued a second time.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Jobs.
 */
class Loyaltte_WC_Jobs {

	const HOOK_BILL   = 'loyaltte_wc_record_bill';
	const HOOK_RETURN = 'loyaltte_wc_record_return';
	const GROUP       = 'loyaltte';

	/**
	 * Register hooks.
	 *
	 * @return void
	 */
	public static function init() {
		add_action( 'woocommerce_order_status_changed', array( __CLASS__, 'on_status_changed' ), 20, 4 );
		add_action( 'woocommerce_order_refunded', array( __CLASS__, 'on_refunded' ), 20, 2 );
		add_action( self::HOOK_BILL, array( __CLASS__, 'run_bill' ) );
		add_action( self::HOOK_RETURN, array( __CLASS__, 'run_return' ) );
	}

	/**
	 * An order changed status: queue its bill when it reached the chosen one.
	 *
	 * @param int           $order_id Order id.
	 * @param string        $from     Old status.
	 * @param string        $to       New status.
	 * @param WC_Order|null $order    Order.
	 * @return void
	 */
	public static function on_status_changed( $order_id, $from, $to, $order = null ) {
		unset( $from );
		if ( ! in_array( $to, Loyaltte_WC_Options::trigger_statuses(), true ) || ! Loyaltte_WC_Options::is_connected() ) {
			return;
		}
		try {
			$order = $order instanceof WC_Order ? $order : wc_get_order( $order_id );
			if ( $order instanceof WC_Order ) {
				self::enqueue_bill( $order );
			}
		} catch ( Throwable $e ) {
			// Never break the order screen or checkout for a loyalty problem.
			Loyaltte_WC_Logger::error( 'Could not queue bill for order ' . (int) $order_id . ': ' . $e->getMessage() );
		}
	}

	/**
	 * An order was refunded: queue the return.
	 *
	 * @param int $order_id  Order id.
	 * @param int $refund_id Refund id.
	 * @return void
	 */
	public static function on_refunded( $order_id, $refund_id ) {
		if ( ! Loyaltte_WC_Options::is_connected() ) {
			return;
		}
		try {
			self::enqueue_return( (int) $refund_id );
		} catch ( Throwable $e ) {
			Loyaltte_WC_Logger::error( 'Could not queue return for order ' . (int) $order_id . ': ' . $e->getMessage() );
		}
	}

	/**
	 * Queue the bill job for an order unless it is already recorded or waiting.
	 *
	 * @param WC_Order $order Order.
	 * @param bool     $force Queue even if it failed or was skipped before (not if recorded).
	 * @return bool Whether a job was queued.
	 */
	public static function enqueue_bill( WC_Order $order, $force = false ) {
		$status = Loyaltte_WC_Orders::bill_status( $order );
		if ( 'recorded' === $status ) {
			return false;
		}
		if ( ! $force && in_array( $status, array( 'queued', 'retrying', 'skipped' ), true ) ) {
			return false;
		}
		if ( ! function_exists( 'as_enqueue_async_action' ) ) {
			Loyaltte_WC_Logger::error( 'Action Scheduler is not available; order ' . $order->get_id() . ' was not queued.' );
			return false;
		}
		// Action Scheduler's own "unique" flag looks at the hook and group only, not the arguments,
		// so one waiting order would block every other: look for this order's own pending job instead.
		$args = array( 'order_id' => $order->get_id() );
		if ( self::has_pending( self::HOOK_BILL, $args ) ) {
			return false;
		}
		Loyaltte_WC_Orders::set_meta(
			$order,
			array(
				Loyaltte_WC_Orders::META_STATUS   => 'queued',
				Loyaltte_WC_Orders::META_ATTEMPTS => 0,
				Loyaltte_WC_Orders::META_ERROR    => '',
			)
		);
		as_enqueue_async_action( self::HOOK_BILL, $args, self::GROUP );
		Loyaltte_WC_Logger::debug( 'Queued bill for order ' . $order->get_id() );
		return true;
	}

	/**
	 * Queue the return job for a refund unless it is already recorded.
	 *
	 * @param int  $refund_id Refund id.
	 * @param bool $force     Queue even if it failed before.
	 * @return bool
	 */
	public static function enqueue_return( $refund_id, $force = false ) {
		$refund = wc_get_order( $refund_id );
		if ( ! $refund instanceof WC_Order_Refund || ! function_exists( 'as_enqueue_async_action' ) ) {
			return false;
		}
		$status = (string) $refund->get_meta( Loyaltte_WC_Orders::META_RET_STATUS );
		if ( 'recorded' === $status || ( ! $force && '' !== $status ) || self::has_pending( self::HOOK_RETURN, array( 'refund_id' => (int) $refund_id ) ) ) {
			return false;
		}
		Loyaltte_WC_Orders::set_meta(
			$refund,
			array(
				Loyaltte_WC_Orders::META_RET_STATUS   => 'queued',
				Loyaltte_WC_Orders::META_RET_ATTEMPTS => 0,
				Loyaltte_WC_Orders::META_RET_ERROR    => '',
			)
		);
		as_enqueue_async_action( self::HOOK_RETURN, array( 'refund_id' => (int) $refund_id ), self::GROUP );
		return true;
	}

	/**
	 * Whether a job with exactly these arguments is already waiting.
	 *
	 * @param string              $hook Hook.
	 * @param array<string,mixed> $args Arguments.
	 * @return bool
	 */
	private static function has_pending( $hook, array $args ) {
		return function_exists( 'as_has_scheduled_action' ) && as_has_scheduled_action( $hook, $args, self::GROUP );
	}

	/**
	 * "Retry now": queue the bill again and any returns that failed.
	 *
	 * @param WC_Order $order Order.
	 * @return int Number of jobs queued.
	 */
	public static function retry_order( WC_Order $order ) {
		$count = self::enqueue_bill( $order, true ) ? 1 : 0;
		foreach ( $order->get_refunds() as $refund ) {
			if ( 'failed' === (string) $refund->get_meta( Loyaltte_WC_Orders::META_RET_STATUS ) && self::enqueue_return( $refund->get_id(), true ) ) {
				++$count;
			}
		}
		return $count;
	}

	/**
	 * Job: record the bill.
	 *
	 * @param int $order_id Order id.
	 * @return void
	 */
	public static function run_bill( $order_id ) {
		$order = wc_get_order( $order_id );
		if ( ! $order instanceof WC_Order || 'recorded' === Loyaltte_WC_Orders::bill_status( $order ) ) {
			return;
		}

		if ( ! Loyaltte_WC_Options::is_connected() ) {
			self::fail_bill( $order, __( 'Loyaltte is not connected. Add a secret key and choose a store in WooCommerce > Settings > Loyaltte.', 'loyaltte-for-woocommerce' ) );
			return;
		}

		$snap = Loyaltte_WC_Orders::snapshot( $order );
		if ( 'INR' !== strtoupper( (string) $snap['currency'] ) ) {
			self::skip_bill( $order, __( 'bill not recorded, this order is not in Indian rupees.', 'loyaltte-for-woocommerce' ) );
			return;
		}

		$payload = Loyaltte_WC_Payload::bill( $snap, Loyaltte_WC_Options::store_id(), Loyaltte_WC_Options::identifier(), time() );
		// Resend the first body verbatim on every attempt: an order edited while a retry waits must not
		// turn into "same key, different body". The copy is dropped when Loyaltte refused the bill for good.
		$frozen = json_decode( (string) $order->get_meta( Loyaltte_WC_Orders::META_BODY ), true );
		if ( is_array( $frozen ) && isset( $frozen['bill_number'], $frozen['amount'] ) ) {
			$payload = $frozen;
		}
		if ( null === $payload ) {
			self::skip_bill( $order, __( 'nothing to record, the goods total is zero.', 'loyaltte-for-woocommerce' ) );
			return;
		}

		// The body must be the same on every attempt (same key, different body is a 409), and the age
		// rule depends on the clock: decide occurred_at once and reuse the decision.
		$fixed = (string) $order->get_meta( Loyaltte_WC_Orders::META_WHEN );
		if ( '' === $fixed ) {
			$fixed = isset( $payload['occurred_at'] ) ? $payload['occurred_at'] : 'none';
			Loyaltte_WC_Orders::set_meta( $order, array( Loyaltte_WC_Orders::META_WHEN => $fixed ) );
		}
		if ( 'none' === $fixed ) {
			unset( $payload['occurred_at'] );
		} else {
			$payload['occurred_at'] = $fixed;
		}

		if ( ! is_array( $frozen ) ) {
			Loyaltte_WC_Orders::set_meta( $order, array( Loyaltte_WC_Orders::META_BODY => wp_json_encode( $payload ) ) );
		}

		$api = Loyaltte_WC_Options::api();
		$key = Loyaltte_WC_Util::bill_key( Loyaltte_WC_Options::site_id(), $order->get_id() );
		$res = $api->record_bill( $payload, $key );

		// Loyaltte refuses an occurred_at it finds too old: send the bill without it (nothing was recorded yet).
		if ( ! $res['ok'] && 400 === $res['status'] && isset( $res['fields']['occurred_at'] ) && isset( $payload['occurred_at'] ) ) {
			unset( $payload['occurred_at'] );
			Loyaltte_WC_Orders::set_meta(
				$order,
				array(
					Loyaltte_WC_Orders::META_WHEN => 'none',
					Loyaltte_WC_Orders::META_BODY => wp_json_encode( $payload ),
				)
			);
			$res = $api->record_bill( $payload, $key );
		}

		$attempt  = (int) $order->get_meta( Loyaltte_WC_Orders::META_ATTEMPTS ) + 1;
		$decision = Loyaltte_WC_Retry::decide( $res['status'], $res['code'], $res['retry_after'], $attempt, wp_rand( 0, 1000000 ) / 1000000 );
		Loyaltte_WC_Logger::debug( sprintf( 'Bill for order %d: HTTP %d, attempt %d, %s', $order->get_id(), $res['status'], $attempt, $decision['action'] ) );

		if ( 'done' === $decision['action'] ) {
			self::bill_recorded( $order, $res['body'], $payload['bill_number'] );
			return;
		}

		if ( 'retry' === $decision['action'] ) {
			Loyaltte_WC_Orders::set_meta(
				$order,
				array(
					Loyaltte_WC_Orders::META_STATUS   => 'retrying',
					Loyaltte_WC_Orders::META_ATTEMPTS => $attempt,
					Loyaltte_WC_Orders::META_ERROR    => self::describe_failure( $res ),
				)
			);
			if ( 1 === $attempt ) {
				Loyaltte_WC_Orders::note( $order, __( 'could not record the bill yet, will try again automatically.', 'loyaltte-for-woocommerce' ) );
			}
			as_schedule_single_action( time() + $decision['delay'], self::HOOK_BILL, array( 'order_id' => $order->get_id() ), self::GROUP );
			return;
		}

		// Nothing was recorded for a plain refusal: let the next try rebuild the bill from the order.
		$keep = 409 === $res['status'] ? $order->get_meta( Loyaltte_WC_Orders::META_BODY ) : '';
		Loyaltte_WC_Orders::set_meta(
			$order,
			array(
				Loyaltte_WC_Orders::META_ATTEMPTS => $attempt,
				Loyaltte_WC_Orders::META_BODY     => $keep,
			)
		);
		self::fail_bill( $order, self::describe_failure( $res ) );
	}

	/**
	 * Job: record the return.
	 *
	 * @param int $refund_id Refund id.
	 * @return void
	 */
	public static function run_return( $refund_id ) {
		$refund = wc_get_order( $refund_id );
		if ( ! $refund instanceof WC_Order_Refund || 'recorded' === (string) $refund->get_meta( Loyaltte_WC_Orders::META_RET_STATUS ) ) {
			return;
		}
		$order = wc_get_order( $refund->get_parent_id() );
		if ( ! $order instanceof WC_Order ) {
			return;
		}

		$attempt     = (int) $refund->get_meta( Loyaltte_WC_Orders::META_RET_ATTEMPTS ) + 1;
		$bill_status = Loyaltte_WC_Orders::bill_status( $order );

		// The bill is still on its way: wait for it, a return needs the bill to exist.
		if ( in_array( $bill_status, array( 'queued', 'retrying' ), true ) && $attempt < Loyaltte_WC_Retry::MAX_ATTEMPTS ) {
			Loyaltte_WC_Orders::set_meta( $refund, array( Loyaltte_WC_Orders::META_RET_ATTEMPTS => $attempt ) );
			as_schedule_single_action( time() + 120, self::HOOK_RETURN, array( 'refund_id' => (int) $refund_id ), self::GROUP );
			return;
		}
		if ( 'recorded' !== $bill_status ) {
			// No bill was ever sent: nothing to take back. Otherwise keep the return as failed, so it is
			// sent when the bill is recorded later (see bill_recorded) or by Retry now.
			$never = '' === $bill_status;
			Loyaltte_WC_Orders::set_meta(
				$refund,
				array(
					Loyaltte_WC_Orders::META_RET_STATUS => $never ? 'skipped' : 'failed',
					Loyaltte_WC_Orders::META_RET_ERROR  => $never ? '' : __( 'The order\'s bill is not recorded yet.', 'loyaltte-for-woocommerce' ),
				)
			);
			return;
		}

		$bill_number = (string) $order->get_meta( Loyaltte_WC_Orders::META_NUMBER );
		$payload     = Loyaltte_WC_Payload::return_( $bill_number, $order->get_order_number() . '-R' . $refund_id, Loyaltte_WC_Orders::refund_snapshot( $refund ) );
		if ( null === $payload ) {
			Loyaltte_WC_Orders::set_meta( $refund, array( Loyaltte_WC_Orders::META_RET_STATUS => 'skipped' ) );
			return;
		}

		$res      = Loyaltte_WC_Options::api()->record_return( $payload, Loyaltte_WC_Util::return_key( Loyaltte_WC_Options::site_id(), $refund_id ) );
		$decision = Loyaltte_WC_Retry::decide( $res['status'], $res['code'], $res['retry_after'], $attempt, wp_rand( 0, 1000000 ) / 1000000 );
		Loyaltte_WC_Logger::debug( sprintf( 'Return for refund %d: HTTP %d, attempt %d, %s', $refund_id, $res['status'], $attempt, $decision['action'] ) );

		if ( 'done' === $decision['action'] ) {
			$taken = isset( $res['body']['points_taken_back'] ) ? (int) $res['body']['points_taken_back'] : 0;
			$given = isset( $res['body']['points_given_back'] ) ? (int) $res['body']['points_given_back'] : 0;
			Loyaltte_WC_Orders::set_meta(
				$refund,
				array(
					Loyaltte_WC_Orders::META_RET_STATUS   => 'recorded',
					Loyaltte_WC_Orders::META_RET_ATTEMPTS => $attempt,
					Loyaltte_WC_Orders::META_RET_BACK     => $taken,
					Loyaltte_WC_Orders::META_RET_ERROR    => '',
				)
			);
			Loyaltte_WC_Orders::note(
				$order,
				sprintf(
					/* translators: 1: points taken back, 2: points given back */
					__( 'return recorded, %1$d points taken back, %2$d points given back.', 'loyaltte-for-woocommerce' ),
					$taken,
					$given
				)
			);
			return;
		}

		$message = self::describe_failure( $res );
		if ( 'retry' === $decision['action'] ) {
			Loyaltte_WC_Orders::set_meta(
				$refund,
				array(
					Loyaltte_WC_Orders::META_RET_STATUS   => 'retrying',
					Loyaltte_WC_Orders::META_RET_ATTEMPTS => $attempt,
					Loyaltte_WC_Orders::META_RET_ERROR    => $message,
				)
			);
			as_schedule_single_action( time() + $decision['delay'], self::HOOK_RETURN, array( 'refund_id' => (int) $refund_id ), self::GROUP );
			return;
		}

		Loyaltte_WC_Orders::set_meta(
			$refund,
			array(
				Loyaltte_WC_Orders::META_RET_STATUS   => 'failed',
				Loyaltte_WC_Orders::META_RET_ATTEMPTS => $attempt,
				Loyaltte_WC_Orders::META_RET_ERROR    => $message,
			)
		);
		Loyaltte_WC_Orders::note(
			$order,
			sprintf(
				/* translators: %s: the reason */
				__( 'return not recorded: %s Use Retry now on this order.', 'loyaltte-for-woocommerce' ),
				$message
			)
		);
	}

	/**
	 * Store the receipt and write one order note.
	 *
	 * @param WC_Order            $order       Order.
	 * @param array<string,mixed> $body        Response body.
	 * @param string              $bill_number Bill number that was sent.
	 * @return void
	 */
	private static function bill_recorded( WC_Order $order, array $body, $bill_number ) {
		$earned   = isset( $body['points_earned'] ) ? (int) $body['points_earned'] : 0;
		$replayed = ! empty( $body['replayed'] );
		Loyaltte_WC_Orders::set_meta(
			$order,
			array(
				Loyaltte_WC_Orders::META_STATUS  => 'recorded',
				Loyaltte_WC_Orders::META_NUMBER  => $bill_number,
				Loyaltte_WC_Orders::META_BILL_ID => isset( $body['bill_id'] ) ? (string) $body['bill_id'] : '',
				Loyaltte_WC_Orders::META_POINTS  => $earned,
				Loyaltte_WC_Orders::META_BALANCE => isset( $body['points_balance'] ) ? (int) $body['points_balance'] : '',
				Loyaltte_WC_Orders::META_ERROR   => '',
			)
		);
		// Refunds made while the bill was still missing can go now.
		foreach ( $order->get_refunds() as $refund ) {
			if ( 'failed' === (string) $refund->get_meta( Loyaltte_WC_Orders::META_RET_STATUS ) ) {
				self::enqueue_return( $refund->get_id(), true );
			}
		}
		if ( $earned > 0 ) {
			$text = sprintf(
				/* translators: %d: number of points */
				_n( '%d point earned.', '%d points earned.', $earned, 'loyaltte-for-woocommerce' ),
				$earned
			);
		} else {
			$text = __( 'bill recorded, no points earned (walk-in or no points rule matched).', 'loyaltte-for-woocommerce' );
		}
		if ( $replayed ) {
			$text .= ' ' . __( '(This bill was already recorded earlier.)', 'loyaltte-for-woocommerce' );
		}
		Loyaltte_WC_Orders::note( $order, $text );
	}

	/**
	 * Mark a bill as failed for good (until someone presses Retry now) and say why.
	 *
	 * @param WC_Order $order   Order.
	 * @param string   $message Reason.
	 * @return void
	 */
	private static function fail_bill( WC_Order $order, $message ) {
		Loyaltte_WC_Orders::set_meta(
			$order,
			array(
				Loyaltte_WC_Orders::META_STATUS => 'failed',
				Loyaltte_WC_Orders::META_ERROR  => $message,
			)
		);
		Loyaltte_WC_Orders::note(
			$order,
			sprintf(
				/* translators: %s: the reason */
				__( 'bill not recorded: %s Use Retry now on this order.', 'loyaltte-for-woocommerce' ),
				$message
			)
		);
	}

	/**
	 * Mark a bill as skipped (nothing to send), with a note.
	 *
	 * @param WC_Order $order  Order.
	 * @param string   $reason Reason.
	 * @return void
	 */
	private static function skip_bill( WC_Order $order, $reason ) {
		Loyaltte_WC_Orders::set_meta(
			$order,
			array(
				Loyaltte_WC_Orders::META_STATUS => 'skipped',
				Loyaltte_WC_Orders::META_ERROR  => $reason,
			)
		);
		Loyaltte_WC_Orders::note( $order, $reason );
	}

	/**
	 * A short, human reason for a failed call. Never contains the key.
	 *
	 * @param array<string,mixed> $res Normalised response.
	 * @return string
	 */
	public static function describe_failure( array $res ) {
		switch ( (int) $res['status'] ) {
			case 0:
				return __( 'Loyaltte could not be reached.', 'loyaltte-for-woocommerce' );
			case 401:
				return __( 'The secret key was rejected (revoked or mistyped).', 'loyaltte-for-woocommerce' );
			case 403:
				$scope = isset( $res['fields']['scope'] ) && is_string( $res['fields']['scope'] ) ? Loyaltte_WC_Util::scrub( $res['fields']['scope'], 40 ) : '';
				return '' !== $scope
					/* translators: %s: permission name such as bills:write */
					? sprintf( __( 'The secret key lacks the %s permission.', 'loyaltte-for-woocommerce' ), $scope )
					: __( 'The secret key lacks a permission this needs.', 'loyaltte-for-woocommerce' );
			case 409:
				return 'IDEMPOTENCY_CONFLICT' === $res['code']
					? __( 'This order was recorded before with different details.', 'loyaltte-for-woocommerce' )
					: Loyaltte_WC_Util::scrub( $res['message'] );
			case 429:
				return __( 'Loyaltte asked us to slow down.', 'loyaltte-for-woocommerce' );
			default:
				return Loyaltte_WC_Util::scrub( $res['message'] );
		}
	}
}
