<?php
/**
 * WP-CLI: wp loyaltte sync-orders
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Back-fill past orders into Loyaltte.
 */
class Loyaltte_WC_CLI {

	/**
	 * Queue past orders for Loyaltte.
	 *
	 * Uses the same jobs and the same idempotency keys as live orders, so
	 * running it again never counts an order twice. Orders already recorded
	 * or waiting in the queue are skipped. Loyaltte accepts a bill date at
	 * most 7 days old; older orders are recorded with today's date. Existing
	 * refunds are sent as returns after the bill.
	 *
	 * ## OPTIONS
	 *
	 * [--since=<date>]
	 * : Only orders created on or after this date (YYYY-MM-DD).
	 *
	 * [--limit=<number>]
	 * : Stop after queueing this many orders.
	 *
	 * [--dry-run]
	 * : Count what would be queued without queueing anything.
	 *
	 * ## EXAMPLES
	 *
	 *     wp loyaltte sync-orders --since=2026-11-01 --dry-run
	 *     wp loyaltte sync-orders --since=2026-11-01 --limit=500
	 *
	 * @subcommand sync-orders
	 *
	 * @param array<int,string>   $args       Positional arguments.
	 * @param array<string,mixed> $assoc_args Flags.
	 * @return void
	 */
	public function sync_orders( $args, $assoc_args ) {
		unset( $args );
		if ( ! Loyaltte_WC_Options::is_connected() ) {
			WP_CLI::error( 'Loyaltte is not connected. Add a secret key and choose a store in WooCommerce > Settings > Loyaltte.' );
		}

		$since = null;
		if ( isset( $assoc_args['since'] ) ) {
			$date = DateTime::createFromFormat( '!Y-m-d', (string) $assoc_args['since'], wp_timezone() );
			if ( ! $date ) {
				WP_CLI::error( '--since must be a date like 2026-11-01.' );
			}
			$since = $date->getTimestamp();
		}
		$limit   = isset( $assoc_args['limit'] ) ? max( 1, (int) $assoc_args['limit'] ) : 0;
		$dry_run = ! empty( $assoc_args['dry-run'] );

		$query = array(
			'status'  => Loyaltte_WC_Options::trigger_statuses(),
			'type'    => 'shop_order',
			'limit'   => 100,
			'orderby' => 'date',
			'order'   => 'ASC',
			'return'  => 'ids',
			'paged'   => 1,
		);
		if ( null !== $since ) {
			$query['date_created'] = '>=' . $since;
		}

		$counts = array(
			'seen'     => 0,
			'queued'   => 0,
			'recorded' => 0,
			'waiting'  => 0,
			'skipped'  => 0,
		);

		$total = $this->count_orders( $query );
		$bar   = \WP_CLI\Utils\make_progress_bar( $dry_run ? 'Checking orders' : 'Queueing orders', $limit > 0 ? min( $limit, $total ) : $total );

		$page_size = 0;
		do {
			$ids       = wc_get_orders( $query );
			$page_size = count( $ids );
			foreach ( $ids as $order_id ) {
				$order = wc_get_order( $order_id );
				if ( ! $order instanceof WC_Order ) {
					continue;
				}
				++$counts['seen'];
				$status = Loyaltte_WC_Orders::bill_status( $order );
				if ( 'recorded' === $status ) {
					++$counts['recorded'];
				} elseif ( in_array( $status, array( 'queued', 'retrying' ), true ) ) {
					++$counts['waiting'];
				} elseif ( 'skipped' === $status ) {
					++$counts['skipped'];
				} elseif ( $dry_run ) {
					++$counts['queued'];
				} elseif ( Loyaltte_WC_Jobs::enqueue_bill( $order, true ) ) {
					++$counts['queued'];
					// Refunds that already exist go after the bill, so refunded orders are not left with full points.
					foreach ( $order->get_refunds() as $refund ) {
						Loyaltte_WC_Jobs::enqueue_return( $refund->get_id() );
					}
				} else {
					++$counts['skipped'];
				}
				$bar->tick();
				if ( $limit > 0 && $counts['queued'] >= $limit ) {
					break 2;
				}
			}
			++$query['paged'];
		} while ( $page_size === $query['limit'] );
		$bar->finish();

		WP_CLI::success(
			sprintf(
				'%s: %d orders checked, %d %s, %d already recorded, %d already waiting, %d skipped.',
				$dry_run ? 'Dry run' : 'Done',
				$counts['seen'],
				$counts['queued'],
				$dry_run ? 'would be queued' : 'queued',
				$counts['recorded'],
				$counts['waiting'],
				$counts['skipped']
			)
		);
		if ( ! $dry_run && $counts['queued'] > 0 ) {
			WP_CLI::log( 'The jobs run in the background. To run them now: wp action-scheduler run' );
		}
	}

	/**
	 * Count the orders a query would walk through.
	 *
	 * @param array<string,mixed> $query wc_get_orders arguments.
	 * @return int
	 */
	private function count_orders( array $query ) {
		$query['return']   = 'ids';
		$query['limit']    = 1;
		$query['paginate'] = true;
		$result            = wc_get_orders( $query );
		return isset( $result->total ) ? (int) $result->total : 0;
	}
}
