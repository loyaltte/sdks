<?php
/**
 * Reads WooCommerce orders and refunds into plain snapshots, and keeps the
 * Loyaltte state on them. Uses the CRUD API only, so it works with HPOS.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Order access.
 */
class Loyaltte_WC_Orders {

	const META_STATUS   = '_loyaltte_bill_status';
	const META_NUMBER   = '_loyaltte_bill_number';
	const META_BILL_ID  = '_loyaltte_bill_id';
	const META_POINTS   = '_loyaltte_points_earned';
	const META_BALANCE  = '_loyaltte_points_balance';
	const META_ERROR    = '_loyaltte_last_error';
	const META_ATTEMPTS = '_loyaltte_attempts';
	const META_WHEN     = '_loyaltte_occurred_at';
	const META_BODY     = '_loyaltte_bill_body';

	const META_RET_STATUS   = '_loyaltte_return_status';
	const META_RET_ATTEMPTS = '_loyaltte_return_attempts';
	const META_RET_ERROR    = '_loyaltte_return_error';
	const META_RET_BACK     = '_loyaltte_points_taken_back';

	/**
	 * Flatten an order for the payload builder.
	 *
	 * @param WC_Order $order Order.
	 * @return array<string,mixed>
	 */
	public static function snapshot( WC_Order $order ) {
		$lines = array();
		foreach ( $order->get_items( 'line_item' ) as $item ) {
			if ( ! $item instanceof WC_Order_Item_Product ) {
				continue;
			}
			$product = $item->get_product();
			$lines[] = array(
				'sku'      => $product instanceof WC_Product ? $product->get_sku() : '',
				'name'     => $item->get_name(),
				'quantity' => $item->get_quantity(),
				'amount'   => (float) $item->get_total() + (float) $item->get_total_tax(),
				'category' => self::category_of( $product ),
			);
		}

		// Paid date, else created date: both are set once. The completed date moves every time an
		// order goes back to Completed, which would change the bill between retries.
		$when = $order->get_date_paid();
		if ( ! $when ) {
			$when = $order->get_date_created();
		}

		return array(
			'id'          => $order->get_id(),
			'number'      => (string) $order->get_order_number(),
			'currency'    => $order->get_currency(),
			'total'       => $order->get_total(),
			'shipping'    => (float) $order->get_shipping_total() + (float) $order->get_shipping_tax(),
			'lines'       => $lines,
			'phone'       => $order->get_billing_phone(),
			'email'       => $order->get_billing_email(),
			'occurred_at' => $when ? $when->format( 'c' ) : '',
			'occurred_ts' => $when ? $when->getTimestamp() : 0,
		);
	}

	/**
	 * Flatten a refund.
	 *
	 * @param WC_Order_Refund $refund Refund.
	 * @return array<string,mixed>
	 */
	public static function refund_snapshot( WC_Order_Refund $refund ) {
		return array(
			'amount'   => abs( (float) $refund->get_amount() ),
			'shipping' => abs( (float) $refund->get_shipping_total() ) + abs( (float) $refund->get_shipping_tax() ),
		);
	}

	/**
	 * First category name of a product (its parent's for a variation).
	 *
	 * @param WC_Product|false|null $product Product.
	 * @return string
	 */
	private static function category_of( $product ) {
		if ( ! $product instanceof WC_Product ) {
			return '';
		}
		$target = $product->is_type( 'variation' ) ? wc_get_product( $product->get_parent_id() ) : $product;
		if ( ! $target instanceof WC_Product ) {
			return '';
		}
		$ids = $target->get_category_ids();
		if ( empty( $ids ) ) {
			return '';
		}
		$term = get_term( (int) $ids[0], 'product_cat' );
		return $term instanceof WP_Term ? $term->name : '';
	}

	/**
	 * The Loyaltte bill state of an order: '', queued, retrying, recorded, failed or skipped.
	 *
	 * @param WC_Order $order Order.
	 * @return string
	 */
	public static function bill_status( WC_Order $order ) {
		return (string) $order->get_meta( self::META_STATUS );
	}

	/**
	 * Save one or more meta values on an order without touching anything else.
	 *
	 * @param WC_Order|WC_Order_Refund $target Order or refund.
	 * @param array<string,mixed>      $values Meta key => value.
	 * @return void
	 */
	public static function set_meta( $target, array $values ) {
		foreach ( $values as $key => $value ) {
			$target->update_meta_data( $key, $value );
		}
		$target->save_meta_data();
	}

	/**
	 * One plain order note, text only.
	 *
	 * @param WC_Order $order Order.
	 * @param string   $text  Text (already scrubbed where it carries API text).
	 * @return void
	 */
	public static function note( WC_Order $order, $text ) {
		$order->add_order_note( 'Loyaltte: ' . $text );
	}
}
