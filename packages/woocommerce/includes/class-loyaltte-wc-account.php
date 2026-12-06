<?php
/**
 * My Account > Points: the signed-in customer's balance.
 *
 * The answer is cached per customer for 60 seconds. When Loyaltte cannot be
 * reached the customer sees a friendly line, never an error.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

/**
 * Account tab.
 */
class Loyaltte_WC_Account {

	const ENDPOINT  = 'loyaltte-points';
	const CACHE_TTL = 60;
	const ERROR_TTL = 15;

	/**
	 * Register hooks.
	 *
	 * @return void
	 */
	public static function init() {
		add_action( 'wp_loaded', array( __CLASS__, 'maybe_flush_rewrites' ) );
		add_action( 'update_option_' . Loyaltte_WC_Options::POINTS_TAB, array( __CLASS__, 'schedule_flush' ) );
		add_action( 'add_option_' . Loyaltte_WC_Options::POINTS_TAB, array( __CLASS__, 'schedule_flush' ) );
		if ( ! Loyaltte_WC_Options::points_tab() ) {
			return; // Off by default (see Loyaltte_WC_Options::points_tab()): no endpoint, no menu item, nothing rendered.
		}
		add_filter( 'woocommerce_get_query_vars', array( __CLASS__, 'add_query_var' ) );
		add_filter( 'woocommerce_account_menu_items', array( __CLASS__, 'add_menu_item' ) );
		add_filter( 'woocommerce_endpoint_' . self::ENDPOINT . '_title', array( __CLASS__, 'title' ) );
		add_action( 'woocommerce_account_' . self::ENDPOINT . '_endpoint', array( __CLASS__, 'render' ) );
	}

	/**
	 * The tab's URL comes and goes with the setting, so rewrite rules are rebuilt on the next request.
	 *
	 * @return void
	 */
	public static function schedule_flush() {
		update_option( 'loyaltte_wc_flush_rewrite', 1, false );
	}

	/**
	 * Let WooCommerce register the endpoint.
	 *
	 * @param array<string,string> $vars Query vars.
	 * @return array<string,string>
	 */
	public static function add_query_var( $vars ) {
		$vars[ self::ENDPOINT ] = self::ENDPOINT;
		return $vars;
	}

	/**
	 * Show the tab only when the key can read customers (or has not been checked yet).
	 *
	 * @param array<string,string> $items Menu items.
	 * @return array<string,string>
	 */
	public static function add_menu_item( $items ) {
		if ( ! Loyaltte_WC_Options::is_connected() ) {
			return $items;
		}
		$info = Loyaltte_WC_Options::key_info();
		if ( isset( $info['scopes'] ) && is_array( $info['scopes'] ) && ! in_array( 'customers:read', $info['scopes'], true ) ) {
			return $items;
		}
		$new = array();
		foreach ( $items as $key => $label ) {
			if ( 'customer-logout' === $key ) {
				$new[ self::ENDPOINT ] = __( 'Points', 'loyaltte-for-woocommerce' );
			}
			$new[ $key ] = $label;
		}
		if ( ! isset( $new[ self::ENDPOINT ] ) ) {
			$new[ self::ENDPOINT ] = __( 'Points', 'loyaltte-for-woocommerce' );
		}
		return $new;
	}

	/**
	 * Page title.
	 *
	 * @return string
	 */
	public static function title() {
		return __( 'Points', 'loyaltte-for-woocommerce' );
	}

	/**
	 * After activation, rebuild rewrite rules once so the new endpoint works.
	 *
	 * @return void
	 */
	public static function maybe_flush_rewrites() {
		if ( get_option( 'loyaltte_wc_flush_rewrite' ) ) {
			delete_option( 'loyaltte_wc_flush_rewrite' );
			flush_rewrite_rules( false );
		}
	}

