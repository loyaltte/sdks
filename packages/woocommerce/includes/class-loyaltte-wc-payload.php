<?php
/**
 * Builds the request bodies for bills and returns from plain order snapshots.
 *
 * Pure PHP: the WooCommerce objects are flattened into arrays elsewhere
 * (Loyaltte_WC_Orders), so everything here is unit tested without WordPress.
 *
 * Money rules: the bill amount is what the shopper paid for goods, tax included
 * and net of coupons, without shipping. Each line is its total plus tax after
 * coupons. Everything is a decimal string with two places, never a float.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Payload builder.
 */
class Loyaltte_WC_Payload {

	/**
	 * Loyaltte refuses an occurred_at older than 7 days; stay a day inside it.
	 */
	const MAX_AGE_SECONDS = 518400;

	/**
	 * Most lines Loyaltte accepts on one bill.
	 */
	const MAX_ITEMS = 500;

	/**
	 * Build the body of POST /v1/bills.
	 *
	 * Snapshot keys: number, total, shipping, lines[{sku,name,quantity,amount,category}],
	 * phone, email, occurred_at (ISO 8601 with offset), occurred_ts (unix seconds).
	 *
	 * @param array<string,mixed> $snap       Order snapshot.
	 * @param string              $store_id   Loyaltte store id.
	 * @param string              $identifier 'phone_email' or 'email'.
	 * @param int                 $now        Current unix time.
	 * @param bool                $with_time  Send occurred_at (false after Loyaltte refused it).
	 * @return array<string,mixed>|null Body, or null when there is nothing to record.
	 */
	public static function bill( array $snap, $store_id, $identifier, $now, $with_time = true ) {
		$total    = Loyaltte_WC_Util::to_paise( isset( $snap['total'] ) ? $snap['total'] : null );
		$shipping = Loyaltte_WC_Util::to_paise( isset( $snap['shipping'] ) ? $snap['shipping'] : 0 );
		if ( null === $total ) {
			return null;
		}
		$amount = $total - (int) $shipping;
		if ( $amount <= 0 ) {
			return null;
		}

		$body = array(
			'store_id'    => (string) $store_id,
			'bill_number' => substr( (string) $snap['number'], 0, 255 ),
			'amount'      => Loyaltte_WC_Util::from_paise( $amount ),
		);

		$customer = Loyaltte_WC_Util::customer_ref(
			$identifier,
			isset( $snap['phone'] ) ? $snap['phone'] : '',
			isset( $snap['email'] ) ? $snap['email'] : ''
		);
		if ( null !== $customer ) {
			$body['customer'] = $customer;
		}

		$items = self::items( isset( $snap['lines'] ) ? $snap['lines'] : array() );
		if ( array() !== $items ) {
			$body['items'] = $items;
		}

		$when = isset( $snap['occurred_ts'] ) ? (int) $snap['occurred_ts'] : 0;
		if ( $with_time && $when > 0 && ! empty( $snap['occurred_at'] ) && ( $now - $when ) <= self::MAX_AGE_SECONDS && $when <= $now + 60 ) {
			$body['occurred_at'] = (string) $snap['occurred_at'];
		}

		return $body;
	}

	/**
	 * Build the body of POST /v1/returns.
	 *
	 * Snapshot keys: amount (the refund, absolute), shipping (the refunded shipping, absolute).
	 * A refund that only gives shipping back records nothing.
	 *
	 * @param string              $bill_number   The bill the order was recorded under.
	 * @param string              $return_number Unique per refund.
	 * @param array<string,mixed> $refund        Refund snapshot.
	 * @return array<string,string>|null
	 */
	public static function return_( $bill_number, $return_number, array $refund ) {
		$amount   = Loyaltte_WC_Util::to_paise( isset( $refund['amount'] ) ? $refund['amount'] : null );
		$shipping = Loyaltte_WC_Util::to_paise( isset( $refund['shipping'] ) ? $refund['shipping'] : 0 );
		if ( null === $amount ) {
			return null;
		}
		$goods = abs( $amount ) - abs( (int) $shipping );
		if ( $goods <= 0 ) {
			return null;
		}
		return array(
			'bill_number'   => substr( (string) $bill_number, 0, 255 ),
			'return_number' => substr( (string) $return_number, 0, 255 ),
			'amount'        => Loyaltte_WC_Util::from_paise( $goods ),
		);
	}

	/**
	 * Convert snapshot lines to the API's line items.
	 *
	 * @param array<int,array<string,mixed>> $lines Lines.
	 * @return array<int,array<string,string>>
	 */
	private static function items( array $lines ) {
		$items = array();
		foreach ( $lines as $line ) {
			$paise = Loyaltte_WC_Util::to_paise( isset( $line['amount'] ) ? $line['amount'] : null );
			if ( null === $paise || $paise < 0 ) {
				continue;
			}
			$item = array(
				'name'     => substr( isset( $line['name'] ) ? (string) $line['name'] : '', 0, 500 ),
				'amount'   => Loyaltte_WC_Util::from_paise( $paise ),
				'quantity' => Loyaltte_WC_Util::format_quantity( isset( $line['quantity'] ) ? $line['quantity'] : 1 ),
			);
			if ( ! empty( $line['sku'] ) ) {
				$item['sku'] = substr( (string) $line['sku'], 0, 255 );
			}
			if ( ! empty( $line['category'] ) ) {
				$item['category'] = substr( (string) $line['category'], 0, 255 );
			}
			$items[] = $item;
			if ( count( $items ) >= self::MAX_ITEMS ) {
				break;
			}
		}
		return $items;
	}
}
