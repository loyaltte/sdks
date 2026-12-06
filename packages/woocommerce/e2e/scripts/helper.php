<?php
/**
 * Helpers for the end-to-end walk, run with: wp eval-file /e2e/helper.php <command> [args...]
 */
global $args;
$cmd = isset( $args[0] ) ? $args[0] : '';

function e2e_product( $sku, $name, $price ) {
	$id = wc_get_product_id_by_sku( $sku );
	if ( $id ) {
		return wc_get_product( $id );
	}
	$p = new WC_Product_Simple();
	$p->set_name( $name );
	$p->set_sku( $sku );
	$p->set_regular_price( $price );
	$p->set_status( 'publish' );
	$p->save();
	return $p;
}

if ( 'order' === $cmd ) {
	// order <phone> <email> <status> [shipping]
	$order = wc_create_order( array( 'customer_id' => isset( $args[5] ) ? (int) $args[5] : 0 ) );
	$order->add_product( e2e_product( 'KV-BS-118', 'Cotton bedsheet set', '900.00' ), 1 );
	$order->add_product( e2e_product( 'KV-PL-002', 'Pillow', '300.00' ), 2 );
	if ( isset( $args[4] ) && (float) $args[4] > 0 ) {
		$rate = new WC_Order_Item_Shipping();
		$rate->set_method_title( 'Courier' );
		$rate->set_total( $args[4] );
		$order->add_item( $rate );
	}
	$order->set_billing_first_name( 'Ananya' );
	$order->set_billing_last_name( 'Rao' );
	$order->set_billing_phone( $args[1] );
	$order->set_billing_email( $args[2] );
	$order->set_currency( 'INR' );
	$order->calculate_totals();
	$order->save();
	$order->update_status( $args[3] );
	echo $order->get_id() . "\n";
} elseif ( 'status' === $cmd ) {
	wc_get_order( (int) $args[1] )->update_status( $args[2] );
} elseif ( 'refund' === $cmd ) {
	// refund <order id> <amount> [restock]
	$order  = wc_get_order( (int) $args[1] );
	$refund = wc_create_refund( array( 'order_id' => $order->get_id(), 'amount' => $args[2], 'reason' => 'e2e' ) );
	echo is_wp_error( $refund ) ? 'ERR ' . $refund->get_error_message() : $refund->get_id();
	echo "\n";
} elseif ( 'meta' === $cmd ) {
	$order = wc_get_order( (int) $args[1] );
	foreach ( $order->get_meta_data() as $m ) {
		if ( 0 === strpos( $m->key, '_loyaltte' ) ) {
			echo $m->key . '=' . $m->value . "\n";
		}
	}
	foreach ( $order->get_refunds() as $r ) {
		echo 'refund ' . $r->get_id() . ' status=' . $r->get_meta( '_loyaltte_return_status' ) . ' taken_back=' . $r->get_meta( '_loyaltte_points_taken_back' ) . "\n";
	}
	foreach ( wc_get_order_notes( array( 'order_id' => $order->get_id() ) ) as $n ) {
		echo 'note: ' . $n->content . "\n";
	}
} elseif ( 'reset-meta' === $cmd ) {
	// Forget the Loyaltte state on an order (to prove the server replays instead of double counting).
	$order = wc_get_order( (int) $args[1] );
	foreach ( array( '_loyaltte_bill_status', '_loyaltte_bill_number', '_loyaltte_bill_id', '_loyaltte_points_earned', '_loyaltte_points_balance' ) as $k ) {
		$order->delete_meta_data( $k );
	}
	$order->save_meta_data();
} elseif ( 'user' === $cmd ) {
	// user <login> <phone>
	$user = get_user_by( 'login', $args[1] );
	$uid  = $user ? $user->ID : wc_create_new_customer( $args[1] . '@example.test', $args[1], 'cust-e2e-only' );
	update_user_meta( $uid, 'billing_phone', $args[2] );
	update_user_meta( $uid, 'billing_email', $args[1] . '@example.test' );
	echo $uid . "\n";
}

if ( 'clean' === $cmd ) {
	foreach ( wc_get_orders( array( 'limit' => -1, 'return' => 'ids', 'type' => array( 'shop_order', 'shop_order_refund' ) ) ) as $id ) {
		$o = wc_get_order( $id );
		if ( $o ) {
			$o->delete( true );
		}
	}
	global $wpdb;
	$wpdb->query( "DELETE FROM {$wpdb->prefix}actionscheduler_actions WHERE hook LIKE 'loyaltte%'" ); // phpcs:ignore
	echo "cleaned\n";
}