	/**
	 * Draw the tab.
	 *
	 * @return void
	 */
	public static function render() {
		$user_id = get_current_user_id();
		$result  = $user_id > 0 ? self::points_for_user( $user_id ) : array( 'state' => 'error' );

		echo '<div class="loyaltte-wc-points">';
		if ( 'ok' === $result['state'] ) {
			printf(
				'<p>%s</p>',
				wp_kses(
					sprintf(
						/* translators: %s: points balance, wrapped in strong tags */
						__( 'You have %s points.', 'loyaltte-for-woocommerce' ),
						'<strong>' . esc_html( number_format_i18n( $result['balance'] ) ) . '</strong>'
					),
					array( 'strong' => array() )
				)
			);
			if ( '' !== $result['value'] ) {
				printf(
					'<p>%s</p>',
					esc_html(
						sprintf(
							/* translators: %s: rupee value of the points */
							__( 'Worth about ₹%s.', 'loyaltte-for-woocommerce' ),
							$result['value']
						)
					)
				);
			}
			if ( '' !== $result['tier'] ) {
				printf(
					'<p>%s</p>',
					esc_html(
						sprintf(
							/* translators: %s: membership tier name */
							__( 'Your tier: %s', 'loyaltte-for-woocommerce' ),
							$result['tier']
						)
					)
				);
			}
		} elseif ( 'none' === $result['state'] ) {
			echo '<p>' . esc_html__( 'You have no points yet. They appear after your first completed order.', 'loyaltte-for-woocommerce' ) . '</p>';
		} else {
			echo '<p>' . esc_html__( 'We cannot show your points right now. Please try again in a few minutes.', 'loyaltte-for-woocommerce' ) . '</p>';
		}
		echo '</div>';
	}

	/**
	 * Look a customer up (cached for 60 seconds).
	 *
	 * @param int $user_id User id.
	 * @return array<string,mixed> state is ok, none or error.
	 */
	public static function points_for_user( $user_id ) {
		$cache_key = 'loyaltte_wc_pts_' . (int) $user_id;
		$cached    = get_transient( $cache_key );
		if ( is_array( $cached ) && isset( $cached['state'] ) ) {
			return $cached;
		}

		$result = self::fetch( (int) $user_id );
		set_transient( $cache_key, $result, 'error' === $result['state'] ? self::ERROR_TTL : self::CACHE_TTL );
		return $result;
	}

	/**
	 * Ask Loyaltte for the balance.
	 *
	 * @param int $user_id User id.
	 * @return array<string,mixed>
	 */
	private static function fetch( $user_id ) {
		if ( ! Loyaltte_WC_Options::is_connected() ) {
			return array( 'state' => 'error' );
		}
		$customer = new WC_Customer( $user_id );
		$user     = get_userdata( $user_id );
		$ref      = Loyaltte_WC_Util::customer_ref(
			Loyaltte_WC_Options::identifier(),
			$customer->get_billing_phone(),
			'' !== $customer->get_billing_email() ? $customer->get_billing_email() : ( $user ? $user->user_email : '' )
		);
		if ( null === $ref ) {
			return array( 'state' => 'none' );
		}

		$res = Loyaltte_WC_Options::api()->lookup_customer( $ref );
		if ( ! $res['ok'] ) {
			Loyaltte_WC_Logger::debug( 'Points lookup for user ' . $user_id . ' failed: HTTP ' . $res['status'] );
			return array( 'state' => 'error' );
		}
		$found = ! empty( $res['body']['found'] ) && isset( $res['body']['customer'] ) && is_array( $res['body']['customer'] );
		if ( ! $found ) {
			return array( 'state' => 'none' );
		}
		$c = $res['body']['customer'];
		return array(
			'state'   => 'ok',
			'balance' => isset( $c['points_balance'] ) ? (int) $c['points_balance'] : 0,
			'value'   => isset( $c['points_value'] ) && is_numeric( $c['points_value'] ) ? (string) $c['points_value'] : '',
			'tier'    => isset( $c['tier'] ) && is_string( $c['tier'] ) ? $c['tier'] : '',
		);
	}
}
