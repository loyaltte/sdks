<?php
/**
 * The Loyaltte box on the order edit screen (works with HPOS and legacy storage).
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Order meta box.
 */
class Loyaltte_WC_Meta_Box {

	/**
	 * Register hooks.
	 *
	 * @return void
	 */
	public static function init() {
		add_action( 'add_meta_boxes', array( __CLASS__, 'register' ) );
	}

	/**
	 * Add the box to the order screen.
	 *
	 * @return void
	 */
	public static function register() {
		if ( ! function_exists( 'wc_get_page_screen_id' ) || ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}
		add_meta_box(
			'loyaltte-wc-order',
			__( 'Loyaltte', 'loyaltte-for-woocommerce' ),
			array( __CLASS__, 'render' ),
			wc_get_page_screen_id( 'shop-order' ),
			'side',
			'default'
		);
	}

	/**
	 * Draw the box.
	 *
	 * @param WP_Post|WC_Order $post_or_order Post (legacy storage) or order (HPOS).
	 * @return void
	 */
	public static function render( $post_or_order ) {
		$order = $post_or_order instanceof WC_Order ? $post_or_order : wc_get_order( $post_or_order->ID );
		if ( ! $order instanceof WC_Order ) {
			return;
		}

		$status  = Loyaltte_WC_Orders::bill_status( $order );
		$classes = array(
			'recorded' => 'status-completed',
			'failed'   => 'status-failed',
			'queued'   => 'status-on-hold',
			'retrying' => 'status-on-hold',
			'skipped'  => 'status-pending',
			''         => 'status-pending',
		);
		$labels  = array(
			'recorded' => __( 'Recorded', 'loyaltte-for-woocommerce' ),
			'failed'   => __( 'Failed', 'loyaltte-for-woocommerce' ),
			'queued'   => __( 'Queued', 'loyaltte-for-woocommerce' ),
			'retrying' => __( 'Retrying', 'loyaltte-for-woocommerce' ),
			'skipped'  => __( 'Skipped', 'loyaltte-for-woocommerce' ),
			''         => __( 'Not recorded', 'loyaltte-for-woocommerce' ),
		);
		$status  = isset( $labels[ $status ] ) ? $status : '';
		?>
		<p>
			<mark class="order-status <?php echo esc_attr( $classes[ $status ] ); ?>"><span><?php echo esc_html( $labels[ $status ] ); ?></span></mark>
		</p>
		<?php if ( 'recorded' === $status ) : ?>
			<p>
				<strong><?php esc_html_e( 'Bill number', 'loyaltte-for-woocommerce' ); ?></strong><br />
				<?php echo esc_html( (string) $order->get_meta( Loyaltte_WC_Orders::META_NUMBER ) ); ?>
			</p>
			<p>
				<strong><?php esc_html_e( 'Points earned', 'loyaltte-for-woocommerce' ); ?></strong><br />
				<?php echo esc_html( (string) (int) $order->get_meta( Loyaltte_WC_Orders::META_POINTS ) ); ?>
			</p>
			<?php $balance = $order->get_meta( Loyaltte_WC_Orders::META_BALANCE ); ?>
			<?php if ( '' !== (string) $balance ) : ?>
				<p>
					<strong><?php esc_html_e( 'Balance after this order', 'loyaltte-for-woocommerce' ); ?></strong><br />
					<?php echo esc_html( (string) (int) $balance ); ?>
				</p>
			<?php endif; ?>
		<?php endif; ?>
		<?php $error = (string) $order->get_meta( Loyaltte_WC_Orders::META_ERROR ); ?>
		<?php if ( '' !== $error && 'recorded' !== $status ) : ?>
			<p class="description"><?php echo esc_html( $error ); ?></p>
		<?php endif; ?>
		<?php
		$failed_returns = 0;
		foreach ( $order->get_refunds() as $refund ) {
			$ret = (string) $refund->get_meta( Loyaltte_WC_Orders::META_RET_STATUS );
			if ( '' === $ret ) {
				continue;
			}
			if ( 'failed' === $ret ) {
				++$failed_returns;
			}
			?>
			<p>
				<strong>
					<?php
					/* translators: %d: refund id */
					echo esc_html( sprintf( __( 'Return for refund #%d', 'loyaltte-for-woocommerce' ), $refund->get_id() ) );
					?>
				</strong><br />
				<?php
				echo esc_html( ucfirst( $ret ) );
				if ( 'recorded' === $ret ) {
					/* translators: %d: points taken back */
					echo esc_html( ' · ' . sprintf( __( '%d points taken back', 'loyaltte-for-woocommerce' ), (int) $refund->get_meta( Loyaltte_WC_Orders::META_RET_BACK ) ) );
				}
				?>
			</p>
			<?php
		}

		$can_send = in_array( $order->get_status(), Loyaltte_WC_Options::trigger_statuses(), true );
		if ( 'recorded' !== $status && ! $can_send && '' === $status ) {
			echo '<p class="description">' . esc_html(
				sprintf(
					/* translators: %s: order status such as Completed */
					__( 'Recorded when the order is %s.', 'loyaltte-for-woocommerce' ),
					'processing' === Loyaltte_WC_Options::trigger_status() ? __( 'Processing', 'loyaltte-for-woocommerce' ) : __( 'Completed', 'loyaltte-for-woocommerce' )
				)
			) . '</p>';
			return;
		}
		if ( 'recorded' !== $status || $failed_returns > 0 ) {
			?>
			<p>
				<button type="button" class="button" id="loyaltte-retry" data-order="<?php echo esc_attr( (string) $order->get_id() ); ?>">
					<?php echo esc_html( in_array( $status, array( 'failed', 'retrying', 'queued' ), true ) || $failed_returns > 0 ? __( 'Retry now', 'loyaltte-for-woocommerce' ) : __( 'Send to Loyaltte', 'loyaltte-for-woocommerce' ) ); ?>
				</button>
				<span class="spinner" id="loyaltte-retry-spinner" style="float:none;"></span>
			</p>
			<p id="loyaltte-retry-result" class="description" aria-live="polite"></p>
			<?php
		}
	}
}
